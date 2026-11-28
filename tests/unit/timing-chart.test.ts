import { describe, expect, it } from 'vitest';
import { beatPhase, beatToTime, timeToBeat } from '../../src/game/engine/timing';
import { ChartError, holdTicks, holdXAt, parseChart, validateChart } from '../../src/game/engine/chart';
import type { HoldNote, TempoMap } from '../../src/game/engine/types';
import { at, makeChart } from './helpers';

const map: TempoMap = { offset: 0.5, bpm: 120, beatsPerBar: 4, changes: [] };

describe('conversão de BPM e tempo', () => {
  it('converte batidas em segundos com offset', () => {
    expect(beatToTime(map, 0)).toBeCloseTo(0.5);
    expect(beatToTime(map, 4)).toBeCloseTo(2.5);
    expect(beatToTime(map, -1)).toBeCloseTo(0);
  });

  it('é a inversa de timeToBeat', () => {
    for (const b of [0, 1.25, 7, 33.5]) expect(timeToBeat(map, beatToTime(map, b))).toBeCloseTo(b, 9);
  });

  it('suporta mudança de BPM', () => {
    const m: TempoMap = { offset: 0, bpm: 120, beatsPerBar: 4, changes: [{ beat: 8, bpm: 60 }] };
    expect(beatToTime(m, 8)).toBeCloseTo(4); // 8 batidas a 0,5 s
    expect(beatToTime(m, 10)).toBeCloseTo(6); // depois 1 s por batida
    expect(timeToBeat(m, 6)).toBeCloseTo(10);
  });

  it('calcula a fase da batida', () => {
    expect(beatPhase(map, 0.5)).toBeCloseTo(0);
    expect(beatPhase(map, 0.75)).toBeCloseTo(0.5);
  });
});

describe('offset de áudio', () => {
  it('desloca todas as notas pelo offset do chart', () => {
    const a = makeChart([{ b: 4, l: 1, k: 'tap' }], 'hard', 120, 0);
    const b = makeChart([{ b: 4, l: 1, k: 'tap' }], 'hard', 120, 0.25);
    expect(b.notes[0].t - a.notes[0].t).toBeCloseTo(0.25);
  });
});

describe('leitura de chart', () => {
  it('ordena notas, gera ids estáveis e numera fases', () => {
    const c = makeChart([
      { b: 8, l: 2, k: 'stage' },
      { b: 2, l: 0, k: 'tap' },
      { b: 4, l: 1, k: 'swipe', d: 'up' },
      { b: 12, l: 0, k: 'stage' },
    ]);
    expect(c.notes.map((n) => n.kind)).toEqual(['tap', 'swipe', 'stage', 'stage']);
    expect(c.notes[0].id).toBe('hard-0000');
    const stages = c.notes.filter((n) => n.kind === 'stage');
    expect(stages.map((s) => (s.kind === 'stage' ? s.stage : 0))).toEqual([1, 2]);
  });

  it('converte o caminho de um hold curvo e interpola a posição', () => {
    const c = makeChart([{ b: 0, l: 0, k: 'hold', e: 4, p: [[2, 0], [3, 2]] }]);
    const h = c.notes[0] as HoldNote;
    expect(h.path.length).toBe(4);
    expect(holdXAt(h, at(1))).toBeCloseTo(0);
    expect(holdXAt(h, at(2.5))).toBeCloseTo(1);
    expect(holdXAt(h, at(3.5))).toBeCloseTo(2);
  });

  it('gera batidas intermediárias do hold', () => {
    const c = makeChart([{ b: 0, l: 1, k: 'hold', e: 4 }]);
    const ticks = holdTicks(c.notes[0] as HoldNote, c.tempo);
    expect(ticks.length).toBe(3);
    expect(ticks[0]).toBeCloseTo(at(1));
  });

  it('rejeita arquivos inválidos', () => {
    expect(() => makeChart([{ b: 1, l: 5, k: 'tap' }])).toThrow(ChartError);
    expect(() => makeChart([{ b: 1, l: 1, k: 'swipe' }])).toThrow(ChartError);
    expect(() => makeChart([{ b: 2, l: 1, k: 'hold', e: 1 }])).toThrow(ChartError);
    expect(() =>
      parseChart({ format: 2 } as unknown as Parameters<typeof parseChart>[0]),
    ).toThrow(ChartError);
  });
});

describe('validação de chart', () => {
  it('aceita um chart válido', () => {
    const c = makeChart([
      { b: 0, l: 0, k: 'tap' },
      { b: 1, l: 1, k: 'tap' },
      { b: 2, l: 2, k: 'hold', e: 4 },
    ]);
    expect(validateChart(c).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('detecta sobreposição, três ações simultâneas e nota fora da música', () => {
    const c = makeChart([
      { b: 0, l: 0, k: 'hold', e: 4 },
      { b: 2, l: 0, k: 'tap' },
      { b: 6, l: 0, k: 'tap' },
      { b: 6, l: 1, k: 'tap' },
      { b: 6, l: 2, k: 'tap' },
    ]);
    const msgs = validateChart(c).map((i) => i.message);
    expect(msgs.some((m) => m.startsWith('Sobreposição'))).toBe(true);
    expect(msgs).toContain('Mais de duas ações simultâneas');
    const longe = makeChart([{ b: 2000, l: 0, k: 'tap' }]);
    expect(validateChart(longe).map((i) => i.message)).toContain('Nota depois do fim do áudio');
  });
});
