// Modelo de dados persistidos. Versão de esquema + migrações para evoluir sem perder progresso.
import type { MedalId } from '../game/engine/rules';
import type { Difficulty, Judgment } from '../game/engine/types';

export const SCHEMA_VERSION = 1;
export const APP_VERSION = '0.1.0';

export interface Settings {
  musicVolume: number;
  sfxVolume: number;
  uiVolume: number;
  /** Calibração de latência (ms). Positivo = o jogador toca depois do som. */
  offsetMs: number;
  /** Compensação da imagem (ms): atraso da tela + toque medido no teste visual. */
  visualOffsetMs: number;
  /** Medições de calibração por saída de áudio (alto-falante, fone com fio, Bluetooth…). */
  calibrations: Record<string, CalibrationRecord>;
  speed: number;
  haptics: boolean;
  reduceMotion: boolean;
  reduceFlash: boolean;
  showDeltas: boolean;
  /** Pós-processamento WebGL (bloom, clarões). */
  lightFx: boolean;
  /** Modo demonstração: libera todas as músicas e dificuldades. */
  unlockAll: boolean;
  /** Ajuste fino automático da latência do som pelos toques de cada partida. */
  autoCalibrate?: boolean;
  /** Quanto o ajuste automático já moveu (ms), somado ao som e à imagem; limitado a ±60 ms. */
  autoOffsetMs?: number;
  /** Versão da correção de sincronia aplicada neste aparelho. */
  syncFix?: number;
}

export const DEFAULT_SETTINGS: Settings = {
  musicVolume: 0.9,
  sfxVolume: 0.7,
  uiVolume: 0.6,
  offsetMs: 0,
  visualOffsetMs: 0,
  calibrations: {},
  speed: 1,
  haptics: true,
  reduceMotion: false,
  reduceFlash: false,
  showDeltas: false,
  lightFx: true,
  unlockAll: false,
  autoCalibrate: true,
};

/**
 * Uma calibração registrada, com cada parte separada (nada de compensação arbitrária).
 * - outputLatencyMs/baseLatencyMs: o que o navegador informa do aparelho (já descontado pelo relógio
 *   getOutputTimestamp; guardado para diagnóstico).
 * - audioTapMs: mediana de (toque − som que saiu) no teste do metrônomo = latência de toque + resíduo de
 *   saída que o aparelho não informou (típico em Bluetooth).
 * - visualTapMs: mediana de (toque − quadro em que o flash foi desenhado) = latência de tela + toque.
 * - spreadMs: dispersão (desvio absoluto mediano) dos toques; alta = medição pouco confiável.
 */
export interface CalibrationRecord {
  key: string;
  label: string;
  at: number;
  outputLatencyMs: number;
  baseLatencyMs: number;
  audioTapMs: number | null;
  audioSpreadMs: number | null;
  visualTapMs: number | null;
  visualSpreadMs: number | null;
  samples: number;
}

export interface Profile {
  id: string;
  name: string;
  createdAt: number;
  xp: number;
  onboarded: boolean;
  tutorialDone: boolean;
  calibrated: boolean;
}

export interface SongRecord {
  bestScore: number;
  bestStars: number;
  bestMedal: MedalId | null;
  bestAccuracy: number;
  maxStreak: number;
  plays: number;
  clears: number;
  fullCombo: boolean;
  lastPlayedAt: number;
}

export interface Progress {
  records: Record<string, Partial<Record<Difficulty, SongRecord>>>;
  achievements: Record<string, number>;
  seenSongs: string[];
}

export interface Attempt {
  id?: number;
  songId: string;
  difficulty: Difficulty;
  score: number;
  stars: number;
  medal: MedalId | null;
  accuracy: number;
  counts: Record<Judgment, number>;
  maxStreak: number;
  completed: boolean;
  abandoned: boolean;
  playedSeconds: number;
  meanOffsetMs: number;
  at: number;
  chartVersion: string;
  appVersion: string;
  autoplay: boolean;
}

export function newProfile(): Profile {
  return {
    id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `p-${Date.now()}`,
    name: 'Jogador',
    createdAt: Date.now(),
    xp: 0,
    onboarded: false,
    tutorialDone: false,
    calibrated: false,
  };
}

export function emptyProgress(): Progress {
  return { records: {}, achievements: {}, seenSongs: [] };
}

/** Migrações de esquema: cada função leva da versão n para n+1. */
export const MIGRATIONS: Record<number, (data: Record<string, unknown>) => Record<string, unknown>> = {
  // 1 -> 2 (exemplo para o futuro): renomear campos, recalcular recordes etc.
};

export function migrate(data: Record<string, unknown>, from: number): Record<string, unknown> {
  let d = data;
  for (let v = from; v < SCHEMA_VERSION; v++) {
    const m = MIGRATIONS[v];
    if (m) d = m(d);
  }
  return d;
}
