// Estatística robusta da calibração (pura, testável).

/** Mediana e dispersão (desvio absoluto mediano), descartando 15% de cada ponta. Null se < 6 toques. */
export function robustStats(values: number[]): { median: number; spread: number } | null {
  if (values.length < 6) return null;
  const d = [...values].sort((a, b) => a - b);
  const trimmed = d.slice(Math.floor(d.length * 0.15), Math.ceil(d.length * 0.85));
  const median = trimmed[Math.floor(trimmed.length / 2)];
  const dev = trimmed.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  return { median, spread: dev[Math.floor(dev.length / 2)] };
}
