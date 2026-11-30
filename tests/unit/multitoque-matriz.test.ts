// Matriz de multitoque (diretiva, 22 casos + combinações próximas no tempo). Cada caso é tocado por dedos
// independentes, do jeito certo, e precisa terminar sem nenhum erro e sem tecla presa num estado inválido.
// Chart de teste: 120 BPM, batida 0 em 1,0 s (1 batida = 0,5 s).
import { describe, expect, it } from 'vitest';
import type { RawNote } from '../../src/game/engine/chart';
import { GameSession } from '../../src/game/engine/session';
import { DIR_ANGLE } from '../../src/game/engine/types';
import { at, makeChart } from './helpers';

type Act =
  | { t: number; k: 'down'; id: number; x: number }
  | { t: number; k: 'move'; id: number; x: number }
  | { t: number; k: 'up'; id: number; x: number }
  | { t: number; k: 'flick'; id: number; x: number; a: number }
  | { t: number; k: 'suspend' }
  | { t: number; k: 'resume' };

/** Toca o roteiro com o relógio andando a 120 quadros/s (como o jogo: update a cada quadro). */
function play(notes: RawNote[], script: Act[], difficulty: 'normal' | 'hard' | 'extreme' = 'extreme') {
  const s = new GameSession(makeChart(notes, difficulty), { failOnMiss: true });
  const acts = [...script].sort((a, b) => a.t - b.t);
  const end = Math.max(...acts.map((a) => a.t), ...s.chart.notes.map((n) => ('end' in n ? (n as { end: number }).end : n.t))) + 0.6;
  let k = 0;
  for (let t = 0; t <= end; t += 1 / 120) {
    while (k < acts.length && acts[k].t <= t) {
      const a = acts[k++];
      if (a.k === 'down') s.pointerDown(a.id, a.t, a.x);
      else if (a.k === 'move') s.pointerMove(a.id, a.t, a.x);
      else if (a.k === 'up') s.pointerUp(a.id, a.t, a.x);
      else if (a.k === 'flick') s.flick(a.id, a.t, a.a, a.x);
      else if (a.k === 'suspend') s.suspend();
      else s.resume(a.t);
    }
    s.update(t);
  }
  return s;
}

/** Toque simples. */
const tap = (id: number, beat: number, x: number, dt = 0): Act[] => [
  { t: at(beat) + dt, k: 'down', id, x },
  { t: at(beat) + dt + 0.05, k: 'up', id, x },
];
/** Arrastar: encosta um pouco antes e desliza na hora. */
const swipe = (id: number, beat: number, x: number, dir: keyof typeof DIR_ANGLE, dt = 0): Act[] => [
  { t: at(beat) + dt - 0.04, k: 'down', id, x },
  { t: at(beat) + dt, k: 'flick', id, x, a: DIR_ANGLE[dir] },
  { t: at(beat) + dt + 0.06, k: 'up', id, x },
];
/** Nota longa segurada do início ao fim (solta logo depois do fim). */
const hold = (id: number, b0: number, b1: number, x: number): Act[] => [
  { t: at(b0), k: 'down', id, x },
  { t: at(b1) + 0.03, k: 'up', id, x },
];

function clean(s: GameSession) {
  const bad = s.chart.notes
    .map((n, i) => ({ n, st: s.states[i] }))
    .filter(({ st }) => st.judgment === 'miss' || st.tailJudgment === 'miss' || st.status === 'pending' || st.status === 'holding' || st.status === 'missed' || st.status === 'broken')
    .map(({ n, st }) => `${n.kind}@b${((n.t - 1) / 0.5).toFixed(2)}/p${n.lane}:${st.status}/${st.judgment}/${st.tailJudgment}`);
  return { bad, failed: s.failed, stray: s.strayTaps };
}

const CASES: { name: string; notes: RawNote[]; script: Act[] }[] = [
  {
    name: '1. nota longa seguida de outra longa (mesma pista)',
    notes: [{ b: 0, l: 1, k: 'hold', e: 2 }, { b: 3, l: 1, k: 'hold', e: 5 }],
    script: [...hold(1, 0, 2, 1), ...hold(2, 3, 5, 1)],
  },
  {
    name: '1b. nota longa seguida de outra longa logo depois, na pista vizinha',
    notes: [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.5, l: 1, k: 'hold', e: 4 }],
    script: [...hold(1, 0, 2, 0), ...hold(2, 2.5, 4, 1)],
  },
  {
    name: '2. duas notas longas simultâneas',
    notes: [{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 0, l: 2, k: 'hold', e: 4 }],
    script: [...hold(1, 0, 4, 0), ...hold(2, 0, 4, 2)],
  },
  {
    name: '3. nota longa seguida de arraste lateral',
    notes: [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.5, l: 1, k: 'swipe', d: 'right' }],
    script: [...hold(1, 0, 2, 0), ...swipe(2, 2.5, 1, 'right')],
  },
  {
    name: '4. nota longa seguida de arraste vertical',
    notes: [{ b: 0, l: 2, k: 'hold', e: 2 }, { b: 2.5, l: 2, k: 'swipe', d: 'down' }],
    script: [...hold(1, 0, 2, 2), ...swipe(2, 2.5, 2, 'down')],
  },
  {
    name: '5. dois arrastes em direções opostas ao mesmo tempo',
    notes: [{ b: 1, l: 0, k: 'swipe', d: 'left' }, { b: 1, l: 2, k: 'swipe', d: 'right' }],
    script: [...swipe(1, 1, 0, 'left'), ...swipe(2, 1, 2, 'right', 0.006)],
  },
  {
    name: '6. dois arrastes verticais ao mesmo tempo (↑↑ em pistas vizinhas)',
    notes: [{ b: 1, l: 0, k: 'swipe', d: 'up' }, { b: 1, l: 1, k: 'swipe', d: 'up' }],
    script: [...swipe(1, 1, 0.1, 'up'), ...swipe(2, 1, 0.9, 'up', 0.004)],
  },
  {
    name: '7. nota longa e toque simples simultâneos',
    notes: [{ b: 0, l: 0, k: 'hold', e: 3 }, { b: 0, l: 2, k: 'tap' }],
    script: [...hold(1, 0, 3, 0), ...tap(2, 0, 2, 0.008)],
  },
  {
    name: '8. duas notas longas e um toque simples (terceiro dedo)',
    notes: [{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 0, l: 2, k: 'hold', e: 4 }, { b: 2, l: 1, k: 'tap' }],
    script: [...hold(1, 0, 4, 0), ...hold(2, 0, 4, 2), ...tap(3, 2, 1)],
  },
  {
    name: '9. duas notas longas seguidas de um arraste',
    notes: [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 0, l: 2, k: 'hold', e: 2 }, { b: 2.6, l: 1, k: 'swipe', d: 'down' }],
    script: [...hold(1, 0, 2, 0), ...hold(2, 0, 2, 2), ...swipe(3, 2.6, 1, 'down')],
  },
  {
    name: '10. arraste seguido de nota longa',
    notes: [{ b: 0, l: 1, k: 'swipe', d: 'right' }, { b: 1, l: 1, k: 'hold', e: 3 }],
    script: [...swipe(1, 0, 1, 'right'), ...hold(2, 1, 3, 1)],
  },
  {
    name: '11. três ações simultâneas (três toques)',
    notes: [{ b: 1, l: 0, k: 'tap' }, { b: 1, l: 1, k: 'tap' }, { b: 1, l: 2, k: 'tap' }],
    script: [...tap(1, 1, 0), ...tap(2, 1, 1, 0.005), ...tap(3, 1, 2, 0.01)],
  },
  {
    name: '11b. três ações simultâneas (longa, toque e arraste)',
    notes: [{ b: 1, l: 0, k: 'hold', e: 3 }, { b: 1, l: 1, k: 'tap' }, { b: 1, l: 2, k: 'swipe', d: 'up' }],
    script: [...hold(1, 1, 3, 0), ...tap(2, 1, 1, 0.004), ...swipe(3, 1, 2, 'up', 0.008)],
  },
  {
    name: '12. sequência rápida em pistas diferentes (semicolcheias alternando)',
    notes: Array.from({ length: 16 }, (_, i) => ({ b: i * 0.25, l: (i % 3) as 0 | 1 | 2, k: 'tap' as const })),
    script: Array.from({ length: 16 }, (_, i) => tap(10 + i, i * 0.25, i % 3, ((i % 4) - 1.5) * 0.012)).flat(),
  },
  {
    name: '13. início simultâneo de duas interações (toque + arraste)',
    notes: [{ b: 0, l: 0, k: 'tap' }, { b: 0, l: 2, k: 'swipe', d: 'left' }],
    script: [...tap(1, 0, 0), ...swipe(2, 0, 2, 'left')],
  },
  {
    name: '14. um dedo sustentando enquanto outro toca várias vezes',
    notes: [{ b: 0, l: 0, k: 'hold', e: 6 }, ...[1, 2, 3, 4, 5].map((b) => ({ b, l: 2 as const, k: 'tap' as const }))],
    script: [...hold(1, 0, 6, 0), ...[1, 2, 3, 4, 5].flatMap((b, i) => tap(10 + i, b, 2))],
  },
  {
    name: '15. um dedo sustentando enquanto outro arrasta (↑, →, ←)',
    notes: [{ b: 0, l: 2, k: 'hold', e: 6 }, { b: 1, l: 0, k: 'swipe', d: 'up' }, { b: 2.5, l: 0, k: 'swipe', d: 'right' }, { b: 4, l: 1, k: 'swipe', d: 'left' }],
    script: [...hold(1, 0, 6, 2), ...swipe(2, 1, 0, 'up'), ...swipe(3, 2.5, 0, 'right'), ...swipe(4, 4, 1, 'left')],
  },
  {
    name: '16. dois dedos sustentando enquanto um terceiro toca',
    notes: [{ b: 0, l: 0, k: 'hold', e: 6 }, { b: 0, l: 2, k: 'hold', e: 6 }, { b: 2, l: 1, k: 'tap' }, { b: 4, l: 1, k: 'tap' }],
    script: [...hold(1, 0, 6, 0), ...hold(2, 0, 6, 2), ...tap(3, 2, 1), ...tap(4, 4, 1)],
  },
  {
    name: '17. soltar os dedos em ordens diferentes',
    notes: [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 0, l: 2, k: 'hold', e: 3 }, { b: 4, l: 0, k: 'hold', e: 7 }, { b: 4, l: 2, k: 'hold', e: 6 }],
    script: [...hold(1, 0, 2, 0), ...hold(2, 0, 3, 2), ...hold(3, 4, 7, 0), ...hold(4, 4, 6, 2)],
  },
  {
    name: '21. gestos diagonais (↗ e ↙ ao mesmo tempo)',
    notes: [{ b: 1, l: 0, k: 'swipe', d: 'downLeft' }, { b: 1, l: 2, k: 'swipe', d: 'upRight' }],
    script: [...swipe(1, 1, 0, 'downLeft'), ...swipe(2, 1, 2, 'upRight', 0.005)],
  },
  {
    name: '22. mudanças rápidas de direção (← → ← → em 0,15 s, pistas alternadas)',
    notes: [0, 0.3, 0.6, 0.9].map((b, i) => ({ b, l: (i % 2 ? 2 : 0) as 0 | 2, k: 'swipe' as const, d: (i % 2 ? 'right' : 'left') as 'left' | 'right' })),
    script: [0, 0.3, 0.6, 0.9].flatMap((b, i) => swipe(20 + i, b, i % 2 ? 2 : 0, i % 2 ? 'right' : 'left')),
  },
  {
    name: 'extra: nota longa com seta no fim (segura e desliza) enquanto o outro dedo toca',
    notes: [{ b: 0, l: 1, k: 'hold', e: 3, d: 'up' }, { b: 1, l: 2, k: 'tap' }, { b: 2, l: 0, k: 'tap' }],
    script: [
      { t: at(0), k: 'down', id: 1, x: 1 },
      { t: at(3) + 0.01, k: 'flick', id: 1, x: 1, a: 90 },
      { t: at(3) + 0.06, k: 'up', id: 1, x: 1 },
      ...tap(2, 1, 2), ...tap(3, 2, 0),
    ],
  },
  {
    name: 'extra: nota longa em curva (o dedo acompanha o caminho) com toque do outro dedo',
    notes: [{ b: 0, l: 0, k: 'hold', e: 4, p: [[1, 0], [3, 1]] }, { b: 2, l: 2, k: 'tap' }],
    script: [
      { t: at(0), k: 'down', id: 1, x: 0 },
      ...Array.from({ length: 41 }, (_, k) => ({ t: at(k * 0.1), k: 'move' as const, id: 1, x: k * 0.1 <= 1 ? 0 : k * 0.1 >= 3 ? 1 : (k * 0.1 - 1) / 2 })),
      { t: at(4) + 0.03, k: 'up', id: 1, x: 1 },
      ...tap(2, 2, 2),
    ],
  },
];

describe('matriz de multitoque: cada caso sem nenhum erro', () => {
  for (const c of CASES) {
    it(c.name, () => {
      for (const d of ['normal', 'hard', 'extreme'] as const) {
        const s = play(c.notes, c.script, d);
        expect({ d, ...clean(s) }).toEqual({ d, bad: [], failed: false, stray: 0 });
      }
    });
  }
});

describe('matriz de multitoque: interrupções', () => {
  it('18. cancelamento do ponteiro no meio da nota longa: vale como soltar ali, sem nota presa', () => {
    const notes: RawNote[] = [{ b: 0, l: 0, k: 'hold', e: 4 }, { b: 5, l: 1, k: 'tap' }];
    const s = play(notes, [{ t: at(0), k: 'down', id: 1, x: 0 }, { t: at(3.5), k: 'up', id: 1, x: 0 }, ...tap(2, 5, 1)]);
    expect(s.states[0].status).toBe('done'); // soltou perto do fim: não é erro
    expect(s.states[1].judgment).toBe('perfectPlus');
    expect(s.failed).toBe(false);
  });

  it('19. perda de foco no meio da nota longa: o dedo volta e a nota continua', () => {
    const notes: RawNote[] = [{ b: 0, l: 2, k: 'hold', e: 8 }];
    const s = play(notes, [
      { t: at(0), k: 'down', id: 1, x: 2 },
      { t: at(2), k: 'suspend' },
      { t: at(2) + 0.001, k: 'resume' },
      { t: at(2) + 0.2, k: 'down', id: 2, x: 2 },
      { t: at(8) + 0.03, k: 'up', id: 2, x: 2 },
    ]);
    expect(s.states[0].status).toBe('done');
    expect(s.states[0].tailJudgment).not.toBe('miss');
  });

  it('20. volta à tela sem pôr o dedo de volta: a nota longa termina ali, nada fica preso, a próxima vale', () => {
    const notes: RawNote[] = [{ b: 0, l: 2, k: 'hold', e: 8 }, { b: 10, l: 0, k: 'tap' }];
    const s = play(notes, [
      { t: at(0), k: 'down', id: 1, x: 2 },
      { t: at(6), k: 'suspend' },
      { t: at(6) + 0.001, k: 'resume' },
      ...tap(2, 10, 0),
    ]);
    expect(['done', 'broken']).toContain(s.states[0].status);
    expect(s.states[1].judgment).toBe('perfectPlus');
  });
});

describe('matriz de multitoque: eventos muito próximos no tempo', () => {
  it('toque, longa e arraste com 30 ms entre si, em pistas diferentes', () => {
    const notes: RawNote[] = [{ b: 0, l: 0, k: 'tap' }, { b: 0.06, l: 1, k: 'hold', e: 2 }, { b: 0.12, l: 2, k: 'swipe', d: 'up' }];
    const s = play(notes, [...tap(1, 0, 0), ...hold(2, 0.06, 2, 1), ...swipe(3, 0.12, 2, 'up')]);
    expect(clean(s)).toEqual({ bad: [], failed: false, stray: 0 });
  });

  it('o polegar que solta uma longa e já toca a próxima nota da pista vizinha 120 ms depois', () => {
    const notes: RawNote[] = [{ b: 0, l: 0, k: 'hold', e: 2 }, { b: 2.24, l: 1, k: 'tap' }];
    const s = play(notes, [{ t: at(0), k: 'down', id: 1, x: 0 }, { t: at(2) + 0.01, k: 'up', id: 1, x: 0 }, ...tap(2, 2.24, 1)]);
    expect(clean(s)).toEqual({ bad: [], failed: false, stray: 0 });
  });
});
