// Reconhecimento de swipe (flick) a partir de amostras de posição. Puro: recebe (x, y, t) e devolve
// o ângulo e o instante do gesto. A interface converte eventos de ponteiro em chamadas a esta classe.
import { DIR_ANGLE, type SwipeDir } from './types';
import { FLICK_ANGLE_CARDINAL, FLICK_ANGLE_DIAGONAL } from './rules';

export interface FlickResult {
  /** Ângulo em graus (0 = direita, 90 = cima). */
  angle: number;
  /** Instante (mesma unidade das amostras) em que o movimento começou. */
  t: number;
}

export interface FlickOptions {
  /** Distância mínima para reconhecer um swipe (px). */
  minDistance: number;
  /** Se o dedo fica parado por este tempo (ms), a âncora é reposicionada (polegar descansando). */
  restMs: number;
  /** Intervalo mínimo entre dois swipes do mesmo dedo (ms). */
  cooldownMs: number;
}

interface Track {
  ax: number;
  ay: number;
  at: number;
  lastX: number;
  lastY: number;
  lastMoveT: number;
  /** Instante em que o movimento atual começou (saiu de perto da âncora). */
  motionT: number | null;
  firedAt: number;
}

const DEFAULTS: FlickOptions = { minDistance: 28, restMs: 140, cooldownMs: 90 };

export class FlickRecognizer {
  private tracks = new Map<number, Track>();
  private opts: FlickOptions;

  constructor(opts: Partial<FlickOptions> = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  setMinDistance(px: number): void {
    this.opts.minDistance = px;
  }

  down(id: number, x: number, y: number, t: number): void {
    this.tracks.set(id, {
      ax: x,
      ay: y,
      at: t,
      lastX: x,
      lastY: y,
      lastMoveT: t,
      motionT: null,
      firedAt: -Infinity,
    });
  }

  move(id: number, x: number, y: number, t: number): FlickResult | null {
    const tr = this.tracks.get(id);
    if (!tr) return null;
    const { minDistance, restMs, cooldownMs } = this.opts;
    const stepDist = Math.hypot(x - tr.lastX, y - tr.lastY);
    // Dedo parado por algum tempo: reposiciona a âncora no ponto atual.
    if (stepDist < minDistance * 0.08 && t - tr.lastMoveT > restMs) {
      tr.ax = x;
      tr.ay = y;
      tr.at = t;
      tr.motionT = null;
    }
    if (stepDist >= minDistance * 0.08) tr.lastMoveT = t;
    tr.lastX = x;
    tr.lastY = y;
    const dx = x - tr.ax;
    const dy = y - tr.ay;
    const dist = Math.hypot(dx, dy);
    if (tr.motionT === null && dist > minDistance * 0.25) tr.motionT = t;
    // arrasto de verdade: percorre a distância mínima depressa (um deslize lento do polegar não é arrasto)
    const quick = tr.motionT !== null && t - tr.motionT <= 260;
    if (dist >= minDistance && quick && t - tr.firedAt >= cooldownMs) {
      const result: FlickResult = { angle: angleOf(dx, dy), t: tr.motionT ?? t };
      tr.firedAt = t;
      // Próximo swipe do mesmo dedo parte daqui.
      tr.ax = x;
      tr.ay = y;
      tr.at = t;
      tr.motionT = null;
      return result;
    }
    return null;
  }

  /** Ao soltar, um movimento curto e rápido ainda pode contar como swipe. */
  up(id: number, x: number, y: number, t: number): FlickResult | null {
    const tr = this.tracks.get(id);
    this.tracks.delete(id);
    if (!tr) return null;
    const dx = x - tr.ax;
    const dy = y - tr.ay;
    const dist = Math.hypot(dx, dy);
    // ao soltar: o movimento final precisa chegar perto da distância mínima e ser rápido (o polegar que só
    // rola um pouco ao levantar não conta como arrasto)
    if (dist >= this.opts.minDistance * 0.85 && t - (tr.motionT ?? t) < 200 && t - tr.firedAt >= this.opts.cooldownMs) {
      return { angle: angleOf(dx, dy), t: tr.motionT ?? t };
    }
    return null;
  }

  cancel(id: number): void {
    this.tracks.delete(id);
  }

  clear(): void {
    this.tracks.clear();
  }
}

/** Ângulo de um deslocamento em coordenadas de tela (y para baixo). */
export function angleOf(dx: number, dy: number): number {
  const a = (Math.atan2(-dy, dx) * 180) / Math.PI;
  return (a + 360) % 360;
}

/** Menor diferença entre dois ângulos (0..180). */
export function angleDiff(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

export function isDiagonal(dir: SwipeDir): boolean {
  return dir === 'upLeft' || dir === 'upRight' || dir === 'downLeft' || dir === 'downRight';
}

/** O ângulo do gesto corresponde à direção pedida, dentro da tolerância? */
export function matchesDir(angle: number, dir: SwipeDir): boolean {
  const tol = isDiagonal(dir) ? FLICK_ANGLE_DIAGONAL : FLICK_ANGLE_CARDINAL;
  return angleDiff(angle, DIR_ANGLE[dir]) <= tol;
}

/** Direção mais próxima de um ângulo (8 direções). */
export function nearestDir(angle: number): SwipeDir {
  let best: SwipeDir = 'right';
  let bestD = Infinity;
  for (const [dir, a] of Object.entries(DIR_ANGLE) as [SwipeDir, number][]) {
    const d = angleDiff(angle, a);
    if (d < bestD) {
      bestD = d;
      best = dir;
    }
  }
  return best;
}
