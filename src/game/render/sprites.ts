// Sprites pré-renderizados (uma vez por tamanho/tema): notas, setas, textos de julgamento, faixa da zona
// de acerto. Assim o quadro a quadro só faz drawImage, sem sombras ou gradientes caros.
import { color, font } from '../../design/tokens';
import type { Judgment, SwipeDir } from '../engine/types';
import { DIR_ANGLE } from '../engine/types';

export interface ThemeColors {
  bg: string;
  bg2: string;
  accent: string;
  hit: string;
  bar: string;
  glow: string;
}

export type NoteVariant = 'tap' | 'tapLogo' | 'swipe' | 'stage' | 'holdHead' | 'hitTap' | 'hitSwipe' | 'ghost';

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class SpriteBank {
  /** Largura e altura (px de dispositivo) da nota na zona de acerto. */
  readonly w: number;
  readonly h: number;
  readonly pad: number;
  private notes = new Map<NoteVariant, HTMLCanvasElement>();
  private arrows = new Map<string, HTMLCanvasElement>();
  private judge = new Map<string, HTMLCanvasElement>();
  readonly barGlow: HTMLCanvasElement;
  readonly padLabel: HTMLCanvasElement;
  readonly star: HTMLCanvasElement;

  constructor(
    noteW: number,
    noteH: number,
    readonly theme: ThemeColors,
    readonly dpr: number,
  ) {
    this.w = Math.round(noteW * dpr);
    this.h = Math.round(noteH * dpr);
    this.pad = Math.round(this.w * 0.12);
    this.barGlow = this.makeBarGlow();
    this.padLabel = this.makePadLabel();
    this.star = this.makeStar();
    for (const v of ['tap', 'tapLogo', 'swipe', 'stage', 'holdHead', 'hitTap', 'hitSwipe', 'ghost'] as NoteVariant[]) {
      this.notes.set(v, this.makeNote(v));
    }
  }

  /** Cria agora todas as setas e textos de julgamento (antes, eram criados na primeira vez que apareciam). */
  prewarm(): void {
    for (const d of ['up', 'down', 'left', 'right', 'upLeft', 'upRight', 'downLeft', 'downRight'] as SwipeDir[]) {
      this.arrow(d, false);
      this.arrow(d, true);
    }
    for (const j of ['perfectPlus', 'perfect', 'great', 'good', 'miss'] as Judgment[]) this.judgeText(j);
  }

  note(v: NoteVariant): HTMLCanvasElement {
    return this.notes.get(v)!;
  }

  /** Seta de swipe (branca brilhante ou preta para a nota acertada). */
  arrow(dir: SwipeDir, dark = false): HTMLCanvasElement {
    const key = `${dir}-${dark ? 'd' : 'l'}`;
    let c = this.arrows.get(key);
    if (!c) {
      c = this.makeArrow(DIR_ANGLE[dir], dark);
      this.arrows.set(key, c);
    }
    return c;
  }

  judgeText(j: Judgment): HTMLCanvasElement {
    let c = this.judge.get(j);
    if (!c) {
      c = this.makeJudge(j);
      this.judge.set(j, c);
    }
    return c;
  }

  private makeNote(v: NoteVariant): HTMLCanvasElement {
    const { w, h, pad } = this;
    const c = canvas(w + pad * 2, h + pad * 2);
    const ctx = c.getContext('2d')!;
    const x = pad;
    const y = pad;
    const r = w * 0.1;
    const side = Math.max(3, h * 0.07);
    const hit = v === 'hitTap' || v === 'hitSwipe';
    // espessura (face frontal) e sombra
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = w * 0.08;
    ctx.shadowOffsetY = w * 0.03;
    roundRect(ctx, x, y + side * 0.6, w, h, r);
    ctx.fillStyle = hit ? '#cfd6e2' : color.noteSide;
    ctx.fill();
    ctx.restore();
    // face superior
    roundRect(ctx, x, y, w, h - side * 0.4, r);
    if (hit) {
      ctx.fillStyle = '#ffffff';
    } else if (v === 'ghost') {
      ctx.fillStyle = 'rgba(20,23,29,0.55)';
    } else {
      const g = ctx.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, '#22262f');
      g.addColorStop(0.45, color.noteFace);
      g.addColorStop(1, '#090b0f');
      ctx.fillStyle = g;
    }
    ctx.fill();
    // brilho e borda chanfrada
    if (!hit) {
      ctx.save();
      ctx.clip();
      const gl = ctx.createLinearGradient(0, y, 0, y + h * 0.5);
      gl.addColorStop(0, 'rgba(255,255,255,0.13)');
      gl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gl;
      ctx.fillRect(x, y, w, h * 0.5);
      ctx.restore();
      ctx.lineWidth = Math.max(1, w * 0.018);
      ctx.strokeStyle = 'rgba(160,170,190,0.38)';
      roundRect(ctx, x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, w - ctx.lineWidth, h - side * 0.4 - ctx.lineWidth, r);
      ctx.stroke();
    }
    // conteúdo
    const cx = x + w / 2;
    const cy = y + (h - side * 0.4) / 2;
    if (v === 'tapLogo') {
      // tecla com o símbolo da HIQUESTAR impresso: o "H" com a barra do meio vazada, e a barra branca da tecla
      // acesa dentro do vão (a tecla continua sendo lida como um toque)
      const L = Math.min(w * 0.62, (h - side * 0.4) * 0.86);
      const lx = cx - L / 2, ly = cy - L / 2;
      const u = L / 100;
      ctx.save();
      // relevo: sombra escura deslocada + face na cor da música
      for (const [dx, dy, fill] of [[0, u * 2.2, 'rgba(0,0,0,0.55)'], [0, 0, hexA(this.theme.glow, 0.34)]] as const) {
        ctx.beginPath();
        // pilares do H (o quadrado arredondado sem as fendas de cima e de baixo)
        ctx.roundRect(lx + dx + 2 * u, ly + dy + 2 * u, 33 * u, 96 * u, 22 * u);
        ctx.roundRect(lx + dx + 63 * u, ly + dy + 2 * u, 35 * u, 96 * u, 22 * u);
        ctx.rect(lx + dx + 30 * u, ly + dy + 35 * u, 40 * u, 30 * u);
        ctx.fillStyle = fill;
        ctx.fill('nonzero');
      }
      // borda clara no topo dos pilares (luz)
      ctx.strokeStyle = hexA('#ffffff', 0.22);
      ctx.lineWidth = Math.max(1, u * 1.6);
      roundRect(ctx, lx + 2 * u, ly + 2 * u, 33 * u, 96 * u, 22 * u);
      ctx.stroke();
      roundRect(ctx, lx + 63 * u, ly + 2 * u, 35 * u, 96 * u, 22 * u);
      ctx.stroke();
      ctx.restore();
      // a barra do toque, no vão do H
      const bw = 44 * u;
      const bh = Math.max(2, h * 0.05);
      ctx.drawImage(this.barGlow, cx - this.barGlow.width / 2, cy - this.barGlow.height / 2);
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
      ctx.fill();
    } else if (v === 'tap' || v === 'holdHead') {
      const bw = w * 0.56;
      const bh = Math.max(2, h * 0.045);
      ctx.drawImage(this.barGlow, cx - this.barGlow.width / 2, cy - this.barGlow.height / 2);
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
      ctx.fill();
      if (v === 'holdHead') {
        ctx.beginPath();
        ctx.arc(cx, cy, w * 0.085, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = this.theme.glow;
        ctx.shadowBlur = w * 0.15;
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    } else if (v === 'stage') {
      const rr = w * 0.27;
      ctx.save();
      ctx.shadowColor = this.theme.glow;
      ctx.shadowBlur = w * 0.18;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.restore();
      ctx.lineWidth = w * 0.035;
      ctx.strokeStyle = this.theme.accent;
      ctx.beginPath();
      ctx.arc(cx, cy, rr + w * 0.06, 0, Math.PI * 2);
      ctx.stroke();
      const s = rr * 1.25;
      ctx.drawImage(this.star, cx - s / 2, cy - s / 2, s, s);
    } else if (v === 'hitTap') {
      const bw = w * 0.56;
      const bh = Math.max(2, h * 0.045);
      ctx.fillStyle = 'rgba(15,18,24,0.18)';
      roundRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
      ctx.fill();
    }
    return c;
  }

  private makeArrow(angleDeg: number, dark: boolean): HTMLCanvasElement {
    const s = Math.round(this.w * 0.7);
    const p = Math.round(s * 0.25);
    const c = canvas(s + p * 2, s + p * 2);
    const ctx = c.getContext('2d')!;
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((-angleDeg * Math.PI) / 180);
    const L = s * 0.42;
    const head = s * 0.26;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = s * 0.11;
    if (!dark) {
      ctx.shadowColor = this.theme.glow;
      ctx.shadowBlur = s * 0.18;
    }
    ctx.strokeStyle = dark ? '#0b0d12' : '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-L, 0);
    ctx.lineTo(L, 0);
    ctx.moveTo(L - head, -head);
    ctx.lineTo(L, 0);
    ctx.lineTo(L - head, head);
    ctx.stroke();
    return c;
  }

  private makeBarGlow(): HTMLCanvasElement {
    const w = this.w * 0.9;
    const h = this.h * 0.4;
    const c = canvas(w, h);
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, this.theme.bar);
    g.addColorStop(0.25, hexA(this.theme.glow, 0.55));
    g.addColorStop(1, hexA(this.theme.glow, 0));
    ctx.save();
    ctx.scale(1, h / w);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, w);
    ctx.restore();
    return c;
  }

  private makeStar(): HTMLCanvasElement {
    const s = 128;
    const c = canvas(s, s);
    const ctx = c.getContext('2d')!;
    ctx.translate(s / 2, s / 2);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? s * 0.46 : s * 0.2;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fillStyle = '#0b0d12';
    ctx.fill();
    return c;
  }

  private makePadLabel(): HTMLCanvasElement {
    const fs = Math.max(9, this.h * 0.075);
    const text = 'P E R F E I T O';
    const c = canvas(this.w * 3, fs * 2.4);
    const ctx = c.getContext('2d')!;
    ctx.font = `${font.weight.regular} ${fs}px ${font.family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    const tw = ctx.measureText(text).width;
    ctx.fillText(text, c.width / 2, c.height / 2);
    ctx.fillRect(c.width / 2 - tw / 2 - fs * 2.6, c.height / 2 - 0.5, fs * 1.6, 1);
    ctx.fillRect(c.width / 2 + tw / 2 + fs, c.height / 2 - 0.5, fs * 1.6, 1);
    return c;
  }

  private makeJudge(j: Judgment): HTMLCanvasElement {
    const fs = Math.round(this.w * 0.36);
    const label = { perfectPlus: 'PERFEITO', perfect: 'PERFEITO', great: 'ÓTIMO', good: 'BOM', miss: 'ERROU' }[j];
    const col = {
      perfectPlus: this.theme.hit,
      perfect: color.judgePerfect,
      great: color.judgeGreat,
      good: color.judgeGood,
      miss: color.judgeMiss,
    }[j];
    const c = canvas(fs * 7.5, fs * 1.9);
    const ctx = c.getContext('2d')!;
    ctx.font = `${font.weight.black} ${fs}px ${font.family}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    const tw = ctx.measureText(label).width;
    const cx = c.width / 2 - (j === 'perfectPlus' ? fs * 0.22 : 0);
    const cy = c.height / 2 + fs * 0.05;
    ctx.shadowColor = col;
    ctx.shadowBlur = fs * 0.45;
    ctx.fillStyle = col;
    ctx.fillText(label, cx, cy);
    if (j === 'perfectPlus') {
      ctx.font = `${font.weight.black} ${fs * 0.62}px ${font.family}`;
      ctx.fillText('+', cx + tw / 2 + fs * 0.28, cy - fs * 0.36);
    }
    // traços laterais
    ctx.shadowBlur = fs * 0.2;
    ctx.fillRect(cx - tw / 2 - fs * 0.95, cy - fs * 0.035, fs * 0.55, fs * 0.07);
    ctx.fillRect(cx + tw / 2 + fs * (j === 'perfectPlus' ? 0.75 : 0.4), cy - fs * 0.035, fs * 0.55, fs * 0.07);
    return c;
  }
}

/** Cor hexadecimal com transparência. */
export function hexA(hex: string, a: number): string {
  // aceita também rgb(r,g,b) (o resultado de mixHex); antes isso virava preto
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(hex);
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${a})`;
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Mistura duas cores hex (t = 0..1). */
export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.replace('#', ''), 16);
  const pb = parseInt(b.replace('#', ''), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) + ((((pb >> s) & 255) - ((pa >> s) & 255)) * t));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}
