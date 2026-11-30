// Casos de entrada que antes erravam ou encerravam a partida sem o jogador ter errado.
import { describe, expect, it } from 'vitest';
import { GameSession, type GameEvent } from '../../src/game/engine/session';
import { at, makeChart } from './helpers';

function judges(events: GameEvent[]) {
  return events.filter((e) => e.type === 'judge').map((e) => (e.type === 'judge' ? `${e.part}:${e.judgment}` : ''));
}

describe('dois polegares em notas lado a lado', () => {
  it('dedo um pouco fora do centro: os dois toques acertam as duas notas', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'tap' }, { b: 0, l: 1, k: 'tap' }]), { failOnMiss: true });
    s.pointerDown(1, at(0), 0.6); // polegar esquerdo perto da divisa (arredonda para a pista 1)
    s.pointerDown(2, at(0) + 0.01, 1.4); // polegar direito, também no lado da pista 1
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus', 'note:perfectPlus']);
    expect(s.failed).toBe(false);
  });

  it('o toque prefere a nota da própria pista à da pista vizinha', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 0.1, l: 2, k: 'tap' }]));
    s.pointerDown(1, at(0.05), 2);
    s.pointerDown(2, at(0.05) + 0.01, 1);
    const ev = s.drainEvents().filter((e) => e.type === 'judge');
    expect(ev.map((e) => (e.type === 'judge' ? e.note.lane : -1))).toEqual([2, 1]);
  });
});

describe('toque solto do outro polegar', () => {
  it('não rouba a tecla da vizinha nem causa erro em cascata', () => {
    // teclas: pista 1, pista 2, pista 2, arrastar duplo; um toque solto na pista 2 logo antes da primeira
    const s = new GameSession(
      makeChart([
        { b: 0, l: 1, k: 'tap' },
        { b: 0.75, l: 2, k: 'tap' },
        { b: 1.13, l: 2, k: 'tap' },
        { b: 1.5, l: 1, k: 'swipe', d: 'downLeft' },
        { b: 1.5, l: 2, k: 'swipe', d: 'downLeft' },
      ], 'extreme', 120),
      { failOnMiss: true },
    );
    s.pointerDown(1, at(0) + 0.02, 0.68); // polegar esquerdo, fora do centro da pista 1
    s.flick(1, at(0) + 0.05, 302); // escorrega ao soltar
    s.pointerUp(1, at(0) + 0.07, 0.8);
    s.pointerDown(2, at(0.75), 2.34);
    s.flick(2, at(0.75) + 0.03, 302);
    s.pointerUp(2, at(0.75) + 0.05, 2.4);
    s.pointerDown(3, at(1.13), 1.86);
    s.flick(3, at(1.13) + 0.03, 302); // rola para baixo e para a direita perto do arrastar duplo
    s.pointerUp(3, at(1.13) + 0.05, 1.9);
    expect(s.failed).toBe(false);
    const ev = s.drainEvents().filter((e) => e.type === 'judge');
    expect(ev.map((e) => (e.type === 'judge' ? `${e.note.index}:${e.judgment}` : ''))).toEqual(['0:perfectPlus', '1:perfectPlus', '2:perfectPlus']);
  });
});

describe('notas seguidas na mesma pista', () => {
  it('toque atrasado na primeira nota não rouba a segunda', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 0.34, l: 1, k: 'tap' }]), { failOnMiss: true });
    s.pointerDown(1, at(0) + 0.09, 1); // 90 ms atrasado; a segunda está a 80 ms
    s.pointerUp(1, at(0) + 0.12, 1);
    s.pointerDown(2, at(0.34), 1);
    expect(judges(s.drainEvents())).toEqual(['note:great', 'note:perfectPlus']);
  });

  it('primeira nota já perdida: ela erra e o toque vai para a nota que está no ponto', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 0.6, l: 1, k: 'tap' }]));
    s.pointerDown(1, at(0.6), 1); // a primeira passou há 300 ms, a segunda está no ponto
    const ev = s.drainEvents().filter((e) => e.type === 'judge');
    expect(ev.map((e) => (e.type === 'judge' ? `${e.note.index}:${e.judgment}` : ''))).toEqual(['0:miss', '1:perfectPlus']);
  });

  it('toque sem querer longe de qualquer tecla é erro (encerra a partida)', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 0.75, l: 2, k: 'tap' }], 'extreme'), { failOnMiss: true });
    s.pointerDown(99, at(0) - 0.2, 1.99);
    expect(s.failed).toBe(true);
  });
});

describe('arrastos que sobram de outro gesto', () => {
  it('polegar que rola ao soltar uma tecla não erra o arrastar que vem depois', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'tap' }, { b: 0.4, l: 1, k: 'swipe', d: 'up' }]), { failOnMiss: true });
    s.pointerDown(1, at(0), 1);
    s.flick(1, at(0) + 0.05, 270); // escorregou para baixo ao soltar
    s.pointerUp(1, at(0) + 0.07, 1);
    expect(s.failed).toBe(false);
    s.pointerDown(2, at(0.4) - 0.02, 1);
    s.flick(2, at(0.4), 90);
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus', 'note:perfectPlus']);
  });

  it('fim de nota longa com o dedo ainda se mexendo não erra o arrastar da outra pista', () => {
    const s = new GameSession(
      makeChart([{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.3, l: 2, k: 'swipe', d: 'right' }]),
      { failOnMiss: true },
    );
    s.pointerDown(1, at(0), 0);
    s.update(at(2) + 0.01); // a nota longa termina sozinha
    s.flick(1, at(2.3), 180); // o polegar esquerdo ainda desliza para a esquerda
    expect(s.failed).toBe(false);
    s.pointerDown(2, at(2.3) - 0.01, 2);
    s.flick(2, at(2.3) + 0.01, 0);
    expect(judges(s.drainEvents())).toEqual(['head:perfectPlus', 'tail:perfectPlus', 'note:perfectPlus']);
  });

  it('o dedo que encostou na nota de arrastar e deslizou para o lado errado erra', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'swipe', d: 'up' }]));
    s.pointerDown(1, at(0) - 0.01, 1);
    s.flick(1, at(0), 270);
    expect(judges(s.drainEvents())).toEqual(['note:miss']);
  });
});

describe('arrastar enquanto o outro dedo toca', () => {
  it('toque numa pista e arrasto na outra ao mesmo tempo', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'tap' }, { b: 0, l: 2, k: 'swipe', d: 'up' }]), { failOnMiss: true });
    s.pointerDown(2, at(0) - 0.03, 2);
    s.pointerDown(1, at(0), 0);
    s.flick(2, at(0) + 0.01, 92);
    expect(judges(s.drainEvents()).sort()).toEqual(['note:perfectPlus', 'note:perfectPlus']);
  });

  it('dedo que encosta um pouco antes na tecla de arrastar e desliza na hora: vale', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 2, k: 'swipe', d: 'left' }]), { failOnMiss: true });
    s.pointerDown(1, at(0) - 0.25, 2); // encostou 250 ms antes, na pista da tecla
    s.flick(1, at(0) - 0.02, 180);
    expect(judges(s.drainEvents())).toEqual(['note:perfectPlus']);
  });

  it('arrasto feito na pista vizinha não acerta a tecla de arrastar (e o toque fora da tecla é erro)', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 2, k: 'swipe', d: 'left' }]), { failOnMiss: true });
    s.pointerDown(1, at(0) - 0.02, 1);
    s.flick(1, at(0), 180);
    expect(s.states[0].status).toBe('pending');
    expect(s.failed).toBe(true);
  });
});

describe('nota longa', () => {
  it('sair do caminho depois de acertar a cabeça vale como soltar antes (não é erro)', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'hold', e: 4 }]), { failOnMiss: true });
    s.pointerDown(1, at(0), 0);
    s.update(at(1));
    s.pointerMove(1, at(1), 2.2); // o dedo escorregou para longe
    s.update(at(1) + 0.1);
    s.update(at(1) + 0.4);
    expect(s.failed).toBe(false);
    const tail = s.drainEvents().find((e) => e.type === 'judge' && e.part === 'tail');
    expect(tail && tail.type === 'judge' && tail.judgment).not.toBe('miss');
  });

  it('nota longa com seta: segurar até o fim sem deslizar é erro; segurar e deslizar acerta', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 1, k: 'hold', e: 2, d: 'up' }]), { failOnMiss: true });
    s.pointerDown(1, at(0), 1);
    s.update(at(2) + 1);
    expect(s.failed).toBe(true);
    const ok = new GameSession(makeChart([{ b: 0, l: 1, k: 'hold', e: 2, d: 'up' }]), { failOnMiss: true });
    ok.pointerDown(1, at(0), 1);
    ok.update(at(2) - 0.01);
    ok.flick(1, at(2), 92);
    expect(ok.failed).toBe(false);
    expect(ok.states[0].tailJudgment).toBe('perfectPlus');
  });

  it('nota longa em curva: segurar parado sem ir para a outra pista é erro; acompanhar acerta', () => {
    const notes = [{ b: 0, l: 0 as const, k: 'hold' as const, e: 4, p: [[1, 0], [3, 1]] as [number, number][] }];
    const parado = new GameSession(makeChart(notes), { failOnMiss: true });
    parado.pointerDown(1, at(0), 0);
    for (let b = 0; b <= 4.2; b += 0.05) parado.update(at(b));
    expect(parado.failed).toBe(true);
    const segue = new GameSession(makeChart(notes), { failOnMiss: true });
    segue.pointerDown(1, at(0), 0);
    for (let b = 0; b <= 4.2; b += 0.05) {
      segue.pointerMove(1, at(b), b <= 1 ? 0 : b >= 3 ? 1 : (b - 1) / 2);
      segue.update(at(b));
    }
    expect(segue.failed).toBe(false);
    expect(segue.states[0].tailJudgment).toBe('perfectPlus');
  });

  it('dois dedos: cada um segura a sua nota longa e solta na hora certa', () => {
    const s = new GameSession(makeChart([{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 1, l: 2, k: 'hold', e: 3 }]), { failOnMiss: true });
    s.pointerDown(1, at(0), 0);
    s.pointerDown(2, at(1), 2);
    s.update(at(2) + 0.005);
    s.pointerUp(1, at(2) + 0.01, 0);
    s.update(at(3) + 0.005);
    s.pointerUp(2, at(3) + 0.01, 2);
    expect(judges(s.drainEvents())).toEqual(['head:perfectPlus', 'head:perfectPlus', 'tail:perfectPlus', 'tail:perfectPlus']);
  });
});
