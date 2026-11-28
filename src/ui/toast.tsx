// Avisos curtos (toast) globais.
import { useSyncExternalStore } from 'react';

let current: { id: number; text: string } | null = null;
const listeners = new Set<() => void>();
let timer = 0;

export function toast(text: string, ms = 2600): void {
  current = { id: Date.now(), text };
  listeners.forEach((l) => l());
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    current = null;
    listeners.forEach((l) => l());
  }, ms);
}

export function ToastHost() {
  const t = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
  if (!t) return null;
  return (
    <div className="toast" role="status" aria-live="polite" key={t.id}>
      {t.text}
    </div>
  );
}
