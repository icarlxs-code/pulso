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
  | { name: 'audit' };

interface NavState {
  stack: Route[];
  /** Direção da última transição (para a animação). */
  dir: 'forward' | 'back' | 'none';
}

let nav: NavState = { stack: [{ name: 'splash' }], dir: 'none' };
const listeners = new Set<() => void>();
const backHandlers: (() => boolean)[] = [];

function emit(next: NavState): void {
  nav = next;
  for (const l of listeners) l();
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

export function navigate(route: Route, opts: { replace?: boolean; reset?: boolean } = {}): void {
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
