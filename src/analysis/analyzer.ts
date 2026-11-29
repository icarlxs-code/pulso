// Análise de música enviada pelo jogador (roda num Web Worker; TS puro, testável em Node).
// Ataques por fluxo espectral em 3 faixas (graves, médios, agudos), duração dos sons sustentados,
// BPM por autocorrelação, fase da grade, seções por energia.

export type Band = 'low' | 'mid' | 'high';

export interface Onset {
  t: number;          // segundos (instante do ataque)
  strength: number;   // 0..1
  band: Band;         // faixa dominante
  bands: number;      // bitmask das faixas presentes (1 grave, 2 médio, 4 agudo)
  centroid: number;   // brilho 0..1 (aproxima a altura)
  sustain: number;    // quanto o som fica soando depois do ataque (s)
}

export interface Analysis {
  bpm: number;
  offset: number;        // segundo da batida 0
  duration: number;
  firstSound: number;
  steady: boolean;       // tempo constante (grade confiável)
  gridFit: number;       // fração de ataques fortes perto da grade
  onsets: Onset[];
  sectionTimes: number[]; // inícios de seção (s)
  energy: Float32Array;   // energia por segundo (0..1)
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

export function analyze(input: Float32Array, sampleRate: number, onProgress?: (p: Progress) => void): Analysis {
  const dec = sampleRate >= 40000 ? 2 : 1;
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
    let l = 0, m = 0, h = 0, num = 0, den = 0, em = 0, el = 0;
    for (let k = 1; k < half; k++) {
      const a = Math.log1p(10 * Math.hypot(re[k], im[k]));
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
    eMid[f] = em; eLow[f] = el;
    cent[f] = den > 0 ? num / den / half : 0;
    if (onProgress && f % report === 0) onProgress({ stage: 'Ouvindo graves, médios e agudos…', p: 0.05 + 0.55 * (f / frames) });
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
  const bandsArr: [Float32Array, Band, number][] = [[nLow, 'low', 1], [nMid, 'mid', 2], [nHigh, 'high', 4]];
  for (const [env, band] of bandsArr) {
    for (const f of peaks(env, 0.1)) {
      const a = env[f - 1], b = env[f], c = env[f + 1];
      const dd = a - 2 * b + c;
      const sub = Math.abs(dd) > 1e-9 ? (0.5 * (a - c)) / dd : 0;
      const t = (f + sub) * fd + (WIN / 2 - HOP) / sr + 0.001 + ONSET_BIAS[band];
      raw.push({ t, strength: b, band, bands: 0, centroid: cent[f], sustain: 0 });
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
      }
      continue;
    }
    onsets.push({ ...o, bands: bit[o.band] });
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

  // ---------------- fase e refino fino com os ataques fortes (grade de semicolcheias)
  const strong = onsets.filter((o) => o.strength > 0.35).map((o) => o.t);
  let spb = 60 / bestBpm;
  let offset = 0;
  let best = Infinity;
  for (let k = 0; k < 160; k++) {
    const off = (spb * k) / 160;
    const sc = gridError(strong, spb, off);
    if (sc < best) { best = sc; offset = off; }
  }
  for (let s = spb * 0.997; s <= spb * 1.003; s += spb * 0.0001) {
    for (let o = offset - 0.02; o <= offset + 0.02; o += 0.001) {
      const sc = gridError(strong, s, o);
      if (sc < best) { best = sc; spb = s; offset = o; }
    }
  }
  // a grade de semicolcheias tem 4 fases possíveis para a batida: escolhe a que põe os graves na batida
  {
    let bestPh = 0, bestSc = -Infinity;
    for (let k = 0; k < 4; k++) {
      const o2 = offset + (k * spb) / 4;
      let sc = 0;
      for (const o of onsets) {
        if (gridDist(o.t, spb, o2) < 0.035) sc += o.strength * (o.bands & 1 ? 1.6 : 1);
      }
      if (sc > bestSc) { bestSc = sc; bestPh = k; }
    }
    offset += (bestPh * spb) / 4;
  }
  // batida 0 = primeira batida da grade no começo do som
  while (offset - spb >= firstSound - spb * 0.5) offset -= spb;
  while (offset < firstSound - spb * 0.5) offset += spb;
  const fit = strong.length ? strong.filter((t) => gridDist(t, spb / 4, offset) < 0.035).length / strong.length : 0;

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
    bpm: 60 / spb,
    offset,
    duration,
    firstSound,
    steady: fit >= 0.55,
    gridFit: fit,
    onsets,
    sectionTimes,
    energy,
  };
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

function gridDist(t: number, step: number, off: number): number {
  const q = (t - off) / step;
  return Math.abs(q - Math.round(q)) * step;
}

function gridError(ts: number[], spb: number, off: number): number {
  const step = spb / 4;
  let s = 0;
  for (const t of ts) s += Math.min(gridDist(t, step, off), 0.05);
  return ts.length ? s / ts.length : 0;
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
