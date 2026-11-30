// Análise da voz separada no aparelho: vogal esticada (com vibrato) vira UMA nota sustentada; sílabas curtas não.
import { describe, expect, it } from 'vitest';
import { eventosVoz, quadros, sustentadas } from '../../src/analysis/voz/analisar';
import { VOZ_BINS, VOZ_HOP, VOZ_NFFT, VOZ_SR } from '../../src/analysis/voz/separar';

const FR = VOZ_HOP / VOZ_SR;

/** Espectrograma sintético de uma voz: harmônicos com envelope de formante. */
function voz(partes: { dur: number; midi: number; vib?: number; silencio?: boolean; oitava?: boolean }[]) {
  const frames: Float32Array[] = [];
  for (const p of partes) {
    const n = Math.round(p.dur / FR);
    for (let k = 0; k < n; k++) {
      const f = new Float32Array(VOZ_BINS);
      if (!p.silencio) {
        // oitava: a leitura da altura pula uma oitava abaixo de vez em quando (como o detector faz em nota aguda)
        const m = p.midi + (p.vib ?? 0) * Math.sin(2 * Math.PI * 5.5 * k * FR) - (p.oitava && k % 17 < 4 ? 12 : 0);
        const f0 = 440 * Math.pow(2, (m - 69) / 12);
        const env = Math.min(1, k / 2, (n - k) / 2);
        for (let h = 1; h <= 12; h++) {
          const b = (f0 * h * VOZ_NFFT) / VOZ_SR;
          if (b >= VOZ_BINS - 2) break;
          const amp = env * (1 / h) * (1 + 2 * Math.exp(-(((f0 * h - 800) / 300) ** 2)));
          const i = Math.round(b);
          f[i] += amp;
          f[i - 1] += amp * 0.3;
          f[i + 1] += amp * 0.3;
        }
        for (let i = 0; i < VOZ_BINS; i++) f[i] += 0.002;
      }
      frames.push(f);
    }
  }
  const mag = new Float32Array(frames.length * VOZ_BINS);
  frames.forEach((f, i) => mag.set(f, i * VOZ_BINS));
  return { nFrames: frames.length, bins: VOZ_BINS, mag, backend: 'teste', seconds: 0 };
}

describe('voz no aparelho', () => {
  const partes = [
    { dur: 0.5, midi: 0, silencio: true },
    ...[62, 65, 64, 67, 69, 67].flatMap((m) => [{ dur: 0.22, midi: m }, { dur: 0.06, midi: 0, silencio: true }]),
    { dur: 1.4, midi: 69, vib: 0.6 },
    { dur: 0.1, midi: 0, silencio: true },
    ...[67, 65, 64].flatMap((m) => [{ dur: 0.22, midi: m }, { dur: 0.06, midi: 0, silencio: true }]),
    { dur: 0.5, midi: 0, silencio: true },
  ];
  const inicio = 0.5 + 6 * 0.28;
  it('vogal esticada com vibrato = uma nota sustentada do começo ao fim', () => {
    const sp = voz(partes);
    const s = sustentadas(quadros(sp));
    expect(s.length).toBe(1);
    expect(Math.abs(s[0].t - inicio)).toBeLessThan(0.1);
    expect(s[0].fim).toBeGreaterThan(inicio + 1.25);
    expect(Math.abs(s[0].altura - 69)).toBeLessThan(0.8);
  });
  it('eventos no formato do motor: a vogal vira nota longa e as sílabas viram ataques', () => {
    const ev = eventosVoz(voz(partes));
    const longas = ev.filter((e) => e.vogalLonga);
    expect(longas.length).toBe(1);
    expect(ev.filter((e) => e.t < inicio - 0.05).length).toBeGreaterThanOrEqual(4);
    // nada de pedaços da vogal soltos no meio dela
    expect(ev.filter((e) => e.t > longas[0].t + 0.1 && e.t < longas[0].fim! - 0.05).length).toBe(0);
  });
  it('nota aguda esticada (Dó 6, como na Heart Attack) com leitura pulando de oitava = uma nota longa', () => {
    const sp = voz([
      { dur: 0.5, midi: 0, silencio: true },
      { dur: 0.25, midi: 72 },
      { dur: 0.06, midi: 0, silencio: true },
      { dur: 2.4, midi: 85, vib: 0.8, oitava: true },
      { dur: 0.5, midi: 0, silencio: true },
    ]);
    const s = sustentadas(quadros(sp));
    // a nota aguda (0,81 s a 3,2 s) vira uma nota longa grande que vai até o fim dela
    const longa = s.find((x) => x.fim - x.t > 1.4 && x.fim > 3.0);
    expect(longa).toBeTruthy();
  });
});
