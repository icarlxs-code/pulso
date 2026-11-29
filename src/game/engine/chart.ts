// Leitura e validação de charts. O formato em disco usa batidas (fácil de editar e independente do BPM);
// na carga tudo vira segundos do áudio.
import { beatToTime, secondsPerBeatAt } from './timing';
import type {
  Chart,
  Difficulty,
  HoldNote,
  Lane,
  Note,
  PathPoint,
  SwipeDir,
  TempoMap,
} from './types';
import { DIFFICULTIES, SWIPE_DIRS } from './types';
import { DIFFICULTY_RULES } from './rules';

/** Limites do tempo que a tecla fica visível antes do acerto (s), por dificuldade (antes das fases). */
export const APPROACH_LIMITS: Record<Difficulty, [number, number]> = {
  normal: [1.2, 1.6],
  hard: [1.0, 1.35],
  extreme: [0.85, 1.1],
};

/** Nota como fica no arquivo JSON. */
export interface RawNote {
  /** Batida do acerto. */
  b: number;
  /** Pista 0..2. */
  l: number;
  /** Tipo. */
  k: 'tap' | 'swipe' | 'hold' | 'stage';
  /** Direção (swipe) ou direção final (hold). */
  d?: SwipeDir;
  /** Batida final (hold). */
  e?: number;
  /** Caminho do hold: [batida, posição 0..2]. */
  p?: [number, number][];
}

export interface RawChart {
  format: 1;
  song: string;
  difficulty: Difficulty;
  version: string;
  timing: { bpm: number; offset: number; beatsPerBar?: number; changes?: { beat: number; bpm: number }[] };
  duration: number;
  notes: RawNote[];
  /**
   * Instante (s) do primeiro som (primeira amostra da mistura acima de -30 dBFS) no áudio que foi analisado.
   * Na partida o mesmo ponto é medido no áudio decodificado pelo aparelho e a diferença é corrigida: o
   * decodificador do servidor (FFmpeg) e o do celular podem começar o MP3/M4A deslocados em dezenas de ms.
   */
  refSound?: number;
}

export class ChartError extends Error {}

function isLane(v: unknown): v is Lane {
  return v === 0 || v === 1 || v === 2;
}

/** Converte o JSON do disco num Chart pronto para o motor. Lança ChartError se o arquivo for inválido. */
export function parseChart(raw: RawChart): Chart {
  if (!raw || raw.format !== 1) throw new ChartError('Formato de chart desconhecido');
  if (!DIFFICULTIES.includes(raw.difficulty)) throw new ChartError(`Dificuldade inválida: ${raw.difficulty}`);
  if (!(raw.timing?.bpm > 0)) throw new ChartError('BPM ausente ou inválido');
  const tempo: TempoMap = {
    offset: raw.timing.offset ?? 0,
    bpm: raw.timing.bpm,
    beatsPerBar: raw.timing.beatsPerBar ?? 4,
    changes: raw.timing.changes ?? [],
  };
  const sorted = [...raw.notes].sort((a, b) => a.b - b.b || a.l - b.l);
  const notes: Note[] = sorted.map((n, index) => {
    if (!isLane(n.l)) throw new ChartError(`Pista inválida na nota ${index}`);
    const id = `${raw.difficulty}-${String(index).padStart(4, '0')}`;
    const t = beatToTime(tempo, n.b);
    switch (n.k) {
      case 'tap':
        return { id, index, t, lane: n.l, kind: 'tap' };
      case 'stage':
        return { id, index, t, lane: n.l, kind: 'stage', stage: 0 };
      case 'swipe':
        if (!n.d || !SWIPE_DIRS.includes(n.d)) throw new ChartError(`Swipe sem direção na nota ${index}`);
        return { id, index, t, lane: n.l, kind: 'swipe', dir: n.d };
      case 'hold': {
        if (n.e === undefined || n.e <= n.b) throw new ChartError(`Hold sem fim válido na nota ${index}`);
        const end = beatToTime(tempo, n.e);
        const path: PathPoint[] = [{ t, x: n.l }];
        for (const [pb, px] of n.p ?? []) {
          if (pb <= n.b || pb > n.e) continue;
          path.push({ t: beatToTime(tempo, pb), x: Math.min(2, Math.max(0, px)) });
        }
        if (path[path.length - 1].t < end) path.push({ t: end, x: path[path.length - 1].x });
        if (n.d && !SWIPE_DIRS.includes(n.d)) throw new ChartError(`Direção inválida na nota ${index}`);
        const hold: HoldNote = { id, index, t, lane: n.l, kind: 'hold', end, path, endDir: n.d };
        return hold;
      }
      default:
        throw new ChartError(`Tipo de nota desconhecido na nota ${index}`);
    }
  });
  // Numera as notas de fase na ordem do tempo (1 = começa a Fase 2).
  let stage = 0;
  for (const n of notes) if (n.kind === 'stage') n.stage = ++stage;
  const bpmBase = raw.timing.bpm;
  // tempo de tela: batidas visíveis da dificuldade, mas dentro de limites (música lenta não deixa as
  // teclas preguiçosas; música rápida não deixa curto demais para ler)
  const [aMin, aMax] = APPROACH_LIMITS[raw.difficulty];
  const approach = Math.min(aMax, Math.max(aMin, (DIFFICULTY_RULES[raw.difficulty].visibleBeats * 60) / bpmBase));
  return {
    songId: raw.song,
    difficulty: raw.difficulty,
    version: raw.version,
    tempo,
    approach,
    notes,
    duration: raw.duration,
    refSound: typeof raw.refSound === 'number' ? raw.refSound : undefined,
  };
}

/** Posição x (0..2) de um hold no instante t (interpolação linear do caminho). */
export function holdXAt(note: HoldNote, t: number): number {
  const p = note.path;
  if (t <= p[0].t) return p[0].x;
  for (let i = 1; i < p.length; i++) {
    if (t <= p[i].t) {
      const a = p[i - 1];
      const b = p[i];
      const span = b.t - a.t;
      return span <= 0 ? b.x : a.x + ((b.x - a.x) * (t - a.t)) / span;
    }
  }
  return p[p.length - 1].x;
}

/** Instantes das batidas intermediárias de um hold (pontuadas enquanto o dedo segura). */
export function holdTicks(note: HoldNote, tempo: TempoMap): number[] {
  const spb = secondsPerBeatAt(tempo, note.t);
  const ticks: number[] = [];
  for (let k = 1; ; k++) {
    const tt = note.t + k * spb;
    if (tt > note.end - spb * 0.25) break;
    ticks.push(tt);
  }
  return ticks;
}

/** Fim efetivo da nota (fim do hold ou o próprio instante). */
export function noteEnd(n: Note): number {
  return n.kind === 'hold' ? n.end : n.t;
}

export interface ChartIssue {
  level: 'error' | 'warning';
  noteId?: string;
  message: string;
}

/**
 * Valida regras de jogabilidade: notas fora da música, sobreposição na mesma pista, mais de duas ações
 * simultâneas (dois polegares), densidade excessiva e holds curtos demais.
 */
export function validateChart(chart: Chart): ChartIssue[] {
  const issues: ChartIssue[] = [];
  const spb = 60 / chart.tempo.bpm;
  const notes = chart.notes;
  // 1. Dentro da duração.
  for (const n of notes) {
    if (n.t < 0) issues.push({ level: 'error', noteId: n.id, message: 'Nota antes do início do áudio' });
    if (noteEnd(n) > chart.duration) {
      issues.push({ level: 'error', noteId: n.id, message: 'Nota depois do fim do áudio' });
    }
    if (n.kind === 'hold' && n.end - n.t < spb * 0.5) {
      issues.push({ level: 'warning', noteId: n.id, message: 'Hold mais curto que meia batida' });
    }
  }
  // 2. Sobreposição na mesma pista (uma nota começa antes da anterior acabar + folga mínima).
  const minGap = Math.min(0.09, spb * 0.2);
  const lastEnd: number[] = [-Infinity, -Infinity, -Infinity];
  const lastId: string[] = ['', '', ''];
  for (const n of notes) {
    const lanes = occupiedLanes(n);
    for (const l of lanes) {
      if (n.t < lastEnd[l] + minGap) {
        issues.push({
          level: 'error',
          noteId: n.id,
          message: `Sobreposição na pista ${l} com ${lastId[l]}`,
        });
      }
    }
    for (const l of lanes) {
      lastEnd[l] = Math.max(lastEnd[l], noteEnd(n));
      lastId[l] = n.id;
    }
  }
  // 3. No máximo duas ações ao mesmo tempo (incluindo holds em andamento).
  for (const n of notes) {
    const simultaneous = notes.filter(
      (o) => o !== n && Math.abs(o.t - n.t) < 0.01,
    ).length;
    const holdingThrough = notes.filter(
      (o) => o.kind === 'hold' && o.t < n.t - 0.01 && o.end > n.t + 0.01,
    ).length;
    if (simultaneous + holdingThrough + 1 > 2) {
      issues.push({ level: 'error', noteId: n.id, message: 'Mais de duas ações simultâneas' });
    }
  }
  // 4. Densidade: mais de 12 notas por segundo numa janela de 1 s é impraticável no celular.
  for (let i = 0, j = 0; i < notes.length; i++) {
    while (notes[j].t < notes[i].t - 1) j++;
    if (i - j + 1 > 12) {
      issues.push({ level: 'warning', noteId: notes[i].id, message: 'Densidade acima de 12 notas/s' });
      break;
    }
  }
  // 5. Notas de fase: no máximo 5 e sem nada colado nelas.
  const stages = notes.filter((n) => n.kind === 'stage');
  if (stages.length > 5) issues.push({ level: 'warning', message: 'Mais de 5 notas de fase' });
  return issues;
}

/** Pistas ocupadas por uma nota ao longo do tempo (holds curvos ocupam todas por onde passam). */
function occupiedLanes(n: Note): Lane[] {
  if (n.kind !== 'hold') return [n.lane];
  const set = new Set<Lane>();
  for (const p of n.path) set.add(Math.round(p.x) as Lane);
  return [...set];
}
