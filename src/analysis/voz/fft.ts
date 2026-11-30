// FFT real de tamanho 6144 (= 3 × 2048), a do modelo de separação da voz (n_fft 6144, hop 1024).
// Radix-2 iterativo para 2048 e uma etapa radix-3 por cima. Sem alocação por quadro.

export class Fft2 {
  readonly n: number;
  private cos: Float64Array;
  private sin: Float64Array;
  private rev: Uint32Array;

  constructor(n: number) {
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = -Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  /** FFT complexa no lugar. */
  run(re: Float64Array, im: Float64Array): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step], s = this.sin[k * step];
          const a = start + k, b = a + half;
          const tr = re[b] * c - im[b] * s;
          const ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }
}

/** FFT de 6144 pontos de um sinal real: devolve as primeiras `bins` frequências (real e imaginária). */
export class Fft6144 {
  static readonly N = 6144;
  private f = new Fft2(2048);
  private r = [0, 1, 2].map(() => ({ re: new Float64Array(2048), im: new Float64Array(2048) }));
  private wc: Float64Array;
  private ws: Float64Array;

  constructor() {
    const N = Fft6144.N;
    this.wc = new Float64Array(N);
    this.ws = new Float64Array(N);
    for (let k = 0; k < N; k++) {
      this.wc[k] = Math.cos((2 * Math.PI * k) / N);
      this.ws[k] = -Math.sin((2 * Math.PI * k) / N);
    }
  }

  /** x: 6144 amostras (já com janela). Saída: re/im das `bins` primeiras faixas. */
  run(x: Float64Array, outRe: Float32Array, outIm: Float32Array, bins: number): void {
    for (let q = 0; q < 3; q++) {
      const { re, im } = this.r[q];
      for (let n = 0; n < 2048; n++) {
        re[n] = x[3 * n + q];
        im[n] = 0;
      }
      this.f.run(re, im);
    }
    const N = Fft6144.N;
    const [a, b, c] = this.r;
    for (let k = 0; k < bins; k++) {
      const m = k & 2047;
      const k2 = (2 * k) % N;
      // X[k] = A[k] + W^k B[k] + W^2k C[k]
      const br = b.re[m] * this.wc[k] - b.im[m] * this.ws[k];
      const bi = b.re[m] * this.ws[k] + b.im[m] * this.wc[k];
      const cr = c.re[m] * this.wc[k2] - c.im[m] * this.ws[k2];
      const ci = c.re[m] * this.ws[k2] + c.im[m] * this.wc[k2];
      outRe[k] = a.re[m] + br + cr;
      outIm[k] = a.im[m] + bi + ci;
    }
  }
}
