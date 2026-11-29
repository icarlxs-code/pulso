// Teste rigoroso: um jogador humano simulado (dois polegares, com imperfeições reais) joga charts densos
// gerados pelo próprio gerador. Toda nota é tocada do jeito certo, com variação humana; nenhuma pode virar erro.
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { holdXAt, parseChart } from '../../src/game/engine/chart';
import { GameSession } from '../../src/game/engine/session';
import { planThumbs } from '../../src/game/engine/thumbs';
import { makeTestTrack } from '../../src/analysis/testbench';
import { DIR_ANGLE, type Chart, type HoldNote } from '../../src/game/engine/types';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

type Ev = { t: number; k: 'down' | 'move' | 'up' | 'flick'; id: number; x: number; a?: number };

/** Ações de um jogador com dois polegares, com variação humana. */
function play(chart: Chart, seed: number, style: { jitter: number; edge: boolean; roll: number; keepDown: number }): Ev[] {
  const r = rng(seed);
  const { thumbOf } = planThumbs(chart);
  const ev: Ev[] = [];
  let id = 1;
  const lastEnd: Record<number, { t: number; id: number; x: number } | null> = { 0: null, 1: null };
  const jit = () => (r() * 2 - 1) * style.jitter;
  const pos = (lane: number) => {
    // fora do centro; nas pistas das pontas o polegar às vezes fica além da pista (borda da tela)
    let off = (r() * 2 - 1) * 0.42;
    if (style.edge && lane !== 1 && r() < 0.3) off = (lane === 0 ? -1 : 1) * (0.5 + r() * 0.35);
    return lane + off;
  };
  for (const n of chart.notes) {
    const th = thumbOf.get(n.index) ?? 0;
    const prev = lastEnd[th];
    const t = n.t + jit();
    if (n.kind === 'swipe') {
      const fid = id++;
      const x = pos(n.lane);
      const t0 = t - 0.02 - r() * 0.03;
      ev.push({ t: t0, k: 'down', id: fid, x });
      const a = DIR_ANGLE[n.dir] + (r() * 2 - 1) * 25;
      ev.push({ t, k: 'flick', id: fid, x, a });
      ev.push({ t: t + 0.04 + r() * 0.05, k: 'up', id: fid, x });
      lastEnd[th] = null;
      continue;
    }
    if (n.kind === 'hold') {
      const h = n as HoldNote;
      // sem levantar: o mesmo dedo que acabou de soltar a barra anterior desliza para esta
      let fid: number;
      if (prev && n.t - prev.t < 0.6 && r() < style.keepDown) {
        fid = prev.id;
        ev.push({ t: t - 0.005, k: 'move', id: fid, x: pos(n.lane) });
        // a soltura agendada da barra anterior é cancelada
        const k = ev.findIndex((e) => e.k === 'up' && e.id === fid);
        if (k >= 0) ev.splice(k, 1);
      } else {
        fid = id++;
        ev.push({ t, k: 'down', id: fid, x: pos(n.lane) });
      }
      for (let tt = n.t + 0.05; tt < h.end; tt += 0.04) ev.push({ t: tt, k: 'move', id: fid, x: holdXAt(h, tt) + (r() * 2 - 1) * 0.3 });
      const endX = holdXAt(h, h.end);
      if (h.endDir) {
        ev.push({ t: h.end + jit() * 0.6, k: 'flick', id: fid, x: endX, a: DIR_ANGLE[h.endDir] + (r() * 2 - 1) * 20 });
        ev.push({ t: h.end + 0.08, k: 'up', id: fid, x: endX });
        lastEnd[th] = null;
      } else {
        const tu = h.end + 0.01 + r() * 0.08;
        ev.push({ t: tu, k: 'up', id: fid, x: endX });
        lastEnd[th] = { t: h.end, id: fid, x: endX };
      }
      continue;
    }
    const fid = id++;
    const x = pos(n.lane);
    ev.push({ t, k: 'down', id: fid, x });
    const tu = t + 0.04 + r() * 0.06;
    // polegar escorrega ao soltar (gera arrasto que não é para nenhuma nota)
    if (r() < style.roll) ev.push({ t: tu - 0.01, k: 'flick', id: fid, x, a: r() * 360 });
    ev.push({ t: tu, k: 'up', id: fid, x });
    lastEnd[th] = null;
  }
  // terceiro e quarto dedo: toques soltos longe das notas e um dedo apoiado
  const end = chart.notes[chart.notes.length - 1].t;
  for (let t = 1; t < end; t += 1.7 + r()) {
    const lane = Math.floor(r() * 3);
    if (chart.notes.some((n) => Math.abs(n.t - t) < 0.5)) continue;
    const fid = 5000 + id++;
    ev.push({ t, k: 'down', id: fid, x: lane }, { t: t + 0.06, k: 'up', id: fid, x: lane });
  }
  ev.push({ t: 0.5, k: 'down', id: 9999, x: -0.9 }, { t: end + 1, k: 'up', id: 9999, x: -0.9 });
  return ev.sort((a, b) => a.t - b.t);
}

function run(chart: Chart, evs: Ev[]) {
  const s = new GameSession(chart, { failOnMiss: false });
  let k = 0;
  const end = chart.notes[chart.notes.length - 1].t + 2;
  for (let t = 0; t < end; t += 1 / 60) {
    while (k < evs.length && evs[k].t <= t) {
      const e = evs[k++];
      if (e.k === 'down') s.pointerDown(e.id, e.t, e.x);
      else if (e.k === 'move') { s.pointerMove(e.id, e.t, e.x); }
      else if (e.k === 'up') s.pointerUp(e.id, e.t, e.x);
      else s.flick(e.id, e.t, e.a!, e.x);
    }
    s.update(t);
  }
  return s;
}

const TRACKS = ['bateria', 'rapidos', 'melodia', 'sincope', 'acelerando'];
describe('jogador humano simulado em charts densos', () => {
  for (const id of TRACKS) {
    it(`${id}: nenhum erro em nota tocada (Normal, Difícil, Extremo; 8 jogadores diferentes)`, () => {
      const tr = makeTestTrack(id);
      const a = analyze(tr.pcm, tr.sampleRate);
      const problems: string[] = [];
      for (const d of ['normal', 'hard', 'extreme'] as const) {
        const chart = parseChart(generateChart(a, d, id));
        for (let seed = 1; seed <= 8; seed++) {
          const style = { jitter: 0.04 + (seed % 3) * 0.015, edge: seed % 2 === 0, roll: 0.35, keepDown: seed % 4 === 0 ? 1 : 0.5 };
          const s = run(chart, play(chart, seed * 97 + d.length, style));
          const misses = chart.notes.filter((_, i) => s.states[i].judgment === 'miss' || s.states[i].tailJudgment === 'miss');
          if (misses.length) problems.push(`${d} jogador ${seed}: ${misses.map((m) => `${m.kind}@${m.t.toFixed(3)}/p${m.lane}`).slice(0, 4).join(', ')}`);
        }
      }
      expect(problems).toEqual([]);
    }, 120_000);
  }
});
