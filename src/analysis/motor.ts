// Ponte entre o motor de interpretação musical (análise pesada por faixas, tools/engine) e o gerador de
// charts do jogo. O motor entrega eventos por faixa (voz, bateria, baixo, outros) com instante, fim, altura,
// força e confiança; aqui eles viram os "ataques" que o gerador usa, na grade de batidas da análise da
// mistura (mesmo rastreador de batidas do jogo). Assim existe um só motor de decisão (generate.ts).
import { gridInfo, type Analysis, type EventKind, type EventSource, type Onset } from './analyzer';

export interface MotorEvento {
  t: number;
  fim?: number;
  fonte: Exclude<EventSource, 'mix'>;
  tipo: string;
  forca: number;
  confianca: number;
  altura?: number | null;
  /** Altura no fim da nota (MIDI): diferente do início = a voz deslizou (nota longa em curva). */
  alturaFim?: number | null;
  falsete?: boolean;
  estabilidade?: number;
  duracao?: number;
  sustentada?: boolean;
  vogalLonga?: boolean;
  melisma?: boolean;
  silaba?: boolean;
  rapida?: boolean;
  virada?: boolean;
  sequencia?: 'riff' | 'arpejo';
  efeito?: boolean;
  bandas?: number;
}

export interface MotorAnalise {
  versao: string;
  separador: string;
  eventos: MotorEvento[];
  viradas: { inicio: number; fim: number }[];
  pausasVoz: { inicio: number; fim: number }[];
  sequencias: { inicio: number; fim: number; tipo: string; fonte: string }[];
  /** Energia de cada faixa a 20 Hz (0..1). */
  energia: Record<string, number[]>;
}

const KIND: Record<string, EventKind> = {
  kick: 'kick', snare: 'snare', hihat: 'hihat', cymbal: 'cymbal', bass: 'bass', melodic: 'melodic', vocal: 'vocal', other: 'other',
};
const BAND: Record<string, Onset['band']> = { kick: 'low', bass: 'low', snare: 'mid', vocal: 'mid', melodic: 'mid', other: 'mid', hihat: 'high', cymbal: 'high' };
const BANDS: Record<string, number> = { kick: 1, bass: 1, snare: 3, vocal: 2, melodic: 2, other: 2, hihat: 4, cymbal: 4 };

/** Instante (s) de uma posição fracionária na lista de batidas (inversa de gridInfo().beat). */
function beatTime(beats: number[], b: number): number {
  const n = beats.length;
  if (b <= 0) return beats[0] + b * (beats[1] - beats[0]);
  if (b >= n - 1) return beats[n - 1] + (b - (n - 1)) * (beats[n - 1] - beats[n - 2]);
  const i = Math.floor(b);
  return beats[i] + (b - i) * (beats[i + 1] - beats[i]);
}

/**
 * A voz não é quantizada; o chart é. Nos vídeos de referência as teclas do canto caem na colcheia mais
 * próxima da sílaba (ex.: 30,98 / 31,48 / 32,97 / 33,47 batidas). Sílaba a até 70 ms de uma colcheia vai
 * para ela; senão, para a semicolcheia a até 40 ms; senão fica no instante cantado.
 */
export function quantizeVocal(beats: number[], t: number): number {
  if (beats.length < 4) return t;
  const b = gridInfo(beats, t).beat;
  for (const [div, tol] of [[2, 0.07], [4, 0.04]] as const) {
    const q = beatTime(beats, Math.round(b * div) / div);
    if (Math.abs(q - t) <= tol) return q;
  }
  return t;
}

/** Junta a análise da mistura (batidas, andamento, energia, seções) com os eventos do motor. */
export function mergeMotor(mix: Analysis, m: MotorAnalise, opts: { stemOnly?: boolean } = {}): Analysis {
  // padrão: só os ataques da mistura, com a identidade/fim/altura vindos das faixas (validado contra charts
  // profissionais: incluir os eventos que só aparecem nas faixas separadas piorou a escolha das notas)
  const stemOnly = opts.stemOnly ?? false;
  const stem: Onset[] = [];
  for (const e of m.eventos) {
    if (!(e.t >= 0) || e.t > mix.duration) continue;
    const kind = KIND[e.tipo] ?? 'other';
    const g = mix.beats.length > 1 ? gridInfo(mix.beats, e.t) : { beat: undefined, grid: 0 as const, gridErrMs: 0 };
    const pitch = e.altura ?? undefined;
    const freq = pitch !== undefined ? 440 * Math.pow(2, (pitch - 69) / 12) : undefined;
    const end = e.fim !== undefined && e.fim > e.t ? e.fim : undefined;
    stem.push({
      t: e.t,
      strength: Math.max(0, Math.min(1, e.forca)),
      band: BAND[e.tipo] ?? 'mid',
      bands: e.bandas ?? BANDS[e.tipo] ?? 2,
      centroid: freq ? Math.min(1, freq / 4000) : kind === 'hihat' || kind === 'cymbal' ? 0.8 : kind === 'kick' ? 0.05 : 0.3,
      sustain: e.sustentada && end ? end - e.t : 0,
      freq,
      kind,
      confidence: e.confianca,
      beat: g.beat,
      grid: g.grid,
      gridErrMs: g.gridErrMs,
      source: e.fonte,
      end,
      pitch,
      pitchEnd: e.alturaFim ?? undefined,
      held: !!e.sustentada,
      longVowel: !!e.vogalLonga,
      fill: !!e.virada,
      fast: !!e.rapida,
      seq: e.sequencia,
    });
  }
  stem.sort((a, b) => a.t - b.t);
  // Os ataques da mistura têm o instante mais preciso (o som inteiro, sem artefatos da separação); cada um
  // recebe a identidade da faixa que soou junto (a mais forte a até 25 ms). Eventos que só aparecem nas faixas
  // (sílaba de voz sob a banda, nota sustentada, ataque de baixo encoberto) entram também.
  const used = new Uint8Array(stem.length);
  const onsets: Onset[] = [];
  let j0 = 0;
  for (const o of mix.onsets) {
    while (j0 < stem.length && stem[j0].t < o.t - 0.025) j0++;
    let best = -1;
    for (let j = j0; j < stem.length && stem[j].t <= o.t + 0.025; j++) {
      // vogal esticada vence (a bateria no mesmo instante não pode apagar a nota longa da voz)
      // vogal esticada vence; depois o bumbo vence o baixo no mesmo instante (o bumbo é o que se sente)
      const pri = (x: Onset) => (x.longVowel ? 2 : x.kind === 'kick' && x.strength >= 0.2 ? 1 : 0);
      const v = pri(stem[j]), vb = best >= 0 ? pri(stem[best]) : -1;
      if (best < 0 || v > vb || (v === vb && stem[j].strength > stem[best].strength)) best = j;
    }
    if (best < 0) {
      onsets.push({ ...o, source: 'mix' });
      continue;
    }
    for (let j = j0; j < stem.length && stem[j].t <= o.t + 0.025; j++) used[j] = 1;
    const s = stem[best];
    onsets.push({
      ...o,
      kind: s.kind,
      source: s.source,
      strength: Math.min(1, Math.max(o.strength, s.strength)),
      confidence: Math.min(1, Math.max(o.confidence ?? 0.5, s.confidence ?? 0.5) + 0.1),
      sustain: s.held ? s.sustain : o.sustain,
      end: s.end,
      pitch: s.pitch,
      pitchEnd: s.pitchEnd,
      freq: s.freq ?? o.freq,
      held: s.held,
      longVowel: s.longVowel,
      fill: s.fill,
      fast: s.fast,
      seq: s.seq,
    });
  }
  stem.forEach((s, j) => {
    if (used[j]) return;
    // sílabas da voz entram mesmo sem ataque na mistura (o cantor dá o ritmo por cima da banda; medido nos
    // vídeos de referência: teclas que seguem só a voz); dos outros instrumentos só com stemOnly
    const vocal = s.kind === 'vocal' && (s.confidence ?? 0) >= 0.45;
    // bumbo forte da bateria separada entra mesmo sem ataque claro na mistura (o baixo e a voz o encobrem)
    const kick = s.kind === 'kick' && s.strength >= 0.25;
    if (vocal || kick || stemOnly) onsets.push({ ...s, strength: s.strength * (vocal || kick ? 1 : 0.85) });
  });
  // sílabas na grade (colcheia/semicolcheia); duas sílabas no mesmo ponto: fica a mais forte
  if (mix.beats.length >= 4) {
    for (const o of onsets) {
      if (o.kind !== 'vocal') continue;
      const q = quantizeVocal(mix.beats, o.t);
      if (q !== o.t) {
        if (o.end !== undefined) o.end = Math.max(q + 0.1, o.end);
        o.t = q;
        const g = gridInfo(mix.beats, q);
        o.beat = g.beat;
        o.grid = g.grid;
        o.gridErrMs = g.gridErrMs;
      }
    }
  }
  onsets.sort((a, b) => a.t - b.t);
  const dedup: Onset[] = [];
  for (const o of onsets) {
    const prev = dedup[dedup.length - 1];
    if (prev && prev.kind === 'vocal' && o.kind === 'vocal' && Math.abs(prev.t - o.t) < 0.003) {
      if ((o.longVowel ? 1 : 0) > (prev.longVowel ? 1 : 0) || (!!o.longVowel === !!prev.longVowel && o.strength > prev.strength)) dedup[dedup.length - 1] = o;
      continue;
    }
    dedup.push(o);
  }
  const style = (m as { estilo?: { estilo?: { id?: string } } }).estilo?.estilo?.id;
  return { ...mix, onsets: dedup, version: `${mix.version}+motor${m.versao}`, ...(style ? { style } : {}) };
}
