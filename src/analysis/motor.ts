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
  estabilidade?: number;
  duracao?: number;
  sustentada?: boolean;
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
      held: !!e.sustentada,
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
    for (let j = j0; j < stem.length && stem[j].t <= o.t + 0.025; j++) if (best < 0 || stem[j].strength > stem[best].strength) best = j;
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
      freq: s.freq ?? o.freq,
      held: s.held,
      fill: s.fill,
      fast: s.fast,
      seq: s.seq,
    });
  }
  if (stemOnly) {
    stem.forEach((s, j) => {
      if (!used[j]) onsets.push({ ...s, strength: s.strength * 0.85 });
    });
  }
  onsets.sort((a, b) => a.t - b.t);
  return { ...mix, onsets, version: `${mix.version}+motor${m.versao}` };
}
