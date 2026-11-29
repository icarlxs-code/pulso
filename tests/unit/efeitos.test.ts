// Efeitos sonoros sintetizados e o brilho/fogo da sequência (esfria devagar, volta rápido).
import { describe, expect, it } from 'vitest';
import { SFX_NAMES, multRate, starRate, synthSfx } from '../../src/game/audio/sfx';
import { fireCurve, stepHeat, type HeatState, type Mode } from '../../src/game/render/Playfield';

describe('efeitos sonoros', () => {
  const SR = 48000;
  it.each(SFX_NAMES)('%s: som válido, sem estourar e sem estalo no fim', (name) => {
    const x = synthSfx(name, SR);
    expect(x.length).toBeGreaterThan(SR * 0.03);
    let peak = 0;
    for (const v of x) {
      expect(Number.isFinite(v)).toBe(true);
      peak = Math.max(peak, Math.abs(v));
    }
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(0.7);
    expect(Math.abs(x[x.length - 1])).toBeLessThan(0.01);
  });

  it('sons do fim de partida e da troca de tela existem com a duração certa', () => {
    const dur = (n: Parameters<typeof synthSfx>[0]) => synthSfx(n, SR).length / SR;
    expect(dur('complete')).toBeGreaterThan(1.2);
    expect(dur('medal')).toBeGreaterThan(1);
    expect(dur('star')).toBeLessThan(1);
    expect(dur('count')).toBeLessThan(0.06);
    expect(dur('swoosh')).toBeLessThan(0.4);
  });

  it('o acorde de MÚSICA COMPLETA cai ~0,3 s depois do começo do sopro', () => {
    const x = synthSfx('complete', SR);
    const rms = (a: number, b: number) => {
      let s = 0;
      for (let i = Math.floor(a * SR); i < Math.floor(b * SR); i++) s += x[i] * x[i];
      return Math.sqrt(s / ((b - a) * SR));
    };
    expect(rms(0.3, 0.45)).toBeGreaterThan(rms(0, 0.1) * 2);
  });

  it('estrelas sobem de tom uma a uma; multiplicadores também', () => {
    for (let k = 1; k < 5; k++) expect(starRate(k)).toBeGreaterThan(starRate(k - 1));
    expect(multRate(3)).toBeGreaterThan(multRate(2));
    expect(multRate(5)).toBeGreaterThan(multRate(4));
  });

  it('o mesmo som em todo aparelho (síntese determinística)', () => {
    expect(Array.from(synthSfx('fire', SR).slice(0, 2000))).toEqual(Array.from(synthSfx('fire', SR).slice(0, 2000)));
  });
});

describe('fogo da sequência', () => {
  const run = (st: HeatState, seconds: number, o: { mode?: Mode; failing?: boolean; streak: number; intensity?: number }) => {
    const dt = 1 / 60;
    for (let i = 0; i < Math.round(seconds / dt); i++) {
      stepHeat(st, {
        mode: o.mode ?? 'playing',
        failing: !!o.failing,
        dt,
        intensity: o.intensity ?? (o.streak >= 50 ? 1 : o.streak >= 25 ? 0.5 : 0),
        progress: 0,
        multiplier: o.streak >= 10 ? 2 : 1,
        streak: o.streak,
      });
    }
    return st;
  };

  it('acende rápido quando a sequência está alta', () => {
    const st = run({ heat: 0, fire: 0, chill: 0 }, 1, { streak: 200 });
    expect(st.fire).toBeGreaterThan(0.9);
    expect(st.heat).toBeGreaterThan(0.75);
  });

  it('depois de um erro esfria devagar, aos poucos (não apaga de uma vez)', () => {
    const st = run({ heat: 1, fire: 1, chill: 0 }, 1, { streak: 0, intensity: 0 });
    expect(st.fire).toBeGreaterThan(0.55);
    expect(st.heat).toBeGreaterThan(0.6);
    run(st, 3, { streak: 0, intensity: 0 });
    expect(st.fire).toBeLessThan(0.25);
    run(st, 4, { streak: 0, intensity: 0 });
    expect(st.fire).toBeLessThan(0.04);
  });

  it('se voltar a acertar enquanto esfria, o fogo volta rápido', () => {
    const st = run({ heat: 1, fire: 1, chill: 0 }, 2, { streak: 0, intensity: 0 });
    const low = st.fire;
    run(st, 0.6, { streak: 120 });
    expect(st.fire).toBeGreaterThan(Math.max(low, fireCurve(120) * 0.75));
  });

  it('toques imprecisos esfriam um pouco e PERFEITOS seguidos devolvem o brilho', () => {
    const st = run({ heat: 0, fire: 0, chill: 0 }, 2, { streak: 200 });
    const full = st.fire;
    st.chill = 0.6;
    run(st, 1, { streak: 200 });
    expect(st.fire).toBeLessThan(full * 0.92);
    run(st, 3, { streak: 200 });
    expect(st.fire).toBeGreaterThan(full * 0.95);
  });

  it('em MÚSICA COMPLETA o fogo baixa devagar, junto com a música', () => {
    const st = run({ heat: 1, fire: 1, chill: 0 }, 1, { streak: 200, mode: 'complete' });
    expect(st.fire).toBeGreaterThan(0.5);
    run(st, 4, { streak: 200, mode: 'complete' });
    expect(st.fire).toBeLessThan(0.15);
  });

  it('na tela de ERROU o fogo some mais depressa', () => {
    const st = run({ heat: 1, fire: 1, chill: 0 }, 1.5, { streak: 0, failing: true, mode: 'paused' });
    expect(st.fire).toBeLessThan(0.2);
  });
});
