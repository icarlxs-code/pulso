import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { parseChart, validateChart } from '../../src/game/engine/chart';
import { GameSession } from '../../src/game/engine/session';
import { buildAutoplay, feedAutoplay } from '../../src/game/engine/autoplay';

const ROOT = join(__dirname, '..', '..');

function decode(file: string, sr = 44100): Float32Array {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'], {
    maxBuffer: 1 << 28,
  });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

let ffmpeg = true;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
} catch {
  ffmpeg = false;
}

// Gabarito: faixas originais com BPM e tempos de eventos exatos (renderizadas pelo próprio projeto).
const SONGS = [
  { id: 'neon-carioca', bpm: 124 },
  { id: 'mare-alta', bpm: 108 },
  { id: 'brasa', bpm: 140 },
];

describe.skipIf(!ffmpeg)('analisador de música (gabarito: faixas originais)', () => {
  for (const s of SONGS) {
    it(`${s.id}: BPM, fase da grade, ataques e charts jogáveis`, () => {
      const pcm = decode(join(ROOT, 'public', 'songs', s.id, 'audio.mp3'));
      const a = analyze(pcm, 44100);
      // BPM exato (ou metade/dobro, que dá a mesma grade de batidas)
      const ratio = a.bpm / s.bpm;
      const err = Math.min(Math.abs(ratio - 1), Math.abs(ratio - 2), Math.abs(ratio - 0.5));
      expect(err).toBeLessThan(0.003);
      // a grade detectada cai nas batidas verdadeiras (batida 0 da faixa em 0,25 s)
      const spb = 60 / s.bpm;
      const ph = (((a.offset - 0.25) / spb) % 1 + 1) % 1;
      const phaseErrMs = Math.min(ph, 1 - ph) * spb * 1000;
      expect(phaseErrMs).toBeLessThan(12);
      // ataques detectados x eventos verdadeiros: desvio mediano pequeno e sem viés
      const evPath = join(ROOT, 'tools', 'music', 'out', `${s.id}.events.json`);
      if (existsSync(evPath)) {
        const truth: number[] = JSON.parse(readFileSync(evPath, 'utf-8')).events.map((e: { t: number }) => e.t);
        const strong = a.onsets.filter((o) => o.strength > 0.4);
        const d = strong.map((o) => {
          let best = Infinity;
          for (const t of truth) if (Math.abs(o.t - t) < Math.abs(best)) best = o.t - t;
          return best;
        }).filter((x) => Math.abs(x) < 0.06).sort((p, q) => p - q);
        const median = d[Math.floor(d.length / 2)] * 1000;
        const within = d.filter((x) => Math.abs(x) < 0.02).length / strong.length;
        console.log(`${s.id}: BPM ${a.bpm.toFixed(2)} fase ${phaseErrMs.toFixed(1)} ms, viés ${median.toFixed(1)} ms, ${(within * 100).toFixed(0)}% a <20 ms`);
        expect(Math.abs(median)).toBeLessThan(8);
        expect(within).toBeGreaterThan(0.75);
      }
      for (const diff of ['normal', 'hard', 'extreme'] as const) {
        const raw = generateChart(a, diff, s.id);
        const chart = parseChart(raw);
        expect(validateChart(chart).filter((i) => i.level === 'error')).toEqual([]);
        expect(chart.notes.filter((n) => n.kind === 'hold').length).toBeGreaterThan(0);
        const ses = new GameSession(chart);
        feedAutoplay(ses, buildAutoplay(chart), 0, chart.duration);
        expect(ses.stats().completed).toBe(true);
      }
    }, 120_000);
  }

  // celulares e navegadores decodificam a 48 kHz; placas de som podem usar 96 kHz
  it('mesmo resultado em 22,05 / 32 / 48 / 96 kHz', () => {
    for (const sr of [22050, 32000, 48000, 96000]) {
      const a = analyze(decode(join(ROOT, 'public', 'songs', 'brasa', 'audio.mp3'), sr), sr);
      expect(Math.abs(a.bpm - 140)).toBeLessThan(0.05);
      expect(a.tempo.changes.length).toBe(0);
      const spb = 60 / 140;
      const ph = (((a.offset - 0.25) / spb) % 1 + 1) % 1;
      expect(Math.min(ph, 1 - ph) * spb * 1000).toBeLessThan(3);
    }
  }, 120_000);
});
