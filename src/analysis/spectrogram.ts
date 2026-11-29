// Espectrograma e forma de onda pré-calculados para a ferramenta de auditoria (rodam no worker).
import { fft } from './analyzer';

export interface Spectrogram {
  /** Segundos por coluna. */
  hop: number;
  bands: number;
  /** Colunas × bandas, 0..255 (log da magnitude), banda 0 = grave. */
  data: Uint8Array;
  cols: number;
  /** Frequência inferior de cada banda (Hz). */
  freqs: number[];
}

export function spectrogram(x: Float32Array, sr: number, bands = 72, hopS = 0.008): Spectrogram {
  const N = 1024;
  const hop = Math.max(1, Math.round(hopS * sr));
  const cols = Math.max(1, Math.floor((x.length - N) / hop));
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  // bandas logarítmicas de 30 Hz a 16 kHz
  const fMin = 30, fMax = Math.min(16000, sr / 2);
  const freqs: number[] = [];
  const edges: number[] = [];
  for (let b = 0; b <= bands; b++) {
    const f = fMin * Math.pow(fMax / fMin, b / bands);
    if (b < bands) freqs.push(f);
    edges.push(Math.max(1, Math.round((f * N) / sr)));
  }
  const re = new Float32Array(N), im = new Float32Array(N);
  const data = new Uint8Array(cols * bands);
  const mag = new Float32Array(N / 2);
  for (let c = 0; c < cols; c++) {
    const o = c * hop;
    for (let i = 0; i < N; i++) {
      re[i] = x[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    for (let b = 0; b < bands; b++) {
      let m = 0;
      const a = edges[b], z = Math.max(a + 1, edges[b + 1]);
      for (let k = a; k < z && k < N / 2; k++) m = Math.max(m, mag[k]);
      // −80 dB..0 dB → 0..255
      const db = 20 * Math.log10(m / (N / 4) + 1e-9);
      data[c * bands + b] = Math.max(0, Math.min(255, Math.round(((db + 80) / 80) * 255)));
    }
  }
  return { hop: hop / sr, bands, data, cols, freqs };
}

/** Mínimo e máximo por bloco de `block` amostras (forma de onda). */
export function wavePeaks(x: Float32Array, block = 128): { block: number; min: Float32Array; max: Float32Array } {
  const n = Math.ceil(x.length / block);
  const min = new Float32Array(n), max = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let lo = 0, hi = 0;
    for (let k = i * block; k < Math.min(x.length, (i + 1) * block); k++) {
      const v = x[k];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[i] = lo;
    max[i] = hi;
  }
  return { block, min, max };
}
