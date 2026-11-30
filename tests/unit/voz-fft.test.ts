import { it, expect } from 'vitest';
import { Fft6144 } from '../../src/analysis/voz/fft';
it('fft 6144 = DFT', () => {
  const N = 6144; const x = new Float64Array(N).map((_, i) => Math.sin(i * 0.37) + 0.3 * Math.cos(i * 1.91) + (i % 7) * 0.01);
  const re = new Float32Array(40), im = new Float32Array(40);
  new Fft6144().run(x, re, im, 40);
  for (const k of [0, 1, 5, 39]) {
    let r = 0, m = 0;
    for (let n = 0; n < N; n++) { r += x[n] * Math.cos(2 * Math.PI * k * n / N); m -= x[n] * Math.sin(2 * Math.PI * k * n / N); }
    expect(re[k]).toBeCloseTo(r, 1); expect(im[k]).toBeCloseTo(m, 1);
  }
});
