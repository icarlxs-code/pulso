// Estado global do app (perfil, ajustes, progresso, catálogo) com persistência local.
import { useSyncExternalStore } from 'react';
import { loadCatalog, type SongMeta } from '../data/catalog';
import {
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  emptyProgress,
  migrate,
  newProfile,
  type Attempt,
  type Profile,
  type Progress,
  type Settings,
} from '../data/model';
import { abandonedAttempt, applyResult, type ApplyInput, type ResultSummary } from '../data/progression';
import { MemoryStorage, openStorage, type Storage } from '../data/storage/storage';
import { AudioEngine } from '../game/audio/AudioEngine';
import type { AttemptStats, Difficulty } from '../game/engine/types';

export interface AppState {
  status: 'booting' | 'ready';
  storageKind: Storage['kind'];
  catalog: SongMeta[];
  catalogError: string | null;
  profile: Profile;
  settings: Settings;
  progress: Progress;
  online: boolean;
}

let state: AppState = {
  status: 'booting',
  storageKind: 'memory',
  catalog: [],
  catalogError: null,
  profile: newProfile(),
  settings: { ...DEFAULT_SETTINGS },
  progress: emptyProgress(),
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
};

const listeners = new Set<() => void>();
let storage: Storage = new MemoryStorage();

/** Motor de áudio único (um AudioContext para o app inteiro). */
export const audio = new AudioEngine();

export function getState(): AppState {
  return state;
}

function setState(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state));
}

export async function boot(): Promise<void> {
  storage = await openStorage();
  const version = (await storage.get<number>('schemaVersion')) ?? SCHEMA_VERSION;
  let profile = (await storage.get<Profile>('profile')) ?? newProfile();
  let settings = { ...DEFAULT_SETTINGS, ...((await storage.get<Partial<Settings>>('settings')) ?? {}) };
  let progress = (await storage.get<Progress>('progress')) ?? emptyProgress();
  if (version < SCHEMA_VERSION) {
    const m = migrate({ profile, settings, progress }, version) as { profile: Profile; settings: Settings; progress: Progress };
    ({ profile, settings, progress } = m);
  }
  await storage.set('schemaVersion', SCHEMA_VERSION);
  if (!(await storage.get('profile'))) await storage.set('profile', profile);
  applyMotionClass(settings.reduceMotion);
  setState({ storageKind: storage.kind, profile, settings, progress });
  await refreshCatalog();
  window.addEventListener('online', () => setState({ online: true }));
  window.addEventListener('offline', () => setState({ online: false }));
  setState({ status: 'ready' });
}

export async function refreshCatalog(): Promise<void> {
  try {
    const catalog = await loadCatalog(true);
    setState({ catalog, catalogError: null });
  } catch (e) {
    setState({ catalogError: (e as Error).message });
  }
}

function applyMotionClass(on: boolean): void {
  document.documentElement.classList.toggle('reduce-motion', on);
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const settings = { ...state.settings, ...patch };
  setState({ settings });
  if ('reduceMotion' in patch) applyMotionClass(settings.reduceMotion);
  audio.setVolumes({ music: settings.musicVolume, sfx: settings.sfxVolume, ui: settings.uiVolume });
  audio.userOffsetMs = settings.offsetMs;
  await storage.set('settings', settings);
}

export async function updateProfile(patch: Partial<Profile>): Promise<void> {
  const profile = { ...state.profile, ...patch };
  setState({ profile });
  await storage.set('profile', profile);
}

export async function recordResult(input: Omit<ApplyInput, 'catalog'>): Promise<ResultSummary> {
  const r = applyResult(state.profile, state.progress, state.settings, { ...input, catalog: state.catalog });
  setState({ profile: r.profile, progress: r.progress });
  await storage.set('profile', r.profile);
  await storage.set('progress', r.progress);
  await storage.addAttempt(r.attempt);
  return r.summary;
}

export async function recordAbandon(
  song: SongMeta,
  difficulty: Difficulty,
  stats: AttemptStats,
  chartVersion: string,
  playedSeconds: number,
  autoplay: boolean,
): Promise<void> {
  if (stats.judgedUnits === 0) return;
  await storage.addAttempt(abandonedAttempt(song, difficulty, stats, chartVersion, playedSeconds, autoplay));
  const progress = structuredClone(state.progress);
  const rec = progress.records[song.id]?.[difficulty];
  if (rec) {
    rec.plays += 1;
    rec.lastPlayedAt = Date.now();
    setState({ progress });
    await storage.set('progress', progress);
  }
}

export function listAttempts(limit = 30): Promise<Attempt[]> {
  return storage.listAttempts(limit);
}

export function countAttempts(): Promise<number> {
  return storage.countAttempts();
}

export async function exportData(): Promise<string> {
  const attempts = await storage.listAttempts(10_000);
  return JSON.stringify(
    {
      app: 'pulso',
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      profile: state.profile,
      settings: state.settings,
      progress: state.progress,
      attempts,
    },
    null,
    2,
  );
}

export async function resetAll(): Promise<void> {
  await storage.clear();
  const profile = newProfile();
  const settings = { ...DEFAULT_SETTINGS };
  const progress = emptyProgress();
  await storage.set('schemaVersion', SCHEMA_VERSION);
  await storage.set('profile', profile);
  applyMotionClass(false);
  setState({ profile, settings, progress });
}
