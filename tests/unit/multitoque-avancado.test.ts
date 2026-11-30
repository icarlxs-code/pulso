// Vários dedos ao mesmo tempo (2, 3, 4) e transições entre gestos com o mesmo dedo.
import { describe, expect, it } from 'vitest';
import { GameSession, type GameEvent } from '../../src/game/engine/session';
import type { RawNote } from '../../src/game/engine/chart';
import { at, makeChart } from './helpers';

function judges(events: GameEvent[]) {
  return events.filter((e) => e.type === 'judge').map((e) => (e.type === 'judge' ? `${e.note.index}:${e.part}:${e.judgment}` : ''));
}
const mk = (notes: RawNote[]) => new GameSession(makeChart(notes, 'extreme'), { failOnMiss: true });
/** Avança o tempo em passos de quadro (60 fps). */
function run(s: GameSession, from: number, to: number) {
  for (let t = from; t <= to + 1e-9; t += 1 / 60) s.update(t);
}

describe('vários dedos ao mesmo tempo', () => {
  it('2 dedos certos acertam a dupla; dedos extras em pistas sem tecla são erro (não "ajudam")', () => {
    const ok = mk([{ b: 0, l: 0, k: 'tap' }, { b: 0, l: 2, k: 'tap' }]);
    ok.pointerDown(1, at(0), 0.1);
    ok.pointerDown(3, at(0) + 0.006, 1.95);
    run(ok, at(0), at(0) + 1);
    expect(judges(ok.drainEvents())).toEqual(['0:note:perfectPlus', '1:note:perfectPlus']);
    expect(ok.failed).toBe(false);
    const extra = mk([{ b: 0, l: 0, k: 'tap' }, { b: 0, l: 2, k: 'tap' }]);
    extra.pointerDown(1, at(0), 0.1);
    extra.pointerDown(2, at(0) + 0.004, 1.15); // pista do meio, sem tecla
    expect(extra.failed).toBe(true);
  });

  it('segurando uma barra, outro dedo segura outra barra e um terceiro desliza para baixo', () => {
    const s = mk([
      { b: 0, l: 0, k: 'hold', e: 4 },
      { b: 1, l: 2, k: 'hold', e: 4 },
      { b: 2, l: 1, k: 'swipe', d: 'down' },
    ]);
    s.pointerDown(1, at(0), 0);
    run(s, at(0), at(1) - 0.01);
    s.pointerDown(2, at(1), 2);
    run(s, at(1), at(2) - 0.02);
    s.pointerDown(3, at(2) - 0.02, 1);
    s.pointerMove(3, at(2), 1.02);
    s.flick(3, at(2), 270);
    s.pointerUp(3, at(2) + 0.04, 1);
    run(s, at(2), at(4) + 0.05);
    s.pointerUp(1, at(4) + 0.06, 0);
    s.pointerUp(2, at(4) + 0.06, 2);
    const j = judges(s.drainEvents());
    expect(j).toContain('2:note:perfectPlus');
    expect(j.filter((x) => x.includes('tail')).every((x) => x.endsWith('perfectPlus'))).toBe(true);
    expect(s.failed).toBe(false);
  });

  it('três barras ao mesmo tempo, uma por dedo, soltas em ordem diferente', () => {
    const s = mk([
      { b: 0, l: 0, k: 'hold', e: 2 },
      { b: 0, l: 1, k: 'hold', e: 3 },
      { b: 0, l: 2, k: 'hold', e: 4 },
    ]);
    s.pointerDown(7, at(0), 2);
    s.pointerDown(5, at(0), 0);
    s.pointerDown(6, at(0), 1);
    run(s, at(0), at(4) + 0.05);
    s.pointerUp(6, at(4) + 0.1, 1);
    s.pointerUp(7, at(4) + 0.1, 2);
    s.pointerUp(5, at(4) + 0.1, 0);
    const j = judges(s.drainEvents());
    expect(j.filter((x) => x.endsWith('perfectPlus')).length).toBe(6);
    expect(s.failed).toBe(false);
  });
});

describe('o mesmo dedo passando de um gesto para outro', () => {
  it('nota longa e depois outra nota longa na pista vizinha: solta e toca de novo, as duas valem', () => {
    const s = mk([{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.6, l: 1, k: 'hold', e: 4 }]);
    s.pointerDown(1, at(0), 0);
    run(s, at(0), at(2) + 0.02);
    s.pointerUp(1, at(2) + 0.03, 0);
    s.pointerDown(2, at(2.6) + 0.01, 1);
    run(s, at(2.6), at(4) + 0.05);
    const j = judges(s.drainEvents());
    expect(j).toEqual(['0:head:perfectPlus', '0:tail:perfectPlus', '1:head:perfectPlus', '1:tail:perfectPlus']);
    expect(s.failed).toBe(false);
  });

  it('nota longa e outra logo depois na mesma pista: o toque novo pega a segunda (nada começa sozinho)', () => {
    const notes = [{ b: 0, l: 1, k: 'hold', e: 2 }, { b: 2.75, l: 1, k: 'hold', e: 4 }] as const;
    const s = mk([...notes] as never);
    s.pointerDown(1, at(0), 1);
    run(s, at(0), at(2) + 0.02);
    s.pointerUp(1, at(2) + 0.04, 1);
    s.pointerDown(2, at(2.75) - 0.02, 1);
    run(s, at(2.75), at(4) + 0.05);
    expect(judges(s.drainEvents())).toEqual(['0:head:perfectPlus', '0:tail:perfectPlus', '1:head:perfectPlus', '1:tail:perfectPlus']);
    expect(s.failed).toBe(false);
    // sem tocar de novo (dedo parado na tela) a segunda não começa sozinha: ela passa e erra
    const parado = mk([...notes] as never);
    parado.pointerDown(1, at(0), 1);
    run(parado, at(0), at(4) + 0.05);
    expect(parado.states[1].judgment).toBe('miss');
  });

  it('segurando a barra e já deslizando para baixo para a tecla de arrastar logo depois', () => {
    const s = mk([{ b: 0, l: 1, k: 'hold', e: 2 }, { b: 2.2, l: 1, k: 'swipe', d: 'down' }]);
    s.pointerDown(1, at(0), 1);
    run(s, at(0), at(2) - 0.06);
    s.flick(1, at(2.2) - 0.03, 268); // ainda na barra, desliza para baixo
    s.pointerUp(1, at(2.2), 1);
    run(s, at(2.2), at(3));
    const j = judges(s.drainEvents());
    expect(j[0]).toBe('0:head:perfectPlus');
    expect(j.some((x) => x.startsWith('0:tail:') && !x.endsWith('miss'))).toBe(true);
    expect(j).toContain('1:note:perfectPlus');
    expect(s.failed).toBe(false);
  });

  it('barra termina e o mesmo dedo desliza para a direita numa tecla de arrastar da pista vizinha', () => {
    const s = mk([{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.5, l: 1, k: 'swipe', d: 'right' }]);
    s.pointerDown(1, at(0), 0);
    run(s, at(0), at(2.5) - 0.03);
    s.pointerMove(1, at(2.5) - 0.02, 0.4);
    s.flick(1, at(2.5) - 0.02, 2);
    s.pointerUp(1, at(2.5) + 0.05, 0.9);
    run(s, at(2.5), at(3.5));
    expect(judges(s.drainEvents())).toContain('1:note:perfectPlus');
    expect(s.failed).toBe(false);
  });

  it('um dedo encostado parado em outra pista não toca teclas sozinho', () => {
    const s = new GameSession(makeChart([{ b: 1, l: 2, k: 'tap' }], 'extreme'));
    s.pointerDown(9, at(0), 2); // dedo pousado na pista 2 antes da tecla
    run(s, at(0), at(2));
    expect(judges(s.drainEvents())).toEqual(['0:note:miss']);
  });
});
