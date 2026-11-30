// Modelo de dois polegares. O jogo é feito para os dois dedões: polegar esquerdo nas pistas 0 e 1,
// direito nas pistas 1 e 2. Regras (medidas nos vídeos de referência):
//  - nunca 3 ações ao mesmo tempo (no máximo 2 notas juntas, uma por polegar);
//  - enquanto um polegar segura uma nota longa, as outras notas vêm só para o outro polegar;
//  - o mesmo polegar precisa de um intervalo mínimo entre duas ações (mesma pista ≥ ~170 ms nos vídeos);
//  - uma nota longa curva não pode passar por cima da pista onde o outro polegar precisa tocar.
import { holdXAt } from './chart';
import type { Chart, Note } from './types';

export type Thumb = 0 | 1; // 0 = esquerdo, 1 = direito

export interface ThumbRules {
  /** Intervalo mínimo (s) entre duas ações do mesmo polegar. */
  sameThumbGap: number;
  /** Depois de um swipe o polegar demora um pouco mais para voltar. */
  afterSwipeGap: number;
  /** Folga depois de soltar uma nota longa. */
  afterHoldGap: number;
}

export const THUMB_RULES: ThumbRules = { sameThumbGap: 0.16, afterSwipeGap: 0.2, afterHoldGap: 0.14 };

export interface ThumbPlan {
  thumbOf: Map<number, Thumb>;
  /** Índices de notas impossíveis de tocar com dois polegares. */
  impossible: number[];
}

/** Atribui um polegar a cada nota, em ordem de tempo; o que não cabe é marcado como impossível. */
export function planThumbs(chart: Chart, rules: ThumbRules = THUMB_RULES): ThumbPlan {
  const notes = [...chart.notes].sort((a, b) => a.t - b.t || a.lane - b.lane);
  const busyUntil: [number, number] = [-1e9, -1e9];
  const lastKind: [Note['kind'] | null, Note['kind'] | null] = [null, null];
  const holding: [Note | null, Note | null] = [null, null];
  const thumbOf = new Map<number, Thumb>();
  const impossible: number[] = [];
  for (const n of notes) {
    const options: Thumb[] = n.lane === 0 ? [0] : n.lane === 2 ? [1] : busyUntil[0] <= busyUntil[1] ? [0, 1] : [1, 0];
    let chosen: Thumb | null = null;
    for (const th of options) {
      const other = (1 - th) as Thumb;
      const h = holding[th];
      if (h && h.kind === 'hold' && h.end + rules.afterHoldGap > n.t) continue;
      const gap = lastKind[th] === 'swipe' ? rules.afterSwipeGap : lastKind[th] === 'hold' ? rules.afterHoldGap : rules.sameThumbGap;
      if (n.t - busyUntil[th] < gap - 1e-6) continue;
      // o outro polegar está segurando uma nota longa que passa por esta pista agora (ou durante esta nota longa)
      const oh = holding[other];
      if (oh && oh.kind === 'hold' && oh.end > n.t) {
        const end = n.kind === 'hold' ? Math.min(n.end, oh.end) : n.t;
        let clash = false;
        for (let t = n.t; t <= end + 1e-6; t += 0.05) {
          const ox = holdXAt(oh, t);
          const mx = n.kind === 'hold' ? holdXAt(n, t) : n.lane;
          // o polegar esquerdo tem de ficar à esquerda do direito
          if (th === 0 ? mx > ox - 0.6 : mx < ox + 0.6) clash = true;
          if (clash) break;
        }
        if (clash) continue;
      }
      chosen = th;
      break;
    }
    if (chosen === null) {
      impossible.push(n.index);
      continue;
    }
    thumbOf.set(n.index, chosen);
    if (n.kind === 'hold') {
      holding[chosen] = n;
      busyUntil[chosen] = n.end;
    } else {
      busyUntil[chosen] = n.t;
      if (holding[chosen] && (holding[chosen] as { end: number }).end <= n.t) holding[chosen] = null;
    }
    lastKind[chosen] = n.kind;
  }
  return { thumbOf, impossible };
}

/**
 * Remove o que não dá para tocar com dois polegares. Notas de fase nunca saem: se uma delas não cabe,
 * saem as notas vizinhas dela. Devolve os índices (do chart) a remover.
 */
export function thumbRepair(chart: Chart, rules: ThumbRules = THUMB_RULES, keep: Set<number> = new Set()): Set<number> {
  const drop = new Set<number>();
  for (let pass = 0; pass < 8; pass++) {
    const sub: Chart = { ...chart, notes: chart.notes.filter((n) => !drop.has(n.index)) };
    const { impossible } = planThumbs(sub, rules);
    if (!impossible.length) break;
    for (const i of impossible) {
      const n = chart.notes[i];
      if (keep.has(i) && pass < 6) {
        // nota que tem de ficar (vogal esticada): saem as teclas logo antes dela que ocupavam os polegares
        const w = 0.12 + 0.08 * pass;
        let freed = false;
        for (const m of chart.notes) {
          if (m.kind !== 'stage' && !keep.has(m.index) && !drop.has(m.index) && m.t >= n.t - w && m.t <= n.t + 0.02 && m !== n) {
            drop.add(m.index);
            freed = true;
          }
          const mEnd = m.kind === 'hold' ? m.end : m.t;
          if (m.kind === 'hold' && !keep.has(m.index) && !drop.has(m.index) && m.t < n.t && mEnd > n.t - rules.afterHoldGap) {
            drop.add(m.index);
            freed = true;
          }
        }
        if (!freed) drop.add(i);
      } else if (n.kind !== 'stage') drop.add(i);
      else
        for (const m of chart.notes) {
          const mEnd = m.kind === 'hold' ? m.end : m.t;
          if (m.kind !== 'stage' && m.t < n.t + 0.35 && mEnd > n.t - 0.35) drop.add(m.index);
        }
    }
  }
  return drop;
}
