// Mãos humanas, caminho completo do toque (ver tests/unit/maos.ts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { parseChart, type RawChart } from '../../src/game/engine/chart';
import { makeTestTrack } from '../../src/analysis/testbench';
import { describeMiss, HANDS, handsPlay, missesOf, runTouches } from './maos';

const TRACKS = ['bateria', 'rapidos', 'melodia', 'sincope', 'acelerando'];
const SEEDS = Number(process.env.MAOS_SEEDS ?? 3);

describe('mãos humanas pelo caminho completo do toque', () => {
  for (const id of TRACKS) {
    it(`${id}: 3 níveis × ${HANDS.length} jeitos de tocar × ${SEEDS} partidas sem erro falso`, () => {
      const tr = makeTestTrack(id);
      const a = analyze(tr.pcm, tr.sampleRate);
      const problems: string[] = [];
      for (const d of ['normal', 'hard', 'extreme'] as const) {
        const chart = parseChart(generateChart(a, d, id));
        HANDS.forEach((h, hi) => {
          for (let seed = 1; seed <= SEEDS; seed++) {
            const s = runTouches(chart, handsPlay(chart, seed * 131 + hi * 7 + d.length, h));
            const ms = missesOf(chart, s);
            if (ms.length) problems.push(`${d} mão ${hi} partida ${seed}: ${ms.slice(0, 3).map((m) => describeMiss(chart, s, m)).join(', ')}`);
          }
        });
      }
      expect(problems).toEqual([]);
    }, 300_000);
  }

  const file = process.env.PULSO_CHARTS;
  if (file) {
    it('charts reais da nuvem', () => {
      const rows = JSON.parse(readFileSync(file, 'utf8')) as { id: string; meta: { title?: string; removida?: number }; charts: Record<string, RawChart> }[];
      const problems: string[] = [];
      let plays = 0;
      let notes = 0;
      for (const row of rows) {
        if (row.meta.removida) continue;
        for (const d of ['normal', 'hard', 'extreme'] as const) {
          const raw = row.charts[d];
          if (!raw) continue;
          const chart = parseChart(raw);
          HANDS.forEach((h, hi) => {
            for (let seed = 1; seed <= SEEDS; seed++) {
              const s = runTouches(chart, handsPlay(chart, seed * 131 + hi * 7 + d.length, h));
              plays++;
              notes += chart.notes.length;
              const ms = missesOf(chart, s);
              if (ms.length) problems.push(`${row.meta.title} ${d} mão ${hi} partida ${seed}: ${ms.length} erros: ${ms.slice(0, 3).map((m) => describeMiss(chart, s, m)).join(', ')}`);
            }
          });
        }
      }
      const byHand = [0, 1, 2, 3].map((hi) => problems.filter((x) => x.includes(`mão ${hi} `)).length);
      const kinds: Record<string, number> = {};
      for (const x of problems) for (const m of x.matchAll(/(hold|tap|swipe|stage)@[^\]]*\]/g)) {
        const k = m[0].replace(/@[0-9.]+\/p\d/, '').replace(/ fim [0-9.]+/, '').replace(/ (up|down|left|right|upLeft|upRight|downLeft|downRight)( |$)/, ' seta$2');
        kinds[k] = (kinds[k] ?? 0) + 1;
      }
      console.log(`partidas ${plays}, notas tocadas ${notes}, com erro ${problems.length}; por mão ${byHand.join('/')}; ${JSON.stringify(kinds)}`);
      expect(problems.slice(0, 40)).toEqual([]);
    }, 3_600_000);
  }
});
