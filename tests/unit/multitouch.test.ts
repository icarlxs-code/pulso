import { describe, expect, it } from 'vitest';
import { GameSession, type GameEvent } from '../../src/game/engine/session';
import type { RawNote } from '../../src/game/engine/chart';
import { at, makeChart } from './helpers';

function judges(events: GameEvent[]) {
  return events.filter((e) => e.type === 'judge').map((e) => (e.type === 'judge' ? `${e.part}:${e.judgment}` : ''));
}

describe('vários dedos', () => {
  it('nota única em outra pista é julgada enquanto outro dedo segura um hold', () => {
    const s = new GameSession(
      makeChart(
        [
          { b: 0, l: 0, k: 'hold', e: 4 },
          { b: 2, l: 2, k: 'tap' },
        ],
        'hard',
      ),
      { missPenalty: 'reset' },
    );
    s.pointerDown(1, at(0), 0); // segura o hold na pista 0
    s.pointerDown(2, at(2), 2); // toque único na pista 2 com o outro dedo
    const ev = s.drainEvents();
    expect(judges(ev)).toEqual(['head:perfectPlus', 'note:perfectPlus']);
    expect(ev.some((e) => e.type === 'emptyTap')).toBe(false);
  });
});
