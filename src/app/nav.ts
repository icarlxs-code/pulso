// Navegação por pilha de telas, integrada ao histórico do navegador (botão voltar do Android).
import { useSyncExternalStore } from 'react';
import type { ResultSummary } from '../data/progression';
import type { AttemptStats, Difficulty } from '../game/engine/types';

export interface ResultsData {
  songId: string;
  difficulty: Difficulty;
  stats: AttemptStats;
  summary: ResultSummary;
  autoplay: boolean;
  /** Ajuste fino automático da latência aplicado depois desta partida (ms). */
  calibrationMs?: number;
}

export type Route =
  | { name: 'splash' }
  | { name: 'onboarding' }
  | { name: 'home' }
  | { name: 'collection' }
  | { name: 'song'; songId: string }
  | { name: 'game'; songId: string; difficulty: Difficulty; tutorial?: boolean; autoplay?: boolean }
  | { name: 'results'; data: ResultsData }
  | { name: 'profile' }
  | { name: 'settings' }
  | { name: 'calibration' }
  | { name: 'about' }
  | { name: 'upload' }
  | { name: 'audit' }
  | { name: 'editor' }
  | { name: 'database' };

interface NavState {
  stack: Route[];
  /** Direção da última transição (para a animação). */
  dir: 'forward' | 'back' | 'none';
}

let nav: NavState = { stack: [{ name: 'splash' }], dir: 'none' };
const listeners = new Set<() => void>();
const backHandlers: (() => boolean)[] = [];

/**
 * Transição de saída: copia a tela atual (DOM estático) e anima a cópia saindo enquanto a nova entra.
 * A tela do jogo (canvas) não é copiada.
 */
function ghost(dir: 'forward' | 'back' | 'none'): void {
  if (typeof document === 'undefined') return;
  const host = document.querySelector<HTMLElement>('.screen-host');
  const app = host?.parentElement;
  if (!host || !app || host.dataset.route === 'game' || host.dataset.route === 'splash') return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const g = host.cloneNode(true) as HTMLElement;
  g.className = `screen-ghost is-${dir}`;
  g.setAttribute('aria-hidden', 'true');
  g.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  (g as HTMLElement & { inert: boolean }).inert = true;
  app.appendChild(g);
  window.setTimeout(() => g.remove(), 420);
}

type RouteChange = (from: Route, to: Route, dir: 'forward' | 'back' | 'none') => void;
const changeListeners = new Set<RouteChange>();

/** Avisado a cada troca de tela (o som de transição fica fora daqui, sem prender a navegação ao áudio). */
export function onRouteChange(fn: RouteChange): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

function emit(next: NavState): void {
  const from = nav.stack[nav.stack.length - 1];
  const to = next.stack[next.stack.length - 1];
  if (to !== from) ghost(next.dir);
  nav = next;
  for (const l of listeners) l();
  if (to !== from) for (const fn of changeListeners) fn(from, to, next.dir);
}

export function useNav(): NavState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => nav,
    () => nav,
  );
}

export function currentRoute(): Route {
  return nav.stack[nav.stack.length - 1];
}

/**
 * Partida em tela cheia (some a barra do navegador). Pedido dentro do toque que abriu a partida, como o navegador
 * exige; onde não existe (iPhone fora da tela de início) nada acontece. Ao sair da partida, volta ao normal.
 */
function gameFullscreen(on: boolean): void {
  // página travada durante a partida (sem rolagem, sem zoom, sem deslizar)
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('in-game', on);
  if (typeof document === 'undefined') return;
  try {
    const d = document as Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => void };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    const active = !!(document.fullscreenElement || d.webkitFullscreenElement);
    if (on && !active) {
      if (el.requestFullscreen) void el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      else el.webkitRequestFullscreen?.();
    } else if (!on && active) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => {});
      else d.webkitExitFullscreen?.();
    }
  } catch {
    /* sem tela cheia neste aparelho */
  }
}

export function navigate(route: Route, opts: { replace?: boolean; reset?: boolean } = {}): void {
  if (route.name === 'game') gameFullscreen(true);
  else if (currentRoute().name === 'game') gameFullscreen(false);
  if (opts.reset) {
    emit({ stack: [route], dir: 'forward' });
    history.replaceState({ depth: 0 }, '');
    return;
  }
  if (opts.replace) {
    emit({ stack: [...nav.stack.slice(0, -1), route], dir: 'forward' });
    return;
  }
  emit({ stack: [...nav.stack, route], dir: 'forward' });
  history.pushState({ depth: nav.stack.length - 1 }, '');
}

/** Volta uma tela. Retorna false se já estiver na raiz. */
export function back(): boolean {
  if (nav.stack.length <= 1) return false;
  if (currentRoute().name === 'game') gameFullscreen(false);
  emit({ stack: nav.stack.slice(0, -1), dir: 'back' });
  return true;
}

/** A tela atual pode interceptar o "voltar" (ex.: o jogo pausa em vez de sair). */
export function onBack(handler: () => boolean): () => void {
  backHandlers.push(handler);
  return () => {
    const i = backHandlers.lastIndexOf(handler);
    if (i >= 0) backHandlers.splice(i, 1);
  };
}

export function requestBack(): void {
  const h = backHandlers[backHandlers.length - 1];
  if (h && h()) return;
  back();
}

let installed = false;
export function installHistory(): void {
  if (installed) return;
  installed = true;
  history.replaceState({ depth: 0 }, '');
  window.addEventListener('popstate', () => {
    const h = backHandlers[backHandlers.length - 1];
    if (h && h()) {
      history.pushState({ depth: nav.stack.length - 1 }, '');
      return;
    }
    if (!back()) history.pushState({ depth: 0 }, '');
  });
}
