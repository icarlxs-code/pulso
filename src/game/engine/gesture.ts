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
  /** Amostras recentes (para reancorar quando o dedo desliza devagar o tempo todo). */
  hist: { x: number; y: number; t: number }[];
}

/** Um arrasto precisa acontecer dentro desta janela (ms). */
const QUICK_MS = 260;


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
      hist: [{ x, y, t }],
    });
  }

  move(id: number, x: number, y: number, t: number): FlickResult | null {
    const tr = this.tracks.get(id);
    if (!tr) return null;
    const { minDistance, cooldownMs } = this.opts;
    tr.lastX = x;
    tr.lastY = y;
    tr.hist.push({ x, y, t });
    while (tr.hist.length > 1 && tr.hist[0].t < t - QUICK_MS) tr.hist.shift();
    if (t - tr.firedAt < cooldownMs) return null;
    // Arrasto = o dedo andou a distância mínima dentro da janela curta (QUICK_MS). Mede só o movimento recente:
    // o ponto de partida é a amostra MAIS RECENTE que já está longe o bastante (o trecho rápido do gesto).
    // Assim um polegar que escorrega devagar o tempo todo (segurando uma nota longa, celular balançando) não
    // atrapalha: nem vira arrasto (devagar demais) nem "gasta" o arrasto de verdade que vem depois (a seta no
    // fim da nota longa), e a direção é a do gesto, não a da deriva.
    const ref = this.reference(tr, x, y, minDistance);
    if (!ref) return null;
    const result: FlickResult = { angle: angleOf(x - ref.x, y - ref.y), t: this.motionStart(tr, ref, minDistance) };
    tr.firedAt = t;
    // Próximo swipe do mesmo dedo parte daqui.
    tr.ax = x;
    tr.ay = y;
    tr.at = t;
    tr.hist = [{ x, y, t }];
    return result;
  }

  /** Amostra mais recente da janela a pelo menos `need` px da posição atual. */
  private reference(tr: Track, x: number, y: number, need: number): { x: number; y: number; t: number } | null {
    for (let i = tr.hist.length - 2; i >= 0; i--) {
      const h = tr.hist[i];
      if (Math.hypot(x - h.x, y - h.y) >= need) return h;
    }
    return null;
  }

  /** Instante em que o trecho rápido começou: a primeira amostra depois de `ref` que já se afastou dela. */
  private motionStart(tr: Track, ref: { x: number; y: number; t: number }, minDistance: number): number {
    const i0 = tr.hist.indexOf(ref);
    for (let i = i0 + 1; i < tr.hist.length; i++) {
      if (Math.hypot(tr.hist[i].x - ref.x, tr.hist[i].y - ref.y) > minDistance * 0.25) return tr.hist[i - 1].t;
    }
    return ref.t;
  }

  /** Ao soltar, um movimento curto e rápido ainda pode contar como swipe. */
  up(id: number, x: number, y: number, t: number): FlickResult | null {
    const tr = this.tracks.get(id);
    this.tracks.delete(id);
    if (!tr) return null;
    if (t - tr.firedAt < this.opts.cooldownMs) return null;
    // ao soltar: o movimento final (nos últimos 200 ms) precisa chegar perto da distância mínima (o polegar que
    // só rola um pouco ao levantar não conta como arrasto)
    tr.hist.push({ x, y, t });
    while (tr.hist.length > 1 && tr.hist[0].t < t - 200) tr.hist.shift();
    const ref = this.reference(tr, x, y, this.opts.minDistance * 0.85);
    if (!ref) return null;
    return { angle: angleOf(x - ref.x, y - ref.y), t: this.motionStart(tr, ref, this.opts.minDistance) };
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
