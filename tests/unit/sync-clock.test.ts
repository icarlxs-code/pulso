// Relógio e julgamento independentes do FPS: simula o relógio de áudio (em degraus, com jitter) e quadros a
// 30/60/90/120 fps com travadas. Mede o erro do relógio de desenho e confere que o julgamento não muda.
import { describe, expect, it } from 'vitest';
import { RenderClock } from '../../src/game/clock';
import { GameSession } from '../../src/game/engine/session';
import { buildAutoplay } from '../../src/game/engine/autoplay';
import { parseChart } from '../../src/game/engine/chart';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { makeTestTrack } from '../../src/analysis/testbench';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Relógio de áudio visto pelo jogo: avança em blocos de `quantumMs`, com jitter de leitura. */
function audioClock(trueS: number, quantumMs: number, jitterMs: number, r: () => number): number {
  const q = quantumMs / 1000;
  return Math.floor(trueS / q) * q + (r() - 0.5) * (jitterMs / 1000);
}

function simulate(fps: number, opts: { quantumMs: number; jitterMs: number; hitches: number[]; seconds: number }) {
  const r = rng(fps * 7 + opts.quantumMs);
  const clock = new RenderClock();
  const errs: number[] = [];
  let perf = 0;
  const frame = 1000 / fps;
  let hi = 0;
  while (perf < opts.seconds * 1000) {
    // quadro com variação de ±15% e travadas programadas
    let dt = frame * (0.85 + 0.3 * r());
    if (hi < opts.hitches.length && perf >= opts.hitches[hi] * 1000) dt += [80, 250, 600][hi++ % 3];
    perf += dt;
    const trueS = perf / 1000;
    const shown = clock.tick(audioClock(trueS, opts.quantumMs, opts.jitterMs, r), perf);
    errs.push(Math.abs(shown - trueS) * 1000);
  }
  const sorted = [...errs].sort((a, b) => a - b);
  return {
    p50: sorted[Math.floor(sorted.length / 2)],
    p99: sorted[Math.floor(sorted.length * 0.99)],
    max: sorted[sorted.length - 1],
    // erro médio dos últimos 2 s (sem deriva acumulada)
    tail: errs.slice(-fps * 2).reduce((a, b) => a + b, 0) / (fps * 2),
  };
}

describe('relógio de desenho independente do FPS', () => {
  for (const fps of [30, 60, 90, 120]) {
    for (const quantumMs of [2.67, 10.67]) {
      it(`${fps} fps, áudio em blocos de ${quantumMs} ms, com travadas`, () => {
        const m = simulate(fps, { quantumMs, jitterMs: 1.5, hitches: [5, 12, 20], seconds: 30 });
        console.log(`${fps}fps q${quantumMs}: p50 ${m.p50.toFixed(2)} p99 ${m.p99.toFixed(2)} max ${m.max.toFixed(2)} final ${m.tail.toFixed(2)} ms`);
        // depois de cada travada o relógio salta para o áudio: nunca mais que um bloco + jitter de erro
        expect(m.p99).toBeLessThan(quantumMs + 3);
        expect(m.max).toBeLessThan(40);
        expect(m.tail).toBeLessThan(quantumMs);
      });
    }
  }
});

describe('julgamento independente da cadência de quadros', () => {
  const tr = makeTestTrack('bateria');
  const chart = parseChart(generateChart(analyze(tr.pcm, tr.sampleRate), 'extreme', 'bateria'));
  const r = rng(3);
  // jogador "humano": cada ação com desvio aleatório de ±40 ms
  const inputs = buildAutoplay(chart).map((x) => ({ ...x, t: x.t + (r() - 0.5) * 0.12 })).sort((a, b) => a.t - b.t);

  function play(fps: number, hitchAt = -1) {
    const s = new GameSession(chart);
    let i = 0;
    const deltas: string[] = [];
    for (let t = 0; t < chart.duration + 1; t += 1 / fps) {
      let ft = t;
      if (hitchAt > 0 && t > hitchAt && t < hitchAt + 0.5) continue; // meio segundo sem quadros
      // eventos de toque chegam antes do quadro (ordem do navegador), cada um com o próprio carimbo
      while (i < inputs.length && inputs[i].t <= ft) {
        const a = inputs[i++];
        if (a.type === 'down') s.pointerDown(a.id, a.t, a.laneX);
        else if (a.type === 'move') s.pointerMove(a.id, a.t, a.laneX);
        else if (a.type === 'up') s.pointerUp(a.id, a.t, a.laneX);
        else s.flick(a.id, a.t, a.angle ?? 0);
      }
      s.update(ft);
      for (const e of s.drainEvents()) if (e.type === 'judge') deltas.push(`${e.note.id}:${e.part}:${e.judgment}:${Math.round(e.deltaMs * 1000)}`);
    }
    return { stats: s.stats(), deltas: deltas.sort() };
  }

  it('30, 60, 90, 120 fps e travada de 500 ms dão o mesmo resultado', () => {
    const base = play(60);
    for (const fps of [30, 90, 120]) {
      const o = play(fps);
      expect(o.stats.counts).toEqual(base.stats.counts);
      expect(o.stats.score).toBe(base.stats.score);
      expect(o.deltas).toEqual(base.deltas);
    }
    const h = play(60, 20);
    expect(h.stats.counts).toEqual(base.stats.counts);
    expect(h.deltas).toEqual(base.deltas);
    // diferencia adiantado e atrasado
    expect(base.stats.early + base.stats.late).toBeGreaterThan(0);
  });
});

describe('ajuste fino automático da latência', async () => {
  const { autoAdjust } = await import('../../src/game/calibration');
  it('corrige metade de um desvio consistente, sem passar de 25 ms', () => {
    const late = Array.from({ length: 60 }, (_, i) => 30 + ((i * 7) % 11) - 5);
    expect(autoAdjust(late)).toBe(15);
    const veryLate = late.map((v) => v + 80);
    expect(autoAdjust(veryLate)).toBe(25);
    expect(autoAdjust(late.map((v) => -v))).toBe(-15);
  });
  it('não mexe com poucos toques, desvio pequeno ou toques espalhados', () => {
    expect(autoAdjust(Array.from({ length: 20 }, () => 30))).toBe(0);
    expect(autoAdjust(Array.from({ length: 60 }, (_, i) => (i % 2 ? 4 : -3)))).toBe(0);
    expect(autoAdjust(Array.from({ length: 60 }, (_, i) => (i % 2 ? 120 : -100) + 10))).toBe(0);
  });
});
