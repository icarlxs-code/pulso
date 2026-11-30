// Vogal esticada do cantor ("aaaaaa") vira UMA nota longa do começo ao fim, mesmo com a bateria batendo junto.
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { mergeMotor, type MotorAnalise } from '../../src/analysis/motor';
import { parseChart, type RawChart } from '../../src/game/engine/chart';
import { makeTestTrack } from '../../src/analysis/testbench';

describe('vogal esticada', () => {
  const tr = makeTestTrack('bateria');
  const mix = analyze(tr.pcm, tr.sampleRate);
  const vogais = [0.31, 0.47, 0.63, 0.79].map((f) => mix.beats[Math.floor(mix.beats.length * f)]);
  const eventos: MotorAnalise['eventos'] = [];
  for (const t of vogais) {
    eventos.push({ t, fim: t + 1.6, fonte: 'vocals', tipo: 'vocal', forca: 0.6, confianca: 0.8, altura: 64, alturaFim: 64, sustentada: true, vogalLonga: true });
    // bateria no mesmo instante (mais forte): não pode apagar a vogal
    eventos.push({ t: t + 0.005, fonte: 'drums', tipo: 'kick', forca: 0.95, confianca: 0.9 });
  }
  const m = { versao: 't', separador: 't', eventos, viradas: [], pausasVoz: [], sequencias: [], energia: {} } as MotorAnalise;
  const a = mergeMotor(mix, m);

  for (const d of ['normal', 'hard', 'extreme'] as const) {
    it(`${d}: cada vogal vira uma nota longa que segue a voz até o fim`, () => {
      const c = parseChart(generateChart(a, d, 'vogal') as RawChart);
      const stages = c.notes.filter((n) => n.kind === 'stage').map((n) => n.t);
      let achadas = 0;
      for (const t of vogais) {
        if (stages.some((s) => s > t - 0.8 && s < t + 2.4)) continue; // nota de fase manda no instante dela
        const h = c.notes.find((n) => n.kind === 'hold' && Math.abs(n.t - t) < 0.06);
        expect(h, `vogal em ${t.toFixed(2)}`).toBeTruthy();
        expect(h!.end - h!.t).toBeGreaterThan(1.3);
        achadas++;
      }
      expect(achadas).toBeGreaterThanOrEqual(2);
    });
  }
});
