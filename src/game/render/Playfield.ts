// Renderizador do campo de jogo (Canvas 2D). Lê o estado da sessão e desenha; não decide regras.
// Câmera: projeção de perspectiva de um plano, com a mesma razão distância/janela medida no video_01.
import { color, field, font, toneColor } from '../../design/tokens';
import { holdXAt } from '../engine/chart';
import { ScrollMap } from '../engine/scroll';
import { timeToBeat } from '../engine/timing';
import { FireSystem, type FireGeometry } from './fire';
import { SCENES, type Scene } from './scenes';
import type { GameEvent, GameSession } from '../engine/session';
import type { HoldNote, Judgment, Lane, SwipeDir } from '../engine/types';
import { hexA, mixHex, SpriteBank, type ThemeColors } from './sprites';

export interface RenderSettings {
  reduceMotion: boolean;
  reduceFlash: boolean;
  /** Multiplicador de velocidade escolhido pelo jogador (1 = padrão). */
  speed: number;
}

export interface HudState {
  stageLabel: string;
  score: number;
  multiplier: number;
  progress: number;
  tone: 'white' | 'green' | 'yellow' | 'purple';
  intensity: number;
  /** Sequência atual (o fogo cresce com ela). */
  streak?: number;
}

interface Flash {
  lane: number;
  t0: number;
  kind: 'tap' | 'swipe';
  dir?: SwipeDir;
  miss: boolean;
}

interface Particle {
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  age: number;
  size: number;
  col: string;
  /** Fator de gravidade (faíscas de acerto caem; as da explosão de multiplicador quase não caem). */
  g: number;
}

export type Mode = 'ready' | 'playing' | 'paused' | 'complete';

const LANE_GLOW_MS = 420;
const FLASH_MS = 230;

export class Playfield {
  private ctx: CanvasRenderingContext2D;
  private W = 0;
  private H = 0;
  private dpr = 1;
  private cx = 0;
  private fieldW = 0;
  private laneW = 0;
  private yPad = 0;
  private yTop = 0;
  private A = 0;
  private yH = 0;
  private readonly Z0 = field.cameraDepth;
  private uBottom = -1;
  private sprites: SpriteBank | null = null;
  private trackLayer: HTMLCanvasElement | null = null;
  private theme: ThemeColors;
  private settings: RenderSettings = { reduceMotion: false, reduceFlash: false, speed: 1 };
  private laneGlowT = [-1e9, -1e9, -1e9];
  private laneGlowMiss = [false, false, false];
  private flashes: Flash[] = [];
  private particles: Particle[] = Array.from({ length: 160 }, () => ({
    alive: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, age: 0, size: 0, col: '#fff', g: 1,
  }));
  private judge: { j: Judgment; t0: number; delta: number } | null = null;
  private streakText: { text: string; tone: string; t0: number } | null = null;
  private stageBanner: { text: string; t0: number } | null = null;
  private rings: { x: number; y: number; t0: number }[] = [];
  private flareT0 = -1e9;
  private holdingLanes = new Set<number>();
  private bands = new Float32Array(4);
  /** Espectro real da música (graves perto do disco, agudos para fora), já no tempo do alto-falante. */
  readonly spectrum = new Float32Array(22);
  private lastNow = 0;
  private completeT0 = -1;
  private cover: HTMLImageElement | null = null;
  private litLevel = 0;
  /** "Febre" da sequência (0..1): sobe a cada PERFEITO, esfria aos poucos quando a sequência cai. */
  private heat = 0;
  private fireSys = new FireSystem();
  private fireGeomCache: FireGeometry | null = null;
  /** Esfriamento por toques imprecisos (BOM/ÓTIMO), 0..0,6: some sozinho e com PERFEITOS seguidos. */
  private chill = 0;
  private emberSprite: HTMLCanvasElement | null = null;
  private embers: { x: number; y: number; vx: number; vy: number; age: number; life: number; size: number; ph: number }[] = [];
  private emberAcc = 0;
  private failT0 = -1;
  private failReason: 'miss' | 'early' | 'stray' = 'miss';
  private heatBar: HTMLCanvasElement | null = null;
  private shadeGrad: CanvasGradient | null = null;
  /** Teto de densidade de pixels (o controle de desempenho pode baixar). */
  maxDpr = 2;
  /** Fogo da sequência (0..1): começa aos 20 acertos seguidos, forte aos 50, máximo aos 200. */
  private fire = 0;
  private fireKickT0 = -1e9;
  /** As chamas estão sendo desenhadas em WebGL (pós-processamento ligado)? Senão vão no Canvas 2D. */
  glFire = false;
  private lastPump = 0;
  /** Pulso da batida (1 na batida, cai rápido), sempre ativo durante a música: o disco e o espectro batem junto. */
  private beatPump = 0;
  private stageFlashT0 = -1e9;
  /** Explosão de marco de sequência (×2…×5). */
  private burst: { t0: number; mult: number; color: string } | null = null;
  /** Cenário da partida (fundo, espectro, disco, fogo, brilho), escolhido pela música. */
  private scene: Scene = SCENES.brasa;
  /** Nível da sequência (0 = ×1 … 1 = ×5), suavizado: a tela inteira muda de estado a cada marco. */
  private tier = 0;
  /** Ondas de choque atravessando a pista (marcos e longas em sequência). */
  private shocks: { t0: number; color: string; big: boolean }[] = [];
  /** Feixe de luz horizontal na linha do julgamento (PERFEITO+ a partir do ×3). */
  private beamT0 = -1e9;
  private bgLayers: { off: HTMLCanvasElement; on: HTMLCanvasElement } | null = null;
  private glowGrad: { hitBelow: CanvasGradient; hitAbove: CanvasGradient; missBelow: CanvasGradient; missAbove: CanvasGradient } | null = null;
  private flareGrad: CanvasGradient | null = null;
  private haloSprite: HTMLCanvasElement | null = null;
  private ringGrad: CanvasGradient | null = null;
  private pressed = [false, false, false];
  private fingers = new Map<number, number>();
  private pressT = [-9, -9, -9];
  private releaseT = [-9, -9, -9];
  private holdL: number[] = [];
  private holdR: number[] = [];
  showDeltas = false;

  constructor(
    private canvas: HTMLCanvasElement,
    theme: ThemeColors,
    /** Com pós-processamento WebGL o canvas vira textura: sem modo dessincronizado. */
    asSource = false,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: !asSource });
    if (!ctx) throw new Error('Canvas 2D indisponível');
    this.ctx = ctx;
    this.theme = theme;
    // o fogo da sequência tem a cor da música (capa verde → fogo verde); tema cinza/sem cor fica laranja
    this.fireSys.setColor(vivid(theme.glow) ? theme.glow : null);
  }

  setSettings(s: Partial<RenderSettings>): void {
    this.settings = { ...this.settings, ...s };
  }

  setScene(scene: Scene): void {
    this.scene = scene;
    this.bgLayers = null;
  }

  setCover(img: HTMLImageElement | null): void {
    this.cover = img;
  }

  get approachScale(): number {
    return this.settings.speed;
  }

  /** Ajusta ao tamanho do elemento (px CSS) e à densidade de pixels. */
  resize(w: number, h: number, dpr: number): void {
    this.W = w;
    this.H = h;
    // qualidade máxima: densidade real da tela (até 3x)
    this.dpr = Math.min(dpr, this.maxDpr);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.fieldW = Math.min(w, h * 0.52);
    this.cx = w / 2;
    this.laneW = (this.fieldW * field.trackWidthAtPad) / 3;
    this.yPad = h * field.padY;
    this.yTop = h * field.trackTopY;
    const Z0 = this.Z0;
    this.A = (this.yPad - this.yTop) / (1 / Z0 - 1 / (Z0 + 1));
    this.yH = this.yPad - this.A / Z0;
    this.uBottom = this.uAtY(h + 40);
    const noteW = this.laneW * field.noteWidth;
    const noteH = this.y(-field.noteLength / 2) - this.y(field.noteLength / 2);
    this.sprites = new SpriteBank(noteW, noteH, this.theme, this.dpr);
    this.sprites.prewarm();
    this.trackLayer = null;
    this.heatBar = null;
    this.shadeGrad = null;
    this.bgLayers = null;
    this.glowGrad = null;
    this.flareGrad = null;
    this.haloSprite = null;
    this.ringGrad = null;
  }

  // ------------------------------------------------------------------ câmera

  private y(u: number): number {
    return this.yH + this.A / (this.Z0 + u);
  }

  private scale(u: number): number {
    return this.Z0 / (this.Z0 + u);
  }

  private x(u: number, laneX: number): number {
    return this.cx + (laneX - 1) * this.laneW * this.scale(u);
  }

  private uAtY(yy: number): number {
    return this.A / (yy - this.yH) - this.Z0;
  }

  /**
   * Posição contínua da pista (0..2) sob um ponto da tela (px CSS). Perto da zona de acerto segue a
   * perspectiva da pista; acima dela a largura usada para o toque para de estreitar (u ≤ 0,3), para que um
   * toque mais alto na tela não caia na pista do lado só porque a pista ficou fina lá em cima.
   */
  laneXAt(sx: number, sy: number): number {
    const yy = Math.max(sy, this.yTop + 4);
    const u = Math.min(0.3, this.uAtY(yy));
    return 1 + (sx - this.cx) / (this.laneW * this.scale(u));
  }

  /**
   * Área de jogo: da faixa onde as teclas já estão grandes até a borda de baixo, nas três pistas (com uma
   * folga de 3/4 de pista para os lados). Toque fora daqui (placar, cantos de cima, laterais) não vale nada.
   */
  inPlayArea(sx: number, sy: number): boolean {
    if (sy < this.H * 0.38) return false;
    const lx = this.laneXAt(sx, sy);
    return lx >= -0.75 && lx <= 2.75;
  }

  /** Geometria para o fogo: bordas externas dos trilhos em cada altura. */
  private fireGeom(): FireGeometry {
    if (this.fireGeomCache && this.fireGeomCache.W === this.W && this.fireGeomCache.H === this.H && this.fireGeomCache.padY === this.yPad) return this.fireGeomCache;
    const g: FireGeometry = {
      W: this.W,
      H: this.H,
      padY: this.yPad,
      laneW: this.laneW,
      edges: (y: number) => {
        const u = this.uAtY(Math.max(this.yTop + 4, Math.min(this.H, y)));
        return [this.x(u, -0.62), this.x(u, 2.62)];
      },
    };
    this.fireGeomCache = g;
    return g;
  }

  /** Largura de uma pista na zona de acerto (px CSS), usada para o limiar do swipe. */
  get laneWidth(): number {
    return this.laneW;
  }

  get padY(): number {
    return this.yPad;
  }

  // ------------------------------------------------------------------ eventos de jogo

  /**
   * Pré-aquece tudo antes de começar: camadas do cenário, gradientes e um quadro completo de jogo
   * fora da tela, para que nada seja criado pela primeira vez durante a música.
   */
  prewarm(session: GameSession): void {
    if (!this.trackLayer) this.trackLayer = this.buildTrack();
    if (!this.glowGrad) this.buildGlowGrads();
    const first = session.chart.notes[0]?.t ?? 2;
    const hud = { stageLabel: 'INTRO', score: 0, multiplier: 1, progress: 0, tone: 'white' as const, intensity: 1 };
    for (let k = 0; k < 4; k++) this.draw(first + k * 0.5, k * 0.016, session, 'playing', hud);
    this.litLevel = 0;
    this.resetEffects();
  }

  /** Converte eventos da sessão em efeitos visuais. */
  feedback(events: GameEvent[], now: number): void {
    for (const e of events) {
      switch (e.type) {
        case 'judge': {
          const lane = e.note.kind === 'hold' && e.part === 'tail' ? Math.round(holdXAt(e.note, e.note.end)) : e.note.lane;
          this.judge = { j: e.judgment, t0: now, delta: e.deltaMs };
          if (e.judgment === 'good') this.chill = Math.min(0.6, this.chill + 0.2);
          else if (e.judgment === 'great') this.chill = Math.min(0.6, this.chill + 0.08);
          else if (e.judgment !== 'miss') this.chill = Math.max(0, this.chill - 0.05);
          if (e.judgment === 'miss') {
            this.laneGlowT[lane] = now;
            this.laneGlowMiss[lane] = true;
            break;
          }
          this.laneGlowT[lane] = now;
          this.laneGlowMiss[lane] = false;
          if (e.part !== 'tail') {
            this.flashes.push({
              lane,
              t0: now,
              kind: e.note.kind === 'swipe' ? 'swipe' : 'tap',
              dir: e.note.kind === 'swipe' ? e.note.dir : undefined,
              miss: false,
            });
          }
          if (e.judgment === 'perfectPlus') {
            this.flareT0 = now;
            if (e.multiplier >= 3) this.beamT0 = now;
          }
          this.spawnSparks(lane, e.judgment === 'perfectPlus' ? 10 : 6);
          if (e.note.kind === 'stage') this.rings.push({ x: this.x(0, lane), y: this.yPad, t0: now });
          break;
        }
        case 'streak':
          if (!e.broken && e.announce && e.streak >= 50) this.fireKickT0 = now;
          if (e.multiplierChanged && e.multiplier > 1 && !e.broken) {
            // como na referência: a cada marco uma onda de choque atravessa a pista inteira
            this.shocks.push({ t0: now, color: toneColor(e.milestone?.tone ?? 'purple'), big: e.multiplier >= 4 });
            this.burst = { t0: now, mult: e.multiplier, color: toneColor(e.milestone?.tone ?? 'purple') };
            this.spawnBurstSparks(e.multiplier, this.burst.color);
          }
          if (e.announce) {
            this.streakText = {
              text: `${e.streak} EM SEQUÊNCIA`,
              tone: toneColor(e.milestone?.tone ?? (e.streak >= 50 ? 'purple' : 'green')),
              t0: now,
            };
          }
          break;
        case 'stage':
          // a última fase não tem faixa descendo: MÚSICA COMPLETA aparece uma vez só, sobre a capa
          if (!e.final) this.stageBanner = { text: stageName(e.index, e.final), t0: now };
          this.stageFlashT0 = now;
          if (e.final) this.completeT0 = now + 0.35;
          break;
        case 'holdStart':
          this.holdingLanes.add(e.note.lane);
          break;
        case 'holdEnd':
          this.holdingLanes.delete(e.note.lane);
          if (e.full) {
            this.spawnSparks(Math.round(holdXAt(e.note, e.note.end)) as Lane, 14);
          }
          break;
        case 'holdCombo':
          this.shocks.push({ t0: now, color: this.theme.glow, big: true });
          this.fireKickT0 = now;
          break;
        case 'fail':
          this.failT0 = now;
          this.failReason = e.reason;
          this.judge = { j: 'miss', t0: now, delta: 0 };
          this.laneGlowT[e.lane] = now;
          this.laneGlowMiss[e.lane] = true;
          break;
        case 'strayTap':
          // toque fora da tecla: a pista pisca em vermelho
          this.judge = { j: 'miss', t0: now, delta: 0 };
          this.laneGlowT[e.lane] = now;
          this.laneGlowMiss[e.lane] = true;
          break;
        case 'emptyTap':
          this.laneGlowT[e.lane] = now - LANE_GLOW_MS * 0.0006;
          this.laneGlowMiss[e.lane] = false;
          break;
        default:
          break;
      }
    }
  }

  private spawnSparks(lane: number, n: number): void {
    if (this.settings.reduceMotion) return;
    const x0 = this.x(0, lane);
    for (const p of this.particles) {
      if (n <= 0) break;
      if (p.alive) continue;
      p.alive = true;
      p.x = x0 + (Math.random() - 0.5) * this.laneW * 0.7;
      p.y = this.yPad - this.laneW * 0.2;
      p.vx = (Math.random() - 0.5) * this.laneW * 2.2;
      p.vy = -this.laneW * (1.2 + Math.random() * 2.2);
      p.life = 0.35 + Math.random() * 0.3;
      p.age = 0;
      p.size = 1.5 + Math.random() * 2.5;
      p.col = Math.random() < 0.5 ? this.theme.hit : '#ffffff';
      p.g = 1;
      n--;
    }
  }

  /** Explosão do multiplicador: faíscas saindo rápido do placar para todos os lados (mais a cada nível). */
  private spawnBurstSparks(mult: number, color: string): void {
    if (this.settings.reduceMotion) return;
    const cx = this.cx;
    const cy = this.H * field.scoreCenterY;
    const R = this.fieldW * field.scoreRadiusW;
    let n = 18 + mult * 9;
    for (const p of this.particles) {
      if (n <= 0) break;
      if (p.alive) continue;
      const a = Math.random() * Math.PI * 2;
      const v = this.fieldW * (0.9 + Math.random() * 1.6) * (1 + (mult - 2) * 0.12);
      p.alive = true;
      p.x = cx + Math.cos(a) * R;
      p.y = cy + Math.sin(a) * R;
      p.vx = Math.cos(a) * v;
      p.vy = Math.sin(a) * v;
      p.life = 0.45 + Math.random() * 0.45;
      p.age = 0;
      p.size = 2 + Math.random() * 3;
      p.col = Math.random() < 0.45 ? color : Math.random() < 0.6 ? '#ffffff' : '#ffd27a';
      p.g = 0.12;
      n--;
    }
  }

  /** `keepHeat`: ao continuar depois de um erro, o fogo não some de uma vez; esfria aos poucos. */
  resetEffects(keepHeat = false): void {
    this.flashes = [];
    this.rings = [];
    this.judge = null;
    this.streakText = null;
    this.stageBanner = null;
    this.completeT0 = -1;
    this.failT0 = -1;
    this.burst = null;
    this.shocks = [];
    this.beamT0 = -1e9;
    if (!keepHeat) {
      this.tier = 0;
      this.heat = 0;
      this.fire = 0;
      this.embers.length = 0;
      this.fireSys.reset();
    }
    this.chill = 0;
    this.fireKickT0 = -1e9;
    this.holdingLanes.clear();
    this.laneGlowT = [-1e9, -1e9, -1e9];
    for (const p of this.particles) p.alive = false;
  }

  // ------------------------------------------------------------------ desenho

  /**
   * Desenha um quadro. `t` = tempo musical (s); `now` = relógio de parede (s) para animações de interface;
   * `bands` = energia do áudio para o equalizador.
   */
  draw(
    t: number,
    now: number,
    session: GameSession | null,
    mode: Mode,
    hud: HudState,
    bands?: Float32Array,
  ): void {
    const ctx = this.ctx;
    const dt = Math.min(0.05, Math.max(0, now - this.lastNow));
    this.lastNow = now;
    if (bands) this.bands.set(bands);
    if (session && mode === 'playing') {
      // batida pelo mapa de tempo da música (o mesmo das teclas): pulso forte no tempo 1, menor nos outros
      const b = timeToBeat(session.chart.tempo, t);
      const ph = b - Math.floor(b);
      const strong = ((Math.floor(b) % 4) + 4) % 4 === 0 ? 1 : 0.6;
      this.beatPump = b < 0 ? 0 : strong * Math.exp(-ph * 7);
    } else this.beatPump *= 0.9;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // febre e fogo: sobem rápido com a sequência, esfriam devagar quando ela cai (ver stepHeat)
    const hs = { heat: this.heat, fire: this.fire, chill: this.chill };
    stepHeat(hs, { mode, failing: this.failT0 > 0, dt, intensity: hud.intensity, progress: hud.progress, multiplier: hud.multiplier, streak: hud.streak ?? 0 });
    this.heat = hs.heat;
    this.fire = hs.fire;
    this.chill = hs.chill;
    this.litLevel = Math.min(1, this.heat * 1.15);
    {
      const goal = mode === 'playing' && this.failT0 < 0 ? Math.max(0, Math.min(1, ((hud.multiplier ?? 1) - 1) / 4)) : mode === 'paused' ? this.tier : 0;
      this.tier += (goal - this.tier) * Math.min(1, dt * (goal > this.tier ? 2.5 : 0.8));
    }
    this.drawBackground(t, session, mode);
    if (!this.trackLayer) this.trackLayer = this.buildTrack();
    const fade = this.completeT0 > 0 ? Math.max(0, 1 - (now - this.completeT0) / 0.8) : 1;
    ctx.globalAlpha = fade;
    ctx.drawImage(this.trackLayer, 0, 0, this.W, this.H);
    // fogo de partículas (o mesmo com ou sem WebGL): só nas bordas da pista e embaixo dos blocos
    this.fireSys.draw(ctx, this.fireGeom(), this.failT0 > 0 ? 0 : Math.min(1, this.fire * this.scene.fire), dt, now, this.settings.reduceMotion);
    if (this.scene.sheen && !this.settings.reduceMotion) this.drawSheen(now);
    if (this.scene.neonEdges) this.drawNeonEdges();
    if (session && mode === 'playing') this.drawTierTint();
    if (session && mode === 'playing') this.drawHeatFx(t, now, session);
    this.drawZoneFire(now);
    this.drawLaneGlows(now);
    this.drawRails(t);
    if (session) {
      this.scrollFor(session, t);
      this.drawHolds(t, session);
      this.drawNotes(t, session, mode);
    }
    if (mode === 'ready') this.drawReadyTiles();
    this.drawFlashes(now);
    this.drawParticles(dt);
    this.drawEmbers(dt);
    ctx.globalAlpha = 1;
    this.drawRings(now);
    this.drawShocks(now);
    this.drawStageBanner(now);
    this.drawBeam(now);
    this.drawJudgment(now);
    if (mode === 'ready') this.dim(0.45);
    else this.drawHud(hud, t, session, now);
    if (this.burst) this.drawBurst(now);
    if (this.completeT0 > 0 && now > this.completeT0) this.drawComplete(now - this.completeT0);
    if (this.failT0 > 0) this.drawFail(now - this.failT0);
  }

  /** Espectro ao lado do placar, no estilo do cenário (sempre o espectro real da música, no tempo do som). */
  private drawSpectrum(cx: number, cy: number, R: number): void {
    const ctx = this.ctx;
    const sp = this.spectrum;
    const beat = this.beatPump;
    const grow = 0.62 + 0.9 * this.tier;
    const val = (k: number) => (this.settings.reduceMotion ? 0.15 : sp[k]);
    const n = sp.length;
    ctx.save();
    switch (this.scene.spectrum) {
      case 'barras': {
        for (let k = 0; k < n; k++) {
          const v = val(k);
          // as barras viram "asas" que crescem a cada marco (referência: no ×5 ficam enormes dos dois lados)
          const hh = 2 + v * v * R * grow;
          ctx.fillStyle = hexA('#ffffff', 0.38 + 0.4 * v + 0.15 * beat + 0.15 * this.tier);
          const xl = cx - R - 10 - k * 6, xr = cx + R + 10 + k * 6;
          if (xl > 0) ctx.fillRect(xl, cy - hh / 2, 2, hh);
          if (xr < this.W) ctx.fillRect(xr, cy - hh / 2, 2, hh);
        }
        break;
      }
      case 'onda': {
        // onda espelhada e macia, preenchida com vidro claro
        for (const side of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(cx + side * (R + 8), cy);
          for (let k = 0; k < n; k++) ctx.lineTo(cx + side * (R + 10 + k * 7), cy - (2 + val(k) * R * 0.5 * grow));
          ctx.lineTo(cx + side * (R + 10 + n * 7), cy);
          for (let k = n - 1; k >= 0; k--) ctx.lineTo(cx + side * (R + 10 + k * 7), cy + (2 + val(k) * R * 0.5 * grow));
          ctx.closePath();
          ctx.fillStyle = hexA('#ffffff', 0.16 + 0.12 * this.tier + 0.1 * beat);
          ctx.fill();
          ctx.strokeStyle = hexA('#ffffff', 0.55);
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        break;
      }
      case 'blocos': {
        // LED: blocos empilhados que acendem na cor da música, o do topo mais claro
        const bh = 3.2;
        for (let k = 0; k < n; k += 1) {
          const v = val(k);
          const steps = Math.round(v * v * 10 * (0.7 + 0.6 * this.tier));
          for (const side of [-1, 1]) {
            const x = cx + side * (R + 10 + k * 7) - 2.5;
            if (x < 0 || x > this.W) continue;
            for (let j = 0; j < steps; j++) {
              ctx.fillStyle = j === steps - 1 ? '#ffffff' : hexA(this.theme.glow, 0.45 + 0.04 * j);
              ctx.fillRect(x, cy - (j + 1) * (bh + 1.4) + steps * (bh + 1.4) * 0.5, 5, bh);
            }
          }
        }
        break;
      }
      case 'pontos': {
        // colunas de pontos de luz
        for (let k = 0; k < n; k++) {
          const v = val(k);
          const dots = 1 + Math.round(v * 6 * grow);
          for (const side of [-1, 1]) {
            const x = cx + side * (R + 12 + k * 7);
            if (x < 0 || x > this.W) continue;
            for (let j = -dots; j <= dots; j++) {
              ctx.fillStyle = hexA('#ffffff', (0.85 - Math.abs(j) / (dots + 1) * 0.6) * (0.5 + 0.5 * v));
              ctx.beginPath();
              ctx.arc(x, cy + j * 4.2, 1.4, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        break;
      }
      case 'anel': {
        // espectro em volta do disco: raios saindo do aro (graves embaixo, agudos em cima, espelhado)
        ctx.lineCap = 'round';
        const m = 64;
        for (let i = 0; i < m; i++) {
          const k = Math.min(n - 1, Math.floor((Math.abs((i / m) * 2 - 1)) * n));
          const v = val(n - 1 - k);
          const a = (i / m) * Math.PI * 2 + Math.PI / 2;
          const r0 = R * 1.08, r1 = r0 + 3 + v * v * R * 0.55 * grow;
          ctx.strokeStyle = hexA(v > 0.6 ? '#ffffff' : this.theme.glow, 0.55 + 0.4 * v);
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
        break;
      }
    }
    ctx.restore();
  }

  /** Chamas em volta do disco do placar (cenários Brasa e Eclipse), mais altas com a sequência. */
  private drawDiscFire(cx: number, cy: number, R: number, now: number): void {
    const ctx = this.ctx;
    const f = this.fire;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const m = 40;
    for (let i = 0; i < m; i++) {
      const a = (i / m) * Math.PI * 2;
      const fl = 0.55 + 0.45 * Math.sin(now * (7 + (i % 5)) + i * 2.3) * Math.sin(now * 3.1 + i);
      // chamas mais altas em cima (o fogo sobe)
      const up = 0.6 + 0.4 * Math.max(0, -Math.sin(a));
      const len = R * (0.18 + 0.55 * f * fl * up) * (1 + 0.25 * this.beatPump);
      const r0 = R * 1.02;
      const x0 = cx + Math.cos(a) * r0, y0 = cy + Math.sin(a) * r0;
      const x1 = cx + Math.cos(a) * (r0 + len), y1 = cy + Math.sin(a) * (r0 + len) - len * 0.35;
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, hexA(mixHex(this.theme.glow, '#ffffff', 0.6), 0.75 * f));
      g.addColorStop(0.5, hexA(this.theme.glow, 0.45 * f));
      g.addColorStop(1, hexA(this.theme.glow, 0));
      ctx.strokeStyle = g;
      ctx.lineWidth = R * 0.11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(x0 + (x1 - x0) * 0.5 + Math.sin(now * 9 + i) * R * 0.05, y0 + (y1 - y0) * 0.5, x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Reflexo de vidro: uma faixa de luz atravessando a pista devagar (cenários Cristal e Aurora). */
  private drawSheen(now: number): void {
    const ctx = this.ctx;
    const ph = (now % 4.5) / 4.5;
    const x = -this.W * 0.4 + ph * this.W * 1.8;
    ctx.save();
    this.quad(ctx, this.uBottom, 1.02, -0.5, 2.5);
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(x - this.W * 0.18, 0, x + this.W * 0.18, this.H * 0.25);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, `rgba(255,255,255,${0.07 + 0.08 * this.tier})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.restore();
  }

  /** Bordas da pista em neon, pulsando na batida (cenários Neon e Eclipse). */
  private drawNeonEdges(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // brilho em camadas (traço largo e fraco + médio + fino e forte): parece neon e não usa desfoque (barato)
    for (const lx of [-0.5, 2.5]) {
      ctx.beginPath();
      ctx.moveTo(this.x(this.uBottom, lx), this.y(this.uBottom));
      ctx.lineTo(this.x(1.02, lx), this.y(1.02));
      for (const [w, a] of [[14, 0.08], [6, 0.22], [2, 0.9]] as const) {
        ctx.lineWidth = w;
        ctx.strokeStyle = hexA(this.theme.glow, a * (0.45 + 0.35 * this.beatPump + 0.2 * this.tier));
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Fundos dos outros cenários (desenhados por cima do degradê da música, em cache como o original). */
  private paintSceneBg(ctx: CanvasRenderingContext2D, lit: number): void {
    const W = this.W, H = this.H, cx = this.cx, cy = H * field.scoreCenterY;
    const R = this.fieldW * field.scoreRadiusW;
    let seed = 7;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    ctx.save();
    // base própria de cada cenário (a cor da música continua, mas o clima muda)
    const base: Record<string, [string, number]> = {
      luz: ['#f4f7fb', 0.32], grade: ['#04050a', 0.72], aurora: ['#05060c', 0.5], estrelas: ['#020306', 0.8],
    };
    const b = base[this.scene.bg];
    if (b) {
      ctx.fillStyle = hexA(b[0], b[1] * (1 - lit * 0.25));
      ctx.fillRect(0, 0, W, H);
    }
    switch (this.scene.bg) {
      case 'luz': {
        // Cristal: feixes largos de luz entrando em diagonal, como luz atravessando vidro
        ctx.globalCompositeOperation = 'lighter';
        for (let k = 0; k < 5; k++) {
          const x0 = W * (-0.2 + k * 0.32);
          const g = ctx.createLinearGradient(x0, 0, x0 + W * 0.5, H);
          g.addColorStop(0, hexA('#ffffff', 0.16 + lit * 0.1));
          g.addColorStop(1, hexA(this.theme.glow, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(x0, 0);
          ctx.lineTo(x0 + W * 0.16, 0);
          ctx.lineTo(x0 + W * 0.7, H);
          ctx.lineTo(x0 + W * 0.42, H);
          ctx.closePath();
          ctx.fill();
        }
        for (let k = 1; k <= 3; k++) {
          ctx.beginPath();
          ctx.arc(cx, cy, R * (1 + k * 0.9), 0, Math.PI * 2);
          ctx.strokeStyle = hexA('#ffffff', 0.06 + lit * 0.05);
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        break;
      }
      case 'grade': {
        // Neon: grade em perspectiva dos dois lados, linhas na cor da música
        const yH = this.yH;
        ctx.strokeStyle = hexA(mixHex(this.theme.glow, '#ffffff', 0.25), 0.45 + lit * 0.35);
        ctx.shadowColor = this.theme.glow;
        ctx.shadowBlur = 6 + lit * 10;
        ctx.lineWidth = 1.2;
        for (let k = 1; k <= 14; k++) {
          const y = yH + (H - yH) * Math.pow(k / 14, 2.2);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
        for (let k = -9; k <= 9; k++) {
          ctx.beginPath();
          ctx.moveTo(cx + k * W * 0.02, yH);
          ctx.lineTo(cx + k * W * 0.4, H);
          ctx.stroke();
        }
        // horizonte aceso
        const hz = ctx.createLinearGradient(0, yH - H * 0.06, 0, yH + H * 0.06);
        hz.addColorStop(0, hexA(this.theme.glow, 0));
        hz.addColorStop(0.5, hexA(this.theme.glow, 0.25 + lit * 0.3));
        hz.addColorStop(1, hexA(this.theme.glow, 0));
        ctx.shadowBlur = 0;
        ctx.fillStyle = hz;
        ctx.fillRect(0, yH - H * 0.06, W, H * 0.12);
        break;
      }
      case 'aurora': {
        // Aurora: manchas grandes e macias nas cores da música
        ctx.globalCompositeOperation = 'lighter';
        const cores = [this.theme.glow, this.theme.accent, this.theme.hit, this.theme.glow];
        for (let k = 0; k < 6; k++) {
          const x = W * rnd(), y = H * (0.05 + rnd() * 0.75), r = W * (0.35 + rnd() * 0.5);
          const g = ctx.createRadialGradient(x, y, 0, x, y, r);
          g.addColorStop(0, hexA(cores[k % cores.length], 0.34 + lit * 0.2));
          g.addColorStop(1, hexA(cores[k % cores.length], 0));
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, W, H);
        }
        break;
      }
      case 'estrelas': {
        // Eclipse: céu escuro com estrelas e uma coroa de luz atrás do placar
        for (let k = 0; k < 140; k++) {
          const a = 0.2 + rnd() * 0.6;
          ctx.fillStyle = `rgba(255,255,255,${a})`;
          const r = rnd() < 0.1 ? 1.6 : 0.9;
          ctx.beginPath();
          ctx.arc(W * rnd(), H * rnd(), r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 3.2);
        g.addColorStop(0, hexA(mixHex(this.theme.glow, '#ffffff', 0.5), 0.5 + lit * 0.3));
        g.addColorStop(0.18, hexA(this.theme.glow, 0.22 + lit * 0.2));
        g.addColorStop(1, hexA(this.theme.glow, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        break;
      }
    }
    ctx.restore();
  }

  /** Fundo em duas versões (apagado e aceso, com raios) pré-renderizadas: o quadro só faz dois drawImage. */
  private buildBg(lit: number, rays: boolean): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(this.W * this.dpr);
    c.height = Math.round(this.H * this.dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(this.dpr, this.dpr);
    const g = ctx.createRadialGradient(this.cx, this.H * 0.12, 0, this.cx, this.H * 0.12, this.H * 1.05);
    g.addColorStop(0, mixHex(this.theme.bg2, this.theme.glow, 0.25 + lit * 0.45));
    g.addColorStop(0.5, mixHex(this.theme.bg2, this.theme.accent, lit * 0.35));
    g.addColorStop(1, mixHex(this.theme.bg, this.theme.bg2, 0.35 + lit * 0.4));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    const sc = this.scene.bg;
    if (sc !== 'aneis') {
      this.paintSceneBg(ctx, lit);
      return c;
    }
    // anéis concêntricos saindo do placar
    {
      const cy = this.H * field.scoreCenterY;
      ctx.save();
      for (let k = 1; k <= 7; k++) {
        const rr = this.fieldW * field.scoreRadiusW * (1 + k * 0.62);
        ctx.beginPath();
        ctx.arc(this.cx, cy, rr, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(2, this.W * 0.006) * (1 + lit);
        ctx.strokeStyle = `rgba(255,255,255,${(0.1 + lit * 0.08) * (1 - k / 9)})`;
        ctx.stroke();
      }
      ctx.restore();
    }
    if (rays) {
      ctx.translate(this.cx, this.H * 0.12);
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = this.theme.glow;
      for (let k = 0; k < 12; k++) {
        ctx.rotate(Math.PI / 6);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(this.H * 1.2, -this.H * 0.06);
        ctx.lineTo(this.H * 1.2, this.H * 0.06);
        ctx.closePath();
        ctx.fill();
      }
    }
    return c;
  }

  private drawBackground(t: number, session: GameSession | null, mode: Mode): void {
    const ctx = this.ctx;
    if (!this.bgLayers) this.bgLayers = { off: this.buildBg(0, false), on: this.buildBg(1, !this.settings.reduceMotion) };
    ctx.drawImage(this.bgLayers.off, 0, 0, this.W, this.H);
    if (this.litLevel > 0.02) {
      ctx.globalAlpha = this.litLevel;
      ctx.drawImage(this.bgLayers.on, 0, 0, this.W, this.H);
      ctx.globalAlpha = 1;
    }
    // pulso na batida (halo atrás do placar): sprite em cache, só muda a transparência
    if (session && mode === 'playing' && !this.settings.reduceFlash) {
      const spb = 60 / session.chart.tempo.bpm;
      const ph = ((t - session.chart.tempo.offset) / spb) % 1;
      const k = ph < 0 ? 0 : Math.exp(-ph * 5);
      if (k > 0.02) {
        const R = this.fieldW * field.scoreRadiusW;
        if (!this.haloSprite) {
          const sz = Math.ceil(R * 3.6);
          const hc = document.createElement('canvas');
          hc.width = hc.height = sz;
          const h = hc.getContext('2d')!;
          const gr = h.createRadialGradient(sz / 2, sz / 2, R * 0.9, sz / 2, sz / 2, sz / 2);
          gr.addColorStop(0, 'rgba(255,255,255,0.32)');
          gr.addColorStop(1, 'rgba(255,255,255,0)');
          h.fillStyle = gr;
          h.fillRect(0, 0, sz, sz);
          this.haloSprite = hc;
        }
        const sz = this.haloSprite.width * (1 + k * 0.08);
        ctx.globalAlpha = k * (0.4 + this.litLevel * 0.6);
        ctx.drawImage(this.haloSprite, this.cx - sz / 2, this.H * field.scoreCenterY - sz / 2, sz, sz);
        ctx.globalAlpha = 1;
      }
    }
  }

  /** Camada estática da pista: superfícies, divisões, trilhos e zona de acerto. */
  private buildTrack(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = Math.round(this.W * this.dpr);
    c.height = Math.round(this.H * this.dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(this.dpr, this.dpr);
    const u0 = this.uBottom;
    const u1 = 1.02;
    const yTop = this.y(u1);
    // sombra externa da pista
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 30;
    this.quad(ctx, u0, u1, -0.62, 2.62);
    ctx.fillStyle = '#20242c';
    ctx.fill();
    ctx.restore();
    // trilhos laterais (bordas elevadas)
    for (const side of [-1, 1]) {
      const a = side < 0 ? -0.62 : 2.5;
      const b = side < 0 ? -0.5 : 2.62;
      this.quad(ctx, u0, u1, a, b);
      const g = ctx.createLinearGradient(0, yTop, 0, this.H);
      g.addColorStop(0, '#5b6270');
      g.addColorStop(1, '#2b3039');
      ctx.fillStyle = g;
      ctx.fill();
    }
    // três pistas
    for (let l = 0; l < 3; l++) {
      this.quad(ctx, u0, u1, l - 0.5, l + 0.5);
      const g = ctx.createLinearGradient(0, yTop, 0, this.H);
      g.addColorStop(0, hexA(color.laneLight, 0.94));
      g.addColorStop(0.55, l === 1 ? color.laneLight : color.laneMid);
      g.addColorStop(1, color.laneDark);
      ctx.fillStyle = g;
      ctx.fill();
      // reflexo vertical
      this.quad(ctx, u0, u1, l - 0.08, l + 0.18);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fill();
    }
    // divisões
    ctx.strokeStyle = 'rgba(40,46,58,0.55)';
    for (const lx of [0.5, 1.5]) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(this.x(u0, lx), this.y(u0));
      ctx.lineTo(this.x(u1, lx), this.y(u1));
      ctx.stroke();
    }
    // névoa no fim visível (as notas surgem dela)
    const fog = ctx.createLinearGradient(0, yTop - 2, 0, this.y(0.82));
    fog.addColorStop(0, 'rgba(10,12,18,0.95)');
    fog.addColorStop(1, 'rgba(10,12,18,0)');
    ctx.fillStyle = fog;
    ctx.fillRect(0, yTop - 4, this.W, this.y(0.82) - yTop + 4);
    // zona de acerto: uma peça de vidro escuro com espessura (a face da frente é a "margem" de baixo) e,
    // em cada pista, um bloco branco de vidro em relevo (luz em cima, sombra embaixo, bordas finas)
    const L = field.noteLength / 2;
    const zTop = L + 0.05;
    const zBot = -L - 0.07;
    const front = zBot - 0.2;
    // face da frente (espessura da peça)
    this.quad(ctx, front, zBot, -0.58, 2.58);
    const gf = ctx.createLinearGradient(0, this.y(zBot), 0, this.y(front));
    gf.addColorStop(0, '#1a1e27');
    gf.addColorStop(1, '#07080c');
    ctx.fillStyle = gf;
    ctx.fill();
    // brilho na quina da frente
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.moveTo(this.x(zBot, -0.58), this.y(zBot));
    ctx.lineTo(this.x(zBot, 2.58), this.y(zBot));
    ctx.stroke();
    // tampo de vidro escuro
    this.quad(ctx, zBot, zTop, -0.58, 2.58);
    const gt = ctx.createLinearGradient(0, this.y(zTop), 0, this.y(zBot));
    gt.addColorStop(0, hexA('#2a303c', 0.96));
    gt.addColorStop(1, hexA('#141821', 0.98));
    ctx.fillStyle = gt;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.stroke();
    // filete na cor da música na borda de cima (discreto: a zona não vira uma faixa colorida)
    ctx.lineWidth = 2;
    ctx.strokeStyle = hexA(this.theme.accent, 0.55);
    ctx.beginPath();
    ctx.moveTo(this.x(zTop, -0.56), this.y(zTop));
    ctx.lineTo(this.x(zTop, 2.56), this.y(zTop));
    ctx.stroke();
    // blocos de toque
    const kL = L * 0.84;
    for (let l = 0; l < 3; l++) {
      const a = l - 0.43;
      const b = l + 0.43;
      // sombra projetada
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = this.laneW * 0.12;
      ctx.shadowOffsetY = this.laneW * 0.05;
      this.quad(ctx, -kL, kL, a, b);
      const gk = ctx.createLinearGradient(0, this.y(kL), 0, this.y(-kL));
      gk.addColorStop(0, hexA('#f6f8fc', 0.95));
      gk.addColorStop(0.55, hexA('#dfe3ea', 0.95));
      gk.addColorStop(1, hexA('#b8bec9', 0.96));
      ctx.fillStyle = gk;
      ctx.fill();
      ctx.restore();
      // luz no alto do bloco e sombra na base (relevo)
      this.quad(ctx, kL * 0.55, kL, a + 0.02, b - 0.02);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fill();
      this.quad(ctx, -kL, -kL * 0.6, a, b);
      ctx.fillStyle = 'rgba(40,46,58,0.22)';
      ctx.fill();
      // reflexo diagonal (vidro)
      this.quad(ctx, -kL * 0.2, kL * 0.5, a + 0.08, a + 0.2);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fill();
      // tom da música bem leve
      this.quad(ctx, -kL, kL, a, b);
      ctx.fillStyle = hexA(this.theme.accent, 0.07);
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.stroke();
    }
    const lbl = this.sprites!.padLabel;
    const lw = (this.laneW * 3 * 0.9);
    const lh = (lbl.height / lbl.width) * lw;
    ctx.globalAlpha = 0.28;
    ctx.drawImage(lbl, this.cx - lw / 2, this.yPad - lh / 2, lw, lh);
    ctx.globalAlpha = 1;
    return c;
  }

  /** Quadrilátero em perspectiva entre profundidades u0..u1 e posições de pista a..b. */
  private quad(ctx: CanvasRenderingContext2D, u0: number, u1: number, a: number, b: number): void {
    ctx.beginPath();
    ctx.moveTo(this.x(u0, a), this.y(u0));
    ctx.lineTo(this.x(u0, b), this.y(u0));
    ctx.lineTo(this.x(u1, b), this.y(u1));
    ctx.lineTo(this.x(u1, a), this.y(u1));
    ctx.closePath();
  }

  /** Dedo encostou numa pista: acende na hora, mesmo sem nota (resposta tátil visual). */
  press(id: number, laneX: number, now: number): void {
    const l = Math.min(2, Math.max(0, Math.round(laneX)));
    this.fingers.set(id, l);
    this.pressT[l] = now;
    this.syncPressed(now);
  }

  /** Dedo deslizou para outra pista: o realce acompanha o dedo. */
  movePress(id: number, laneX: number): void {
    const prev = this.fingers.get(id);
    if (prev === undefined) return;
    const l = Math.min(2, Math.max(0, Math.round(laneX)));
    if (l === prev) return;
    this.fingers.set(id, l);
    this.syncPressed(this.lastNow);
  }

  release(id: number, now: number): void {
    if (!this.fingers.delete(id)) return;
    this.syncPressed(now);
  }

  /** Cada pista fica acesa enquanto houver pelo menos um dedo nela (vários dedos, cada um na sua). */
  private syncPressed(now: number): void {
    for (let l = 0; l < 3; l++) {
      let on = false;
      for (const v of this.fingers.values()) if (v === l) on = true;
      if (this.pressed[l] && !on) this.releaseT[l] = now;
      this.pressed[l] = on;
    }
  }

  private buildGlowGrads(): void {
    const ctx = this.ctx;
    const mk = (col: string, y0: number, y1: number, a0: number, a1: number) => {
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, hexA(col, a0));
      g.addColorStop(1, hexA(col, a1));
      return g;
    };
    const yA = this.y(0.9);
    this.glowGrad = {
      hitBelow: mk(this.theme.hit, this.yPad, this.H, 0.95, 0.75),
      hitAbove: mk(this.theme.hit, this.yPad, yA, 0.55, 0),
      missBelow: mk(color.judgeMiss, this.yPad, this.H, 0.95, 0.75),
      missAbove: mk(color.judgeMiss, this.yPad, yA, 0.55, 0),
    };
  }

  private drawLaneGlows(now: number): void {
    const ctx = this.ctx;
    if (!this.glowGrad) this.buildGlowGrads();
    const gg = this.glowGrad!;
    const L = field.noteLength / 2;
    for (let l = 0; l < 3; l++) {
      // realce do toque na célula da zona de acerto: instantâneo ao encostar, some em 140 ms ao soltar
      const pr = this.pressed[l] ? 1 : Math.max(0, 1 - (now - this.releaseT[l]) / 0.14);
      if (pr > 0.01) {
        // bloco apertado: afunda (sombra no alto), acende na cor da música e ganha uma borda viva
        const pop = Math.max(0, 1 - (now - this.pressT[l]) / 0.12);
        const kL = L * 0.84;
        ctx.globalAlpha = (0.38 + 0.22 * pop) * pr;
        this.quad(ctx, -kL, kL, l - 0.43, l + 0.43);
        ctx.fillStyle = this.theme.hit;
        ctx.fill();
        ctx.globalAlpha = 0.22 * pr;
        this.quad(ctx, kL * 0.45, kL, l - 0.43, l + 0.43);
        ctx.fillStyle = '#000000';
        ctx.fill();
        ctx.globalAlpha = 0.9 * pr;
        this.quad(ctx, -kL, kL, l - 0.43, l + 0.43);
        ctx.lineWidth = 2;
        ctx.strokeStyle = mixHex(this.theme.hit, '#ffffff', 0.5);
        ctx.stroke();
        ctx.globalAlpha = 0.16 * pr;
        this.quad(ctx, this.uBottom, -L, l - 0.5, l + 0.5);
        ctx.fillStyle = gg.hitBelow;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      const held = this.holdingLanes.has(l);
      const age = (now - this.laneGlowT[l]) * 1000;
      let a = held ? 0.85 : age < LANE_GLOW_MS ? 1 - age / LANE_GLOW_MS : 0;
      if (a <= 0.01) continue;
      a = Math.pow(a, 1.4) * (this.settings.reduceFlash ? 0.55 : 1);
      const miss = this.laneGlowMiss[l];
      ctx.globalAlpha = a;
      this.quad(ctx, this.uBottom, 0, l - 0.5, l + 0.5);
      ctx.fillStyle = miss ? gg.missBelow : gg.hitBelow;
      ctx.fill();
      this.quad(ctx, 0, 0.9, l - 0.5, l + 0.5);
      ctx.fillStyle = miss ? gg.missAbove : gg.hitAbove;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }

  /** Tracinhos dos trilhos laterais que reagem ao áudio (equalizador). */
  private drawRails(t: number): void {
    const ctx = this.ctx;
    const n = 34;
    const energy = this.settings.reduceMotion ? 0.3 : this.bands[0] * 0.6 + this.bands[1] * 0.4;
    ctx.fillStyle = hexA('#ffffff', 0.55 + this.litLevel * 0.3);
    for (let k = 0; k < n; k++) {
      const u = this.uBottom + ((1 - this.uBottom) * k) / n;
      const s = this.scale(u);
      const wobble = this.settings.reduceMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 9 + k * 0.7);
      const len = this.laneW * (0.06 + energy * 0.22 * wobble) * s;
      const yy = this.y(u);
      const h = Math.max(1, 2.2 * s);
      const xl = this.x(u, -0.56);
      const xr = this.x(u, 2.56);
      ctx.fillRect(xl - len, yy, len, h);
      ctx.fillRect(xr, yy, len, h);
    }
  }

  /** Velocidade por fase: posição acumulada das teclas (ver engine/scroll.ts). */
  private scroll: { chart: GameSession['chart']; map: ScrollMap } | null = null;
  private scrollT = 0;
  private scrollPos = 0;

  private scrollFor(s: GameSession, t: number): ScrollMap {
    if (!this.scroll || this.scroll.chart !== s.chart) {
      this.scroll = { chart: s.chart, map: new ScrollMap(s.chart.notes.filter((n) => n.kind === 'stage').map((n) => n.t)) };
    }
    this.scrollT = t;
    this.scrollPos = this.scroll.map.pos(t);
    return this.scroll.map;
  }

  private noteU(noteT: number, _t: number, approach: number): number {
    return this.scroll ? (this.scroll.map.pos(noteT) - this.scrollPos) / approach : (noteT - this.scrollT) / approach;
  }

  /** Instante musical da tecla que está na profundidade u agora. */
  private timeAtU(u: number, t: number, approach: number): number {
    return this.scroll ? this.scroll.map.timeAt(this.scrollPos + u * approach) : t + u * approach;
  }

  private drawHolds(t: number, s: GameSession): void {
    const ctx = this.ctx;
    const approach = s.chart.approach / this.settings.speed;
    const notes = s.chart.notes;
    const L = field.noteLength / 2;
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      if (n.kind !== 'hold') continue;
      const st = s.states[i];
      const uHead = this.noteU(n.t, t, approach);
      const uTail = this.noteU(n.end, t, approach);
      if (uHead > 1.1 || uTail < this.uBottom) continue;
      const active = st.status === 'holding';
      const broken = st.status === 'broken' || st.status === 'missed';
      // nota longa concluída some na hora; quebrada só mostra o que ainda não chegou na zona de acerto
      if (st.status === 'done') continue;
      const from = active ? 0 : broken ? Math.max(uHead, 0) : uHead;
      const to = Math.min(uTail, 1.1);
      if (to <= from) continue;
      // amostras do caminho
      const steps = Math.max(6, Math.ceil((to - from) / 0.03));
      const left = this.holdL;
      const right = this.holdR;
      left.length = 0;
      right.length = 0;
      for (let k = 0; k <= steps; k++) {
        const u = from + ((to - from) * k) / steps;
        const tt = this.timeAtU(u, t, approach);
        const lx = holdXAt(n, tt);
        const hw = 0.5 * field.noteWidth * 0.92;
        left.push(this.x(u, lx - hw), this.y(u));
        right.push(this.x(u, lx + hw), this.y(u));
      }
      ctx.beginPath();
      ctx.moveTo(left[0], left[1]);
      for (let k = 2; k < left.length; k += 2) ctx.lineTo(left[k], left[k + 1]);
      for (let k = right.length - 2; k >= 0; k -= 2) ctx.lineTo(right[k], right[k + 1]);
      ctx.closePath();
      ctx.fillStyle = active ? '#f5f7fb' : broken ? 'rgba(20,23,29,0.45)' : 'rgba(14,16,21,0.94)';
      ctx.fill();
      // linha central
      ctx.beginPath();
      for (let k = 0; k <= steps; k++) {
        const u = from + ((to - from) * k) / steps;
        const lx = holdXAt(n, this.timeAtU(u, t, approach));
        const px = this.x(u, lx);
        const py = this.y(u);
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      if (!active && !broken) {
        ctx.strokeStyle = hexA(this.theme.glow, 0.45);
        ctx.lineWidth = this.laneW * 0.09;
        ctx.stroke();
      }
      ctx.strokeStyle = active ? '#0b0d12' : broken ? 'rgba(255,255,255,0.25)' : this.theme.bar;
      ctx.lineWidth = this.laneW * 0.035;
      ctx.stroke();
      // seta no fim (hold com swipe)
      if (n.endDir && uTail <= 1.05) {
        const lx = holdXAt(n, n.end);
        this.drawSprite(this.sprites!.arrow(n.endDir, active), uTail, lx, 0.78);
      }
      // cabeça
      const headU = active ? 0 : uHead;
      const headX = active ? holdXAt(n, t) : n.lane;
      if (!broken || uHead > -L) {
        if (active) {
          ctx.beginPath();
          ctx.arc(this.x(0, headX), this.yPad, this.laneW * 0.07, 0, Math.PI * 2);
          ctx.fillStyle = '#0b0d12';
          ctx.fill();
        } else if (st.status === 'pending') {
          this.drawNoteSprite('holdHead', headU, headX, 1);
        }
      }
    }
  }

  private drawNotes(t: number, s: GameSession, mode: Mode): void {
    const approach = s.chart.approach / this.settings.speed;
    const notes = s.chart.notes;
    const L = field.noteLength / 2;
    // de trás para frente (as mais distantes primeiro)
    let last = notes.length - 1;
    while (last >= 0 && this.noteU(notes[last].t, t, approach) > 1.15) last--;
    for (let i = last; i >= 0; i--) {
      const n = notes[i];
      if (n.kind === 'hold') continue;
      const u = this.noteU(n.t, t, approach);
      if (u < this.uBottom - L) break;
      const st = s.states[i];
      if (st.status === 'hit') continue;
      const alpha = u > 0.85 ? Math.max(0, 1 - (u - 0.85) / 0.25) : 1;
      if (st.status === 'missed') {
        this.drawNoteSprite('ghost', u, n.lane, alpha * 0.8);
        continue;
      }
      if (n.kind === 'stage') this.drawNoteSprite('stage', u, n.lane, alpha);
      else if (n.kind === 'swipe') {
        this.drawNoteSprite('swipe', u, n.lane, alpha);
        this.drawSprite(this.sprites!.arrow(n.dir), u, n.lane, alpha);
      } else this.drawNoteSprite(logoNote(i) ? 'tapLogo' : 'tap', u, n.lane, alpha);
    }
    void mode;
  }

  private drawNoteSprite(v: Parameters<SpriteBank['note']>[0], u: number, laneX: number, alpha: number): void {
    this.drawSprite(this.sprites!.note(v), u, laneX, alpha);
  }

  /**
   * Desenha um sprite centrado na profundidade u, inclinado segundo a pista (perspectiva aproximada por
   * transformação afim: escala + cisalhamento).
   */
  private drawSprite(img: HTMLCanvasElement, u: number, laneX: number, alpha: number, grow = 1): void {
    if (alpha <= 0.01) return;
    const sp = this.sprites!;
    const ctx = this.ctx;
    const L = field.noteLength / 2;
    const yF = this.y(u - L);
    const yB = this.y(u + L);
    const xF = this.x(u - L, laneX);
    const xB = this.x(u + L, laneX);
    const hScreen = yF - yB;
    // Matriz em px de dispositivo: largura pela escala da perspectiva no centro (a), altura pela
    // projeção real da nota (d) e cisalhamento (c) para seguir a inclinação da pista.
    const a = this.scale(u) * grow;
    const d = ((hScreen * this.dpr) / sp.h) * grow;
    const c = ((xF - xB) / hScreen) * d;
    const prev = ctx.globalAlpha;
    ctx.globalAlpha = prev * alpha;
    ctx.setTransform(a, 0, c, d, ((xF + xB) / 2) * this.dpr, ((yF + yB) / 2) * this.dpr);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = prev;
  }

  private drawReadyTiles(): void {
    this.drawNoteSprite('tap', 0, 0, 1);
    this.drawNoteSprite('tap', 0, 2, 1);
  }

  private drawFlashes(now: number): void {
    this.flashes = this.flashes.filter((f) => (now - f.t0) * 1000 < FLASH_MS);
    for (const f of this.flashes) {
      const k = 1 - ((now - f.t0) * 1000) / FLASH_MS;
      const a = Math.pow(k, 1.6);
      const grow = 1 + (1 - k) * 0.06;
      const variant = f.kind === 'swipe' ? 'hitSwipe' : 'hitTap';
      this.ctx.save();
      this.drawSpriteScaled(this.sprites!.note(variant), 0, f.lane, a, grow);
      if (f.kind === 'swipe' && f.dir) {
        this.drawSpriteScaled(this.sprites!.arrow(f.dir, true), 0, f.lane, a, 1);
        if (!this.settings.reduceMotion) {
          // seta "fantasma" voando na direção do gesto
          const ang = ({ right: 0, upRight: 45, up: 90, upLeft: 135, left: 180, downLeft: 225, down: 270, downRight: 315 } as const)[f.dir];
          const d = (1 - k) * 0.9;
          const du = Math.sin((ang * Math.PI) / 180) * d * 0.6;
          const dl = Math.cos((ang * Math.PI) / 180) * d;
          this.drawSprite(this.sprites!.arrow(f.dir, true), du, f.lane + dl, a * 0.5);
        }
      }
      this.ctx.restore();
    }
  }

  private drawSpriteScaled(img: HTMLCanvasElement, u: number, laneX: number, alpha: number, k: number): void {
    this.drawSprite(img, u, laneX, alpha, k);
  }


  /**
   * Animação da sequência: a pista pulsa na batida, colunas de luz sobem nas laterais seguindo a música e
   * um halo cresce no placar. Tudo proporcional à febre: sem sequência, nada disso aparece.
   */
  /**
   * Pistas ganhando a cor da música a cada marco (referência: cinza no ×1, cada vez mais coloridas de baixo
   * para cima até o ×5).
   */
  private drawTierTint(): void {
    const k = this.tier;
    if (k < 0.02 || this.settings.reduceFlash) return;
    const ctx = this.ctx;
    ctx.save();
    this.quad(ctx, this.uBottom, 1.02, -0.5, 2.5);
    const g = ctx.createLinearGradient(0, this.H, 0, this.yTop);
    g.addColorStop(0, hexA(this.theme.glow, 0.1 + 0.42 * k));
    g.addColorStop(0.45, hexA(this.theme.glow, 0.05 + 0.22 * k));
    g.addColorStop(1, hexA(this.theme.glow, 0));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }

  /** Ondas de choque: um anel que se abre do meio da pista até passar da tela, com clarão rápido. */
  private drawShocks(now: number): void {
    if (!this.shocks.length || this.settings.reduceFlash) {
      this.shocks.length = 0;
      return;
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const cy = this.yPad - this.laneW * 0.8;
    this.shocks = this.shocks.filter((s) => {
      const age = now - s.t0;
      const dur = s.big ? 0.95 : 0.75;
      if (age > dur) return false;
      const k = age / dur;
      const e = 1 - Math.pow(1 - k, 3);
      const r = this.W * (0.1 + (s.big ? 1.25 : 0.95) * e);
      // clarão da pista no começo
      if (k < 0.25) {
        ctx.globalAlpha = (0.25 - k) * (s.big ? 1.4 : 0.9);
        this.quad(ctx, this.uBottom, 1.02, -0.5, 2.5);
        ctx.fillStyle = mixHex('#ffffff', s.color, 0.4);
        ctx.fill();
      }
      for (const [w, a, c] of [[this.laneW * 0.22, 0.25, s.color], [this.laneW * 0.06, 0.85, '#ffffff']] as const) {
        ctx.globalAlpha = a * (1 - k);
        ctx.lineWidth = w * (1 - 0.6 * k);
        ctx.strokeStyle = c;
        ctx.beginPath();
        ctx.ellipse(this.cx, cy, r, r * 0.42, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      return true;
    });
    ctx.restore();
  }

  /** Feixe de luz atravessando a tela na linha do julgamento (PERFEITO+ com a sequência alta). */
  private drawBeam(now: number): void {
    const age = now - this.beamT0;
    if (age > 0.4 || this.settings.reduceFlash) return;
    const ctx = this.ctx;
    const y = this.H * field.judgeTextY;
    const a = (1 - age / 0.4) * (0.55 + 0.45 * this.tier);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(0, 0, this.W, 0);
    g.addColorStop(0, hexA(this.theme.glow, 0));
    g.addColorStop(0.5, hexA('#ffffff', 0.9));
    g.addColorStop(1, hexA(this.theme.glow, 0));
    ctx.globalAlpha = a;
    ctx.fillStyle = g;
    const h = 2 + 3 * this.tier;
    ctx.fillRect(0, y - h / 2, this.W, h);
    ctx.globalAlpha = a * 0.35;
    ctx.fillRect(0, y - h * 4, this.W, h * 8);
    ctx.restore();
  }



  private drawHeatFx(t: number, now: number, s: GameSession): void {
    const h = this.heat;
    if (h < 0.08 || this.settings.reduceFlash) return;
    const ctx = this.ctx;
    const spb = 60 / s.chart.tempo.bpm;
    const ph = ((t - s.chart.tempo.offset) / spb) % 1;
    const pump = ph < 0 ? 0 : Math.exp(-ph * 6);
    this.lastPump = pump;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // pista pulsando na batida
    ctx.globalAlpha = h * 0.16 * pump;
    this.quad(ctx, this.uBottom, 1.02, -0.5, 2.5);
    ctx.fillStyle = this.theme.glow;
    ctx.fill();
    // colunas de luz nas laterais, seguindo graves e médios
    const bars = 9;
    const e = this.bands[0] * 0.6 + this.bands[1] * 0.4;
    for (const side of [-1, 1]) {
      for (let k = 0; k < bars; k++) {
        const x = side < 0 ? (k + 0.5) * (this.W * 0.13 / bars) : this.W - (k + 0.5) * (this.W * 0.13 / bars);
        const wob = 0.55 + 0.45 * Math.sin(now * (5 + k) + k * 1.7 + (side > 0 ? 1 : 0));
        const len = this.H * (0.12 + 0.55 * h * (0.35 + 0.65 * e) * wob) * (0.7 + 0.3 * pump);
        if (!this.heatBar) {
          const c = document.createElement('canvas');
          c.width = 4;
          c.height = 128;
          const g2 = c.getContext('2d')!;
          const g = g2.createLinearGradient(0, 128, 0, 0);
          g.addColorStop(0, hexA(this.theme.glow, 0.55));
          g.addColorStop(1, hexA(this.theme.glow, 0));
          g2.fillStyle = g;
          g2.fillRect(0, 0, 4, 128);
          this.heatBar = c;
        }
        ctx.globalAlpha = h;
        ctx.drawImage(this.heatBar, x - 2, this.H - len, 4, len);
      }
    }
    // halo do placar (como nos vídeos: o disco ganha um anel branco forte quando a sequência está alta)
    const R = this.fieldW * field.scoreRadiusW;
    const cy = this.H * field.scoreCenterY;
    ctx.globalAlpha = Math.max(0, h - 0.35) * (0.55 + 0.45 * pump);
    ctx.lineWidth = R * 0.18;
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(this.cx, cy, R * (1.12 + 0.05 * pump), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Marco de sequência (×2…×5), no placar do alto, como na referência: o disco se acende num halo, três ondas de
   * choque e faíscas saem dele, o "×N" gigante salta sobre o disco e o nome (DOBRO DE PONTOS…) aparece logo
   * abaixo. Nada fica parado no meio da pista: as teclas que estão chegando continuam à vista.
   */
  private drawBurst(now: number): void {
    const b = this.burst!;
    const age = now - b.t0;
    const DUR = 1.45;
    if (age > DUR) {
      this.burst = null;
      return;
    }
    const ctx = this.ctx;
    const cy = this.H * field.scoreCenterY;
    const R = this.fieldW * field.scoreRadiusW;
    const big = b.mult >= 4;
    ctx.save();
    if (!this.settings.reduceFlash) {
      // clarão rápido na tela inteira
      ctx.globalAlpha = Math.max(0, 0.3 - age) * (big ? 1.1 : 0.8);
      ctx.fillStyle = b.color;
      ctx.fillRect(0, 0, this.W, this.H);
      // halo branco do disco (como o placar da referência se acendendo)
      const k = Math.max(0, 1 - age / 0.7);
      if (k > 0) {
        const halo = ctx.createRadialGradient(this.cx, cy, R * 0.9, this.cx, cy, R * (1.5 + age * 2.2));
        halo.addColorStop(0, `rgba(255,255,255,${0.85 * k})`);
        halo.addColorStop(0.45, hexA(b.color, 0.5 * k));
        halo.addColorStop(1, hexA(b.color, 0));
        ctx.globalAlpha = 1;
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, this.W, cy + R * 4);
      }
    }
    // três ondas de choque (a do meio branca)
    for (let k = 0; k < 3; k++) {
      const a2 = age - k * 0.1;
      if (a2 < 0) continue;
      const r = R * (1 + a2 * (6 + k * 1.5));
      ctx.globalAlpha = Math.max(0, 1 - a2 / 0.85);
      ctx.lineWidth = Math.max(0.5, R * 0.14 * (1 - a2 / 0.95));
      ctx.strokeStyle = k === 1 ? '#ffffff' : b.color;
      ctx.beginPath();
      ctx.arc(this.cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // tremida curta nos níveis altos (desligada com "reduzir movimento")
    const shake = this.settings.reduceMotion || !big ? 0 : Math.max(0, 0.3 - age) * this.fieldW * 0.03 * Math.sin(age * 85);
    const pop = age < 0.14 ? 0.3 + (age / 0.14) * 1.3 : 1.6 - Math.min(0.55, (age - 0.14) * 1.4);
    const fadeOut = Math.min(1, Math.max(0, (DUR - age) / 0.45));
    ctx.translate(this.cx + shake, cy);
    ctx.save();
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = fadeOut;
    ctx.font = `${font.weight.medium} ${Math.round(this.fieldW * (big ? 0.2 : 0.18))}px ${font.family}`;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 36;
    ctx.lineWidth = Math.max(2, this.fieldW * 0.008);
    ctx.strokeStyle = b.color;
    ctx.strokeText(`×${b.mult}`, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`×${b.mult}`, 0, 0);
    ctx.restore();
    // nome do multiplicador, logo abaixo do disco (acima do texto de julgamento)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 14;
    ctx.font = `${font.weight.medium} ${Math.round(this.fieldW * 0.045)}px ${font.family}`;
    ctx.fillStyle = '#ffffff';
    const sub = Math.min(1, Math.max(0, (age - 0.08) / 0.15));
    ctx.globalAlpha = fadeOut * sub;
    ctx.fillText(spaced(multName(b.mult)), 0, R * 1.18 + (1 - sub) * 8);
    ctx.restore();
  }

  /** Estado para o pós-processamento (bloom, clarão, pulso). */
  fxState(now: number): {
    heat: number; flash: number; pump: number; tint: string;
    fire: number; fireKick: number; time: number; still: boolean; track: [number, number, number, number];
  } {
    const b = this.burst ? Math.max(0, 1 - (now - this.burst.t0) / 0.45) : 0;
    const st = Math.max(0, 1 - (now - this.stageFlashT0) / 0.5) * 0.7;
    const fail = this.failT0 > 0 ? Math.max(0, 1 - (now - this.failT0) / 0.4) * 0.8 : 0;
    const uTop = 1.02;
    return {
      heat: this.failT0 > 0 ? this.heat * 0.3 : this.heat,
      flash: Math.max(b, st, fail),
      pump: this.heat > 0.08 ? this.lastPump : 0,
      tint: fail > 0 ? '#ff2d55' : this.theme.glow,
      fire: 0, // o fogo é de partículas (fire.ts); o sombreador só cuida do brilho
      fireKick: this.fireKick(now),
      time: now,
      still: this.settings.reduceMotion,
      track: [
        1 - this.yPad / this.H,
        (1.62 * this.laneW) / this.W,
        1 - this.y(uTop) / this.H,
        (1.62 * this.laneW * this.scale(uTop)) / this.W,
      ],
    };
  }

  private fireKick(now: number): number {
    return Math.max(0, 1 - (now - this.fireKickT0) / 0.9);
  }


  /** Zona de acerto em brasa: contorno quente que tremula quando a sequência pega fogo. */
  private drawZoneFire(now: number): void {
    const f = this.fire;
    if (f < 0.25 || this.failT0 > 0) return;
    const ctx = this.ctx;
    const L = field.noteLength / 2;
    const flick = this.settings.reduceMotion ? 0.85 : 0.75 + 0.25 * Math.sin(now * 13.7) * Math.sin(now * 5.3);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const fc = vivid(this.theme.glow) ? this.theme.glow : '#ff8a2a';
    const hot = f > 0.85 ? mixHex('#ffffff', fc, 0.6) : fc;
    for (const [lw, a] of [[this.laneW * 0.12, 0.18], [this.laneW * 0.05, 0.35], [2, 0.8]] as const) {
      ctx.globalAlpha = a * (f - 0.2) * flick;
      ctx.lineWidth = lw;
      ctx.strokeStyle = hot;
      this.quad(ctx, -L, L, -0.5, 2.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Brasas subindo pela tela; quantidade proporcional à febre. */
  private drawEmbers(dt: number): void {
    const ctx = this.ctx;
    if (!this.settings.reduceMotion && (this.heat > 0.15 || this.fire > 0.05) && this.failT0 < 0) {
      this.emberAcc += dt * (50 * Math.pow(this.heat, 1.6) + 170 * this.fire);
      while (this.emberAcc >= 1 && this.embers.length < 200) {
        this.emberAcc -= 1;
        // a maioria sobe pelas bordas, fora da pista
        const side = true; // brasas só pelas bordas: nada passa por cima das teclas
        const edge = this.W * 0.16;
        this.embers.push({
          x: side ? (Math.random() < 0.5 ? Math.random() * edge : this.W - Math.random() * edge) : Math.random() * this.W,
          y: this.H + 6,
          vx: (Math.random() - 0.5) * 30,
          vy: -this.H * (0.18 + Math.random() * 0.35) * (1 + this.fire * 0.9),
          age: 0,
          life: 1.4 + Math.random() * 1.6,
          size: 0.8 + Math.random() * 1.6,
          ph: Math.random() * 6.28,
        });
      }
    }
    if (!this.embers.length) return;
    if (!this.emberSprite) {
      const s = document.createElement('canvas');
      s.width = s.height = 32;
      const g = s.getContext('2d')!;
      const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,240,200,1)');
      const fc = vivid(this.theme.glow) ? this.theme.glow : '#ff8a2a';
      gr.addColorStop(0.18, hexA(mixHex(fc, '#ffffff', 0.25), 0.8));
      gr.addColorStop(1, hexA(fc, 0));
      g.fillStyle = gr;
      g.fillRect(0, 0, 32, 32);
      this.emberSprite = s;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    let w = 0;
    for (const e of this.embers) {
      e.age += dt;
      if (e.age >= e.life) continue;
      e.x += (e.vx + Math.sin(e.ph + e.age * 3) * 25) * dt;
      e.y += e.vy * dt;
      const k = e.age / e.life;
      ctx.globalAlpha = Math.min(1, (1 - k) * 1.4) * Math.min(1, e.age * 4);
      const sz = e.size * 4 * (1 - k * 0.5);
      ctx.drawImage(this.emberSprite, e.x - sz / 2, e.y - sz / 2, sz, sz);
      this.embers[w++] = e;
    }
    this.embers.length = w;
    ctx.restore();
  }

  /** Falha: tela escurece em vermelho, campo treme e aparece ERROU. */
  private drawFail(age: number): void {
    const ctx = this.ctx;
    const a = Math.min(1, age / 0.25);
    ctx.save();
    const gr = ctx.createRadialGradient(this.cx, this.H * 0.55, this.H * 0.15, this.cx, this.H * 0.55, this.H * 0.8);
    gr.addColorStop(0, `rgba(20,0,4,${0.35 * a})`);
    gr.addColorStop(1, `rgba(150,10,30,${0.55 * a})`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, this.W, this.H);
    const pop = age < 0.18 ? 0.7 + (age / 0.18) * 0.45 : 1.15 - Math.min(0.15, (age - 0.18) * 0.6);
    const shake = this.settings.reduceMotion ? 0 : Math.max(0, 0.35 - age) * 18 * Math.sin(age * 90);
    ctx.translate(this.cx + shake, this.H * 0.42);
    ctx.scale(pop, pop);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${font.weight.medium} ${Math.round(this.fieldW * 0.13)}px ${font.family}`;
    ctx.shadowColor = 'rgba(255,40,70,0.9)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#ff4d6a';
    ctx.globalAlpha = a;
    ctx.fillText(spaced('ERROU'), 0, 0);
    ctx.shadowBlur = 0;
    ctx.font = `${font.weight.regular} ${Math.round(this.fieldW * 0.04)}px ${font.family}`;
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.globalAlpha = Math.max(0, Math.min(1, (age - 0.35) / 0.3));
    ctx.fillText(this.failReason === 'stray' ? 'Toque fora da tecla' : this.failReason === 'early' ? 'Cedo demais' : 'Fim da partida', 0, this.fieldW * 0.11);
    ctx.restore();
  }

  private drawParticles(dt: number): void {
    const ctx = this.ctx;
    for (const p of this.particles) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        continue;
      }
      p.vy += this.laneW * 5 * p.g * dt;
      if (p.g < 1) {
        p.vx *= 1 - Math.min(0.9, dt * 2.2);
        p.vy *= 1 - Math.min(0.9, dt * 2.2);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.col;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    ctx.globalAlpha = 1;
  }

  private drawRings(now: number): void {
    const ctx = this.ctx;
    this.rings = this.rings.filter((r) => now - r.t0 < 1);
    for (const r of this.rings) {
      const k = (now - r.t0) / 1;
      const R = this.laneW * (0.35 + k * 1.5);
      ctx.globalAlpha = (1 - k) * (this.settings.reduceFlash ? 0.5 : 0.95);
      const g = ctx.createRadialGradient(r.x, r.y, R * 0.2, r.x, r.y, R);
      g.addColorStop(0, 'rgba(255,255,255,0.05)');
      g.addColorStop(0.8, 'rgba(255,255,255,0.35)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(r.x, r.y, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      for (const f of [1, 0.72, 0.5]) {
        ctx.beginPath();
        ctx.arc(r.x, r.y, R * f, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawStageBanner(now: number): void {
    const b = this.stageBanner;
    if (!b) return;
    const age = now - b.t0;
    if (age > 1.6) {
      this.stageBanner = null;
      return;
    }
    const ctx = this.ctx;
    const k = age / 1.6;
    const yy = this.y(0.18 + k * 0.3);
    const a = age < 0.25 ? age / 0.25 : 1 - Math.max(0, (age - 0.9) / 0.7);
    const w = this.x(0.3, 2.62) - this.x(0.3, -0.62);
    ctx.globalAlpha = a * 0.85;
    ctx.fillStyle = 'rgba(10,12,18,0.78)';
    ctx.fillRect(this.cx - w / 2, yy - this.laneW * 0.11, w, this.laneW * 0.22);
    ctx.globalAlpha = a;
    ctx.fillStyle = '#ffffff';
    ctx.font = `${font.weight.medium} ${Math.round(this.laneW * 0.13)}px ${font.family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spaced(b.text), this.cx, yy + 1);
    ctx.globalAlpha = 1;
  }

  private drawJudgment(now: number): void {
    const ctx = this.ctx;
    const yJ = this.H * field.judgeTextY;
    // clarão horizontal
    const fa = (now - this.flareT0) / 0.22;
    if (fa < 1 && !this.settings.reduceFlash) {
      if (!this.flareGrad) {
        const g = ctx.createLinearGradient(0, 0, this.W, 0);
        g.addColorStop(0, hexA(this.theme.hit, 0));
        g.addColorStop(0.15, hexA(this.theme.hit, 0.8));
        g.addColorStop(0.5, hexA('#ffffff', 0.25));
        g.addColorStop(0.85, hexA(this.theme.hit, 0.8));
        g.addColorStop(1, hexA(this.theme.hit, 0));
        this.flareGrad = g;
      }
      ctx.globalAlpha = 1 - fa;
      ctx.fillStyle = this.flareGrad;
      ctx.fillRect(0, yJ - 1.5, this.W, 3);
      ctx.globalAlpha = 1;
    }
    if (this.judge) {
      const age = now - this.judge.t0;
      const img = this.sprites!.judgeText(this.judge.j);
      const pop = this.settings.reduceMotion ? 1 : 1 + 0.18 * Math.exp(-age * 14);
      const fade = this.judge.j === 'miss' ? Math.max(0, 1 - age / 0.9) : Math.max(0.55, 1 - age / 2.4);
      // largura alvo: ~50% da largura do campo, como nas referências
      const k = (this.fieldW * 0.62) / (img.width / this.dpr);
      const w = (img.width / this.dpr) * pop * k;
      const h = (img.height / this.dpr) * pop * k;
      ctx.globalAlpha = fade;
      ctx.drawImage(img, this.cx - w / 2, yJ - h / 2, w, h);
      if (this.showDeltas && this.judge.j !== 'perfectPlus' && this.judge.j !== 'miss') {
        ctx.font = `${font.weight.medium} ${Math.round(this.laneW * 0.1)}px ${font.family}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = this.judge.delta < 0 ? '#93c5fd' : '#fda4af';
        ctx.fillText(this.judge.delta < 0 ? 'ADIANTADO' : 'ATRASADO', this.cx, yJ + h * 0.55);
      }
      ctx.globalAlpha = 1;
    }
    if (this.streakText) {
      const age = now - this.streakText.t0;
      if (age > 1.4) this.streakText = null;
      else {
        const a = age < 0.1 ? age / 0.1 : Math.max(0, 1 - (age - 0.8) / 0.6);
        ctx.globalAlpha = a;
        ctx.font = `${font.weight.bold} ${Math.round(this.laneW * 0.13)}px ${font.family}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = this.streakText.tone;
        ctx.fillText(this.streakText.text, this.cx, yJ + this.laneW * 0.32);
        ctx.globalAlpha = 1;
      }
    }
  }

  private dim(a: number): void {
    this.ctx.fillStyle = `rgba(5,6,9,${a})`;
    this.ctx.fillRect(0, 0, this.W, this.H);
  }

  private drawHud(h: HudState, _t: number, s: GameSession | null, now: number): void {
    const ctx = this.ctx;
    const cx = this.cx;
    const cy = this.H * field.scoreCenterY;
    const R = this.fieldW * field.scoreRadiusW;
    // visualizador lateral: espectro de verdade da música (graves junto do disco, agudos para fora), cada
    // barra sobe no instante em que o som sai; na batida as barras acendem um pouco mais
    this.drawSpectrum(cx, cy, R);
    // cenários com fogo no disco: chamas em volta do placar quando a sequência está alta
    if (this.scene.discFire && this.fire > 0.12 && !this.settings.reduceMotion) this.drawDiscFire(cx, cy, R, now);
    // aro: o disco "bate" com a música (cresce um pouco e solta uma onda de luz na batida)
    const bp = this.settings.reduceMotion ? 0 : this.beatPump;
    if (bp > 0.05) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.beginPath();
      ctx.arc(cx, cy, R * (1.04 + 0.16 * (1 - bp)), 0, Math.PI * 2);
      ctx.strokeStyle = hexA(this.theme.glow, 0.5 * bp * (0.4 + 0.6 * Math.max(this.heat, 0.3)));
      ctx.lineWidth = 2 + 4 * bp;
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, R * (1 + 0.025 * bp), 0, Math.PI * 2);
    if (!this.ringGrad) {
      const ring = ctx.createLinearGradient(cx, cy - R, cx, cy + R);
      // aro branco grosso, como nas referências
      ring.addColorStop(0, '#ffffff');
      ring.addColorStop(1, mixHex('#ffffff', this.theme.accent, 0.18));
      this.ringGrad = ring;
    }
    ctx.fillStyle = this.ringGrad;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.9, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0d12';
    ctx.fill();
    // capa da música girando dentro do disco, escurecida para o placar continuar legível
    if (this.cover?.complete && this.cover.naturalWidth) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.88, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(cx, cy);
      if (!this.settings.reduceMotion) ctx.rotate(now * 0.55);
      const k = R * 0.88;
      ctx.globalAlpha = 0.55 + this.heat * 0.2;
      ctx.drawImage(this.cover, -k, -k, k * 2, k * 2);
      ctx.globalAlpha = 1;
      ctx.restore();
      if (!this.shadeGrad) {
        const sg = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 0.9);
        sg.addColorStop(0, 'rgba(8,10,14,0.72)');
        sg.addColorStop(1, 'rgba(8,10,14,0.45)');
        this.shadeGrad = sg;
      }
      const shade = this.shadeGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = shade;
      ctx.fill();
    }
    // arco do multiplicador: de 163° a 17° (coordenadas de tela), passando por baixo, 146° no total
    ctx.lineCap = 'round';
    ctx.lineWidth = R * 0.07;
    const start = Math.PI - (17 * Math.PI) / 180;
    const total = Math.PI * (146 / 180);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.76, start, start - total, true);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.stroke();
    if (h.progress > 0.001) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.76, start, start - total * Math.min(1, h.progress), true);
      ctx.strokeStyle = toneColor(h.tone);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    // textos
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = hexA(this.theme.hit, 0.95);
    ctx.font = `${font.weight.medium} ${Math.round(R * 0.11)}px ${font.family}`;
    ctx.fillText(spaced(h.stageLabel), cx, cy - R * 0.42);
    ctx.fillStyle = '#ffffff';
    ctx.font = `${font.weight.light} ${Math.round(R * 0.28)}px ${font.family}`;
    ctx.fillText(formatScore(h.score), cx, cy - R * 0.06);
    ctx.fillStyle = toneColor(h.tone);
    ctx.font = `${font.weight.regular} ${Math.round(R * 0.2)}px ${font.family}`;
    ctx.fillText(`×${h.multiplier}`, cx, cy + R * 0.36);
    void s;
    void now;
  }

  private drawComplete(age: number): void {
    const ctx = this.ctx;
    const k = Math.min(1, age / 1.2);
    ctx.fillStyle = `rgba(8,10,15,${0.85 * k})`;
    ctx.fillRect(0, 0, this.W, this.H);
    const cy = this.H * 0.42;
    ctx.strokeStyle = hexA(this.theme.glow, 0.35 * k);
    ctx.lineWidth = 1.5;
    for (let r = 1; r < 9; r++) {
      const R = this.fieldW * 0.09 * r * (0.85 + 0.15 * k) + (this.settings.reduceMotion ? 0 : age * 18);
      ctx.beginPath();
      ctx.arc(this.cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
    }
    const R = this.fieldW * 0.2 * (0.6 + 0.4 * k);
    ctx.save();
    ctx.beginPath();
    ctx.arc(this.cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    if (this.cover?.complete) ctx.drawImage(this.cover, this.cx - R, cy - R, R * 2, R * 2);
    else {
      ctx.fillStyle = this.theme.bg2;
      ctx.fill();
    }
    ctx.restore();
    ctx.globalAlpha = k;
    ctx.fillStyle = 'rgba(10,12,18,0.8)';
    ctx.fillRect(0, cy - 16, this.W, 32);
    ctx.fillStyle = '#ffffff';
    ctx.font = `${font.weight.medium} 15px ${font.family}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(spaced('MÚSICA COMPLETA'), this.cx, cy + 1);
    ctx.globalAlpha = 1;
  }
}

export function stageName(index: number, final: boolean): string {
  if (final) return 'MÚSICA COMPLETA';
  if (index <= 0) return 'INTRO';
  if (index >= 4) return 'FASE FINAL';
  return `FASE ${index + 1}`;
}

/** Espaçamento largo entre letras, como nos títulos das referências. */
export function spaced(text: string): string {
  return text.split('').join(' ');
}

/** Nome falado do multiplicador (×2 = dobro de pontos…). */
export function multName(m: number): string {
  return m >= 5 ? 'QUÍNTUPLO DE PONTOS' : m === 4 ? 'QUÁDRUPLO DE PONTOS' : m === 3 ? 'TRIPLO DE PONTOS' : 'DOBRO DE PONTOS';
}

export function formatScore(n: number): string {
  return Math.floor(n).toLocaleString('pt-BR');
}

export type { Lane, HoldNote };

export interface HeatState {
  /** Brilho da tela (0..1). */
  heat: number;
  /** Fogo (0..1). */
  fire: number;
  /** Esfriamento por toques imprecisos (0..0,6). */
  chill: number;
}

/**
 * Um passo do brilho e do fogo da sequência. Sobem rápido (a tela acende de novo poucos acertos depois que a
 * sequência volta) e caem devagar: depois de um erro ou de toques imprecisos o fogo vai baixando aos poucos,
 * em alguns segundos, em vez de apagar de uma vez. Na tela de ERROU some mais depressa; em MÚSICA COMPLETA
 * baixa devagar, junto com a música.
 */
export function stepHeat(
  st: HeatState,
  o: { mode: Mode; failing: boolean; dt: number; intensity: number; progress: number; multiplier: number; streak: number },
): void {
  const live = o.mode === 'playing';
  if (live) st.chill = Math.max(0, st.chill - o.dt * 0.25);
  const target = Math.min(1, o.intensity * 0.8 + o.progress * (o.multiplier > 1 ? 0.2 : 0.12));
  // música completa: o fogo vai baixando junto com a música que some
  const goal = o.failing || o.mode === 'complete' ? 0 : live ? target * (1 - st.chill) : st.heat;
  st.heat += (goal - st.heat) * Math.min(1, o.dt * (goal > st.heat ? 3 : o.failing ? 1.2 : 0.35));
  const fireGoal = live && !o.failing
    ? fireCurve(o.streak) * (1 - st.chill * 0.7)
    : o.mode === 'paused' || o.mode === 'ready' ? (o.failing ? 0 : st.fire) : 0;
  st.fire += (fireGoal - st.fire) * Math.min(1, o.dt * (fireGoal > st.fire ? 2.6 : o.failing ? 1.4 : 0.5));
  if (st.fire < 0.003) st.fire = 0;
}

/** Fogo pela sequência: nada até 20, cresce até 0,5 aos 50, 0,8 aos 100 e 1 aos 200 acertos seguidos. */
export function fireCurve(streak: number): number {
  if (streak < 20) return 0;
  if (streak < 50) return ((streak - 20) / 30) * 0.5;
  if (streak < 100) return 0.5 + ((streak - 50) / 50) * 0.3;
  if (streak < 200) return 0.8 + ((streak - 100) / 100) * 0.2;
  return 1;
}

/** A cor tem saturação suficiente para colorir o fogo? (capa cinza/preto e branco: fogo laranja) */
function vivid(hex: string): boolean {
  const n = parseInt(hex.replace('#', ''), 16);
  if (!Number.isFinite(n)) return false;
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return mx > 0 && (mx - mn) / mx > 0.3;
}

/** Algumas teclas de toque levam o símbolo da HIQUESTAR impresso (uma a cada ~7, sempre as mesmas). */
function logoNote(i: number): boolean {
  return ((i * 2654435761) >>> 0) % 7 === 3;
}
