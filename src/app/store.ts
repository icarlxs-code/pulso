// Estado global do app (perfil, ajustes, progresso, catálogo) com persistência local.
import { useSyncExternalStore } from 'react';
import { loadCatalog, type SongMeta } from '../data/catalog';
import { listRemoteSongs, publishSong } from '../data/cloud';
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
import { MemoryStorage, openStorage, type Storage, type UserSongRecord } from '../data/storage/storage';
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

let userSongs: SongMeta[] = [];
let userLoaded = false;

function toMeta(r: UserSongRecord): SongMeta {
  return {
    ...(r.meta as unknown as SongMeta),
    local: { audioUrl: URL.createObjectURL(r.audio), coverUrl: r.cover, charts: r.charts as never },
  };
}

let userRecords: UserSongRecord[] = [];
const publishing = new Set<string>();

/** Envia para a nuvem as músicas locais que ainda não estão lá (ex.: enviadas antes da nuvem existir). */
async function publishMissing(remoteIds: Set<string>): Promise<void> {
  for (const rec of userRecords) {
    if (remoteIds.has(rec.id) || publishing.has(rec.id)) continue;
    publishing.add(rec.id);
    try {
      await publishSong(rec);
    } catch {
      // sem conexão: tenta de novo na próxima atualização do catálogo
    } finally {
      publishing.delete(rec.id);
    }
  }
}

export async function refreshCatalog(): Promise<void> {
  if (!userLoaded) {
    userLoaded = true;
    try {
      userRecords = (await storage.listSongs()).sort((a, b) => b.createdAt - a.createdAt);
      userSongs = userRecords.map(toMeta);
    } catch {
      userSongs = [];
    }
  }
  let remote: SongMeta[] = [];
  try {
    remote = await listRemoteSongs();
  } catch {
    remote = [];
  }
  const remoteIds = new Set(remote.map((s) => s.id));
  void publishMissing(remoteIds).then(() => {
    // depois de publicar, a próxima atualização já traz as músicas da nuvem
  });
  try {
    const catalog = await loadCatalog(true);
    setState({
      catalog: [...remote, ...userSongs.filter((s) => !remoteIds.has(s.id)), ...catalog],
      catalogError: null,
    });
  } catch (e) {
    setState({
      catalog: [...remote, ...userSongs.filter((s) => !remoteIds.has(s.id))],
      catalogError: remote.length || userSongs.length ? null : (e as Error).message,
    });
  }
}

/** Salva uma música enviada pelo jogador e a coloca no topo da coleção. */
export async function addUserSong(rec: UserSongRecord): Promise<SongMeta> {
  await storage.putSong(rec);
  userRecords = [rec, ...userRecords.filter((r) => r.id !== rec.id)];
  publishSong(rec).catch(() => {
    // sem conexão: a música fica local e é publicada na próxima atualização do catálogo
  });
  const meta = toMeta(rec);
  userSongs = [meta, ...userSongs.filter((s) => s.id !== rec.id)];
  setState({ catalog: [meta, ...state.catalog.filter((s) => s.id !== rec.id)] });
  return meta;
}

export async function removeUserSong(id: string): Promise<void> {
  await storage.deleteSong(id);
  const s = userSongs.find((x) => x.id === id);
  if (s?.local) URL.revokeObjectURL(s.local.audioUrl);
  userSongs = userSongs.filter((x) => x.id !== id);
  setState({ catalog: state.catalog.filter((x) => x.id !== id) });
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

/**
 * Assinatura da saída de áudio atual. O navegador não diz o nome do fone, mas a taxa de amostragem e a
 * latência informada mudam entre alto-falante, fone com fio e Bluetooth; cada assinatura guarda a sua
 * calibração.
 */
export function audioRouteKey(): { key: string; label: string } {
  const r = audio.latencyReport();
  const bucket = Math.round((r.outputMs + r.baseMs) / 20) * 20;
  const label = bucket >= 120 ? 'Saída com atraso alto (provável Bluetooth)' : 'Saída de baixa latência (alto-falante ou fone com fio)';
  return { key: `${r.sampleRate}|${bucket}`, label };
}

/** Ao começar uma partida: se esta saída já foi calibrada, usa a calibração dela. */
export function syncCalibrationForRoute(): void {
  if (!audio.context) return;
  const { key } = audioRouteKey();
  const rec = state.settings.calibrations?.[key];
  if (!rec) return;
  const offsetMs = rec.audioTapMs ?? state.settings.offsetMs;
  const visualOffsetMs = rec.visualTapMs ?? state.settings.visualOffsetMs;
  if (offsetMs !== state.settings.offsetMs || visualOffsetMs !== state.settings.visualOffsetMs) {
    void updateSettings({ offsetMs, visualOffsetMs });
  }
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
