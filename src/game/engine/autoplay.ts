// Jogador automático: gera a sequência de ações perfeitas de um chart. Usado nos testes do motor, no teste
// de interface ponta a ponta e na demonstração (modo de depuração). Passa pelo mesmo caminho de entrada
// que um jogador humano usa (pointerDown/flick/pointerUp da sessão).
import { holdXAt } from './chart';
import type { GameSession } from './session';
import { DIR_ANGLE, type Chart } from './types';

export interface ScheduledInput {
  t: number;
  type: 'down' | 'move' | 'up' | 'flick';
  id: number;
  laneX: number;
  angle?: number;
}

export interface AutoplayOptions {
  /** Desvio aplicado a todas as ações (ms): simula jogar adiantado/atrasado. */
  offsetMs?: number;
  /** Índices de notas a ignorar (para simular erros). */
  skip?: Set<number>;
}

export function buildAutoplay(chart: Chart, opts: AutoplayOptions = {}): ScheduledInput[] {
  const off = (opts.offsetMs ?? 0) / 1000;
  const out: ScheduledInput[] = [];
  for (const n of chart.notes) {
    if (opts.skip?.has(n.index)) continue;
    const id = 1000 + n.index;
    const t = n.t + off;
    switch (n.kind) {
      case 'tap':
      case 'stage':
        out.push({ t, type: 'down', id, laneX: n.lane });
        out.push({ t: t + 0.05, type: 'up', id, laneX: n.lane });
        break;
      case 'swipe':
        out.push({ t: t - 0.02, type: 'down', id, laneX: n.lane });
        out.push({ t, type: 'flick', id, laneX: n.lane, angle: DIR_ANGLE[n.dir] });
        out.push({ t: t + 0.04, type: 'up', id, laneX: n.lane });
        break;
      case 'hold': {
        out.push({ t, type: 'down', id, laneX: n.lane });
        for (let tt = t + 1 / 60; tt < n.end + off; tt += 1 / 60) {
          out.push({ t: tt, type: 'move', id, laneX: holdXAt(n, tt - off) });
        }
        const endX = holdXAt(n, n.end);
        if (n.endDir) {
          out.push({ t: n.end + off, type: 'flick', id, laneX: endX, angle: DIR_ANGLE[n.endDir] });
        }
        out.push({ t: n.end + off + 0.02, type: 'up', id, laneX: endX });
        break;
      }
    }
  }
  // Ordem estável por tempo; em empate, solta antes de apertar (dedo livre para a próxima nota).
  const rank = { up: 0, move: 1, flick: 2, down: 3 } as const;
  return out
    .map((x, k) => ({ x, k }))
    .sort((a, b) => a.x.t - b.x.t || rank[a.x.type] - rank[b.x.type] || a.k - b.k)
    .map(({ x }) => x);
}

/** Aplica as ações com t <= até e avança o tempo da sessão. Retorna o novo índice. */
export function feedAutoplay(session: GameSession, inputs: ScheduledInput[], from: number, until: number): number {
  let i = from;
  while (i < inputs.length && inputs[i].t <= until) {
    const a = inputs[i];
    session.update(a.t);
    if (a.type === 'down') session.pointerDown(a.id, a.t, a.laneX);
    else if (a.type === 'move') session.pointerMove(a.id, a.t, a.laneX);
    else if (a.type === 'up') session.pointerUp(a.id, a.t, a.laneX);
    else session.flick(a.id, a.t, a.angle ?? 0);
    i++;
  }
  session.update(until);
  return i;
}
