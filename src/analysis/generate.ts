// Gera os charts (Normal, Difícil, Extremo) de uma música analisada.
//
// Regras tiradas da medição dos vídeos de referência (imagem + som juntos, 6 partidas; ver
// docs/reference-analysis/video-analysis-4.md):
//  - cada tecla fica no instante exato de um ataque real do áudio (nada é inventado entre os sons);
//  - as teclas seguem a grade da música: batida, colcheia, semicolcheia (e tercina), quase nada fora dela;
//  - seguem a linha principal da música: bumbo e caixa nas músicas de bateria, voz e melodia nas melódicas;
//  - a quantidade acompanha a energia da música e cresce a cada fase; a velocidade das teclas também
//    cresce a cada fase (isso fica no desenho, `stageSpeed` em src/game/engine/chart.ts);
//  - as pistas seguem a altura do som (sobe → direita, desce → esquerda, mesmo som → mesma pista);
//  - tudo tocável com dois polegares (no máximo duas teclas juntas, uma por polegar).
// Nada é sorteado: o mesmo áudio gera sempre o mesmo chart.
import { APPROACH_LIMITS, parseChart, validateChart, type RawChart, type RawNote } from '../game/engine/chart';
import { DIFFICULTY_RULES } from '../game/engine/rules';
import type { Difficulty, SwipeDir } from '../game/engine/types';
import { timeToBeat } from '../game/engine/timing';
import { thumbRepair, THUMB_RULES } from '../game/engine/thumbs';
import { ANALYZER_VERSION } from './analyzer';
import type { Analysis, Onset } from './analyzer';
// (Onset.source/held/end/fill vêm do motor de faixas; sem ele, a análise da mistura funciona como antes)

import { GENERATOR_VERSION } from './version';
import { PESOS } from './pesos';

interface Level {
  /**
   * Fração dos eventos musicais reais de cada compasso que viram tecla (a quantidade de notas vem da própria
   * música: compasso cheio de ataques → muitas teclas; compasso calmo → poucas).
   */
  share: number;
  /** Teto de teclas por segundo (jogabilidade), não meta. */
  density: number;
  /** Intervalo mínimo entre duas teclas quaisquer (s). */
  minGap: number;
  /** Subdivisões da batida permitidas (1 batida, 2 colcheia, 4 semicolcheia, 3 tercina). */
  divs: number[];
  swipe: number;
  double: number;
}

interface Profile {
  /** Um nível por fase (introdução, fase 2, 3, 4, final). */
  levels: Level[];
  /** Força mínima do ataque. */
  threshold: number;
  /** Mesma pista: intervalo mínimo (s). */
  laneGap: number;
  holdMinS: number;
  holdRate: number;
  curveRate: number;
  endFlickRate: number;
  dirs: SwipeDir[];
}

const CARD: SwipeDir[] = ['up', 'down', 'left', 'right'];
const ALL8: SwipeDir[] = [...CARD, 'upLeft', 'upRight', 'downLeft', 'downRight'];

const lv = (share: number, density: number, minGap: number, divs: number[], swipe: number, double: number): Level => ({ share, density, minGap, divs, swipe, double });

/** Escala global das frações (ajuste fino nas medições contra a referência). */
export const DENSIDADE = { escala: 1 };
/** Extremo: ataques mais fracos também contam como eventos da música (mais teclas, ainda nos ataques reais). */
export const EXTREMO = { piso: 0.15 };

// Densidades: Extremo dos vídeos = 4 a 7 teclas/s (média 5,5 no Du Hast); Difícil e Normal em degraus abaixo.
export const PROFILES: Record<Difficulty, Profile> = {
  normal: {
    levels: [
      lv(0.5, 1.5, 0.42, [1], 0.05, 0),
      lv(0.55, 1.72, 0.4, [1], 0.06, 0),
      lv(0.6, 1.95, 0.36, [1, 2], 0.07, 0),
      lv(0.65, 2.25, 0.33, [1, 2], 0.08, 0.04),
      lv(0.7, 2.55, 0.3, [1, 2], 0.09, 0.05),
    ],
    threshold: 0.2,
    laneGap: 0.5,
    holdMinS: 0.55,
    holdRate: 0.9,
    curveRate: 0,
    endFlickRate: 0,
    dirs: ['up', 'down'],
  },
  hard: {
    levels: [
      lv(0.55, 2.85, 0.22, [1, 2], 0.08, 0.06),
      lv(0.6, 3.3, 0.2, [1, 2], 0.1, 0.08),
      lv(0.65, 3.75, 0.19, [1, 2, 3], 0.11, 0.1),
      lv(0.7, 4.2, 0.18, [1, 2, 4, 3], 0.12, 0.13),
      lv(0.75, 4.65, 0.17, [1, 2, 4, 3], 0.14, 0.16),
    ],
    threshold: 0.12,
    laneGap: 0.2,
    holdMinS: 0.5,
    holdRate: 0.8,
    curveRate: 0.35,
    endFlickRate: 0.25,
    dirs: CARD,
  },
  extreme: {
    levels: [
      lv(0.8, 5.4, 0.12, [1, 2, 4, 3], 0.1, 0.14),
      lv(0.85, 6.3, 0.11, [1, 2, 4, 3], 0.12, 0.18),
      lv(0.9, 7.2, 0.1, [1, 2, 4, 3], 0.14, 0.22),
      lv(0.95, 8.1, 0.095, [1, 2, 4, 3], 0.16, 0.26),
      lv(1.0, 9.0, 0.09, [1, 2, 4, 3], 0.18, 0.3),
    ],
    threshold: 0.05,
    laneGap: 0.165,
    holdMinS: 0.42,
    holdRate: 0.75,
    curveRate: 0.65,
    endFlickRate: 0.4,
    dirs: ALL8,
  },
};

/** Hash determinístico 0..1 de um instante (mesmo áudio → mesmas escolhas). */
function hash01(t: number, salt: number): number {
  let h = (Math.round(t * 1000) * 2654435761 + salt * 40503) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 3266489917) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const GRID_W: Record<number, number> = { 1: 0.5, 2: 0.32, 4: 0.12, 3: 0.12, 8: 0, 0: -0.3 };
/** A voz conduz: fração mínima da força do compasso vinda da voz e bônus das sílabas (ajustável nos testes). */
export const VOZ = { share: 0.2, bonus: 0.8 };
/** Groove claro: fração mínima da força do bumbo nas posições do padrão. */
/** instMax: acima disso (ataques fortes de instrumento por segundo) a música é cheia e o motor completo conduz. */
export const GROOVE = { massa: 0.55, inst: 0.6, instMax: 3.0 };
/**
 * Perfil da música (o que conduz as teclas). 'padrao': o motor decide; 'bumbo': cada bumbo forte vira tecla
 * (seresta, arrocha, piseiro, funk); 'voz': as sílabas do cantor conduzem (o bumbo entra nos espaços).
 */
export const PERFIL: { modo: 'padrao' | 'bumbo' | 'voz' | 'groove'; extra?: 'nada' | 'voz'; dupla?: boolean; vozGap?: number } = { modo: 'padrao' };

/** Fator de duplas por estilo (o estilo vem do modelo do servidor; sem estilo, 1). Medido nas referências. */
export const PAR_ESTILO: Record<string, number> = {
  metal: 2.2, rock: 1.8, dubstep: 1.9, eletronica: 1.4, pop: 1.6, funk: 1.1, latina: 1, pagode: 1, forro: 1,
  reggae: 0.8, country: 0.9, hiphop: 0.7, rnb: 0.7, blues: 0.8, gospel: 0.8, jazz: 0.6, classica: 0.5,
};

/** Até quantos segundos um ataque é puxado para a grade da música (ver snapBeat). */
export const SNAP_S = 0.045;

/** Características de cada ataque para o motor de decisão aprendido (mesma ordem dos pesos). */
export const FEATURES = [
  'bias', 'forca', 'confianca', 'forca2',
  'f_mix', 'f_drums', 'f_bass', 'f_vocals', 'f_other',
  'k_kick', 'k_snare', 'k_hihat', 'k_cymbal', 'k_bass', 'k_melodic', 'k_vocal', 'k_other',
  'g_1', 'g_2', 'g_4', 'g_3', 'g_8', 'g_0',
  'tempo1', 'contratempo_caixa', 'sustentado', 'virada', 'rapida', 'sequencia',
  'parte_voz', 'parte_outros', 'parte_bateria', 'parte_baixo',
  'energia', 'duracao', 'juntos',
] as const;

export interface FeatureCtx {
  pos: number;
  share: Record<string, number>;
  energy: number;
  together: number;
}

export function features(o: Onset, c: FeatureCtx): number[] {
  const src = o.source ?? 'mix';
  const k = o.kind ?? 'other';
  const g = o.grid ?? 0;
  const st = o.strength;
  return [
    1, st, o.confidence ?? 0.5, st * st,
    +(src === 'mix'), +(src === 'drums'), +(src === 'bass'), +(src === 'vocals'), +(src === 'other'),
    +(k === 'kick'), +(k === 'snare'), +(k === 'hihat'), +(k === 'cymbal'), +(k === 'bass'), +(k === 'melodic'), +(k === 'vocal'), +(k === 'other'),
    +(g === 1), +(g === 2), +(g === 4), +(g === 3), +(g === 8), +(g === 0),
    +(g === 1 && c.pos === 0), +(g === 1 && (c.pos === 1 || c.pos === 3) && k === 'snare'),
    +!!o.held, +!!o.fill, +!!o.fast, +!!o.seq,
    c.share.vocals ?? 0, c.share.other ?? 0, c.share.drums ?? 0, c.share.bass ?? 0,
    c.energy, Math.min(2, o.sustain || (o.end !== undefined ? o.end - o.t : 0)), Math.min(4, c.together),
  ];
}

function shares(list: Onset[]): Record<string, number> {
  const sum: Record<string, number> = { vocals: 0, other: 0, drums: 0, bass: 0, mix: 0 };
  for (const o of list) sum[o.source ?? 'mix'] += o.strength;
  const tot = Object.values(sum).reduce((x, y) => x + y, 0) + 1e-9;
  for (const k in sum) sum[k] /= tot;
  return sum;
}

const KIND_W: Record<string, number> = { kick: 0.22, snare: 0.22, vocal: 0.26, melodic: 0.2, bass: 0.1, cymbal: 0.1, hihat: -0.12, other: 0 };

/**
 * Quem conduz cada compasso (só com o motor de faixas): a voz quando ela canta, senão o instrumento que faz
 * riff/arpejo/melodia; a bateria é sempre a base. Devolve o bônus de cada fonte no compasso.
 */
function foreground(list: Onset[]): Record<string, number> {
  const sum: Record<string, number> = { vocals: 0, other: 0, drums: 0, bass: 0 };
  let seq = false, fill = false;
  for (const o of list) {
    if (o.source && o.source !== 'mix') sum[o.source] += o.strength;
    if (o.seq) seq = true;
    if (o.fill) fill = true;
  }
  const tot = sum.vocals + sum.other + sum.drums + sum.bass + 1e-9;
  const b: Record<string, number> = { vocals: 0, other: 0, drums: 0.12, bass: 0 };
  if (sum.vocals / tot >= 0.22) b.vocals = 0.32;
  else if (sum.other / tot >= 0.2 || seq) b.other = 0.28;
  else b.bass = 0.12;
  if (fill) b.drums = 0.3;
  return b;
}

export function generateChart(a: Analysis, d: Difficulty, songId: string): RawChart {
  const P0 = PROFILES[d];
  // mesma pista: a tecla seguinte nunca encosta na anterior (como nos vídeos): pelo menos o comprimento de
  // um bloco na tela (0,235 do tempo de tela) mais folga, na velocidade da introdução (as fases só afastam)
  const [aMin, aMax] = APPROACH_LIMITS[d];
  const approachS = Math.min(aMax, Math.max(aMin, (DIFFICULTY_RULES[d].visibleBeats * 60) / a.bpm));
  const blockGap = approachS * 0.235 * 1.2;
  const P = { ...P0, laneGap: Math.max(P0.laneGap, blockGap) };
  const tempo = a.tempo ?? { offset: a.offset, bpm: a.bpm, beatsPerBar: 4, changes: [] };
  const beatOf = (t: number) => timeToBeat(tempo, t);
  /**
   * Instante da tecla na grade da música (semicolcheia, ou tercina quando o ataque está claramente nela). O ataque
   * medido tem erro de alguns ms e o músico, de 10–20 ms; os charts profissionais põem a tecla na subdivisão do
   * compasso, que é o que o ouvido marca. Medido contra o chart de referência (Duality, Extremo): desvio mediano
   * dos pares 26 → 10 ms. Ataque longe da grade (mais de 45 ms: rubato, ao vivo) fica onde está.
   */
  const snapBeat = (t: number): number => {
    const b = beatOf(t);
    const db = beatOf(t + 0.05) - beatOf(t - 0.05);
    const spb = db > 1e-6 ? 0.1 / db : 0.5;
    const q4 = Math.round(b * 4) / 4;
    const q3 = Math.round(b * 3) / 3;
    const q = Math.abs(b - q3) < Math.abs(b - q4) * 0.5 ? q3 : q4;
    return Math.abs(q - b) * spb <= SNAP_S ? q : b;
  };
  const start = Math.max(a.firstSound + 0.3, 1.8);
  const end = chooseEnd(a);
  const beats = a.beats?.length ? a.beats : [];
  // grade confiável? (músicas sem pulso claro: vale só a força do ataque)
  const relaxed = (a.gridFit ?? 1) < 0.4 || beats.length < 8;

  // ---------------- compassos e cabeça do compasso (onde o bumbo mais cai)
  const beatIdx = (t: number): number => {
    if (!beats.length) return (t - a.offset) / (60 / a.bpm);
    let lo = 0, hi = beats.length - 1;
    if (t <= beats[0]) return (t - beats[0]) / Math.max(0.2, beats[1] - beats[0] || 0.5);
    if (t >= beats[hi]) return hi + (t - beats[hi]) / Math.max(0.2, beats[hi] - beats[hi - 1] || 0.5);
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (beats[m] <= t) lo = m;
      else hi = m;
    }
    return lo + (t - beats[lo]) / (beats[lo + 1] - beats[lo]);
  };
  const phaseW = [0, 0, 0, 0];
  for (const o of a.onsets) {
    if (o.grid !== 1 || !(o.kind === 'kick' || o.kind === 'bass')) continue;
    const b = Math.round(beatIdx(o.t));
    phaseW[((b % 4) + 4) % 4] += o.strength;
  }
  const phase = phaseW.indexOf(Math.max(...phaseW));
  const beatInBar = (t: number) => ((Math.round(beatIdx(t)) - phase) % 4 + 4) % 4;
  const barOf = (t: number) => Math.floor((beatIdx(t) - phase + 0.02) / 4);
  const barStart = (k: number): number => {
    const i = phase + k * 4;
    if (beats.length && i >= 0 && i < beats.length) return beats[i];
    const spb = 60 / a.bpm;
    return beats.length ? beats[0] + (i * (beats[Math.min(beats.length - 1, 1)] - beats[0] || spb)) : a.offset + i * spb;
  };

  // ---------------- energia (normalizada no trecho tocado)
  const energyAt = (t: number) => a.energy[Math.min(a.energy.length - 1, Math.max(0, Math.floor(t)))] ?? 0.5;
  const played: number[] = [];
  for (let s = Math.floor(start); s < end; s++) played.push(energyAt(s));
  played.sort((p, q) => p - q);
  const eRef = played.length ? played[Math.floor(played.length * 0.85)] || 1 : 1;

  // ---------------- fases: nos pontos em que a música muda de energia, em início de compasso
  const stageTimes = chooseStages(a, start, end, barStart, barOf);
  const stageOf = (t: number) => stageTimes.filter((s) => s <= t + 1e-6).length;
  const clear = d === 'normal' ? 0.7 : 0.45;

  // ---------------- candidatos com pontuação musical
  type C = { o: Onset; score: number; allowed: boolean };
  const byBar = new Map<number, C[]>();
  // bônus de quem conduz cada compasso (motor de faixas)
  const fgByBar = new Map<number, Record<string, number>>();
  const shareByBar = new Map<number, Record<string, number>>();
  const motorPath = a.onsets.some((o) => o.source && o.source !== 'mix');
  {
    const groups = new Map<number, Onset[]>();
    for (const o of a.onsets) {
      const k = barOf(o.t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(o);
    }
    for (const [k, list] of groups) {
      shareByBar.set(k, shares(list));
      if (motorPath) fgByBar.set(k, foreground(list));
    }
  }
  const learned = motorPath ? PESOS.motor : PESOS.mistura;
  const allT = a.onsets.map((o) => o.t);
  const together = (t: number) => {
    let n = 0;
    for (let i = lowerBound(allT, t - 0.04); i < allT.length && allT[i] <= t + 0.04; i++) n++;
    return n - 1;
  };
  const eAll = [...a.energy].sort((x, y) => x - y);
  const eRefAll = eAll[Math.floor(eAll.length * 0.85)] || 1;
  const featCtx = (o: Onset): FeatureCtx => ({
    pos: beatInBar(o.t),
    share: shareByBar.get(barOf(o.t)) ?? {},
    energy: Math.min(1.2, Math.max(0.45, (energyAt(o.t - 1) + energyAt(o.t) + energyAt(o.t + 1)) / 3 / eRefAll)),
    together: together(o.t),
  });
  for (const o of a.onsets) {
    if (o.t < start || o.t > end - 0.4) continue;
    if (stageTimes.some((s) => o.t > s - clear && o.t < s + 0.18)) continue;
    const lvl = P.levels[Math.min(P.levels.length - 1, stageOf(o.t))];
    const drum = o.kind === 'kick' || o.kind === 'snare';
    if (learned) {
      // motor de decisão aprendido: a nota vale pelo quanto um designer de charts a escolheria; as
      // subdivisões da fase continuam mandando (fora delas, penalidade forte)
      const g = o.grid ?? 0;
      const ctx = featCtx(o);
      // a voz conduz: no compasso em que o cantor canta, as sílabas viram as teclas (no ritmo do canto,
      // mesmo fora da batida); a bateria fica de base. Medido no vídeo de referência: no trecho cantado,
      // as teclas seguem as sílabas sincopadas, não a batida.
      const voiceLeads = o.kind === 'vocal' && (ctx.share.vocals ?? 0) >= VOZ.share;
      const inDivs = relaxed || voiceLeads || lvl.divs.includes(g) || (g === 8 && lvl.divs.includes(4)) || !!o.fill;
      const f = features(o, ctx);
      let score = 0;
      for (let k = 0; k < f.length; k++) score += f[k] * (learned[k] ?? 0);
      if (voiceLeads) score += VOZ.bonus * (0.5 + 0.5 * (o.confidence ?? 0.5)) * (PERFIL.modo === 'voz' ? 2.2 : 1);
      if (PERFIL.modo === 'voz' && o.kind === 'vocal' && !voiceLeads) score += 0.6;
      if (PERFIL.modo === 'bumbo' && o.kind === 'kick') score += 1.2;
      if (!inDivs) score -= 1.5;
      const bar = barOf(o.t);
      if (!byBar.has(bar)) byBar.set(bar, []);
      byBar.get(bar)!.push({ o, score, allowed: inDivs });
      continue;
    }
    if (o.strength < P.threshold * (drum ? 0.7 : 1)) continue;
    const g = o.grid ?? 0;
    // a voz não é quantizada: sílaba fora da grade vale se for clara; virada de bateria vale em semicolcheia
    const vocalFree = o.kind === 'vocal' && (o.confidence ?? 0) >= 0.5;
    if (!relaxed) {
      const ok = lvl.divs.includes(g) || (g === 8 && lvl.divs.includes(4)) || (g === 0 && o.strength > 0.8 && lvl.divs.includes(4))
        || (o.fill && g !== 0) || (vocalFree && (g === 0 || g === 4 || g === 8 || lvl.divs.includes(g)));
      if (!ok) continue;
    }
    const pos = beatInBar(o.t);
    const gridW = relaxed ? 0 : vocalFree && g === 0 ? -0.05 : GRID_W[g] ?? 0;
    let score = o.strength + gridW + (KIND_W[o.kind ?? 'other'] ?? 0) + 0.1 * (o.confidence ?? 0.5);
    const fg = fgByBar.get(barOf(o.t));
    if (fg && o.source) score += fg[o.source] ?? 0;
    if (o.held) score += 0.12;
    if (!relaxed && g === 1 && pos === 0) score += 0.15;
    if (!relaxed && g === 1 && (pos === 1 || pos === 3) && o.kind === 'snare') score += 0.1;
    if (o.sustain >= P.holdMinS && o.kind === 'melodic') score += 0.1;
    const bar = barOf(o.t);
    if (!byBar.has(bar)) byBar.set(bar, []);
    byBar.get(bar)!.push({ o, score, allowed: true });
  }

  // ---------------- escolha compasso a compasso (fração dos eventos reais do compasso, conforme a fase)
  const chosen: Onset[] = [];
  const times: number[] = [];
  const insertSorted = (t: number) => {
    let i = times.length;
    while (i > 0 && times[i - 1] > t) i--;
    times.splice(i, 0, t);
  };
  const gapOk = (t: number, gap: number) => {
    let lo = 0, hi = times.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (times[m] < t) lo = m + 1;
      else hi = m;
    }
    return (lo >= times.length || times[lo] - t >= gap - 1e-6) && (lo === 0 || t - times[lo - 1] >= gap - 1e-6);
  };
  const blocked: [number, number][] = [];
  // vogal esticada ("aaaaaa"): entra sempre, como nota longa do começo ao fim da vogal (o jogador segue a voz
  // esticada); durante ela o outro polegar fica sozinho, então as outras teclas ficam espaçadas para um dedo
  const vowelSpans: [number, number][] = [];
  for (const o of a.onsets) {
    if (!o.longVowel || !o.held || o.end === undefined || o.end - o.t < P.holdMinS) continue;
    // a nota de fase manda no instante dela: vogal que começa colada nela ou que a atravessa fica de fora
    if (o.t < start || o.t > end - 0.4 || stageTimes.some((s) => o.end! > s - clear && o.t < s + 0.18)) continue;
    if (vowelSpans.some(([x, y]) => o.t < y + 0.1 && o.end! > x - 0.1)) continue;
    vowelSpans.push([o.t, o.end]);
    chosen.push(o);
    insertSorted(o.t);
    if (d === 'normal') blocked.push([o.t, o.end + 0.35]);
  }
  // perfil 'bumbo': cada bumbo forte vira tecla (no Normal só os da batida), antes de qualquer outra escolha
  if (PERFIL.modo === 'bumbo' || PERFIL.modo === 'voz') {
    for (const o of a.onsets) {
      const want = PERFIL.modo === 'bumbo' ? o.kind === 'kick' && o.strength >= 0.2 : o.kind === 'vocal' && (o.confidence ?? 0) >= 0.6 && o.strength >= 0.3;
      if (!want || o.t < start || o.t > end - 0.4) continue;
      if (d === 'normal' && (o.grid ?? 0) !== 1) continue;
      if (stageTimes.some((s) => o.t > s - clear && o.t < s + 0.18)) continue;
      const lvl0 = P.levels[Math.min(P.levels.length - 1, stageOf(o.t))];
      if (!gapOk(o.t, lvl0.minGap) || blocked.some(([x, y]) => o.t > x && o.t < y)) continue;
      chosen.push(o);
      insertSorted(o.t);
    }
  }
  // perfil 'groove': o padrão rítmico da música (onde o bumbo cai em cada compasso, achado sobrepondo todos os
  // compassos) vira a base das teclas, sempre na grade exata das batidas. Ex.: seresta "tun tun TÁ".
  const grooveAccent = new Set<Onset>();
  // padrão do bumbo: soma da força dos bumbos em cada uma das 16 posições do compasso (todos os compassos
  // sobrepostos). Música com groove claro (o bumbo cai quase sempre nas mesmas posições) usa esse padrão
  // como base das teclas; sem padrão claro (bumbo duplo, sem bateria) fica o jeito antigo.
  const prof = new Float64Array(16);
  for (const o of a.onsets) {
    // só o bumbo (o baixo, que também é grave, toca em todo lugar e esconderia o padrão)
    if (o.kind !== 'kick' || beats.length <= 16) continue;
    const q = Math.round(beatIdx(o.t) * 4);
    prof[((q % 16) + 16) % 16] += o.strength;
  }
  const profMax = Math.max(...prof);
  const profSum = prof.reduce((x, y) => x + y, 0);
  const grooveAt = [...prof.keys()].filter((q) => prof[q] >= profMax * 0.6);
  const grooveMass = grooveAt.reduce((x, q) => x + prof[q], 0) / Math.max(1e-9, profSum);
  const kickCount = a.onsets.filter((o) => o.kind === 'kick').length;
  const grooveClear = beats.length > 16 && kickCount >= 24 && grooveAt.length <= 6 && grooveMass >= GROOVE.massa;
  // densidade de ataques fortes de instrumento (não voz) por segundo tocado: música cheia (riff, sintetizador)
  const instRate = a.onsets.filter((o) => o.kind !== 'vocal' && o.strength >= 0.5 && o.t >= start && o.t <= end).length / Math.max(1, end - start);
  // padrão seresta (versão F, escolhida pelo jogador): groove claro e música pouco cheia (a voz e o bumbo conduzem)
  const vozCount = a.onsets.filter((o) => o.kind === 'vocal').length;
  const useGroove = PERFIL.modo === 'groove' || (PERFIL.modo === 'padrao' && grooveClear && instRate <= GROOVE.instMax && vozCount >= 30);
  // por dificuldade (padrão escolhido pelo jogador: versão F da seresta): Normal só o ritmo, Difícil ritmo +
  // voz espaçada, Extremo ritmo + voz + acento do compasso em dupla
  const gVoz = PERFIL.modo === 'groove' ? PERFIL.extra === 'voz' : d !== 'normal';
  const gGap = PERFIL.modo === 'groove' ? (PERFIL.vozGap ?? 0.33) : d === 'extreme' ? 0.22 : 0.33;
  const gDupla = PERFIL.modo === 'groove' ? !!PERFIL.dupla : d === 'extreme';
  if ((globalThis as { __GROOVE_DEBUG__?: boolean }).__GROOVE_DEBUG__ && d === 'extreme') console.error('GROOVE', songId, JSON.stringify({ clear: grooveClear, mass: +grooveMass.toFixed(2), at: grooveAt, kicks: kickCount, inst: +instRate.toFixed(2) }));
  if (useGroove && beats.length > 16) {
    const pos = grooveAt;
    const top = [...prof.keys()].reduce((x, y) => (prof[y] > prof[x] ? y : x), 0);
    const tOf = (bi: number) => {
      const i = Math.floor(bi);
      if (i < 0 || i + 1 >= beats.length) return -1;
      return beats[i] + (beats[i + 1] - beats[i]) * (bi - i);
    };
    const drumT = a.onsets.filter((o) => o.kind === 'kick' || o.kind === 'snare' || o.band === 'low').map((o) => o.t).sort((x, y) => x - y);
    const near = (t: number, w: number) => {
      let lo = 0, hi = drumT.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (drumT[m] < t - w) lo = m + 1;
        else hi = m;
      }
      return lo < drumT.length && drumT[lo] <= t + w;
    };
    for (let b16 = 0; b16 < beats.length * 4; b16++) {
      if (!pos.includes(b16 % 16)) continue;
      const t = tOf(b16 / 4);
      if (t < start || t > end - 0.4) continue;
      if (!near(t, 0.09)) continue; // a bateria está tocando ali (intro e paradas ficam sem)
      if (stageTimes.some((x) => t > x - clear && t < x + 0.18)) continue;
      if (!gapOk(t, P.levels[0].minGap) || blocked.some(([x, y]) => t > x && t < y)) continue;
      const o: Onset = { t, strength: 0.9, band: 'low', bands: 1, centroid: 0.05, sustain: 0, kind: 'kick', confidence: 0.95, grid: 1 };
      if (b16 % 16 === top) grooveAccent.add(o);
      chosen.push(o);
      insertSorted(t);
    }
  }
  let carry = 0;
  const bars = [...byBar.keys()].sort((p, q) => p - q);
  for (const bar of bars) {
    const list = byBar.get(bar)!.sort((p, q) => q.score - p.score);
    const t0 = Math.max(start, barStart(bar));
    const t1 = Math.min(end, barStart(bar + 1));
    const span = Math.max(0.2, t1 - t0);
    const lvl = P.levels[Math.min(P.levels.length - 1, stageOf((t0 + t1) / 2))];
    // eventos musicais reais do compasso: ataques claros na grade da fase (ou sílabas da voz quando ela
    // conduz), contados uma vez por instante (70 ms)
    const evTimes = list
      .filter((c) => c.allowed && c.o.strength >= (d === 'extreme' ? EXTREMO.piso : 0.15))
      .map((c) => c.o.t)
      .sort((x, y) => x - y)
      .filter((t, k, arr) => k === 0 || t - arr[k - 1] >= 0.07);
    const cap = lvl.density * span;
    const quota = Math.min(cap, lvl.share * DENSIDADE.escala * evTimes.length) + carry;
    const want = Math.floor(quota);
    let got = 0;
    for (const c of list) {
      // groove: além da base rítmica, só a voz (sílabas fortes) entra, se pedido
      if (useGroove) {
        const vozOk = gVoz && c.o.kind === 'vocal' && c.o.strength >= 0.45 && (c.o.confidence ?? 0) >= 0.6;
        // Extremo: ataques fortes dos instrumentos também entram, mas só na batida ou na colcheia (nada de
        // semicolcheia solta: com o groove de base, isso deixava a partida "acelerada")
        const instOk = d === 'extreme' && c.o.kind !== 'vocal' && c.o.strength >= GROOVE.inst && (c.o.grid === 1 || c.o.grid === 2);
        if (!vozOk && !instOk) continue;
        if (!gapOk(c.o.t, vozOk ? gGap : Math.max(gGap, 0.2))) continue;
      }
      if (got >= want) break;
      const quiet = energyAt(c.o.t) / eRef < 0.35;
      const gap = lvl.minGap * (quiet ? 1.5 : 1);
      if (blocked.some(([x, y]) => c.o.t > x && c.o.t < y)) continue;
      const inVowel = vowelSpans.some(([x, y]) => c.o.t > x - 0.25 && c.o.t < y + 0.1);
      if (!gapOk(c.o.t, inVowel ? Math.max(gap, THUMB_RULES.sameThumbGap + 0.03) : gap)) continue;
      if (d === 'normal' && c.o.sustain >= P.holdMinS + 0.05) {
        if (times.some((t) => t > c.o.t && t < c.o.t + c.o.sustain + 0.35)) continue;
        blocked.push([c.o.t, c.o.t + c.o.sustain + 0.35]);
      }
      chosen.push(c.o);
      insertSorted(c.o.t);
      got++;
    }
    carry = Math.min(1.5, Math.max(0, quota - got));
  }
  chosen.sort((p, q) => p.t - q.t);

  // ---------------- altura de cada som (para as pistas seguirem a melodia)
  const mel = chosen.filter((o) => o.kind === 'melodic' || o.kind === 'other').map((o) => Math.log2(Math.max(40, o.freq ?? 40 + o.centroid * 8000)));
  mel.sort((p, q) => p - q);
  const mLo = mel.length ? mel[Math.floor(mel.length * 0.1)] : 7;
  const mHi = mel.length ? mel[Math.floor(mel.length * 0.9)] : 11;
  const pitchOf = (o: Onset): number => {
    switch (o.kind) {
      case 'kick': return 0.1;
      case 'bass': return 0.2;
      case 'snare': return 0.55;
      case 'hihat': return 0.85;
      case 'cymbal': return 0.95;
      default: {
        const v = Math.log2(Math.max(40, o.freq ?? 40 + o.centroid * 8000));
        return 0.2 + 0.7 * Math.min(1, Math.max(0, (v - mLo) / Math.max(0.3, mHi - mLo)));
      }
    }
  };

  // ---------------- tipos, pistas e polegares
  const R = THUMB_RULES;
  type Thumb = { busy: number; kind: RawNote['k'] | null; hold: { t: number; end: number; x0: number; x1: number; m0: number; m1: number } | null };
  const thumbs: [Thumb, Thumb] = [{ busy: -9, kind: null, hold: null }, { busy: -9, kind: null, hold: null }];
  const holdX = (h: NonNullable<Thumb['hold']>, t: number) => (t <= h.m0 ? h.x0 : t >= h.m1 ? h.x1 : h.x0 + ((h.x1 - h.x0) * (t - h.m0)) / (h.m1 - h.m0));
  const laneFree = [-9, -9, -9];
  const thumbCan = (th: 0 | 1, lane: number, t: number, until: number): boolean => {
    const me = thumbs[th];
    if (me.hold && me.hold.end + R.afterHoldGap > t) return false;
    const gap = me.kind === 'swipe' ? R.afterSwipeGap : me.kind === 'hold' ? R.afterHoldGap : R.sameThumbGap;
    if (t - me.busy < gap + 0.01) return false;
    const other = thumbs[1 - th];
    if (other.hold && other.hold.end > t - 0.02) {
      for (let tt = t; tt <= Math.min(until, other.hold.end) + 1e-6; tt += 0.05) {
        const ox = holdX(other.hold, tt);
        if (th === 0 ? lane > ox - 0.6 : lane < ox + 0.6) return false;
      }
    }
    return true;
  };
  const pickThumb = (lane: number, t: number, until: number): 0 | 1 | null => {
    const opts: (0 | 1)[] = lane === 0 ? [0] : lane === 2 ? [1] : thumbs[0].busy <= thumbs[1].busy ? [0, 1] : [1, 0];
    for (const th of opts) if (thumbCan(th, lane, t, until)) return th;
    return null;
  };

  const notes: RawNote[] = [];
  const vowelNotes = new Set<RawNote>();
  let lastLane = 1;
  let lastPitch = 0.5;
  let lastT = -9;
  let alt = 0;
  for (let i = 0; i < chosen.length; i++) {
    const o = chosen[i];
    const t = o.t;
    const next = chosen[i + 1]?.t ?? end;
    const pitch = pitchOf(o);
    const lvl = P.levels[Math.min(P.levels.length - 1, stageOf(t))];
    // pista desejada pelo contorno da melodia
    let want = 1;
    if (lastT > 0) {
      const dp = pitch - lastPitch;
      const step = Math.abs(dp) > 0.3 ? 2 : Math.abs(dp) > 0.06 ? 1 : 0;
      const dir = Math.sign(dp);
      want = lastLane + dir * step;
      if (want > 2) want = Math.max(0, lastLane - 1);
      if (want < 0) want = Math.min(2, lastLane + 1);
      if (step === 0 && t - laneFree[lastLane] < P.laneGap) {
        // mesmo som repetido rápido: alterna com a vizinha (padrão vai-e-volta)
        alt++;
        want = lastLane === 1 ? (alt % 2 ? 0 : 2) : 1;
      }
    }
    // nota longa? (som sustentado: voz, sintetizador, nota esticada)
    let holdLen = 0;
    // som sustentado medido (motor de faixas): a nota longa vai até o fim real do som
    const measured = o.held && o.end !== undefined;
    if (o.sustain >= P.holdMinS && o.kind !== 'hihat' && o.kind !== 'cymbal' && (measured || hash01(t, 1) < P.holdRate)) {
      holdLen = Math.min(measured ? o.end! - t : o.sustain - 0.05, measured ? 4 : 3);
      if (d === 'normal') holdLen = Math.min(holdLen, next - t - 0.35);
      else if (!o.longVowel) {
        // termina antes de um trecho que precise dos dois polegares seguidos
        for (let j = i + 1; j < chosen.length - 1 && chosen[j].t < t + holdLen; j++) {
          if (chosen[j + 1].t - chosen[j].t < R.sameThumbGap + 0.02) {
            holdLen = Math.min(holdLen, chosen[j].t - t - 0.12);
            break;
          }
        }
      }
      // nunca atravessa uma troca de fase
      const nextStage = stageTimes.find((s) => s > t);
      if (nextStage !== undefined) holdLen = Math.min(holdLen, nextStage - t - 0.5);
      if (holdLen < P.holdMinS) holdLen = 0;
    }
    const until = t + holdLen;
    const order = [0, 1, 2].sort((x, y) => Math.abs(x - want) - Math.abs(y - want) || Math.abs(x - 1) - Math.abs(y - 1));
    let lane = -1;
    let thumb: 0 | 1 | null = null;
    for (const L of order) {
      if (t - laneFree[L] < P.laneGap - 1e-6) continue;
      const th = pickThumb(L, t, until);
      if (th !== null) {
        lane = L;
        thumb = th;
        break;
      }
    }
    if (lane < 0 || thumb === null) continue;
    const b = round6(snapBeat(t));
    const n: RawNote = { b, l: lane as 0 | 1 | 2, k: 'tap' };
    let x1 = lane;
    /** Fração da nota longa em que a curva começa e termina; `zig`: pista do zigue-zague (vai e volta). */
    let curve: [number, number] = [0.3, 0.7];
    let zig = -1;
    if (holdLen > 0) {
      n.k = 'hold';
      if (o.longVowel) vowelNotes.add(n);
      n.e = round6(snapBeat(t + holdLen));
      // a voz deslizou durante a nota segurada (sobe/desce 1,5 semitom ou mais): a nota longa faz a curva para
      // a pista do lado para onde a melodia foi, como o dedo acompanhando a voz
      const glide = o.pitch !== undefined && o.pitchEnd !== undefined ? o.pitchEnd - o.pitch : 0;
      const glideTarget = Math.max(0, Math.min(2, lane + Math.sign(glide)));
      const sideOk = (x: number) => (thumb === 0 ? x <= 1 : x >= 1);
      // segurar e ARRASTAR para outra casa (curva). Extremo: a partir de 0,55 s; Difícil: 0,7 s.
      const curveMin = d === 'extreme' ? 0.55 : 0.7;
      const glideMin = d === 'extreme' ? 1.0 : 1.5;
      if (d !== 'normal' && measured && Math.abs(glide) >= glideMin && holdLen >= curveMin && glideTarget !== lane && sideOk(glideTarget)) {
        // a voz subiu/desceu segurando a vogal: a nota longa desliza junto, para o lado da melodia
        const m0 = b + (n.e - b) * 0.35, m1 = b + (n.e - b) * 0.75;
        n.p = [[round6(m0), lane], [round6(m1), glideTarget]];
        x1 = glideTarget;
        curve = [0.35, 0.75];
      } else if (d !== 'normal' && holdLen >= curveMin && hash01(t, 2) < P.curveRate) {
        // curva para a pista vizinha, sem cruzar o lado do outro polegar
        const target = lane === 1 ? (thumb === 0 ? 0 : 2) : 1;
        if (d === 'extreme' && holdLen >= 1.4 && hash01(t, 11) < 0.45) {
          // nota bem longa no Extremo: vai e volta (zigue-zague), no ritmo da batida
          const f = (k: number) => round6(b + (n.e! - b) * k);
          n.p = [[f(0.2), lane], [f(0.4), target], [f(0.6), target], [f(0.8), lane]];
          zig = target;
          curve = [0.2, 0.4];
        } else {
          const m0 = b + (n.e - b) * 0.3, m1 = b + (n.e - b) * 0.7;
          n.p = [[round6(m0), lane], [round6(m1), target]];
          x1 = target;
          curve = [0.3, 0.7];
        }
      }
      if (next - (t + holdLen) >= 0.3 && hash01(t, 3) < P.endFlickRate) n.d = d === 'normal' ? 'up' : x1 === 0 ? 'right' : x1 === 2 ? 'left' : 'up';
    } else {
      // arrastar nos acentos: prato, início de frase (compasso 1 de 4), ataques muito fortes, fim de frase
      const pos = beatInBar(t);
      const phraseStart = o.grid === 1 && pos === 0 && ((barOf(t) % 4) + 4) % 4 === 0;
      const phraseEnd = next - t > 0.7;
      const accent = o.kind === 'cymbal' || phraseStart || o.strength > 0.82 || phraseEnd || grooveAccent.has(o);
      if (hash01(t, 4) < lvl.swipe * (accent ? 2.5 : 0.6)) {
        n.k = 'swipe';
        const nxt = chosen[i + 1];
        const rising = nxt ? pitchOf(nxt) >= pitch : pitch >= lastPitch;
        let dir: SwipeDir = rising ? 'up' : 'down';
        if (d === 'extreme' && lane !== lastLane) {
          // referência: setas quase sempre retas (→ ← ↑); diagonal de vez em quando, na troca de pista
          dir = hash01(t, 10) < 0.3
            ? (((rising ? 'up' : 'down') + (lane > lastLane ? 'Right' : 'Left')) as SwipeDir)
            : lane > lastLane ? 'right' : 'left';
        }
        else if (d === 'hard' && lane !== lastLane && hash01(t, 5) < 0.4) dir = lane > lastLane ? 'right' : 'left';
        n.d = P.dirs.includes(dir) ? dir : 'up';
      }
    }
    notes.push(n);
    const th = thumbs[thumb];
    th.busy = holdLen > 0 ? t + holdLen : t;
    th.kind = n.k;
    // zigue-zague: para o outro polegar, a nota longa ocupa a pista do meio do caminho até o fim (conservador)
    th.hold = holdLen > 0
      ? { t, end: t + holdLen, x0: lane, x1: zig >= 0 ? zig : x1, m0: t + holdLen * curve[0], m1: t + holdLen * curve[1] }
      : null;
    for (const L of new Set([lane, x1, ...(zig >= 0 ? [zig] : [])])) laneFree[L] = Math.max(laneFree[L], t + holdLen + (holdLen > 0 ? 0.12 : 0));
    // tecla dupla (um polegar em cada lado) nos acentos fortes
    // (referência medida: 25–51% das notas em duplas nas músicas pesadas, quase sempre em pistas vizinhas e, nos
    // refrões, duas setas na mesma direção)
    const heavy = o.grid === 1 || o.kind === 'cymbal' || o.kind === 'kick' || o.kind === 'snare' || (o.bands & 5) === 5;
    // quantas duplas: o estilo decide o tanto (referências: metal e pop denso ~45–50% das notas em dupla,
    // eletrônica ~25%, piano/hip-hop/voz 3–15%) e a energia decide onde (refrão forte, não a introdução)
    const loud = Math.min(1.3, Math.max(0.3, (energyAt(t) / eRef - 0.55) / 0.4));
    const pairP = lvl.double * 2.5 * (PAR_ESTILO[a.style ?? ''] ?? 1) * loud;
    const forcePair = gDupla && grooveAccent.has(o);
    if ((lvl.double > 0 || forcePair) && n.k !== 'hold' && o.strength > 0.5 && (heavy || forcePair) && (forcePair || hash01(t, 6) < pairP)) {
      const other = (1 - thumb) as 0 | 1;
      const near = hash01(t, 7) < 0.7;
      const lanes2 = lane === 1 ? [other === 0 ? 0 : 2] : lane === 0 ? (near ? [1, 2] : [2, 1]) : near ? [1, 0] : [0, 1];
      for (const L2 of lanes2) {
        if (L2 === lane || t - laneFree[L2] < P.laneGap) continue;
        if (other === 0 ? L2 > lane : L2 < lane) continue;
        if (!thumbCan(other, L2, t, t)) continue;
        // refrão (fase 3 em diante) no Difícil/Extremo: a dupla vira duas setas na mesma direção, como na referência
        // (→→ nas pistas da esquerda, ←← nas da direita, ↑↑ abertas) — o par "balança" de um lado para o outro
        if (d !== 'normal' && stageOf(t) >= 2 && n.k === 'tap' && hash01(t, 8) < 0.6) {
          const lo = Math.min(lane, L2), hi = Math.max(lane, L2);
          n.k = 'swipe';
          n.d = hi - lo === 2 || hash01(t, 9) < 0.25 ? 'up' : lo === 0 ? 'right' : 'left';
        }
        notes.push({ b, l: L2 as 0 | 1 | 2, k: n.k, d: n.k === 'swipe' ? n.d : undefined });
        thumbs[other].busy = t;
        thumbs[other].kind = n.k;
        thumbs[other].hold = null;
        laneFree[L2] = t;
        break;
      }
    }
    lastLane = x1;
    lastPitch = pitch;
    lastT = t;
  }
  const stageLanes = [1, 0, 2, 1, 1] as const;
  stageTimes.forEach((t, i) => notes.push({ b: round6(snapBeat(t)), l: stageLanes[i % 5], k: 'stage' }));
  const raw: RawChart = {
    format: 1,
    song: songId,
    difficulty: d,
    version: `${GENERATOR_VERSION}+a${a.version ?? ANALYZER_VERSION}`,
    timing: {
      bpm: Math.round(tempo.bpm * 1e6) / 1e6,
      offset: round7(tempo.offset),
      beatsPerBar: 4,
      ...(tempo.changes.length ? { changes: tempo.changes.map((c) => ({ beat: c.beat, bpm: Math.round(c.bpm * 1e6) / 1e6 })) } : {}),
    },
    duration: round6(a.duration),
    refSound: round6(a.firstSound),
    notes: repair(notes.sort((p, q) => p.b - q.b || p.l - q.l), 60 / a.bpm, P.laneGap, vowelNotes),
  };
  // garantia final: sem erros de jogabilidade
  for (let round = 0; round < 3; round++) {
    {
      const sorted = [...raw.notes].sort((p, q) => p.b - q.b || p.l - q.l);
      const chart = parseChart({ ...raw, notes: sorted });
      const keep = new Set<number>();
      sorted.forEach((n, i) => { if (vowelNotes.has(n)) keep.add(chart.notes[i].index); });
      const drop = thumbRepair(chart, undefined, keep);
      raw.notes = sorted.filter((_, i) => !drop.has(chart.notes[i].index));
    }
    for (let pass = 0; pass < 6; pass++) {
      const chart = parseChart(raw);
      const bad = new Set(validateChart(chart).filter((x) => x.level === 'error').map((x) => x.noteId));
      if (!bad.size) break;
      const sorted = [...raw.notes].sort((p, q) => p.b - q.b || p.l - q.l);
      raw.notes = sorted.filter((n, i) => !bad.has(chart.notes[i]?.id) || n.k === 'stage');
    }
  }
  return raw;
}

/**
 * Quatro trocas de fase nos pontos em que a música mais muda de energia (início de compasso), bem
 * espaçadas, e a nota final no fim da partida.
 */
function chooseStages(a: Analysis, start: number, end: number, barStart: (k: number) => number, barOf: (t: number) => number): number[] {
  const span = end - start;
  const minSep = span / 6.5;
  // margem antes da primeira e depois da última troca (menor em músicas curtas)
  const edge = Math.min(8, span * 0.12);
  const win = Math.min(8, span * 0.1);
  const mean = (t0: number, t1: number) => {
    let s = 0, n = 0;
    for (let k = Math.floor(Math.max(0, t0)); k < Math.ceil(t1); k++) if (a.energy[k] !== undefined) { s += a.energy[k]; n++; }
    return n ? s / n : 0;
  };
  const cands: { t: number; sc: number }[] = [];
  const k0 = barOf(start + edge), k1 = barOf(end - edge);
  for (let k = k0; k <= k1; k++) {
    const t = barStart(k);
    if (t < start + edge || t > end - edge) continue;
    const jump = Math.abs(mean(t, t + win) - mean(t - win, t));
    // seções da análise (blocos de 4 compassos) ganham preferência
    const sect = a.sectionTimes.some((s) => Math.abs(s - t) < 0.3) ? 0.05 : 0;
    cands.push({ t, sc: jump + sect });
  }
  const chosen: number[] = [];
  for (const c of [...cands].sort((p, q) => q.sc - p.sc)) {
    if (chosen.length >= 4) break;
    if (chosen.every((x) => Math.abs(x - c.t) >= minSep)) chosen.push(c.t);
  }
  // completa com pontos espaçados por igual (em início de compasso)
  for (let i = 1; chosen.length < 4 && i <= 4; i++) {
    const target = start + (span * i) / 5;
    const best = cands.length ? cands.reduce((p, q) => (Math.abs(q.t - target) < Math.abs(p.t - target) ? q : p)).t : target;
    if (chosen.every((x) => Math.abs(x - best) >= minSep * 0.6)) chosen.push(best);
  }
  return [...chosen.sort((p, q) => p - q), end - 0.3];
}

/** Fim da partida: a música inteira se for curta; senão um ponto calmo entre 80 e 100 s. */
export function chooseEnd(a: Analysis): number {
  const full = a.duration - 1.2;
  // a música inteira, como nos vídeos de referência (Du Hast 2 min, Rush E 2,5 min); só as muito longas
  // (mais de 4 min) terminam num ponto calmo perto de 3:30
  if (a.duration <= 240) return full;
  return chooseCalmEnd(a, 195, 225);
}

function chooseCalmEnd(a: Analysis, lo: number, hiMax: number): number {
  const full = a.duration - 1.2;
  if (a.duration <= lo + 10) return full;
  const hi = Math.min(hiMax, a.duration - 9);
  const strong = a.onsets.filter((o) => o.strength > 0.3).map((o) => o.t);
  const density = (t: number) => strong.filter((x) => x > t - 3 && x < t + 3).length / 6;
  const energy = (t: number) => {
    let s = 0, n = 0;
    for (let k = Math.floor(t - 3); k <= Math.ceil(t + 5); k++) if (a.energy[k] !== undefined) { s += a.energy[k]; n++; }
    return n ? s / n : 1;
  };
  const beats = a.beats?.length ? a.beats : [];
  const cands = beats.filter((t, i) => i % 4 === 0 && t >= lo && t <= hi);
  if (!cands.length) for (let t = lo; t <= hi; t += 2) cands.push(t);
  const maxD = Math.max(1, ...cands.map(density));
  let best = cands[0], bestSc = Infinity;
  for (const t of cands) {
    const sc = energy(t) + density(t) / maxD + (Math.abs(t - (lo + hi) / 2) / 40) * 0.3;
    if (sc < bestSc) { bestSc = sc; best = t; }
  }
  return best;
}

function lowerBound(arr: number[], v: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/**
 * Para treinar o motor de decisão: características de todos os ataques no trecho tocado da dificuldade,
 * com a fase de cada um (mesmo cálculo do gerador).
 */
export function candidateFeatures(a: Analysis): { t: number; f: number[] }[] {
  const beats = a.beats?.length ? a.beats : [];
  const beatIdx = (t: number): number => {
    if (beats.length < 2) return (t - a.offset) / (60 / a.bpm);
    let lo = 0, hi = beats.length - 1;
    if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]);
    if (t >= beats[hi]) return hi + (t - beats[hi]) / (beats[hi] - beats[hi - 1]);
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (beats[m] <= t) lo = m;
      else hi = m;
    }
    return lo + (t - beats[lo]) / (beats[lo + 1] - beats[lo]);
  };
  const phaseW = [0, 0, 0, 0];
  for (const o of a.onsets) if (o.grid === 1 && (o.kind === 'kick' || o.kind === 'bass')) phaseW[((Math.round(beatIdx(o.t)) % 4) + 4) % 4] += o.strength;
  const phase = phaseW.indexOf(Math.max(...phaseW));
  const barOf = (t: number) => Math.floor((beatIdx(t) - phase + 0.02) / 4);
  const groups = new Map<number, Onset[]>();
  for (const o of a.onsets) {
    const k = barOf(o.t);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(o);
  }
  const sh = new Map([...groups].map(([k, l]) => [k, shares(l)]));
  const energyAt = (t: number) => a.energy[Math.min(a.energy.length - 1, Math.max(0, Math.floor(t)))] ?? 0.5;
  const sorted = [...a.energy].sort((x, y) => x - y);
  const eRef = sorted[Math.floor(sorted.length * 0.85)] || 1;
  const allT = a.onsets.map((o) => o.t);
  return a.onsets.map((o) => {
    let n = 0;
    for (let i = lowerBound(allT, o.t - 0.04); i < allT.length && allT[i] <= o.t + 0.04; i++) n++;
    const e = (energyAt(o.t - 1) + energyAt(o.t) + energyAt(o.t + 1)) / 3 / eRef;
    return {
      t: o.t,
      f: features(o, { pos: ((Math.round(beatIdx(o.t)) - phase) % 4 + 4) % 4, share: sh.get(barOf(o.t)) ?? {}, energy: Math.min(1.2, Math.max(0.45, e)), together: n - 1 }),
    };
  });
}

function occupied(n: RawNote): number[] {
  return [n.l, ...(n.p?.map((q) => Math.round(q[1])) ?? [])];
}

function repair(notes: RawNote[], spb: number, laneGapS: number, keep: Set<RawNote> = new Set()): RawNote[] {
  const out: RawNote[] = [];
  // na mesma pista, uma tecla nunca encosta na outra (vídeos de referência): sem teclas empilhadas
  const gap = laneGapS / spb;
  // notas de fase primeiro: nunca saem
  // depois delas, as notas longas das vogais esticadas (a voz conduz; o que bater nelas sai)
  const ordered = [...notes.filter((n) => n.k === 'stage'), ...notes.filter((n) => keep.has(n)), ...notes.filter((n) => n.k !== 'stage' && !keep.has(n))];
  for (const n of ordered) {
    const ne = n.e ?? n.b;
    let ok = n.k === 'stage' || out.every((x) => {
      const xe = x.e ?? x.b;
      if (!occupied(x).some((l) => occupied(n).includes(l))) return true;
      return n.b >= xe + gap - 1e-9 || x.b >= ne + gap - 1e-9;
    });
    if (ok) {
      const sim = out.filter((x) => Math.abs(x.b - n.b) < 1e-6).length;
      const holding = out.filter((x) => x.k === 'hold' && x.b < n.b - 1e-6 && (x.e ?? 0) > n.b + 1e-6).length;
      if (sim + holding + 1 > 2) ok = n.k === 'stage';
    }
    if (ok) out.push(n);
  }
  return out.sort((p, q) => p.b - q.b || p.l - q.l);
}

// batidas com 6 casas: 1 µs a 60 BPM; nada de arredondar o instante do ataque
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
const round7 = (v: number) => Math.round(v * 1e7) / 1e7;
