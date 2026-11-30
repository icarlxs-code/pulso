import { describe, expect, it } from 'vitest';
import { GameSession, type GameEvent } from '../../src/game/engine/session';
import { at, makeChart } from './helpers';

function judges(events: GameEvent[]) {
  return events.filter((e) => e.type === 'judge').map((e) => (e.type === 'judge' ? `${e.part}:${e.judgment}` : ''));
}

describe('arrastar com um dedo enquanto outro segura um hold', () => {
  it('arrasto para cima é julgado mesmo com hold segurado na outra pista', () => {
    const s = new GameSession(
      makeChart([{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 2, l: 2, k: 'swipe', d: 'up' }], 'hard'),
      { missPenalty: 'reset' },
    );
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(2) - 0.02, 2);
    s.flick(2, at(2) + 0.01, 90);
    const ev = s.drainEvents();
    expect(judges(ev)).toContain('note:perfectPlus');
  });
});

describe('toque em outra pista perto de um arrastar', () => {
  it('segurando uma nota longa, o outro dedo arrasta na pista da tecla de arrastar: vale', () => {
    const s = new GameSession(
      makeChart([{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 2, l: 2, k: 'swipe', d: 'up' }], 'hard'),
      { missPenalty: 'reset', failOnMiss: true },
    );
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(2) - 0.03, 2);
    s.flick(2, at(2) + 0.02, 90);
    const ev = s.drainEvents();
    expect(judges(ev)).toContain('note:perfectPlus');
    expect(s.failed).toBe(false);
  });

  it('o outro dedo encostando na pista do meio (sem tecla) erra, mesmo que deslize na direção certa', () => {
    const s = new GameSession(
      makeChart([{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 2, l: 2, k: 'swipe', d: 'up' }], 'hard'),
      { missPenalty: 'reset', failOnMiss: true },
    );
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(2) - 0.03, 1);
    expect(s.failed).toBe(true);
  });
});
