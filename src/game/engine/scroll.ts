// Velocidade das teclas por fase. Medido nos vídeos de referência (6 partidas, pela própria imagem): o
// tempo que a tecla leva entre duas alturas fixas da pista cai em degraus a cada nota de fase, e nunca
// volta. No Extremo do Du Hast: 284 → 261 → 244 → 227 ms (velocidade ×1,09 / ×1,16 / ×1,25); no Feel
// Good Inc.: 307 → 280 → 251 → 223 → 212 ms (×1,10 / ×1,22 / ×1,38 / ×1,45).
//
// O desenho usa a posição acumulada (integral da velocidade): mudar a velocidade nunca faz uma tecla
// pular na tela, e o instante em que ela chega na zona de acerto continua exatamente o do chart. O
// julgamento não muda (é por tempo).

/** Fator de velocidade em cada fase (introdução, fase 2, 3, 4, final). */
export const STAGE_SPEED = [1, 1.09, 1.18, 1.27, 1.32];
/** A troca de velocidade é suave (s). */
const RAMP = 0.6;

export class ScrollMap {
  private ts: number[] = [];
  private ps: number[] = [];
  private vs: number[] = [];
  private as: number[] = [];

  /** `stageTimes`: instantes das notas de fase, em ordem. */
  constructor(stageTimes: number[], factors: number[] = STAGE_SPEED) {
    // pontos (t, v) da velocidade; entre eles a velocidade é constante ou rampa linear
    const pts: [number, number][] = [[-1e5, factors[0]]];
    let v = factors[0];
    stageTimes.forEach((s, i) => {
      const next = factors[Math.min(factors.length - 1, i + 1)];
      if (next === v) return;
      pts.push([s, v], [s + RAMP, next]);
      v = next;
    });
    let pos = -1e5 * factors[0];
    for (let i = 0; i < pts.length; i++) {
      const [t, vv] = pts[i];
      const nxt = pts[i + 1];
      const acc = nxt ? (nxt[1] - vv) / Math.max(1e-6, nxt[0] - t) : 0;
      this.ts.push(t);
      this.ps.push(pos);
      this.vs.push(vv);
      this.as.push(acc);
      if (nxt) {
        const dt = nxt[0] - t;
        pos += vv * dt + 0.5 * acc * dt * dt;
      }
    }
  }

  private seg(t: number): number {
    let lo = 0, hi = this.ts.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.ts[m] <= t) lo = m;
      else hi = m - 1;
    }
    return lo;
  }

  /** Posição acumulada (s × velocidade) no instante t. */
  pos(t: number): number {
    const k = this.seg(t);
    const dt = t - this.ts[k];
    return this.ps[k] + this.vs[k] * dt + 0.5 * this.as[k] * dt * dt;
  }

  /** Velocidade (fator) no instante t. */
  speed(t: number): number {
    const k = this.seg(t);
    return this.vs[k] + this.as[k] * (t - this.ts[k]);
  }

  /** Instante em que a posição acumulada vale `p` (inversa de pos). */
  timeAt(p: number): number {
    let lo = 0, hi = this.ps.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.ps[m] <= p) lo = m;
      else hi = m - 1;
    }
    const a = this.as[lo], v = this.vs[lo], dp = p - this.ps[lo];
    if (Math.abs(a) < 1e-9) return this.ts[lo] + dp / v;
    return this.ts[lo] + (-v + Math.sqrt(Math.max(0, v * v + 2 * a * dp))) / a;
  }
}
