// Rastreamento de batidas com andamento variável.
// 1) andamento local: autocorrelação do envelope de ataques em janelas de 6 s, escolhida por Viterbi
//    (aceita rampas e saltos de andamento, mas pune trocas sem evidência);
// 2) batidas: programação dinâmica (Ellis, 2007) com o período local; atravessa pausas mantendo a grade;
// 3) mapa de tempo: BPM único quando o andamento é estável (regressão linear sobre as batidas), senão
//    uma mudança por batida, de modo que cada batida do mapa cai exatamente na batida detectada.
import type { TempoMap } from '../game/engine/types';

export interface BeatTrack {
  beats: number[];
  /** BPM local em cada batida (60 / intervalo até a próxima). */
  localBpm: number[];
  steady: boolean;
  tempo: TempoMap;
}

const BPM_MIN = 60;
const BPM_MAX = 200;

/**
 * @param env envelope de ataques (≥ 0), um valor por quadro
 * @param fd duração de um quadro (s)
 * @param globalBpm andamento global (referência para resolver dobro/metade)
 * @param firstSound primeiro som (s)
 * @param duration duração (s)
 */
export function trackBeats(
  env: Float32Array,
  fd: number,
  globalBpm: number,
  firstSound: number,
  duration: number,
  /** Converte o instante do quadro no instante do ataque (latência da análise + encaixe no ataque detectado). */
  refine: (t: number) => number = (t) => t,
): BeatTrack {
  const n = env.length;
  // ---------- 1. andamento local
  // meia janela inteira: índices fracionários num Float32Array viram leitura inválida (NaN) e lentidão
  const halfWin = Math.round(3 / fd), hop = Math.round(1 / fd);
  const bpms: number[] = [];
  for (let b = BPM_MIN; b <= BPM_MAX; b += 1) bpms.push(b);
  const frames: number[] = [];
  const emis: Float64Array[] = [];
  for (let c = 0; c + halfWin <= n; c += hop) {
    const a = Math.max(0, c - halfWin), z = Math.min(n, c + halfWin);
    const e = new Float64Array(bpms.length);
    let max = 1e-9;
    for (let i = 0; i < bpms.length; i++) {
      const lag = 60 / bpms[i] / fd;
      let s = 0;
      for (let m = 1; m <= 4; m++) s += acorr(env, a, z, lag * m) / m;
      // referência global: dobro/metade ficam possíveis, mas o mesmo nível métrico é preferido
      const oct = Math.abs(Math.log2(bpms[i] / globalBpm));
      const w = Math.exp(-0.5 * (Math.min(oct, Math.abs(oct - 1) + 0.6, Math.abs(oct + 1) + 0.6) / 0.35) ** 2);
      s *= 0.4 + 0.6 * w;
      e[i] = s;
      if (s > max) max = s;
    }
    for (let i = 0; i < e.length; i++) e[i] = Math.log(1e-3 + e[i] / max);
    emis.push(e);
    frames.push(c);
  }
  const path = viterbi(emis, bpms);
  const periodAt = (f: number): number => {
    // interpola o período entre as janelas
    if (!frames.length) return 60 / globalBpm / fd;
    const k = Math.max(0, Math.min(frames.length - 1, (f - frames[0]) / hop));
    const i = Math.floor(k), j = Math.min(frames.length - 1, i + 1), u = k - i;
    const p0 = 60 / bpms[path[i]] / fd, p1 = 60 / bpms[path[j]] / fd;
    return p0 * (1 - u) + p1 * u;
  };

  // ---------- 2. programação dinâmica das batidas
  const alpha = 120;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  const startF = Math.max(0, Math.floor((firstSound - 0.05) / fd));
  for (let f = startF; f < n; f++) {
    const tau = periodAt(f);
    const lo = Math.max(startF, Math.floor(f - 2 * tau)), hi = Math.floor(f - tau / 2);
    let best = 0, bi = -1;
    for (let p = lo; p <= hi; p++) {
      const r = Math.log((f - p) / tau);
      const v = score[p] - alpha * r * r;
      if (bi < 0 || v > best) { best = v; bi = p; }
    }
    score[f] = env[f] + (bi >= 0 ? Math.max(0, best) : 0);
    back[f] = bi >= 0 && best > 0 ? bi : -1;
  }
  // fim: melhor pontuação no último período
  const lastSound = Math.min(n - 1, Math.floor(duration / fd));
  let endF = lastSound;
  const tauEnd = periodAt(lastSound);
  let bestEnd = -Infinity;
  for (let f = Math.max(0, Math.floor(lastSound - tauEnd)); f <= lastSound; f++) if (score[f] > bestEnd) { bestEnd = score[f]; endF = f; }
  const beatsF: number[] = [];
  for (let f = endF; f >= 0; f = back[f]) {
    beatsF.push(f);
    if (back[f] < 0) break;
  }
  beatsF.reverse();
  // refino sub-quadro de cada batida pelo pico do envelope (±1 quadro)
  let beats = beatsF.map((f) => {
    const a = env[f - 1] ?? 0, b = env[f], c = env[f + 1] ?? 0;
    const d = a - 2 * b + c;
    const sub = Math.abs(d) > 1e-9 && b >= a && b >= c ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0;
    return refine((f + sub) * fd);
  });
  if (beats.length < 4) {
    const spb = 60 / globalBpm;
    beats = [];
    for (let t = refine(firstSound); t < duration; t += spb) beats.push(t);
  }

  return tempoFromBeats(beats, globalBpm);
}

/** Mapa de tempo a partir das batidas: BPM único se estável, senão uma mudança por batida. */
export function tempoFromBeats(beatsIn: number[], fallbackBpm = 120): BeatTrack {
  let beats = beatsIn;
  const globalBpm = fallbackBpm;
  const ibi = beats.slice(1).map((t, i) => t - beats[i]);
  const med = median(ibi);
  // estável se quase todos os intervalos estão a menos de 2% da mediana e não há tendência
  const devs = ibi.map((x) => Math.abs(x - med) / med);
  const trend = Math.abs(slopeOf(ibi)) * ibi.length / med;
  const steady = devs.filter((d) => d < 0.02).length / Math.max(1, devs.length) > 0.9 && trend < 0.02;
  const localBpm = ibi.map((x) => 60 / x);
  localBpm.push(localBpm[localBpm.length - 1] ?? globalBpm);
  let tempo: TempoMap;
  if (steady) {
    // regressão linear t = offset + k * spb com a contagem de batidas inteira (sem acumular erro)
    const ks = beats.map((t) => Math.round((t - beats[0]) / med));
    let { a, b } = linfit(ks, beats);
    // ajuste robusto: refaz sem as batidas que não caíram num ataque (resíduo > 3 ms)
    for (let it = 0; it < 3; it++) {
      const keep = ks.map((k, i) => Math.abs(beats[i] - (a + k * b)) < 0.003);
      if (keep.filter(Boolean).length < Math.max(8, ks.length * 0.3)) break;
      ({ a, b } = linfit(ks.filter((_, i) => keep[i]), beats.filter((_, i) => keep[i])));
    }
    tempo = { offset: a, bpm: 60 / b, beatsPerBar: 4, changes: [] };
    beats = ks.map((k) => a + k * b);
  } else {
    // intervalos suavizados (mediana de 3) para não seguir o tremor de cada ataque
    const sm = ibi.map((_, i) => median(ibi.slice(Math.max(0, i - 1), i + 2)));
    const fixed: number[] = [beats[0]];
    for (const x of sm) fixed.push(fixed[fixed.length - 1] + x);
    // reancora nas batidas detectadas a cada compasso para não derivar
    const anchored = beats.map((t, i) => (i % 4 === 0 ? t : fixed[i] + (beats[i - (i % 4)] - fixed[i - (i % 4)])));
    beats = anchored;
    const changes: { beat: number; bpm: number }[] = [];
    for (let i = 0; i < beats.length - 1; i++) {
      const bpm = 60 / (beats[i + 1] - beats[i]);
      if (i === 0) continue;
      changes.push({ beat: i, bpm });
    }
    tempo = { offset: beats[0], bpm: 60 / (beats[1] - beats[0]), beatsPerBar: 4, changes };
  }
  return { beats, localBpm, steady, tempo };
}


/**
 * Nível métrico: se os ataques fortes de graves/médios caem tanto no contratempo quanto na batida, o
 * pulso real é o dobro (ex.: 170 BPM lido como 85). Insere as batidas do meio.
 */
export function fixOctave(beats: number[], hits: { t: number; w: number }[]): number[] {
  if (beats.length < 8) return beats;
  const spb = (beats[beats.length - 1] - beats[0]) / (beats.length - 1);
  if (60 / spb * 2 > 200) return beats;
  let on = 0, off = 0;
  for (const h of hits) {
    const p = posIn(beats, h.t);
    if (p === null) continue;
    const fr = p - Math.floor(p);
    const d0 = Math.min(fr, 1 - fr), d5 = Math.abs(fr - 0.5);
    if (d0 * spb < 0.03) on += h.w;
    else if (d5 * spb < 0.03) off += h.w;
  }
  if (on <= 0 || off < on * 0.7) return beats;
  const out: number[] = [];
  for (let i = 0; i < beats.length; i++) {
    out.push(beats[i]);
    if (i < beats.length - 1) out.push((beats[i] + beats[i + 1]) / 2);
  }
  return out;
}

/**
 * Fase: entre os 4 deslocamentos de ¼ de batida, escolhe o que põe bumbo e caixa na batida (os agudos
 * quase não contam: chimbal no contratempo não puxa a grade).
 */
export function fixPhase(beats: number[], hits: { t: number; w: number }[]): number[] {
  if (beats.length < 8) return beats;
  let bestK = 0, best = -Infinity;
  for (let k = 0; k < 4; k++) {
    let sc = 0;
    for (const h of hits) {
      const p = posIn(beats, h.t);
      if (p === null) continue;
      const q = p - k / 4;
      const fr = q - Math.round(q);
      const local = localSpb(beats, h.t);
      if (Math.abs(fr) * local < 0.03) sc += h.w;
    }
    if (k === 0) sc *= 1.05;
    if (sc > best) { best = sc; bestK = k; }
  }
  if (!bestK) return beats;
  const out: number[] = [];
  for (let i = 0; i < beats.length - 1; i++) out.push(beats[i] + (beats[i + 1] - beats[i]) * (bestK / 4));
  return out;
}

function posIn(beats: number[], t: number): number | null {
  if (t < beats[0] || t >= beats[beats.length - 1]) return null;
  let lo = 0, hi = beats.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
  return lo + (t - beats[lo]) / (beats[hi] - beats[lo]);
}

function localSpb(beats: number[], t: number): number {
  const p = posIn(beats, t);
  const i = p === null ? 0 : Math.floor(p);
  return beats[i + 1] - beats[i];
}

function viterbi(emis: Float64Array[], bpms: number[]): number[] {
  const T = emis.length, S = bpms.length;
  if (!T) return [];
  // custo de transição: proporcional ao salto em oitavas; saltos grandes possíveis (mudança de andamento)
  const lam = 18;
  let prev = Float64Array.from(emis[0]);
  const bp: Int16Array[] = [];
  for (let t = 1; t < T; t++) {
    const cur = new Float64Array(S);
    const b = new Int16Array(S);
    for (let j = 0; j < S; j++) {
      let best = -Infinity, bi = 0;
      for (let i = 0; i < S; i++) {
        const jump = Math.abs(Math.log2(bpms[j] / bpms[i]));
        const v = prev[i] - lam * Math.min(jump, 0.08 + jump * 0.25);
        if (v > best) { best = v; bi = i; }
      }
      cur[j] = best + emis[t][j];
      b[j] = bi;
    }
    bp.push(b);
    prev = cur;
  }
  let s = 0;
  for (let j = 1; j < S; j++) if (prev[j] > prev[s]) s = j;
  const out = [s];
  for (let t = T - 2; t >= 0; t--) out.push((s = bp[t][s]));
  return out.reverse();
}

function acorr(x: Float32Array, a: number, z: number, lag: number): number {
  let s = 0, c = 0;
  const L = Math.floor(lag), fr = lag - L;
  for (let i = a; i + L + 1 < z; i++) {
    s += x[i] * (x[i + L] * (1 - fr) + x[i + L + 1] * fr);
    c++;
  }
  return c ? s / c : 0;
}

function median(x: number[]): number {
  if (!x.length) return 0;
  const s = [...x].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function linfit(x: number[], y: number[]): { a: number; b: number } {
  const n = x.length;
  const mx = x.reduce((p, q) => p + q, 0) / n, my = y.reduce((p, q) => p + q, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (x[i] - mx) * (y[i] - my); den += (x[i] - mx) ** 2; }
  const b = den > 0 ? num / den : 0.5;
  return { a: my - b * mx, b };
}

function slopeOf(y: number[]): number {
  return y.length > 2 ? linfit(y.map((_, i) => i), y).b : 0;
}
