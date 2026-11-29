import { describe, expect, it } from 'vitest';
import { chooseEnd } from '../../src/analysis/generate';
import type { Analysis } from '../../src/analysis/analyzer';

function fake(duration: number, calmAt: number): Analysis {
  const energy = new Float32Array(Math.ceil(duration)).map((_, i) => (Math.abs(i - calmAt) < 5 ? 0.15 : 0.9));
  const beats = Array.from({ length: Math.floor(duration / 0.5) }, (_, i) => i * 0.5);
  const onsets = beats.filter((t) => Math.abs(t - calmAt) > 5).map((t) => ({ t, strength: 0.8, band: 'low' as const, bands: 1, centroid: 0.2, sustain: 0 }));
  return { version: 't', bpm: 120, offset: 0, beats, tempo: { offset: 0, bpm: 120, beatsPerBar: 4, changes: [] }, duration, firstSound: 0, steady: true, gridFit: 1, onsets, sectionTimes: [], energy };
}

describe('fim da partida (música inteira, como nos vídeos de referência)', () => {
  it('música de até 4 minutos vai até o fim', () => {
    expect(chooseEnd(fake(95, 50))).toBeCloseTo(93.8, 1);
    expect(chooseEnd(fake(210, 93))).toBeCloseTo(208.8, 1);
  });
  it('música muito longa termina num trecho calmo perto de 3:30, num início de compasso', () => {
    const end = chooseEnd(fake(320, 212));
    expect(end).toBeGreaterThanOrEqual(205);
    expect(end).toBeLessThanOrEqual(220);
    expect((end / 0.5) % 4).toBe(0);
  });
});
