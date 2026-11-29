// Medidas de precisão temporal (puras): casamento detectado × gabarito, erro, viés, deriva.

export interface MatchReport {
  truth: number;
  detected: number;
  matched: number;
  precision: number;
  recall: number;
  f1: number;
  /** Erros com sinal (s) dos pares casados: detectado − verdadeiro. */
  errors: number[];
  meanAbsMs: number;
  medianMs: number;
  p95AbsMs: number;
  maxAbsMs: number;
  /** Inclinação do erro ao longo da música (ms por minuto). Perto de 0 = sem deriva acumulada. */
  driftMsPerMin: number;
}

/** Junta instantes a menos de `gap` s (sons simultâneos contam como um ataque). */
export function mergeClose(times: number[], gap = 0.03): number[] {
  const s = [...times].sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of s) if (!out.length || t - out[out.length - 1] >= gap) out.push(t);
  return out;
}

/** Casamento guloso 1:1 pelo par mais próximo dentro da tolerância. */
export function matchTimes(detected: number[], truth: number[], tol = 0.05): MatchReport {
  const d = [...detected].sort((a, b) => a - b);
  const g = [...truth].sort((a, b) => a - b);
  const pairs: [number, number, number][] = [];
  let j0 = 0;
  for (let i = 0; i < d.length; i++) {
    while (j0 < g.length && g[j0] < d[i] - tol) j0++;
    for (let j = j0; j < g.length && g[j] <= d[i] + tol; j++) pairs.push([Math.abs(d[i] - g[j]), i, j]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const usedD = new Set<number>(), usedG = new Set<number>();
  const errs: { t: number; e: number }[] = [];
  for (const [, i, j] of pairs) {
    if (usedD.has(i) || usedG.has(j)) continue;
    usedD.add(i);
    usedG.add(j);
    errs.push({ t: g[j], e: d[i] - g[j] });
  }
  errs.sort((a, b) => a.t - b.t);
  const errors = errs.map((x) => x.e);
  const abs = errors.map(Math.abs).sort((a, b) => a - b);
  const sorted = [...errors].sort((a, b) => a - b);
  const matched = errors.length;
  const precision = d.length ? matched / d.length : 0;
  const recall = g.length ? matched / g.length : 0;
  return {
    truth: g.length,
    detected: d.length,
    matched,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    errors,
    meanAbsMs: matched ? (abs.reduce((a, b) => a + b, 0) / matched) * 1000 : 0,
    medianMs: matched ? sorted[Math.floor(matched / 2)] * 1000 : 0,
    p95AbsMs: matched ? abs[Math.min(matched - 1, Math.floor(matched * 0.95))] * 1000 : 0,
    maxAbsMs: matched ? abs[matched - 1] * 1000 : 0,
    driftMsPerMin: slope(errs.map((x) => x.t), errors) * 1000 * 60,
  };
}

function slope(x: number[], y: number[]): number {
  const n = x.length;
  if (n < 3) return 0;
  const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (x[i] - mx) * (y[i] - my);
    den += (x[i] - mx) ** 2;
  }
  return den > 0 ? num / den : 0;
}
