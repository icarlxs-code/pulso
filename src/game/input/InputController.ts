// Entrada da partida: Pointer Events (toque, caneta, mouse) com multitoque e eventos agregados,
// reconhecimento de swipe e teclado para desktop. Converte tudo para tempo musical antes de entregar à
// sessão; o carimbo de tempo é o do evento (não o do quadro), para não somar a latência do loop.
import { FlickRecognizer } from '../engine/gesture';

export interface InputTarget {
  pointerDown(id: number, t: number, laneX: number): void;
  pointerMove(id: number, t: number, laneX: number): void;
  pointerUp(id: number, t: number, laneX: number): void;
  flick(id: number | null, t: number, angle: number, laneX?: number): void;
}

export interface InputOptions {
  toSongTime(eventTimeStamp: number): number;
  laneXAt(x: number, y: number): number;
  /** Distância mínima do swipe em px CSS. */
  flickDistance(): number;
  /** Chamado em qualquer toque (ex.: "toque para começar"). Se retornar true, o toque não vai para o jogo. */
  onAnyDown?(): boolean;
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

export class InputController {
  private target: InputTarget | null = null;
  private rect: DOMRect | null = null;
  private recognizer = new FlickRecognizer();
  private active = new Set<number>();
  private keysHeld: number[] = [];
  private enabled = false;

  constructor(
    private el: HTMLElement,
    private opts: InputOptions,
  ) {}

  setTarget(t: InputTarget | null): void {
    this.target = t;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.cancelAll();
  }

  attach(): void {
    const el = this.el;
    el.addEventListener('pointerdown', this.onDown, { passive: false });
    // movimento e soltura valem para todos os dedos, em qualquer lugar da tela: sem captura por dedo
    // (a captura de um toque podia fazer o navegador "soltar" o outro, e a nota segurada era perdida)
    window.addEventListener('pointermove', this.onMove, { passive: false });
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    el.addEventListener('contextmenu', prevent);
    el.addEventListener('touchstart', prevent, { passive: false });
    el.addEventListener('touchmove', prevent, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.invalidate);
  }

  detach(): void {
    const el = this.el;
    el.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    el.removeEventListener('contextmenu', prevent);
    el.removeEventListener('touchstart', prevent);
    el.removeEventListener('touchmove', prevent);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.invalidate);
  }

  invalidate = (): void => {
    this.rect = null;
  };

  /** Solta todos os dedos (pausa, troca de app). A sessão é avisada pelo controlador. */
  cancelAll(): void {
    for (const id of this.active) this.opts.onRelease?.(id);
    for (const id of this.keysHeld) this.opts.onRelease?.(id);
    this.active.clear();
    this.keysHeld = [];
    this.recognizer.clear();
  }

  private local(ev: PointerEvent): [number, number] {
    if (!this.rect) this.rect = this.el.getBoundingClientRect();
    return [ev.clientX - this.rect.left, ev.clientY - this.rect.top];
  }

  private onDown = (ev: PointerEvent): void => {
    ev.preventDefault();
    if (this.opts.onAnyDown?.()) return;
    if (!this.enabled || !this.target) return;
    const [x, y] = this.local(ev);
    const t = this.opts.toSongTime(ev.timeStamp);
    this.recognizer.setMinDistance(this.opts.flickDistance());
    // mesmo id ainda ativo (a soltura anterior se perdeu): fecha o toque antigo antes de abrir o novo
    if (this.active.has(ev.pointerId)) {
      this.target.pointerUp(ev.pointerId, t, this.opts.laneXAt(x, y));
      this.opts.onRelease?.(ev.pointerId);
    }
    this.recognizer.down(ev.pointerId, x, y, ev.timeStamp);
    this.active.add(ev.pointerId);
    const laneX = this.opts.laneXAt(x, y);
    this.opts.onPress?.(ev.pointerId, laneX);
    this.target.pointerDown(ev.pointerId, t, laneX);
    if (this.opts.haptics?.() && 'vibrate' in navigator) navigator.vibrate?.(6);
  };

  private onMove = (ev: PointerEvent): void => {
    if (!this.enabled || !this.target || !this.active.has(ev.pointerId)) return;
    ev.preventDefault();
    const list = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [];
    const samples = list.length ? list : [ev];
    for (const e of samples) {
      const [x, y] = this.local(e);
      const f = this.recognizer.move(ev.pointerId, x, y, e.timeStamp);
      const laneX = this.opts.laneXAt(x, y);
      this.target.pointerMove(ev.pointerId, this.opts.toSongTime(e.timeStamp), laneX);
      if (f) this.target.flick(ev.pointerId, this.opts.toSongTime(f.t), f.angle, laneX);
    }
    const [lx, ly] = this.local(ev);
    this.opts.onMoveLane?.(ev.pointerId, this.opts.laneXAt(lx, ly));
  };

  private onUp = (ev: PointerEvent): void => {
    if (!this.active.has(ev.pointerId)) return;
    this.active.delete(ev.pointerId);
    if (!this.enabled || !this.target) {
      this.opts.onRelease?.(ev.pointerId);
      return;
    }
    const [x, y] = this.local(ev);
    this.opts.onRelease?.(ev.pointerId);
    // cancelamento do sistema (gesto da borda, alerta): não vale como arrasto
    const f = ev.type === 'pointerup' ? this.recognizer.up(ev.pointerId, x, y, ev.timeStamp) : (this.recognizer.cancel(ev.pointerId), null);
    if (f) this.target.flick(ev.pointerId, this.opts.toSongTime(f.t), f.angle, this.opts.laneXAt(x, y));
    this.target.pointerUp(ev.pointerId, this.opts.toSongTime(ev.timeStamp), this.opts.laneXAt(x, y));
  };

  private onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.repeat || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const lane = LANE_KEYS[ev.code];
    const angle = FLICK_KEYS[ev.code];
    if (lane === undefined && angle === undefined) return;
    if (this.opts.onAnyDown?.()) {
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
