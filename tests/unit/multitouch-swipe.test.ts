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

describe('segurando nota longa e tocando outra tecla (iPhone, 01/12)', () => {
  it('toque do polegar livre visto meia pista ao lado ainda acerta a tecla da hora (não vira toque fora)', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 2, l: 1, k: 'tap' }], 'extreme'), { failOnMiss: true });
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(2) + 0.01, 1.7); // dedo visto quase na pista da direita
    expect(s.failed).toBe(false);
    expect(s.states[1].status).toBe('hit');
    expect(s.states[0].status).toBe('holding');
  });
  it('sem nota longa segurada, a regra contra tocar fora continua', () => {
    const s = new GameSession(makeChart([{ b: 2, l: 1, k: 'tap' }], 'extreme'), { failOnMiss: true });
    s.pointerDown(2, at(2) + 0.01, 1.7);
    expect(s.failed).toBe(true);
  });
});

describe('arrasto da nota longa tem de seguir o caminho (01/12)', () => {
  it('nota longa em curva: levar o dedo para a outra pista bem antes da curva erra', () => {
    // curva da pista 0 para a 1 entre as batidas 2 e 3
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'hold', e: 4, p: [[2, 0], [3, 1]] }], 'extreme'), { failOnMiss: true });
    s.pointerDown(1, at(0), 0);
    // dedo já na pista 1 meio segundo antes de a curva começar
    for (let tt = at(1); tt < at(4); tt += 0.02) {
      s.pointerMove(1, tt, 1);
      s.update(tt);
    }
    expect(s.states[0].tailJudgment).toBe('miss');
  });
  it('nota longa em curva seguida no tempo certo vale', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'hold', e: 4, p: [[2, 0], [3, 1]] }], 'extreme'), { failOnMiss: true });
    s.pointerDown(1, at(0), 0);
    for (let tt = at(0); tt < at(4); tt += 0.02) {
      const b = (tt - at(0)) / (at(1) - at(0));
      s.pointerMove(1, tt, b < 2 ? 0 : b > 3 ? 1 : b - 2);
      s.update(tt);
    }
    s.pointerUp(1, at(4) + 0.01, 1);
    expect(s.failed).toBe(false);
    expect(s.states[0].tailJudgment).toBe('perfectPlus');
  });
  it('seta no fim da longa: arrastar muito antes não termina a nota; soltar assim é erro', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'hold', e: 4, d: 'right' }], 'extreme'), { failOnMiss: true });
    s.pointerDown(1, at(0), 1);
    s.update(at(4) - 0.4);
    s.flick(1, at(4) - 0.4, 0, 1.2); // 400 ms antes do fim
    expect(s.states[0].status).toBe('holding');
    s.pointerUp(1, at(4) - 0.35, 1.3);
    expect(s.states[0].tailJudgment).toBe('miss');
  });
});
