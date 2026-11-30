// Estado global do app (perfil, ajustes, progresso, catálogo) com persistência local.
import { useSyncExternalStore } from 'react';
import { forgetCharts, type SongMeta } from '../data/catalog';
import { dedupeSongs, sameSong } from '../data/dedupe';
import { deleteRemoteSong, listProcessing, listRemoteSongs, publishSong, updateRemoteCharts } from '../data/cloud';
import { chartIsStale, GENERATOR_VERSION } from '../analysis/version';
import { currentRoute, onRouteChange } from './nav';
import type { RawChart } from '../game/engine/chart';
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
import { autoAdjust } from '../game/calibration';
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
  /** Músicas sendo refeitas com a voz separada no aparelho (id → etapa e progresso). */
  voice: Record<string, { stage: string; p: number }>;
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
  voice: {},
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
  // correção de sincronia (2): a versão anterior do ajuste automático movia só o som e podia atrasar as teclas
  // em relação à música, cada vez mais. Quem nunca calibrou à mão volta ao zero (o jogo reaprende aos poucos);
  // quem calibrou mantém a calibração manual, com a imagem acompanhando o som.
  if ((settings.syncFix ?? 0) < 2) {
    if (!profile.calibrated) settings = { ...settings, offsetMs: 0, visualOffsetMs: 0, calibrations: {} };
    settings = { ...settings, autoOffsetMs: 0, syncFix: 2 };
    await storage.set('settings', settings);
  }
  // sem velocidade nem calibração à mão: a velocidade é a do jogo e a sincronia é automática (atraso informado
  // pelo aparelho + ajuste fino pelos toques). Ajustes manuais antigos saem; o automático acumulado fica.
  if ((settings.syncFix ?? 0) < 3) {
    const auto = settings.autoOffsetMs ?? 0;
    settings = { ...settings, speed: 1, offsetMs: auto, visualOffsetMs: auto, calibrations: {}, autoCalibrate: true, syncFix: 3 };
    await storage.set('settings', settings);
  }
  applyMotionClass(settings.reduceMotion);
  setState({ storageKind: storage.kind, profile, settings, progress });
  await refreshCatalog();
  // voltando ao app (ou a cada 2 minutos com ele aberto): busca as músicas de novo, para as que o servidor
  // acabou de refazer com o motor (vogal esticada etc.) já aparecerem atualizadas; nunca durante a partida
  let lastRefresh = Date.now();
  const refreshIfIdle = () => {
    if (document.hidden || currentRoute().name === 'game' || Date.now() - lastRefresh < 60_000) return;
    lastRefresh = Date.now();
    void refreshCatalog();
  };
  document.addEventListener('visibilitychange', refreshIfIdle);
  window.setInterval(refreshIfIdle, 120_000);
  startProcessingWatch();
  window.addEventListener('online', () => setState({ online: true }));
  window.addEventListener('offline', () => setState({ online: false }));
  setState({ status: 'ready' });
  // músicas deste aparelho que ainda não passaram pela voz (envio interrompido, app fechado no meio): continua
  for (const rec of userRecords) if (!chartsHaveVoice(rec.charts as never)) queueVoice(rec.id);
}

let userSongs: SongMeta[] = [];
/** Lista completa (com as cópias repetidas da mesma música), antes de tirar as repetidas. */
let allSongs: SongMeta[] = [];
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
  // exclusões feitas sem conexão: vão para o banco agora (e nunca voltam para a lista)
  const pending = await pendingDeletes();
  for (const id of [...pending]) {
    try {
      await deleteRemoteSong(id);
      pending.delete(id);
    } catch {
      // continua pendente
    }
  }
  await storage.set(PENDING_DELETES, [...pending]).catch(() => undefined);
  let remote: SongMeta[] = [];
  try {
    remote = (await listRemoteSongs()).filter((s) => !pending.has(s.id));
  } catch {
    remote = [];
  }
  const remoteIds = new Set(remote.map((s) => s.id));
  void publishMissing(remoteIds).then(() => {
    // depois de publicar, a próxima atualização já traz as músicas da nuvem
  });
  // o app mostra só as músicas enviadas na plataforma (nuvem + as deste aparelho ainda não publicadas);
  // as faixas de demonstração que vêm com o app ficam de fora
  // a lista vem da mais nova para a mais antiga; a cópia que fica é a mais antiga (ou a melhor processada)
  // charts refeitos no servidor desde a última busca: esquece a versão já lida (a partida usa a nova)
  const ver = (x: SongMeta | undefined) => Object.values(x?.local?.charts ?? {}).map((c) => (c as { version?: string })?.version).join('|');
  for (const r of remote) {
    const old = allSongs.find((x) => x.id === r.id);
    if (old && ver(old) !== ver(r)) forgetCharts(r.id);
  }
  allSongs = [...remote, ...userSongs.filter((s) => !remoteIds.has(s.id))];
  setState({
    catalog: dedupeSongs([...allSongs].reverse()).reverse(),
    catalogError: null,
  });
}

type ChartSet = Record<Difficulty, RawChart>;

/** Os charts de uma música enviada foram feitos por uma versão antiga do gerador? */
export function songChartsStale(song: SongMeta): boolean {
  if (!song.local) return false;
  return (['normal', 'hard', 'extreme'] as const).some((d) => chartIsStale(song.local!.charts[d]?.version));
}

const upgrading = new Map<string, Promise<ChartSet | null>>();

/**
 * Refaz os charts de uma música enviada com o gerador atual, a partir do áudio já decodificado para a
 * partida (roda num Web Worker, sem travar a tela). O resultado fica salvo no aparelho e vai para a nuvem,
 * então cada música é refeita uma vez só (para todo mundo).
 */
export function upgradeSongCharts(song: SongMeta, buffer: AudioBuffer): Promise<ChartSet | null> {
  if (!song.local) return Promise.resolve(null);
  let p = upgrading.get(song.id);
  if (!p) {
    p = (async () => {
      const key = `charts:${song.id}`;
      const cached = await storage.get<{ version: string; charts: ChartSet }>(key).catch(() => undefined);
      const edited = (c: ChartSet | undefined) => !!c && Object.values(c).some((x) => x?.version?.includes('+editado'));
      // charts corrigidos no editor deste aparelho (a nuvem pode não ter aceitado): valem mais que os da nuvem
      if (cached && edited(cached.charts) && !edited(song.local!.charts)) {
        song.local!.charts = cached.charts;
        forgetCharts(song.id);
        return cached.charts;
      }
      if (!songChartsStale(song)) return null;
      let charts: ChartSet;
      if (cached && cached.version === GENERATOR_VERSION) charts = cached.charts;
      else {
        charts = await analyzeInWorker(buffer, song.id);
        await storage.set(key, { version: GENERATOR_VERSION, charts }).catch(() => undefined);
        updateRemoteCharts(song.id, charts).catch(() => {
          // sem conexão ou sem permissão: o aparelho continua com a versão nova salva
        });
      }
      song.local!.charts = charts;
      forgetCharts(song.id);
      const rec = userRecords.find((r) => r.id === song.id);
      if (rec) {
        rec.charts = charts;
        storage.putSong(rec).catch(() => undefined);
      }
      return charts;
    })().catch(() => null);
    upgrading.set(song.id, p);
    void p.finally(() => upgrading.delete(song.id));
  }
  return p;
}

function analyzeInWorker(buffer: AudioBuffer, id: string): Promise<ChartSet> {
  const n = buffer.length;
  const mono = new Float32Array(n);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const d = buffer.getChannelData(ch);
    for (let i = 0; i < n; i++) mono[i] += d[i] / buffer.numberOfChannels;
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'done') {
        worker.terminate();
        resolve(m.charts as ChartSet);
      } else if (m.type === 'error') {
        worker.terminate();
        reject(new Error(m.message));
      }
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('A análise falhou neste aparelho.'));
    };
    worker.postMessage({ pcm: mono, sampleRate: buffer.sampleRate, id }, [mono.buffer]);
  });
}

/**
 * Grava os charts corrigidos no editor: no aparelho (cache e registro local) e na nuvem, para todo mundo.
 * Devolve se a nuvem aceitou.
 */
export async function saveEditedCharts(song: SongMeta, charts: ChartSet): Promise<boolean> {
  if (!song.local) throw new Error('Só músicas enviadas podem ser editadas');
  song.local.charts = charts;
  forgetCharts(song.id);
  await storage.set(`charts:${song.id}`, { version: GENERATOR_VERSION, charts }).catch(() => undefined);
  const rec = userRecords.find((r) => r.id === song.id);
  if (rec) {
    rec.charts = charts;
    await storage.putSong(rec).catch(() => undefined);
  }
  try {
    await updateRemoteCharts(song.id, charts);
    return true;
  } catch {
    return false;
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

const PENDING_DELETES = 'pendingDeletes';
async function pendingDeletes(): Promise<Set<string>> {
  return new Set((await storage.get<string[]>(PENDING_DELETES).catch(() => undefined)) ?? []);
}

/**
 * Exclui a música: do banco de dados (para todo mundo) e deste aparelho. Sem conexão, o pedido fica guardado e
 * vai para o banco assim que o app voltar a falar com a nuvem; até lá a música não aparece.
 */
export async function removeUserSong(songId: string): Promise<void> {
  // a mesma música enviada mais de uma vez aparece como uma só: todas as cópias saem juntas (senão outra
  // cópia voltaria para a lista na próxima abertura)
  const target = allSongs.find((x) => x.id === songId) ?? state.catalog.find((x) => x.id === songId);
  const ids = [...new Set([songId, ...(target ? allSongs.filter((x) => sameSong(x, target)).map((x) => x.id) : [])])];
  const pending = await pendingDeletes();
  ids.forEach((i) => pending.add(i));
  await storage.set(PENDING_DELETES, [...pending]).catch(() => undefined);
  for (const id of ids) {
    deleteRemoteSong(id)
      .then(async () => {
        const p = await pendingDeletes();
        p.delete(id);
        await storage.set(PENDING_DELETES, [...p]).catch(() => undefined);
      })
      .catch(() => undefined);
    await removeLocal(id);
  }
  allSongs = allSongs.filter((x) => !ids.includes(x.id));
  setState({ catalog: state.catalog.filter((x) => !ids.includes(x.id)) });
}

async function removeLocal(id: string): Promise<void> {
  await storage.deleteSong(id).catch(() => undefined);
  await storage.set(`charts:${id}`, undefined).catch(() => undefined);
  userRecords = userRecords.filter((r) => r.id !== id);
  const s = userSongs.find((x) => x.id === id);
  if (s?.local) URL.revokeObjectURL(s.local.audioUrl);
  userSongs = userSongs.filter((x) => x.id !== id);
}

// ------------------------------------------------------------------ voz separada no aparelho

/** Os charts já foram feitos com a voz separada (no aparelho ou no servidor)? Ou corrigidos à mão? */
export function chartsHaveVoice(charts: Record<string, { version?: string } | undefined> | undefined): boolean {
  const cur = GENERATOR_VERSION.split('.').slice(0, 2).join('.');
  return Object.values(charts ?? {}).some((c) => {
    const v = c?.version ?? '';
    if (v.includes('+editado')) return true;
    // voz separada no aparelho com um gerador antigo: refaz (curvas novas, etc.); do servidor: ele refaz
    if (v.includes('+motorapp')) return v.startsWith(cur + '.');
    return v.includes('+motor');
  });
}

const voiceQueue: { id: string; buf?: AudioBuffer }[] = [];
let voiceBusy = false;

function setVoice(id: string, v: { stage: string; p: number } | null): void {
  const voice = { ...state.voice };
  if (v) voice[id] = v;
  else delete voice[id];
  setState({ voice });
}

/**
 * Refaz os charts de uma música com a voz separada NO APARELHO (sílabas e vogais esticadas): o separador roda
 * num Web Worker (WebGPU quando há, senão o processador), uma música por vez. O resultado fica no aparelho e vai
 * para a nuvem. `buf`: áudio já decodificado (o envio e a partida já têm), senão é lido do aparelho.
 */
export function queueVoice(id: string, buf?: AudioBuffer): void {
  if (voiceQueue.some((j) => j.id === id) || state.voice[id]) return;
  voiceQueue.push({ id, buf });
  setVoice(id, { stage: 'Na fila para separar a voz…', p: 0 });
  void pumpVoice();
}

async function pumpVoice(): Promise<void> {
  if (voiceBusy) return;
  const job = voiceQueue.shift();
  if (!job) return;
  voiceBusy = true;
  try {
    await runVoice(job.id, job.buf);
  } catch {
    // falhou (sem memória, sem rede para baixar o separador): a música continua com as notas que já tem
  } finally {
    setVoice(job.id, null);
    voiceBusy = false;
    void pumpVoice();
  }
}

async function stereo44k(buf: AudioBuffer): Promise<[Float32Array, Float32Array]> {
  let b = buf;
  if (buf.sampleRate !== 44100) {
    const off = new OfflineAudioContext(2, Math.ceil(buf.duration * 44100), 44100);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    b = await off.startRendering();
  }
  const l = new Float32Array(b.getChannelData(0));
  const r = new Float32Array(b.numberOfChannels > 1 ? b.getChannelData(1) : b.getChannelData(0));
  return [l, r];
}

async function runVoice(id: string, given?: AudioBuffer): Promise<void> {
  const song = () => state.catalog.find((s) => s.id === id) ?? allSongs.find((s) => s.id === id);
  const s0 = song();
  if (s0?.local && chartsHaveVoice(s0.local.charts as never)) return;
  setVoice(id, { stage: 'Abrindo a música…', p: 0.005 });
  let buf = given;
  if (!buf) {
    const rec = userRecords.find((r) => r.id === id);
    const ctx = await audio.ensure();
    const bytes = rec ? await rec.audio.arrayBuffer() : s0?.local ? await (await fetch(s0.local.audioUrl)).arrayBuffer() : null;
    if (!bytes) return;
    buf = await ctx.decodeAudioData(bytes);
  }
  const [left, right] = await stereo44k(buf);
  const charts = await new Promise<ChartSet>((resolve, reject) => {
    const w = new Worker(new URL('../analysis/voz/worker.ts', import.meta.url), { type: 'module' });
    const sync = () => w.postMessage({ cmd: currentRoute().name === 'game' ? 'pause' : 'resume' });
    const off = onRouteChange(sync);
    sync();
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') setVoice(id, { stage: m.stage, p: m.p });
      else if (m.type === 'done') {
        off();
        w.terminate();
        resolve(m.charts as ChartSet);
      } else {
        off();
        w.terminate();
        reject(new Error(m.message));
      }
    };
    w.onerror = () => {
      off();
      w.terminate();
      reject(new Error('A separação da voz falhou neste aparelho.'));
    };
    const modelUrl = new URL('modelos/voz-mdx-kuielab.onnx', document.baseURI).href;
    w.postMessage({ id, left, right, modelUrl }, [left.buffer, right.buffer]);
  });
  // alguém corrigiu à mão enquanto separávamos: não troca
  const now = song();
  if (now?.local && Object.values(now.local.charts).some((c) => (c as { version?: string })?.version?.includes('+editado'))) return;
  if (now?.local) {
    now.local.charts = charts as never;
    forgetCharts(id);
  }
  const rec = userRecords.find((r) => r.id === id);
  if (rec) {
    rec.charts = charts;
    await storage.putSong(rec).catch(() => undefined);
  }
  await storage.set(`charts:${id}`, { version: GENERATOR_VERSION, charts }).catch(() => undefined);
  updateRemoteCharts(id, charts).catch(() => {
    // ainda não publicada (sem conexão): vai junto quando publicar
  });
  setState({ catalog: state.catalog.map((s) => (s.id === id && s.local ? { ...s, local: { ...s.local, charts: charts as never } } : s)) });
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

/**
 * Ajuste fino automático da latência (ligado em Ajustes): corrige a calibração do som desta saída de áudio
 * pelos toques da partida. Devolve a mudança aplicada (ms), ou 0.
 */
export async function autoCalibrateFromMatch(tapDeltasMs: number[]): Promise<number> {
  if (state.settings.autoCalibrate === false) return 0;
  // o ajuste é limitado (±60 ms no total): um jeito de tocar não pode empurrar a calibração sem fim
  const acc = state.settings.autoOffsetMs ?? 0;
  const d = Math.max(-60 - acc, Math.min(60 - acc, autoAdjust(tapDeltasMs)));
  if (!d) return 0;
  const offsetMs = Math.max(-300, Math.min(500, state.settings.offsetMs + d));
  // o desvio dos toques é do jogador (reação + toque), não do som: move o julgamento e a imagem juntos, para
  // as teclas continuarem chegando na linha exatamente quando o som toca
  const visualOffsetMs = Math.max(-300, Math.min(500, (state.settings.visualOffsetMs ?? 0) + d));
  const calibrations = { ...(state.settings.calibrations ?? {}) };
  if (audio.context) {
    const { key, label } = audioRouteKey();
    const r = audio.latencyReport();
    const prev = calibrations[key];
    calibrations[key] = {
      key, label, at: Date.now(), outputLatencyMs: r.outputMs, baseLatencyMs: r.baseMs,
      audioTapMs: offsetMs, audioSpreadMs: prev?.audioSpreadMs ?? null,
      visualTapMs: visualOffsetMs, visualSpreadMs: prev?.visualSpreadMs ?? null,
      samples: (prev?.samples ?? 0) + tapDeltasMs.length,
    };
  }
  await updateSettings({ offsetMs, visualOffsetMs, calibrations, autoOffsetMs: acc + d });
  return d;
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

// ------------------------------------------------------------------ andamento ao vivo (servidor e aparelho)

/** Os charts já são do motor atual (servidor ou aparelho, na versão do gerador deste app) ou corrigidos à mão? */
export function chartsUpToDate(charts: Record<string, { version?: string } | undefined> | undefined): boolean {
  const cur = GENERATOR_VERSION.split('.').slice(0, 2).join('.') + '.';
  const vs = Object.values(charts ?? {}).map((c) => c?.version ?? '');
  return vs.length > 0 && vs.every((v) => v.includes('+editado') || (v.includes('+motor') && v.startsWith(cur)));
}

export interface SongStatus {
  estado: 'pronta' | 'processando' | 'fila' | 'aguardando' | 'erro';
  /** 0..1 */
  p: number;
  texto: string;
  onde: 'servidor' | 'aparelho' | null;
}

const ATIVAS = new Set(['baixando', 'separando', 'analisando', 'gerando', 'gravando']);

/** Em que pé está a música: pronta para jogar com tudo atualizado, processando (quanto falta) ou esperando. */
export function songStatus(song: SongMeta, voice?: { stage: string; p: number }, now = Date.now()): SongStatus {
  if (voice) return { estado: 'processando', p: voice.p, texto: voice.stage.replace(/…$/, ''), onde: 'aparelho' };
  const pr = song.processamento;
  const idade = pr ? now - pr.atualizado : Infinity;
  const ok = !song.local || chartsUpToDate(song.local.charts as never);
  // o servidor grava o andamento a cada ~6 s: sem notícia há 3 min, a rodada parou
  if (pr && ATIVAS.has(pr.etapa) && idade < 180_000) {
    return { estado: 'processando', p: pr.p, texto: pr.texto + (pr.total && pr.total > 1 ? ` (${pr.posicao} de ${pr.total})` : ''), onde: 'servidor' };
  }
  if (ok) return { estado: 'pronta', p: 1, texto: 'Pronta para jogar com tudo atualizado', onde: null };
  if (pr && (pr.etapa === 'fila' || pr.etapa === 'preparando') && idade < 25 * 60_000) {
    return {
      estado: 'fila',
      p: pr.p,
      texto: pr.texto + (pr.total && pr.total > 1 ? ` (${pr.posicao} de ${pr.total})` : ''),
      onde: 'servidor',
    };
  }
  if (pr?.etapa === 'erro' && idade < 30 * 60_000) {
    return { estado: 'erro', p: 0, texto: 'O servidor falhou nesta música; ele tenta de novo em até 10 minutos', onde: 'servidor' };
  }
  return { estado: 'aguardando', p: 0, texto: 'Esperando o servidor (começa em até 10 minutos)', onde: 'servidor' };
}

let watching = false;

/**
 * Acompanha o processamento: enquanto alguma música não está pronta, lê o andamento no banco a cada 4 s
 * (consulta leve, só o andamento); quando o servidor termina uma música, busca os charts novos na hora.
 * Tudo pronto: confere a cada 30 s (para notar quando o servidor começa). Nunca durante a partida.
 */
function startProcessingWatch(): void {
  if (watching) return;
  watching = true;
  let last = 0;
  let busy = false;
  const tick = async () => {
    if (busy || document.hidden || currentRoute().name === 'game' || !state.online) return;
    const pendente = state.catalog.some((s) => songStatus(s, state.voice[s.id]).estado !== 'pronta');
    if (!pendente && Date.now() - last < 30_000) return;
    busy = true;
    last = Date.now();
    try {
      const prs = await listProcessing();
      let mudou = false;
      let buscar = false;
      for (const s of [...allSongs, ...state.catalog]) {
        if (!prs.has(s.id)) continue;
        const pr = prs.get(s.id);
        if (JSON.stringify(pr) !== JSON.stringify(s.processamento)) {
          s.processamento = pr;
          mudou = true;
        }
        // o servidor terminou: os charts novos já estão no banco
        if (pr?.etapa === 'pronta' && s.local && !chartsUpToDate(s.local.charts as never)) buscar = true;
      }
      if (buscar) await refreshCatalog();
      else if (mudou) setState({ catalog: state.catalog.map((s) => ({ ...s })) });
      else setState({ catalog: state.catalog }); // atualiza "há quanto tempo" (rodada parada)
    } catch {
      // sem conexão: tenta no próximo ciclo
    } finally {
      busy = false;
    }
  };
  window.setInterval(() => void tick(), 4000);
  void tick();
}
