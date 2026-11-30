// Análise de música enviada pelo jogador (roda num Web Worker; TS puro, testável em Node).
// Ataques por fluxo espectral em 3 faixas (graves, médios, agudos), duração dos sons sustentados,
// BPM por autocorrelação, fase da grade, seções por energia.

import { fixOctave, fixPhase, tempoFromBeats, trackBeats } from './beats';
import type { TempoMap } from '../game/engine/types';

/** Versão do algoritmo. Mudou o resultado? Suba a versão (charts salvos guardam a versão que os gerou). */
export const ANALYZER_VERSION = '2.1.0';

export type Band = 'low' | 'mid' | 'high';

/** Tipo estimado do evento musical. */
export type EventKind = 'kick' | 'snare' | 'hihat' | 'cymbal' | 'bass' | 'melodic' | 'vocal' | 'other';

/** De qual faixa o evento veio (motor com separação de faixas); 'mix' = análise da mistura inteira. */
export type EventSource = 'mix' | 'drums' | 'bass' | 'vocals' | 'other';

export interface Onset {
  t: number;          // segundos (instante do ataque)
  strength: number;   // 0..1
  band: Band;         // faixa dominante
  bands: number;      // bitmask das faixas presentes (1 grave, 2 médio, 4 agudo)
  centroid: number;   // brilho 0..1 (aproxima a altura)
  sustain: number;    // quanto o som fica soando depois do ataque (s)
  /** Posição em amostras no arquivo original. */
  sample?: number;
  /** Frequência predominante aproximada (Hz). */
  freq?: number;
  /** Subida de energia no ataque (razão depois/antes). */
  rise?: number;
  /** Tipo estimado (bumbo, caixa, chimbal, prato, baixo, melódico). */
  kind?: EventKind;
  /** Confiança da detecção 0..1. */
  confidence?: number;
  /** Relação com a grade: posição em batidas, subdivisão mais próxima e distância (ms). */
  beat?: number;
  grid?: 1 | 2 | 3 | 4 | 8 | 0;
  gridErrMs?: number;
  /** Faixa de origem (motor com separação). */
  source?: EventSource;
  /** Fim real do som (s), quando medido (voz e instrumentos sustentados). */
  end?: number;
  /** Altura (MIDI) medida por pYIN, quando há. */
  pitch?: number;
  /** Altura no fim do som sustentado (MIDI): a voz deslizou para cima/baixo durante a nota. */
  pitchEnd?: number;
  /** Som sustentado de verdade (vogal segurada, nota longa estável): vira nota longa até `end`. */
  held?: boolean;
  /** Vogal esticada da voz ("aaaaaa"): sempre vira UMA nota longa do começo ao fim. */
  longVowel?: boolean;
  /** Parte de uma virada de bateria / sequência rápida de sílabas / riff ou arpejo. */
  fill?: boolean;
  fast?: boolean;
  seq?: 'riff' | 'arpejo';
}

export interface Analysis {
  version: string;
  bpm: number;
  offset: number;        // segundo da batida 0
  /** Batidas detectadas (s) e mapa de tempo com as mudanças de andamento. */
  beats: number[];
  tempo: TempoMap;
  duration: number;
  firstSound: number;
  steady: boolean;       // tempo constante (grade confiável)
  gridFit: number;       // fração de ataques fortes perto da grade
  onsets: Onset[];
  sectionTimes: number[]; // inícios de seção (s)
  energy: Float32Array;   // energia por segundo (0..1)
  /** Estilo ouvido pelo modelo no servidor (motor de faixas), ex.: 'metal', 'pop'. Ausente no aparelho. */
  style?: string;
}

export interface Progress {
  stage: string;
  p: number;
  onsets?: Onset[];
}

const WIN = 1024;
const HOP = 128;
/**
 * Correção por faixa, medida contra as faixas originais com tempos exatos de cada som (o pico do fluxo
 * espectral aparece um pouco antes do instante percebido do ataque).
 */
export const ONSET_BIAS: Record<Band, number> = { low: 0.017, mid: 0.0097, high: 0.0154 };

/** Subida mínima de energia (razão depois/antes) para aceitar um ataque, por faixa. */
export const RISE_MIN: Record<Band, number> = { low: 2.2, mid: 1.45, high: 1.35 };

/** Razão entre a energia logo depois do pico e o máximo da energia entre ~60 e ~12 ms antes. */
function energyRise(power: Float32Array, f: number, fd: number): number {
  const a0 = Math.max(0, f - Math.round(0.06 / fd)), a1 = Math.max(0, f - Math.round(0.012 / fd));
  let before = 1e-12;
  for (let k = a0; k <= a1; k++) before = Math.max(before, power[k]);
  let after = 0;
  for (let k = f; k <= Math.min(power.length - 1, f + Math.round(0.03 / fd)); k++) after = Math.max(after, power[k]);
  return Math.min(1000, after / before);
}

let REFINE = true;
const REFINE_BIAS = 0.004;
const REF_AGREE: Record<Band, number> = { low: 0.014, mid: 0.009, high: 0.009 };
const REF_BACK = 0.03, REF_FWD = 0.02, REF_PEN = 0.02;
/** Só para medições comparativas nos testes. */
export function setRefine(on: boolean): void {
  REFINE = on;
}

/**
 * Procura, perto do instante estimado pelo fluxo espectral, o bloco de 1 ms onde a energia da faixa
 * mais sobe (razão sobre os 4 ms anteriores). Retorna null se não houver subida clara (mantém a estimativa).
 */
export function refineAttack(x: Float32Array, sr: number, t: number, band: Band): number | null {
  const B = Math.max(1, Math.round(sr / 1000));
  const i0 = Math.round((t - REF_BACK) * sr), i1 = Math.round((t + REF_FWD) * sr);
  if (i0 < 6 * B || i1 >= x.length) return null;
  const nb = Math.floor((i1 - i0) / B);
  const e = new Float64Array(nb + 6);
  // filtro simples pela faixa: graves = passa-baixa (1 polo ~180 Hz); agudos = diferença (passa-alta)
  const a = Math.exp((-2 * Math.PI * 180) / sr);
  let lp = 0;
  const start = i0 - 6 * B;
  for (let i = start - 200; i < start; i++) lp = (1 - a) * (x[Math.max(0, i)] ?? 0) + a * lp;
  for (let k = 0; k < nb + 6; k++) {
    let acc = 0;
    for (let j = 0; j < B; j++) {
      const i = start + k * B + j;
      const v = x[i];
      lp = (1 - a) * v + a * lp;
      const y = band === 'low' ? lp : band === 'high' ? v - (x[i - 1] ?? 0) : v - lp;
      acc += y * y;
    }
    e[k] = acc + 1e-14;
  }
  // a subida mais forte que leva a energia perto do pico do ataque: subidas pequenas antes dele
  // (pré-eco do MP3, cauda de outro som) perdem para a subida principal
  let peak = 1e-14;
  for (let k = 6; k < nb + 6; k++) peak = Math.max(peak, e[k]);
  let bestK = -1, best = -Infinity;
  const center = 6 + (t - i0 / sr) * 1000;
  for (let k = 6; k < nb + 6; k++) {
    const before = Math.max(e[k - 4], e[k - 3], e[k - 2], e[k - 1]);
    const after = Math.max(e[k], e[k + 1] ?? 0, e[k + 2] ?? 0);
    const r = after / before;
    if (r < 2.5) continue;
    const sc = Math.log(r) + 0.7 * Math.log(after / peak) - REF_PEN * Math.abs(k - center);
    if (sc > best) { best = sc; bestK = k; }
  }
  if (bestK < 0) return null;
  return (start + bestK * B + B / 2) / sr;
}

export function analyze(input: Float32Array, sampleRate: number, onProgress?: (p: Progress) => void): Analysis {
  // resolução interna ~22–24 kHz em qualquer taxa (44,1/48/88,2/96 kHz dão o mesmo resultado)
  const dec = Math.max(1, Math.round(sampleRate / 22050));
  const sr = sampleRate / dec;
  const x = dec === 1 ? input : decimate(input, dec);
  const frames = Math.max(1, Math.floor((x.length - WIN) / HOP) + 1);
  const fd = HOP / sr;
  const half = WIN / 2;
  const binLow = Math.round((150 * WIN) / sr);
  const binMid = Math.round((2000 * WIN) / sr);
  const win = new Float32Array(WIN);
  for (let i = 0; i < WIN; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1));
  const re = new Float32Array(WIN);
  const im = new Float32Array(WIN);
  let prev = new Float32Array(half);
  let mag = new Float32Array(half);
  const fLow = new Float32Array(frames), fMid = new Float32Array(frames), fHigh = new Float32Array(frames);
  const eMid = new Float32Array(frames), eLow = new Float32Array(frames), cent = new Float32Array(frames), rms = new Float32Array(frames);
  // energia linear por faixa (para confirmar que um pico de fluxo é um ataque de verdade)
  const pLow = new Float32Array(frames), pMid = new Float32Array(frames), pHigh = new Float32Array(frames);
  // planura espectral (0 = som afinado, 1 = ruído): separa voz/instrumento de caixa/chimbal
  const flat = new Float32Array(frames);
  const report = Math.max(1, Math.floor(frames / 60));

  for (let f = 0; f < frames; f++) {
    const o = f * HOP;
    let e = 0;
    for (let i = 0; i < WIN; i++) {
      const v = x[o + i];
      re[i] = v * win[i];
      im[i] = 0;
      e += v * v;
    }
    rms[f] = Math.sqrt(e / WIN);
    fft(re, im);
    let l = 0, m = 0, h = 0, num = 0, den = 0, em = 0, el = 0, pl = 0, pm = 0, ph = 0, lg = 0, ar = 0;
    for (let k = 1; k < half; k++) {
      const p2 = re[k] * re[k] + im[k] * im[k];
      lg += Math.log(p2 + 1e-12);
      ar += p2;
      if (k < binLow) pl += p2;
      else if (k < binMid) pm += p2;
      else ph += p2;
      const a = Math.log1p(10 * Math.sqrt(p2));
      mag[k] = a;
      const d = a - prev[k];
      if (k < binLow) el += a;
      else if (k < binMid) em += a;
      if (d > 0) {
        if (k < binLow) l += d;
        else if (k < binMid) m += d;
        else h += d;
      }
      num += k * a;
      den += a;
    }
    const tmp = prev;
    prev = mag;
    mag = tmp;
    fLow[f] = l; fMid[f] = m; fHigh[f] = h;
    pLow[f] = pl; pMid[f] = pm; pHigh[f] = ph;
    flat[f] = ar > 1e-9 ? Math.exp(lg / (half - 1)) / (ar / (half - 1) + 1e-12) : 0;
    eMid[f] = em; eLow[f] = el;
    cent[f] = den > 0 ? num / den / half : 0;
    if (onProgress && f % report === 0) onProgress({ stage: 'Ouvindo bateria, baixo, voz e melodia…', p: 0.05 + 0.55 * (f / frames) });
  }

  const duration = input.length / sampleRate;
  let firstSound = 0;
  for (let i = 0; i < input.length; i++) if (Math.abs(input[i]) > 0.0316) { firstSound = i / sampleRate; break; }

  // envelopes de ataque normalizados por faixa
  const nLow = normalize(subLocalMean(fLow, 24));
  const nMid = normalize(subLocalMean(fMid, 24));
  const nHigh = normalize(subLocalMean(fHigh, 24));
  const total = new Float32Array(frames);
  for (let f = 0; f < frames; f++) total[f] = nLow[f] * 0.4 + nMid[f] * 0.4 + nHigh[f] * 0.2;
  const nTotal = normalize(total);

  // ---------------- ataques por faixa, mesclados
  const raw: Onset[] = [];
  const bandsArr: [Float32Array, Band, Float32Array][] = [[nLow, 'low', pLow], [nMid, 'mid', pMid], [nHigh, 'high', pHigh]];
  const rejected: { t: number; band: Band }[] = [];
  for (const [env, band, power] of bandsArr) {
    for (const f of peaks(env, 0.1)) {
      // Um pico de fluxo só é ataque se a energia da faixa SOBE de fato em relação aos ~50 ms anteriores.
      // Batimento entre graves, vibrato e trêmulo oscilam em torno do mesmo nível e são descartados.
      const rise = energyRise(power, f, fd);
      if (rise < RISE_MIN[band] && env[f] < 0.75) {
        rejected.push({ t: f * fd, band });
        continue;
      }
      const a = env[f - 1], b = env[f], c = env[f + 1];
      const dd = a - 2 * b + c;
      const sub = Math.abs(dd) > 1e-9 ? (0.5 * (a - c)) / dd : 0;
      const t = (f + sub) * fd + (WIN / 2 - HOP) / sr + 0.001 + ONSET_BIAS[band];
      raw.push({ t, strength: b, band, bands: 0, centroid: cent[f], sustain: 0, rise });
    }
  }
  raw.sort((p, q) => p.t - q.t);
  const onsets: Onset[] = [];
  const bit = { low: 1, mid: 2, high: 4 } as const;
  for (const o of raw) {
    const last = onsets[onsets.length - 1];
    if (last && o.t - last.t < 0.03) {
      last.bands |= bit[o.band];
      if (o.strength > last.strength) {
        last.strength = o.strength;
        last.band = o.band;
        last.t = o.t;
        last.centroid = o.centroid;
      }
      last.rise = Math.max(last.rise ?? 0, o.rise ?? 0);
      continue;
    }
    onsets.push({ ...o, bands: bit[o.band] });
  }
  // instante exato do ataque: refina na amostra (blocos de 1 ms no sinal original filtrado pela faixa)
  if (REFINE) for (const o of onsets) {
    const r = refineAttack(input, sampleRate, o.t - ONSET_BIAS[o.band] + REFINE_BIAS, o.band);
    // só aceita quando concorda com a estimativa espectral (o erro dela fica abaixo de ~9 ms);
    // longe disso, a subida achada costuma ser de outro som (pré-eco, cauda, chimbal vizinho)
    if (r !== null && Math.abs(r - o.t) <= REF_AGREE[o.band]) o.t = r;
  }

  // força relativa ao envelope total (equilibra as faixas)
  for (const o of onsets) {
    const f = Math.round((o.t - (WIN / 2 - HOP) / sr) / fd);
    o.strength = Math.min(1, 0.5 * o.strength + 0.5 * (nTotal[clampI(f, frames)] ?? 0) + 0.15 * popcount(o.bands) / 3);
  }
  onProgress?.({ stage: 'Encontrando cada batida…', p: 0.65, onsets: onsets.slice() });

  // ---------------- sustentação: quanto tempo a energia de médios (voz, sintetizadores) continua soando
  for (let i = 0; i < onsets.length; i++) {
    const o = onsets[i];
    const f0 = clampI(Math.round(o.t / fd) + 3, frames);
    const ref = o.band === 'low' ? eLow : eMid;
    const level = ref[f0];
    const base = Math.min(level, localMin(ref, f0, Math.round(1.5 / fd)));
    const thr = base + (level - base) * 0.4;
    let f = f0;
    const maxF = Math.min(frames - 1, f0 + Math.round(4 / fd));
    // termina quando a energia cai ou um novo ataque forte da mesma faixa começa
    const nextT = nextStrong(onsets, i, o.band);
    while (f < maxF && ref[f] >= thr && f * fd < nextT - 0.04) f++;
    o.sustain = Math.max(0, f * fd - o.t);
  }

  // ---------------- BPM
  let bestBpm = 120, bestScore = -Infinity;
  const scores: number[] = [];
  for (let bpm = 60; bpm <= 200; bpm += 0.5) {
    const lag = 60 / bpm / fd;
    let s = 0;
    for (let m = 1; m <= 4; m++) s += autoCorr(nTotal, lag * m) / m;
    s += 0.5 * autoCorr(nTotal, lag / 2);
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.8, 2));
    s *= 0.55 + 0.45 * w;
    scores.push(s);
    if (s > bestScore) { bestScore = s; bestBpm = bpm; }
  }
  for (let bpm = bestBpm - 0.5; bpm <= bestBpm + 0.5; bpm += 0.01) {
    const lag = 60 / bpm / fd;
    let s = 0;
    for (let m = 1; m <= 8; m++) s += autoCorr(nTotal, lag * m) / Math.sqrt(m);
    if (s > bestScore) { bestScore = s; bestBpm = bpm; }
  }
  onProgress?.({ stage: 'Medindo o andamento (BPM)…', p: 0.8 });

  // ---------------- batidas com andamento local (aceita rampas, saltos e pausas)
  // envelope para a métrica: graves e médios (bumbo, caixa) definem o pulso; agudos pesam pouco
  const beatEnv = new Float32Array(frames);
  for (let f = 0; f < frames; f++) beatEnv[f] = nLow[f] * 0.5 + nMid[f] * 0.4 + nHigh[f] * 0.1;
  const lat = (WIN / 2 - HOP) / sr + 0.001 + (ONSET_BIAS.low + ONSET_BIAS.mid) / 2;
  const strongT = onsets.filter((o) => o.strength > 0.25).map((o) => o.t);
  const snap = (t: number) => {
    const tt = t + lat;
    let best = tt, bestD = 0.025;
    for (const x of strongT) {
      const d = Math.abs(x - tt);
      if (d < bestD) { bestD = d; best = x; }
    }
    return best;
  };
  const bt0 = trackBeats(beatEnv, fd, bestBpm, firstSound, duration, snap);
  const hits = onsets
    .filter((o) => o.strength > 0.3)
    .map((o) => ({ t: o.t, w: o.strength * (o.bands & 1 ? 1.6 : o.bands & 2 ? 1 : 0.15) }));
  // nível métrico: conta ataques com corpo (graves/médios) sem preferir uma faixa
  const bodyHits = onsets.filter((o) => o.strength > 0.3 && o.bands & 3).map((o) => ({ t: o.t, w: o.strength }));
  const bt = tempoFromBeats(fixPhase(fixOctave(bt0.beats, bodyHits), hits), bestBpm);
  const tempo = bt.tempo;
  const spb = 60 / tempo.bpm;
  const offset = tempo.offset;
  onProgress?.({ stage: 'Seguindo cada batida e compasso…', p: 0.85 });

  // ---------------- relação de cada ataque com a grade, tipo estimado e confiança
  const beatAt = (t: number) => timeToBeatLocal(bt.beats, t);
  let near = 0, strongN = 0;
  for (const o of onsets) {
    o.sample = Math.round(o.t * sampleRate);
    o.freq = Math.round(o.centroid * (sr / 2));
    const b = beatAt(o.t);
    o.beat = b;
    const local = localBeatSeconds(bt.beats, o.t);
    let bestDiv: 0 | 1 | 2 | 3 | 4 | 8 = 0, bestErr = Infinity;
    for (const div of [1, 2, 4, 3, 8] as const) {
      const q = b * div;
      const err = Math.abs(q - Math.round(q)) / div * local * 1000;
      // subdivisões mais finas só valem se ficarem bem mais perto
      if (err < 20 && err < bestErr - (div >= 4 ? 6 : 0)) { bestErr = err; bestDiv = div; }
    }
    o.grid = bestDiv;
    o.gridErrMs = bestDiv ? bestErr : Math.abs(b - Math.round(b)) * local * 1000;
    {
      // perfil do que ENTROU no ataque: energia depois (~6–30 ms) menos a de antes (~35–15 ms), por faixa.
      // Assim um chimbal sobre um baixo que ainda soa não parece grave.
      const f0 = clampI(Math.round((o.t - (WIN / 2 - HOP) / sr) / fd) + 1, frames);
      const avg = (arr: Float32Array, a: number, b: number) => {
        let acc = 0, n = 0;
        for (let f = Math.max(0, a); f < Math.min(frames, b); f++) { acc += arr[f]; n++; }
        return n ? acc / n : 0;
      };
      const pre0 = f0 - Math.round(0.035 / fd), pre1 = f0 - Math.round(0.015 / fd);
      const L = Math.max(0, avg(pLow, f0, f0 + 5) - avg(pLow, pre0, pre1));
      const M = Math.max(0, avg(pMid, f0, f0 + 5) - avg(pMid, pre0, pre1));
      const Hh = Math.max(0, avg(pHigh, f0, f0 + 5) - avg(pHigh, pre0, pre1));
      const F = avg(flat, f0, f0 + 5);
      const tot = L + M + Hh + 1e-12;
      o.kind = classify(o, { low: L / tot, mid: M / tot, high: Hh / tot, flat: F });
    }
    const riseScore = Math.min(1, Math.log(Math.max(1, o.rise ?? 1)) / Math.log(10));
    o.confidence = Math.min(1, 0.45 * o.strength + 0.4 * riseScore + 0.15 * (popcount(o.bands) / 3));
    if (o.strength > 0.35) { strongN++; if (bestDiv === 1 || bestDiv === 2 || bestDiv === 4) near++; }
  }
  const fit = strongN ? near / strongN : 0;

  // ---------------- energia e seções
  const secs = Math.ceil(duration);
  const energy = new Float32Array(secs);
  for (let s2 = 0; s2 < secs; s2++) {
    let acc = 0, n = 0;
    for (let f = Math.floor(s2 / fd); f < Math.min(frames, Math.floor((s2 + 1) / fd)); f++) { acc += rms[f]; n++; }
    energy[s2] = n ? acc / n : 0;
  }
  const emax = Math.max(...energy, 1e-9);
  for (let i = 0; i < secs; i++) energy[i] /= emax;
  const barS = spb * 4;
  const sectionTimes = findSections(energy, barS, offset, duration);
  onProgress?.({ stage: 'Pronto para criar as notas', p: 0.9, onsets });
  return {
    version: ANALYZER_VERSION,
    bpm: 60 / spb,
    offset,
    beats: bt.beats,
    tempo,
    duration,
    firstSound,
    steady: bt.steady && fit >= 0.55,
    gridFit: fit,
    onsets,
    sectionTimes,
    energy,
  };
}

/**
 * Classificação por perfil espectral logo após o ataque: proporção de energia em graves/médios/agudos,
 * planura (ruído × som afinado) e sustentação. Bumbo e baixo concentram energia abaixo de 150 Hz; caixa é
 * ruído largo com corpo nos médios; chimbal/prato são ruído agudo; voz/instrumentos são afinados.
 */
function classify(o: Onset, p: { low: number; mid: number; high: number; flat: number }): EventKind {
  // medido no banco de testes (perfil do que entrou no ataque):
  // bumbo/baixo: graves ≥ 0,9 · chimbal: agudos ≥ 0,95 · caixa: médios ~0,75 + agudos ~0,2 · voz: médios ≥ 0,9
  if (p.low >= 0.5) return o.sustain > 0.6 && o.band === 'low' ? 'bass' : 'kick';
  if (p.high >= 0.6) return o.sustain > 0.45 ? 'cymbal' : 'hihat';
  if (p.mid >= 0.5 && p.high >= 0.12) return 'snare';
  if (p.mid >= 0.5) return o.sustain > 0.15 || p.flat < 0.05 ? 'melodic' : 'snare';
  if (p.low >= 0.3) return 'kick';
  return 'other';
}

/** Posição em batidas (fracionária) dada a lista de batidas detectadas, extrapolando nas pontas. */
/** Posição de um instante na grade de batidas: batida (fracionária), subdivisão mais próxima e distância. */
export function gridInfo(beats: number[], t: number): { beat: number; grid: 0 | 1 | 2 | 3 | 4 | 8; gridErrMs: number } {
  const b = timeToBeatLocal(beats, t);
  const local = localBeatSeconds(beats, t);
  let bestDiv: 0 | 1 | 2 | 3 | 4 | 8 = 0, bestErr = Infinity;
  for (const div of [1, 2, 4, 3, 8] as const) {
    const q = b * div;
    const err = (Math.abs(q - Math.round(q)) / div) * local * 1000;
    if (err < 20 && err < bestErr - (div >= 4 ? 6 : 0)) { bestErr = err; bestDiv = div; }
  }
  return { beat: b, grid: bestDiv, gridErrMs: bestDiv ? bestErr : Math.abs(b - Math.round(b)) * local * 1000 };
}

function timeToBeatLocal(beats: number[], t: number): number {
  const n = beats.length;
  if (n < 2) return 0;
  if (t <= beats[0]) return (t - beats[0]) / (beats[1] - beats[0]);
  if (t >= beats[n - 1]) return n - 1 + (t - beats[n - 1]) / (beats[n - 1] - beats[n - 2]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
  return lo + (t - beats[lo]) / (beats[hi] - beats[lo]);
}

function localBeatSeconds(beats: number[], t: number): number {
  const b = Math.max(0, Math.min(beats.length - 2, Math.floor(timeToBeatLocal(beats, t))));
  return beats.length > 1 ? beats[b + 1] - beats[b] : 0.5;
}

function findSections(energy: Float32Array, barS: number, offset: number, duration: number): number[] {
  const block = barS * 4; // 4 compassos
  const cands: { t: number; d: number }[] = [];
  for (let t = offset + block * 2; t < duration - block * 2; t += block) {
    const a = mean(energy, t - block, t), b = mean(energy, t, t + block);
    cands.push({ t, d: Math.abs(b - a) });
  }
  const chosen: number[] = [];
  for (const c of cands.sort((p, q) => q.d - p.d)) {
    if (chosen.length >= 4) break;
    if (chosen.every((x) => Math.abs(x - c.t) >= block * 1.9)) chosen.push(c.t);
  }
  const span = (duration - offset) / 5;
  for (let k = 1; chosen.length < 4 && k < 5; k++) {
    const t = offset + Math.round((span * k) / barS) * barS;
    if (chosen.every((x) => Math.abs(x - t) >= block)) chosen.push(t);
  }
  return chosen.sort((p, q) => p - q);
}

function mean(e: Float32Array, a: number, b: number): number {
  let s = 0, n = 0;
  for (let i = Math.max(0, Math.floor(a)); i < Math.min(e.length, Math.ceil(b)); i++) { s += e[i]; n++; }
  return n ? s / n : 0;
}

function nextStrong(onsets: Onset[], i: number, band: Band): number {
  for (let j = i + 1; j < onsets.length; j++) if (onsets[j].band === band && onsets[j].strength > 0.3) return onsets[j].t;
  return Infinity;
}

function peaks(env: Float32Array, floor: number): number[] {
  const out: number[] = [];
  for (let f = 3; f < env.length - 3; f++) {
    const v = env[f];
    if (v < floor) continue;
    if (v >= env[f - 1] && v > env[f + 1] && v >= env[f - 2] && v >= env[f + 2] && v >= env[f - 3] && v >= env[f + 3]) {
      if (v > localMeanArr(env, f, 40) * 1.5 + 0.05) out.push(f);
    }
  }
  return out;
}

function popcount(n: number): number {
  return (n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1);
}

function clampI(i: number, n: number): number {
  return Math.max(0, Math.min(n - 1, i));
}

function localMin(x: Float32Array, i: number, r: number): number {
  let m = Infinity;
  for (let k = Math.max(0, i - r); k <= Math.min(x.length - 1, i + r); k++) m = Math.min(m, x[k]);
  return m;
}

function localMeanArr(x: Float32Array, i: number, r: number): number {
  let s = 0, n = 0;
  for (let k = Math.max(0, i - r); k <= Math.min(x.length - 1, i + r); k++) { s += x[k]; n++; }
  return s / n;
}

function subLocalMean(x: Float32Array, r: number): Float32Array {
  // média móvel por soma acumulada (O(n))
  const n = x.length;
  const cs = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + x[i];
  const o = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - r), b = Math.min(n, i + r + 1);
    o[i] = Math.max(0, x[i] - (cs[b] - cs[a]) / (b - a));
  }
  return o;
}

function normalize(x: Float32Array): Float32Array {
  let m = 0;
  for (const v of x) if (v > m) m = v;
  if (m <= 0) return x;
  // normaliza pelo percentil 99 (um pico isolado não achata o resto)
  const sorted = Float32Array.from(x).sort();
  const p99 = sorted[Math.floor(sorted.length * 0.995)] || m;
  const o = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) o[i] = Math.min(1, x[i] / p99);
  return o;
}

function decimate(x: Float32Array, f: number): Float32Array {
  const o = new Float32Array(Math.floor(x.length / f));
  for (let i = 0; i < o.length; i++) {
    let s = 0;
    for (let k = 0; k < f; k++) s += x[i * f + k];
    o[i] = s / f;
  }
  return o;
}

function sample(x: Float32Array, idx: number): number {
  const i = Math.floor(idx);
  if (i < 0 || i >= x.length - 1) return 0;
  const fr = idx - i;
  return x[i] * (1 - fr) + x[i + 1] * fr;
}

function autoCorr(x: Float32Array, lag: number): number {
  let s = 0;
  const n = x.length - Math.ceil(lag) - 1;
  for (let i = 0; i < n; i += 2) s += x[i] * sample(x, i + lag);
  return n > 0 ? s / n : 0;
}

/** FFT radix-2 no lugar. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bitv = n >> 1;
    for (; j & bitv; bitv >>= 1) j ^= bitv;
    j ^= bitv;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}
