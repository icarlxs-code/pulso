// Velocidade por fase (medida nos vídeos de referência) e gerador de notas por fase.
import { describe, expect, it } from 'vitest';
import { ScrollMap, STAGE_SPEED } from '../../src/game/engine/scroll';
import { analyze } from '../../src/analysis/analyzer';
import { generateChart } from '../../src/analysis/generate';
import { parseChart, type RawChart } from '../../src/game/engine/chart';
import { makeTestTrack } from '../../src/analysis/testbench';
import { chartIsStale, GENERATOR_VERSION } from '../../src/analysis/version';

describe('velocidade das teclas por fase', () => {
  const m = new ScrollMap([10, 25, 43, 72, 118]);
  it('acelera em degraus a cada nota de fase e nunca volta', () => {
    expect(m.speed(5)).toBeCloseTo(STAGE_SPEED[0]);
    expect(m.speed(20)).toBeCloseTo(STAGE_SPEED[1]);
    expect(m.speed(30)).toBeCloseTo(STAGE_SPEED[2]);
    expect(m.speed(50)).toBeCloseTo(STAGE_SPEED[3]);
    expect(m.speed(100)).toBeCloseTo(STAGE_SPEED[4]);
    let prev = 0;
    for (let t = 0; t < 130; t += 0.05) {
      const v = m.speed(t);
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
  });
  it('a posição é contínua (nenhuma tecla pula na tela) e a inversa é exata', () => {
    let prev = m.pos(0);
    for (let t = 0.01; t < 130; t += 0.01) {
      const p = m.pos(t);
      expect(p - prev).toBeGreaterThan(0);
      expect(p - prev).toBeLessThan(0.01 * 1.33 + 1e-9);
      prev = p;
      expect(m.timeAt(p)).toBeCloseTo(t, 6);
    }
  });
});

describe('gerador de notas', () => {
  const tr = makeTestTrack('bateria');
  const a = analyze(tr.pcm, tr.sampleRate);
  it('versão nova: charts antigos são refeitos', () => {
    expect(chartIsStale('1.0.0+a2.1.0')).toBe(true);
    expect(chartIsStale(undefined)).toBe(true);
    expect(chartIsStale(`${GENERATOR_VERSION}+a2.1.0`)).toBe(false);
  });
  it('determinístico e cada tecla num ataque real do áudio (na grade da música, até 45 ms dele)', () => {
    const c1 = generateChart(a, 'extreme', 'x');
    const c2 = generateChart(a, 'extreme', 'x');
    expect(JSON.stringify(c1)).toBe(JSON.stringify(c2));
    const c = parseChart(c1 as RawChart);
    const on = a.onsets.map((o) => o.t);
    for (const n of c.notes) {
      if (n.kind === 'stage') continue;
      const d = Math.min(...on.map((t) => Math.abs(t - n.t)));
      expect(d * 1000).toBeLessThan(46);
    }
  });
  it('Extremo > Difícil > Normal em quantidade de teclas', () => {
    const count = (d: 'normal' | 'hard' | 'extreme') => generateChart(a, d, 'x').notes.length;
    expect(count('extreme')).toBeGreaterThan(count('hard'));
    expect(count('hard')).toBeGreaterThan(count('normal'));
  });
  it('mesma pista: uma tecla nunca encosta na outra na tela', () => {
    for (const d of ['normal', 'hard', 'extreme'] as const) {
      const c = parseChart(generateChart(a, d, 'x'));
      const block = c.approach * 0.235;
      for (const L of [0, 1, 2]) {
        const ns = c.notes.filter((n) => n.lane === L);
        for (let i = 1; i < ns.length; i++) {
          const prevEnd = ns[i - 1].kind === 'hold' ? (ns[i - 1] as { end: number }).end : ns[i - 1].t;
          expect(ns[i].t - prevEnd, `${d} pista ${L}`).toBeGreaterThan(block);
        }
      }
    }
  });
  it('quatro trocas de fase e a nota final, nenhuma removida', () => {
    for (const d of ['normal', 'hard', 'extreme'] as const) {
      expect(generateChart(a, d, 'x').notes.filter((n) => n.k === 'stage').length).toBe(5);
    }
  });
});

describe('voz na grade', async () => {
  const { quantizeVocal } = await import('../../src/analysis/motor');
  const beats = Array.from({ length: 40 }, (_, i) => 1 + i * 0.42);
  it('sílaba perto da colcheia vai para ela; longe da grade fica como foi cantada', () => {
    expect(quantizeVocal(beats, 1 + 0.21 + 0.05)).toBeCloseTo(1.21, 6);
    expect(quantizeVocal(beats, 1 + 0.42 * 3 + 0.03)).toBeCloseTo(1 + 0.42 * 3, 6);
    expect(quantizeVocal(beats, 1 + 0.42 * 5 + 0.105)).toBeCloseTo(1 + 0.42 * 5.25, 6);
    const slow = Array.from({ length: 40 }, (_, i) => 1 + i * 0.8);
    expect(quantizeVocal(slow, 1 + 0.8 * 7 + 0.29)).toBeCloseTo(1 + 0.8 * 7 + 0.29, 6);
  });
});

describe('quantidade de notas vem da própria música', () => {
  it('música rápida e cheia tem bem mais notas por segundo que música lenta e esparsa', () => {
    const perSec = (id: string, d: 'normal' | 'hard' | 'extreme') => {
      const tr = makeTestTrack(id);
      const a = analyze(tr.pcm, tr.sampleRate);
      const c = parseChart(generateChart(a, d, id) as RawChart);
      const ns = c.notes.filter((n) => n.kind !== 'stage');
      return ns.length / (ns[ns.length - 1].t - ns[0].t);
    };
    for (const d of ['normal', 'hard', 'extreme'] as const) {
      expect(perSec('rapidos', d)).toBeGreaterThan(perSec('melodia', d) * 1.25);
    }
  }, 60_000);
});
