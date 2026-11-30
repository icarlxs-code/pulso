// Mãos humanas, caminho completo: eventos de toque nativos (como o iPhone entrega: touchstart/move/end com a
// lista de dedos) → InputController (o mesmo do jogo) → reconhecedor de arrasto → sessão. Dois polegares com
// imperfeições reais: posição fora do centro, tempo adiantado/atrasado (até ±90 ms), polegar que treme e
// escorrega enquanto segura, polegar que rola ao soltar, arrasto rápido ou devagar, eventos agrupados.
// Joga charts gerados pelo jogo e (com PULSO_CHARTS=arquivo.json) os charts reais da nuvem.
// Nenhuma nota tocada direito pode virar erro.
import { holdXAt } from '../../src/game/engine/chart';
import { GameSession } from '../../src/game/engine/session';
import { planThumbs } from '../../src/game/engine/thumbs';
import { DIR_ANGLE, type Chart, type HoldNote, type SwipeNote } from '../../src/game/engine/types';
import { InputController } from '../../src/game/input/InputController';
import { field } from '../../src/design/tokens';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Tela de celular em pé (px CSS) e a mesma geometria de câmera do Playfield. */
export function geometry(W = 390, H = 844) {
  const fieldW = Math.min(W, H * 0.52);
  const cx = W / 2;
  const laneW = (fieldW * field.trackWidthAtPad) / 3;
  const yPad = H * field.padY;
  const yTop = H * field.trackTopY;
  const Z0 = field.cameraDepth;
  const A = (yPad - yTop) / (1 / Z0 - 1 / (Z0 + 1));
  const yH = yPad - A / Z0;
  const uAtY = (yy: number) => A / (yy - yH) - Z0;
  const scale = (u: number) => Z0 / (Z0 + u);
  const laneXAt = (sx: number, sy: number) => {
    const u = Math.min(0.3, uAtY(Math.max(sy, yTop + 4)));
    return 1 + (sx - cx) / (laneW * scale(u));
  };
  const screenX = (laneX: number, sy: number) => {
    const u = Math.min(0.3, uAtY(Math.max(sy, yTop + 4)));
    return cx + (laneX - 1) * laneW * scale(u);
  };
  const inPlay = (sx: number, sy: number) => {
    if (sy < H * 0.38) return false;
    const lx = laneXAt(sx, sy);
    return lx >= -0.75 && lx <= 2.75;
  };
  return { W, H, laneW, yPad, laneXAt, screenX, inPlay };
}

type Pt = { id: number; x: number; y: number };
type TEv = { t: number; type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel'; pts: Pt[] };

export interface Hands {
  /** Desvio de tempo máximo (s). */
  jitter: number;
  /** Polegar fora do centro da pista (fração da pista). */
  spread: number;
  /** Tremor do polegar que segura (fração da pista). */
  drift: number;
  /** Chance de o polegar rolar ao soltar um toque (movimento curto). */
  roll: number;
  /** Velocidade do arrasto (px/s). */
  flickSpeed: number;
  /** Altura do toque em relação aos blocos (fração da pista; negativo = acima). */
  yOff: number;
}

/** Ações de dois polegares em eventos de toque de tela. */
export function handsPlay(chart: Chart, seed: number, h: Hands, g = geometry()): TEv[] {
  const r = rng(seed);
  const { thumbOf } = planThumbs(chart);
  const ev: TEv[] = [];
  let nextId = 1;
  const gauss = () => {
    // soma de 3 uniformes: aproximadamente normal, limitada
    return (r() + r() + r() - 1.5) / 1.5;
  };
  const jit = () => gauss() * h.jitter;
  const ypos = () => g.yPad + (h.yOff + (r() * 2 - 1) * 0.35) * g.laneW;
  const lanePos = (lane: number) => lane + (r() * 2 - 1) * h.spread;
  const P = (id: number, laneX: number, y: number): Pt => ({ id, x: g.screenX(laneX, y), y });
  for (const n of chart.notes) {
    const t = n.t + jit();
    const id = nextId++;
    const y0 = ypos();
    const lx = lanePos(n.lane);
    if (n.kind === 'swipe') {
      const dir = (n as SwipeNote).dir;
      const a = ((DIR_ANGLE[dir] + gauss() * 20) * Math.PI) / 180;
      const dist = Math.max(40, g.laneW * 0.45) * (1 + r() * 0.6);
      const dur = dist / h.flickSpeed;
      // encosta um pouco antes e começa a deslizar perto do instante da nota
      const tDown = t - 0.015 - r() * 0.05;
      const x0 = g.screenX(lx, y0);
      ev.push({ t: tDown, type: 'touchstart', pts: [{ id, x: x0, y: y0 }] });
      const steps = Math.max(2, Math.round(dur / 0.008));
      for (let k = 1; k <= steps; k++) {
        const f = k / steps;
        ev.push({ t: t + f * dur, type: 'touchmove', pts: [{ id, x: x0 + Math.cos(a) * dist * f, y: y0 - Math.sin(a) * dist * f }] });
      }
      ev.push({ t: t + dur + 0.01 + r() * 0.04, type: 'touchend', pts: [{ id, x: x0 + Math.cos(a) * dist, y: y0 - Math.sin(a) * dist }] });
      continue;
    }
    if (n.kind === 'hold') {
      const hn = n as HoldNote;
      ev.push({ t, type: 'touchstart', pts: [P(id, lx, y0)] });
      // segurando: o polegar treme e escorrega devagar (o celular balança quando o outro polegar toca)
      // deriva lenta (o polegar escorrega e volta, o celular balança quando o outro polegar toca) + tremor
      const off0 = lx - n.lane;
      const per = 0.7 + r() * 0.9, ph = r() * 6.28;
      // o polegar acompanha a curva com atraso (reação humana)
      const lag = 0.05 + r() * 0.17;
      let curved = false;
      let wob = off0;
      let yy = y0;
      for (let tt = t + 0.016; tt < hn.end - 0.02; tt += 0.016) {
        wob = off0 + 0.5 * h.drift * (Math.sin((2 * Math.PI * (tt - t)) / per + ph) - Math.sin(ph)) + ((r() * 2 - 1) * 1.5) / g.laneW;
        yy = y0 + h.drift * 12 * Math.sin((2 * Math.PI * (tt - t)) / (per * 1.3) + ph) + (r() * 2 - 1) * 1.5;
        // na curva o jogador mira a tecla que anda: o desvio fica menor (até 0,35 pista)
        const moving = Math.abs(holdXAt(hn, Math.min(hn.end, tt + 0.2)) - holdXAt(hn, Math.max(hn.t, tt - 0.2))) > 0.01;
        if (moving) curved = true;
        // depois de seguir a curva o polegar fica na pista nova (o desvio antigo não volta)
        const w2 = moving ? Math.max(-0.35, Math.min(0.35, wob)) : curved ? Math.max(-0.45, Math.min(0.45, wob)) : wob;
        ev.push({ t: tt, type: 'touchmove', pts: [P(id, holdXAt(hn, Math.max(hn.t, tt - lag)) + w2, yy)] });
      }
      const endX = holdXAt(hn, Math.max(hn.t, hn.end - lag)) + wob;
      if (hn.endDir) {
        const a = ((DIR_ANGLE[hn.endDir] + gauss() * 15) * Math.PI) / 180;
        const dist = Math.max(40, g.laneW * 0.45);
        const dur = dist / h.flickSpeed;
        const te = hn.end + jit() * 0.6;
        const x0 = g.screenX(endX, yy);
        const steps = Math.max(2, Math.round(dur / 0.008));
        for (let k = 1; k <= steps; k++) {
          const f = k / steps;
          ev.push({ t: te + f * dur, type: 'touchmove', pts: [{ id, x: x0 + Math.cos(a) * dist * f, y: yy - Math.sin(a) * dist * f }] });
        }
        ev.push({ t: te + dur + 0.02, type: 'touchend', pts: [{ id, x: x0 + Math.cos(a) * dist, y: yy - Math.sin(a) * dist }] });
      } else {
        ev.push({ t: hn.end + 0.005 + r() * 0.08, type: 'touchend', pts: [P(id, endX, yy)] });
      }
      continue;
    }
    // toque (e nota de fase)
    ev.push({ t, type: 'touchstart', pts: [P(id, lx, y0)] });
    const tu = t + 0.035 + r() * 0.07;
    let ux = lx;
    if (r() < h.roll) {
      // polegar rolando ao soltar: alguns px para o lado/baixo
      ux = lx + (r() * 2 - 1) * 0.12;
      ev.push({ t: tu - 0.012, type: 'touchmove', pts: [P(id, ux, y0 + 4)] });
    }
    ev.push({ t: tu, type: 'touchend', pts: [P(id, ux, y0 + 4)] });
    void thumbOf;
  }
  ev.sort((a, b) => a.t - b.t);
  // o aparelho junta eventos do mesmo instante (até 4 ms) num evento só, com vários dedos
  const merged: TEv[] = [];
  for (const e of ev) {
    const last = merged[merged.length - 1];
    if (last && last.type === e.type && e.t - last.t < 0.004 && !last.pts.some((p) => p.id === e.pts[0].id)) last.pts.push(...e.pts);
    else merged.push({ ...e, pts: [...e.pts] });
  }
  return merged;
}

/** Roda os eventos de toque pelo InputController real até a sessão, com o jogo a 60 quadros por segundo. */
export function runTouches(chart: Chart, evs: TEv[], g = geometry()) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const el = {
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    removeEventListener: () => undefined,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: g.W, height: g.H }),
  };
  const g0 = globalThis as unknown as { window?: unknown };
  if (!g0.window) g0.window = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const s = new GameSession(chart, { failOnMiss: false });
  const input = new InputController(el as unknown as HTMLElement, {
    toSongTime: (ts) => ts / 1000,
    laneXAt: g.laneXAt,
    inPlay: g.inPlay,
    flickDistance: () => Math.max(26, g.laneW * 0.26),
  });
  input.attach();
  input.setTarget(s);
  input.setEnabled(true);
  const live = new Map<number, Pt>();
  const touch = (p: Pt) => ({ identifier: p.id, clientX: p.x, clientY: p.y });
  let k = 0;
  const end = chart.notes[chart.notes.length - 1].t + 2;
  for (let t = 0; t < end; t += 1 / 60) {
    while (k < evs.length && evs[k].t <= t) {
      const e = evs[k++];
      for (const p of e.pts) {
        if (e.type === 'touchend' || e.type === 'touchcancel') live.delete(p.id);
        else live.set(p.id, p);
      }
      handlers[e.type]?.({
        type: e.type,
        timeStamp: e.t * 1000,
        changedTouches: e.pts.map(touch),
        touches: [...live.values()].map(touch),
        preventDefault: () => undefined,
      });
    }
    s.update(t);
  }
  return s;
}

export function missesOf(chart: Chart, s: GameSession) {
  return chart.notes.filter((_, i) => s.states[i].judgment === 'miss' || s.states[i].tailJudgment === 'miss');
}


export const HANDS: Hands[] = [
  { jitter: 0.03, spread: 0.3, drift: 0.2, roll: 0.3, flickSpeed: 900, yOff: 0 }, // jogador bom
  { jitter: 0.06, spread: 0.42, drift: 0.45, roll: 0.5, flickSpeed: 600, yOff: -0.3 }, // impreciso, toca mais alto
  { jitter: 0.09, spread: 0.45, drift: 0.6, roll: 0.6, flickSpeed: 450, yOff: 0.5 }, // desleixado, arrasto lento, toca embaixo
  { jitter: 0.02, spread: 0.2, drift: 0.1, roll: 0.1, flickSpeed: 1600, yOff: 0.2 }, // rápido e preciso
];

export function describeMiss(chart: Chart, s: GameSession, m: Chart['notes'][number]) {
  const st = s.states[m.index];
  const extra = m.kind === 'hold' ? ` fim ${(m as HoldNote).end.toFixed(2)}${(m as HoldNote).endDir ? ' seta' : ''}${(m as HoldNote).path.some((q) => Math.abs(q.x - m.lane) > 0.01) ? ' curva' : ''}` : m.kind === 'swipe' ? ` ${(m as SwipeNote).dir}` : '';
  return `${m.kind}@${m.t.toFixed(3)}/p${m.lane}${extra} [${st.judgment}/${st.tailJudgment}]`;
}

