// Estatística robusta da calibração (pura, testável).

/**
 * Ajuste fino automático depois de uma partida: com os desvios dos toques (ms, positivo = atrasado),
 * devolve quanto mudar a calibração do som, ou 0. Só corrige um desvio consistente (30+ toques, dispersão
 * até 45 ms, mediana de pelo menos 8 ms) e só metade dele por partida, até ±25 ms: a calibração converge
 * em poucas partidas sem pular por causa de uma partida ruim.
 */
export function autoAdjust(deltasMs: number[]): number {
  if (deltasMs.length < 30) return 0;
  const st = robustStats(deltasMs);
  if (!st || st.spread > 45 || Math.abs(st.median) < 8) return 0;
  return Math.round(Math.max(-25, Math.min(25, st.median * 0.5)));
}

/** Mediana e dispersão (desvio absoluto mediano), descartando 15% de cada ponta. Null se < 6 toques. */
export function robustStats(values: number[]): { median: number; spread: number } | null {
  if (values.length < 6) return null;
  const d = [...values].sort((a, b) => a - b);
  const trimmed = d.slice(Math.floor(d.length * 0.15), Math.ceil(d.length * 0.85));
  const median = trimmed[Math.floor(trimmed.length / 2)];
  const dev = trimmed.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  return { median, spread: dev[Math.floor(dev.length / 2)] };
}
