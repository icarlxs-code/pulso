// Fogo de partículas: chamas de verdade em vez de uma folha de ruído. Cada partícula nasce quente (núcleo
// branco-amarelado) e esfria enquanto sobe (amarelo → laranja → vermelho escuro); a turbulência é um
// ruído suave por partícula (chamas lambendo, não subindo em linha reta), com faíscas rápidas por cima.
// As chamas ficam FORA das pistas (bordas da pista, que se afinam com a perspectiva) e numa faixa baixa
// embaixo dos blocos de toque: as teclas e os blocos nunca ficam cobertos nem estourados de luz.
// Tudo pré-alocado (sem lixo por quadro) e desenhado com sprites prontos.

export interface FireGeometry {
  W: number;
  H: number;
  /** Borda esquerda e direita da pista na altura y (px CSS). */
  edges(y: number): [number, number];
  /** Linha dos blocos de toque (px CSS). */
  padY: number;
  /** Largura de uma pista na linha dos blocos. */
  laneW: number;
}

interface P {
  alive: boolean;
  kind: 0 | 1 | 2; // 0 chama, 1 faísca, 2 fumaça
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  seed: number;
  side: number; // -1 esquerda, 1 direita, 0 base
}

const MAX = 1000;
/** Paleta padrão da chama pela idade (0 = nasceu, 1 = vira fumaça): fogo de verdade, laranja. */
const RAMP_FOGO: [number, string][] = [
  [0, '#fff4d6'],
  [0.12, '#ffe08a'],
  [0.3, '#ffb23a'],
  [0.5, '#ff7a1a'],
  [0.72, '#e0401a'],
  [0.9, '#8a1a10'],
];

function mix(a: string, b: string, k: number): string {
  const x = hexToRgb(a), y = hexToRgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * k));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/**
 * Chama na cor da música: núcleo quase branco, depois a cor do tema bem viva, escurecendo até a brasa.
 * (Tema verde → fogo verde; roxo → roxo.)
 */
export function rampaDoTema(glow: string): [number, string][] {
  return [
    [0, mix(glow, '#ffffff', 0.85)],
    [0.12, mix(glow, '#ffffff', 0.55)],
    [0.3, mix(glow, '#ffffff', 0.2)],
    [0.5, glow],
    [0.72, mix(glow, '#000000', 0.35)],
    [0.9, mix(glow, '#000000', 0.7)],
  ];
}
const STEPS = 12;

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rampAt(RAMP: [number, string][], k: number): [number, number, number] {
  for (let i = 1; i < RAMP.length; i++) {
    if (k <= RAMP[i][0]) {
      const [k0, c0] = RAMP[i - 1];
      const [k1, c1] = RAMP[i];
      const f = (k - k0) / (k1 - k0);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    }
  }
  return hexToRgb(RAMP[RAMP.length - 1][1]);
}

export class FireSystem {
  private pool: P[] = Array.from({ length: MAX }, () => ({
    alive: false, kind: 0, x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, size: 1, seed: 0, side: 0,
  }));
  private acc = 0;
  private sparkAcc = 0;
  private sprites: HTMLCanvasElement[] = [];
  private spark: HTMLCanvasElement | null = null;
  private rnd = 1;
  private cursor = 0;
  private ramp: [number, string][] = RAMP_FOGO;

  /** Cor da chama: a do tema da música (`null` = fogo laranja). */
  setColor(glow: string | null): void {
    this.ramp = glow ? rampaDoTema(glow) : RAMP_FOGO;
    this.sprites = [];
    this.spark = null;
  }
  /** O fogo é desenhado numa tela pequena (40% da resolução) e esticado: fogo é macio, e custa ~6× menos. */
  private buf: HTMLCanvasElement | null = null;
  private bctx: CanvasRenderingContext2D | null = null;
  private static readonly SCALE = 0.4;

  private random(): number {
    // xorshift: barato e sem alocar
    let s = this.rnd;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rnd = s >>> 0 || 1;
    return this.rnd / 4294967296;
  }

  private build(): void {
    const mk = (r: number, g: number, b: number, soft: number) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d')!;
      const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, `rgba(${r | 0},${g | 0},${b | 0},1)`);
      gr.addColorStop(soft, `rgba(${r | 0},${g | 0},${b | 0},0.45)`);
      gr.addColorStop(1, `rgba(${r | 0},${g | 0},${b | 0},0)`);
      x.fillStyle = gr;
      x.fillRect(0, 0, 64, 64);
      return c;
    };
    for (let i = 0; i < STEPS; i++) {
      const [r, g, b] = rampAt(this.ramp, i / (STEPS - 1));
      this.sprites.push(mk(r, g, b, 0.35));
    }
    const [sr, sg, sb] = rampAt(this.ramp, 0.08);
    this.spark = mk(sr, sg, sb, 0.2);
  }

  reset(): void {
    for (const p of this.pool) p.alive = false;
    this.acc = 0;
    this.sparkAcc = 0;
  }

  private spawn(kind: 0 | 1 | 2, g: FireGeometry, fire: number): void {
    // próxima partícula livre a partir do cursor (sem varrer o pool inteiro a cada uma)
    let p: P | null = null;
    for (let n = 0; n < MAX; n++) {
      const q = this.pool[(this.cursor + n) % MAX];
      if (!q.alive) {
        p = q;
        this.cursor = (this.cursor + n + 1) % MAX;
        break;
      }
    }
    if (!p) return;
    const r = this.random();
    // 45% em cada borda da pista, 10% na faixa de baixo (abaixo dos blocos)
    const side = r < 0.45 ? -1 : r < 0.9 ? 1 : 0;
    p.alive = true;
    p.kind = kind;
    p.side = side;
    p.seed = this.random() * 100;
    p.age = 0;
    const lane = g.laneW;
    if (side === 0) {
      p.x = this.random() * g.W;
      p.y = g.H + 4;
    } else {
      // nasce encostada no trilho, em alturas variadas (mais perto da base): a pista ocupa quase a largura
      // toda embaixo, então o fogo sobe pelas laterais onde há espaço, lambendo a borda
      const yy = g.H * (0.3 + 0.7 * Math.sqrt(this.random()));
      const [l, rr] = g.edges(yy);
      // com a sequência alta, as chamas se espalham mais para fora (a tela inteira pega fogo dos lados)
      const out = lane * (0.02 + this.random() * (0.3 + 0.35 * fire * fire));
      p.x = side < 0 ? Math.max(-lane * 0.1, l - out) : Math.min(g.W + lane * 0.1, rr + out);
      p.y = yy;
    }
    const heat = 0.55 + 0.9 * fire;
    if (kind === 1) {
      p.size = 1.2 + this.random() * 1.8;
      p.vx = (this.random() - 0.5) * lane * 1.2;
      p.vy = -g.H * (0.45 + this.random() * 0.55) * heat;
      p.life = 0.6 + this.random() * 0.7;
    } else {
      p.size = lane * (0.26 + this.random() * 0.3) * (side === 0 ? 0.6 : 1) * (1 + 0.45 * fire * fire);
      p.vx = (this.random() - 0.5) * lane * 0.25;
      p.vy = -g.H * (0.16 + this.random() * 0.14) * heat * (side === 0 ? 0.45 : 1) * (1 + 0.35 * fire * fire);
      p.life = (0.55 + this.random() * 0.5) * (side === 0 ? 0.6 : 1);
    }
  }

  /**
   * Avança e desenha. `fire` 0..1 (sequência), `dt` em s, `now` relógio de parede (s), `still` = reduzir
   * movimento (fogo parado e baixo).
   */
  draw(target: CanvasRenderingContext2D, g: FireGeometry, fire: number, dt: number, now: number, still: boolean): void {
    let ctx = target;
    if (!this.sprites.length) this.build();
    if (fire > 0.02 && !still) {
      this.acc += dt * (60 + 300 * fire + 260 * fire * fire);
      while (this.acc >= 1) {
        this.acc -= 1;
        this.spawn(0, g, fire);
      }
      this.sparkAcc += dt * 26 * fire * fire;
      while (this.sparkAcc >= 1) {
        this.sparkAcc -= 1;
        this.spawn(1, g, fire);
      }
    }
    const padTop = g.padY + g.laneW * 0.5; // a base nunca sobe até os blocos (fica embaixo da peça)
    const S = FireSystem.SCALE;
    const bw = Math.max(16, Math.ceil(g.W * S)), bh = Math.max(16, Math.ceil(g.H * S));
    if (!this.buf || this.buf.width !== bw || this.buf.height !== bh) {
      this.buf = document.createElement('canvas');
      this.buf.width = bw;
      this.buf.height = bh;
      this.bctx = this.buf.getContext('2d');
    }
    const live = this.pool.some((p) => p.alive);
    if (!live) return;
    const out = ctx;
    ctx = this.bctx!;
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.clearRect(0, 0, g.W, g.H);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.pool) {
      if (!p.alive) continue;
      p.age += dt;
      const k = p.age / p.life;
      if (k >= 1) {
        p.alive = false;
        continue;
      }
      // turbulência: duas senoides por partícula (lamber de chama), mais forte no meio da vida
      const turb = Math.sin(now * 4.1 + p.seed) * 0.6 + Math.sin(now * 9.7 + p.seed * 1.7) * 0.4;
      p.x += (p.vx + turb * g.laneW * 0.55 * Math.sin(Math.PI * k)) * dt;
      p.y += p.vy * dt;
      if (p.kind === 1) {
        p.vy += g.H * 0.25 * dt; // faísca perde força
        const a = (1 - k) * (0.6 + 0.4 * Math.sin(now * 30 + p.seed));
        ctx.globalAlpha = Math.max(0, a);
        const s = p.size * 3;
        ctx.drawImage(this.spark!, p.x - s / 2, p.y - s / 2, s, s);
        continue;
      }
      // chamas das bordas nunca entram nas pistas
      if (p.side !== 0) {
        const [l, r] = g.edges(p.y);
        if (p.side < 0 && p.x > l - g.laneW * 0.02) p.x = l - g.laneW * 0.02;
        if (p.side > 0 && p.x < r + g.laneW * 0.02) p.x = r + g.laneW * 0.02;
      } else if (p.y < padTop) {
        p.alive = false;
        continue;
      }
      // cresce e depois afina; esfria com a idade
      const size = p.size * (0.55 + 0.9 * Math.sin(Math.min(1, k * 1.25) * Math.PI * 0.85)) * (1 - 0.35 * k);
      const idx = Math.min(STEPS - 1, Math.floor(k * STEPS));
      const alpha = Math.min(1, k * 8) * (1 - k) * (0.4 + 0.5 * fire);
      ctx.globalAlpha = alpha;
      // língua de chama: fina e alta, esticando enquanto sobe
      const wq = size * (0.62 - 0.22 * k);
      const hq = size * (1.5 + 0.9 * k);
      ctx.drawImage(this.sprites[idx], p.x - wq / 2, p.y - hq * 0.7, wq, hq);
    }
    ctx.restore();
    // a tela pequena do fogo, esticada e somada como luz por cima do campo
    out.save();
    out.globalCompositeOperation = 'lighter';
    out.globalAlpha = 1;
    out.drawImage(this.buf!, 0, 0, g.W, g.H);
    out.restore();
  }
}
