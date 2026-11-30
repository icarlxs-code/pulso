// Entrada da partida: Pointer Events (toque, caneta, mouse) com multitoque e eventos agregados,
// reconhecimento de swipe e teclado para desktop. Converte tudo para tempo musical antes de entregar à
// sessão; o carimbo de tempo é o do evento (não o do quadro), para não somar a latência do loop.
import { FlickRecognizer } from '../engine/gesture';

export interface InputTarget {
  /** `injected`: dedo que já estava na tela quando o jogo voltou (não é um toque novo). */
  pointerDown(id: number, t: number, laneX: number, injected?: boolean): void;
  pointerMove(id: number, t: number, laneX: number): void;
  pointerUp(id: number, t: number, laneX: number): void;
  flick(id: number | null, t: number, angle: number, laneX?: number): void;
}

export interface InputOptions {
  toSongTime(eventTimeStamp: number): number;
  laneXAt(x: number, y: number): number;
  /**
   * O toque caiu na área de jogo (as pistas, da metade da tela para baixo)? Fora dela (placar, laterais) o dedo
   * é ignorado pela partida: não acerta nem erra.
   */
  inPlay?(x: number, y: number): boolean;
  /** Distância mínima do swipe em px CSS. */
  flickDistance(): number;
  /** Chamado em qualquer toque (ex.: "toque para começar"). Se retornar true, o toque não vai para o jogo. */
  onAnyDown?(id: number, laneX: number, kind: 'touch' | 'mouse' | 'pen' | 'key'): boolean;
  haptics?(): boolean;
  /** Realce visual imediato ao encostar/soltar (antes de qualquer julgamento). */
  onPress?(id: number, laneX: number): void;
  onMoveLane?(id: number, laneX: number): void;
  onRelease?(id: number): void;
}

const LANE_KEYS: Record<string, number> = {
  KeyA: 0, KeyS: 1, KeyD: 2, KeyJ: 0, KeyK: 1, KeyL: 2, KeyF: 0, KeyG: 1, KeyH: 2,
};
const FLICK_KEYS: Record<string, number> = {
  ArrowUp: 90, ArrowDown: 270, ArrowLeft: 180, ArrowRight: 0, KeyQ: 135, KeyE: 45, KeyZ: 225, KeyC: 315,
};

interface Finger {
  x: number;
  y: number;
  /** A sessão já sabe deste dedo? (dedo encostado durante a pausa/contagem só entra quando o jogo volta) */
  sent: boolean;
  /** Encostou fora da área de jogo: a partida nunca fica sabendo deste dedo. */
  outside?: boolean;
}

/** Ids dos toques nativos (TouchEvent) ficam numa faixa própria, separada dos ids de ponteiro. */
const TOUCH_ID_BASE = 100_000;

/**
 * Entrada da partida, com qualquer número de dedos ao mesmo tempo.
 *
 * Dois caminhos para o toque:
 *  - Eventos de toque nativos (TouchEvent) assim que o aparelho mostrar que os tem (o primeiro toque, o de
 *    "toque para começar", já decide). É o caminho mais estável no iPhone com vários dedos: com
 *    preventDefault no início e no movimento, o sistema nunca transforma dois dedos em pinça/rolagem e
 *    nunca cancela um dedo porque outro encostou.
 *  - Pointer Events (mouse, caneta e aparelhos sem TouchEvent).
 * Cada dedo é independente: tocar, segurar e arrastar ao mesmo tempo com dedos diferentes.
 * Um dedo que encostou com o jogo parado (pausa, contagem 3-2-1, depois do erro) é registrado e entra na
 * partida no instante em que ela volta, então a barra segurada durante a contagem vale.
 */
export class InputController {
  private target: InputTarget | null = null;
  private rect: DOMRect | null = null;
  private recognizer = new FlickRecognizer();
  private fingers = new Map<number, Finger>();
  private keysHeld: number[] = [];
  private enabled = false;
  /** O aparelho entrega TouchEvent: o toque vem por ele e os ponteiros do tipo toque são ignorados. */
  private touchMode = false;

  constructor(
    private el: HTMLElement,
    private opts: InputOptions,
  ) {}

  setTarget(t: InputTarget | null): void {
    this.target = t;
    for (const f of this.fingers.values()) f.sent = false;
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled) return;
    this.enabled = on;
    if (!on) {
      // a sessão é suspensa pelo controlador; os dedos continuam sendo acompanhados
      for (const f of this.fingers.values()) f.sent = false;
      for (const id of this.keysHeld) this.opts.onRelease?.(id);
      this.keysHeld = [];
      return;
    }
    // jogo voltou: os dedos que já estão na tela entram agora
    if (!this.target) return;
    const t = this.opts.toSongTime(performance.now());
    for (const [id, f] of this.fingers) {
      if (f.sent || f.outside) continue;
      f.sent = true;
      this.recognizer.down(id, f.x, f.y, performance.now());
      this.target.pointerDown(id, t, this.opts.laneXAt(f.x, f.y), true);
    }
  }

  attach(): void {
    const el = this.el;
    el.addEventListener('pointerdown', this.onPointerDown, { passive: false });
    // movimento e soltura valem para todos os dedos, em qualquer lugar da tela: sem captura por dedo
    // (a captura de um toque podia fazer o navegador "soltar" o outro, e a nota segurada era perdida)
    window.addEventListener('pointermove', this.onPointerMove, { passive: false });
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('touchstart', this.onTouchStart, { passive: false });
    el.addEventListener('touchmove', this.onTouchMove, { passive: false });
    el.addEventListener('touchend', this.onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', this.onTouchEnd, { passive: false });
    el.addEventListener('contextmenu', prevent);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.invalidate);
  }

  detach(): void {
    const el = this.el;
    el.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    el.removeEventListener('touchstart', this.onTouchStart);
    el.removeEventListener('touchmove', this.onTouchMove);
    el.removeEventListener('touchend', this.onTouchEnd);
    el.removeEventListener('touchcancel', this.onTouchEnd);
    el.removeEventListener('contextmenu', prevent);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.invalidate);
  }

  invalidate = (): void => {
    this.rect = null;
  };

  /** Esquece todos os dedos (saída da partida). */
  cancelAll(): void {
    for (const id of this.fingers.keys()) this.opts.onRelease?.(id);
    for (const id of this.keysHeld) this.opts.onRelease?.(id);
    this.fingers.clear();
    this.keysHeld = [];
    this.recognizer.clear();
  }

  /** Dedos na tela agora (para testes e diagnóstico). */
  get fingerCount(): number {
    return this.fingers.size;
  }

  private toLocal(clientX: number, clientY: number): [number, number] {
    if (!this.rect) this.rect = this.el.getBoundingClientRect();
    return [clientX - this.rect.left, clientY - this.rect.top];
  }

  // ------------------------------------------------------------------ dedos (comum aos dois caminhos)

  private fingerDown(id: number, cx: number, cy: number, ts: number, kind: 'touch' | 'mouse' | 'pen' = 'touch'): void {
    const [x, y] = this.toLocal(cx, cy);
    // mesmo id ainda ativo (a soltura anterior se perdeu): fecha o toque antigo antes de abrir o novo
    if (this.fingers.has(id)) this.fingerUp(id, cx, cy, ts, true);
    const swallowed = !!this.opts.onAnyDown?.(id, this.opts.laneXAt(x, y), kind);
    const outside = this.opts.inPlay ? !this.opts.inPlay(x, y) : false;
    const live = !swallowed && !outside && this.enabled && !!this.target;
    this.fingers.set(id, { x, y, sent: live, outside });
    this.recognizer.setMinDistance(this.opts.flickDistance());
    this.recognizer.down(id, x, y, ts);
    const laneX = this.opts.laneXAt(x, y);
    this.opts.onPress?.(id, laneX);
    if (!live) return;
    this.target!.pointerDown(id, this.opts.toSongTime(ts), laneX);
    if (this.opts.haptics?.() && 'vibrate' in navigator) navigator.vibrate?.(6);
  }

  private fingerMove(id: number, samples: { cx: number; cy: number; ts: number }[]): void {
    const f = this.fingers.get(id);
    if (!f) return;
    for (const s of samples) {
      const [x, y] = this.toLocal(s.cx, s.cy);
      f.x = x;
      f.y = y;
      const fl = this.recognizer.move(id, x, y, s.ts);
      if (!f.sent || !this.enabled || !this.target) continue;
      const laneX = this.opts.laneXAt(x, y);
      this.target.pointerMove(id, this.opts.toSongTime(s.ts), laneX);
      if (fl) this.target.flick(id, this.opts.toSongTime(fl.t), fl.angle, laneX);
    }
    this.opts.onMoveLane?.(id, this.opts.laneXAt(f.x, f.y));
  }

  private fingerUp(id: number, cx: number, cy: number, ts: number, cancel: boolean): void {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    this.opts.onRelease?.(id);
    const [x, y] = this.toLocal(cx, cy);
    // cancelamento do sistema (gesto da borda, alerta): não vale como arrasto
    const fl = cancel ? (this.recognizer.cancel(id), null) : this.recognizer.up(id, x, y, ts);
    if (!f.sent || !this.enabled || !this.target) return;
    const laneX = this.opts.laneXAt(x, y);
    if (fl) this.target.flick(id, this.opts.toSongTime(fl.t), fl.angle, laneX);
    this.target.pointerUp(id, this.opts.toSongTime(ts), laneX);
  }

  // ------------------------------------------------------------------ toque nativo

  private onTouchStart = (ev: TouchEvent): void => {
    ev.preventDefault();
    // posição do campo medida a cada toque novo (a página pode ter mudado de lugar: barra do navegador, zoom)
    this.rect = null;
    if (!this.touchMode) {
      this.touchMode = true;
      // dedos que chegaram antes pelo caminho de ponteiro (o mesmo toque) saem sem efeito
      for (const id of [...this.fingers.keys()]) if (id < TOUCH_ID_BASE && id < 900) this.dropSilently(id);
    }
    for (const t of Array.from(ev.changedTouches)) this.fingerDown(TOUCH_ID_BASE + t.identifier, t.clientX, t.clientY, ev.timeStamp);
  };

  private onTouchMove = (ev: TouchEvent): void => {
    ev.preventDefault();
    for (const t of Array.from(ev.changedTouches)) this.fingerMove(TOUCH_ID_BASE + t.identifier, [{ cx: t.clientX, cy: t.clientY, ts: ev.timeStamp }]);
  };

  private onTouchEnd = (ev: TouchEvent): void => {
    ev.preventDefault();
    const cancel = ev.type === 'touchcancel';
    for (const t of Array.from(ev.changedTouches)) this.fingerUp(TOUCH_ID_BASE + t.identifier, t.clientX, t.clientY, ev.timeStamp, cancel);
    // segurança: um dedo que o sistema esqueceu de soltar (não está mais em ev.touches) é solto agora
    const alive = new Set(Array.from(ev.touches).map((t) => TOUCH_ID_BASE + t.identifier));
    for (const id of [...this.fingers.keys()]) {
      if (id >= TOUCH_ID_BASE && !alive.has(id)) {
        const f = this.fingers.get(id)!;
        const r = this.rect;
        this.fingerUp(id, f.x + (r?.left ?? 0), f.y + (r?.top ?? 0), ev.timeStamp, true);
      }
    }
  };

  private dropSilently(id: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    this.recognizer.cancel(id);
    this.opts.onRelease?.(id);
    if (f.sent && this.enabled && this.target) this.target.pointerUp(id, this.opts.toSongTime(performance.now()), this.opts.laneXAt(f.x, f.y));
  }

  // ------------------------------------------------------------------ ponteiro

  private onPointerDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'touch' && this.touchMode) return;
    ev.preventDefault();
    this.rect = null;
    this.fingerDown(ev.pointerId, ev.clientX, ev.clientY, ev.timeStamp, ev.pointerType === 'mouse' ? 'mouse' : ev.pointerType === 'pen' ? 'pen' : 'touch');
  };

  private onPointerMove = (ev: PointerEvent): void => {
    if (ev.pointerType === 'touch' && this.touchMode) return;
    if (!this.fingers.has(ev.pointerId)) return;
    ev.preventDefault();
    const list = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
    const samples = (list.length ? list : [ev]).map((e) => ({ cx: e.clientX, cy: e.clientY, ts: e.timeStamp }));
    this.fingerMove(ev.pointerId, samples);
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (ev.pointerType === 'touch' && this.touchMode) return;
    this.fingerUp(ev.pointerId, ev.clientX, ev.clientY, ev.timeStamp, ev.type === 'pointercancel');
  };

  // ------------------------------------------------------------------ teclado

  private onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const lane = LANE_KEYS[ev.code];
    const angle = FLICK_KEYS[ev.code];
    if (lane === undefined && angle === undefined) return;
    if (this.opts.onAnyDown?.(900 + (lane ?? 1), lane ?? 1, 'key')) {
      ev.preventDefault();
      return;
    }
    if (!this.enabled || !this.target) return;
    ev.preventDefault();
    const t = this.opts.toSongTime(ev.timeStamp);
    if (lane !== undefined) {
      const id = 900 + lane;
      if (this.keysHeld.includes(id)) return;
      this.keysHeld.push(id);
      this.opts.onPress?.(id, lane);
      this.target.pointerDown(id, t, lane);
    } else if (angle !== undefined) {
      const held = this.keysHeld[this.keysHeld.length - 1];
      this.target.flick(held ?? null, t, angle);
    }
  };

  private onKeyUp = (ev: KeyboardEvent): void => {
    const lane = LANE_KEYS[ev.code];
    if (lane === undefined || !this.target) return;
    const id = 900 + lane;
    this.keysHeld = this.keysHeld.filter((k) => k !== id);
    this.opts.onRelease?.(id);
    if (this.enabled) this.target.pointerUp(id, this.opts.toSongTime(ev.timeStamp), lane);
  };
}

function prevent(e: Event): void {
  e.preventDefault();
}
