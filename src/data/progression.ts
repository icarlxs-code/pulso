// Regras de progressão (puras e testáveis): recordes, estrelas, XP/nível, desbloqueios e conquistas.
// Todos os números vêm do motor; nada aqui inventa pontuação.
import { DIFFICULTY_RULES, MEDALS, type MedalId } from '../game/engine/rules';
import { gradeFor } from '../game/engine/scoring';
import type { AttemptStats, Difficulty } from '../game/engine/types';
import { DIFFICULTIES } from '../game/engine/types';
import type { SongMeta } from './catalog';
import { APP_VERSION, type Attempt, type Profile, type Progress, type Settings, type SongRecord } from './model';

// ---------------------------------------------------------------------------- nível

/** XP necessário para ir do nível n ao n+1. */
export function xpToNext(level: number): number {
  return 120 + (level - 1) * 80;
}

export function levelFromXp(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  let rest = xp;
  while (rest >= xpToNext(level)) {
    rest -= xpToNext(level);
    level++;
  }
  return { level, into: rest, need: xpToNext(level) };
}

// ---------------------------------------------------------------------------- estrelas

export function totalStars(progress: Progress): number {
  let s = 0;
  for (const rec of Object.values(progress.records)) for (const r of Object.values(rec)) s += r?.bestStars ?? 0;
  return s;
}

export function medalCounts(progress: Progress): Record<MedalId, number> {
  const out = { ouro: 0, platina: 0, diamante: 0 } as Record<MedalId, number>;
  for (const rec of Object.values(progress.records)) {
    for (const r of Object.values(rec)) {
      if (!r?.bestMedal) continue;
      // medalha maior conta também nas menores (como "pelo menos ouro")
      const idx = MEDALS.findIndex((m) => m.id === r.bestMedal);
      for (let i = 0; i <= idx; i++) out[MEDALS[i].id] += 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------- desbloqueios

export interface LockState {
  locked: boolean;
  reason?: string;
}

export function songLock(song: SongMeta, progress: Progress, settings: Settings): LockState {
  if (settings.unlockAll || song.unlockStars <= 0) return { locked: false };
  const stars = totalStars(progress);
  return stars >= song.unlockStars
    ? { locked: false }
    : { locked: true, reason: `Junte ${song.unlockStars} ★ (você tem ${stars})` };
}

/** Difícil exige 3★ no Normal; Extremo exige 3★ no Difícil da mesma música. */
export function difficultyLock(song: SongMeta, d: Difficulty, progress: Progress, settings: Settings): LockState {
  const s = songLock(song, progress, settings);
  if (s.locked) return s;
  // músicas importadas pelo jogador: todas as dificuldades liberadas
  if (settings.unlockAll || d === 'normal' || song.genre === 'Importada') return { locked: false };
  const prev: Difficulty = d === 'hard' ? 'normal' : 'hard';
  const stars = progress.records[song.id]?.[prev]?.bestStars ?? 0;
  return stars >= 3
    ? { locked: false }
    : { locked: true, reason: `Faça 3★ no ${DIFFICULTY_RULES[prev].label}` };
}

// ---------------------------------------------------------------------------- conquistas

export interface Achievement {
  id: string;
  title: string;
  description: string;
}

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'primeira', title: 'Primeiro pulso', description: 'Conclua uma música' },
  { id: 'tutorial', title: 'Aprendiz', description: 'Conclua a faixa de aprendizado' },
  { id: 'seq100', title: 'Sem tremer', description: 'Faça 100 acertos em sequência' },
  { id: 'seq300', title: 'Mão de ferro', description: 'Faça 300 acertos em sequência' },
  { id: 'cinco', title: 'Cinco estrelas', description: 'Tire 5★ em qualquer música' },
  { id: 'ouro', title: 'Selo de ouro', description: 'Alcance 97% da pontuação máxima' },
  { id: 'diamante', title: 'Diamante', description: 'Alcance 99% da pontuação máxima' },
  { id: 'semerro', title: 'Nenhum erro', description: 'Termine uma música sem errar nenhuma nota' },
  { id: 'extremo', title: 'Extremo', description: 'Conclua uma música no Extremo' },
  { id: 'colecao', title: 'Colecionador', description: 'Toque todas as músicas do catálogo' },
  { id: 'estrelas25', title: 'Constelação', description: 'Junte 25 estrelas' },
];

// ---------------------------------------------------------------------------- resultado

export interface ResultSummary {
  score: number;
  stars: number;
  medal: MedalId | null;
  previousBest: number;
  newBest: boolean;
  xpGained: number;
  levelBefore: number;
  levelAfter: number;
  starsGained: number;
  unlockedSongs: string[];
  unlockedDifficulties: { songId: string; difficulty: Difficulty }[];
  newAchievements: Achievement[];
  nextGrade: { label: string; score: number } | null;
  fullCombo: boolean;
}

export interface ApplyInput {
  song: SongMeta;
  difficulty: Difficulty;
  stats: AttemptStats;
  chartVersion: string;
  playedSeconds: number;
  autoplay: boolean;
  catalog: SongMeta[];
  now?: number;
}

/** Aplica o resultado de uma partida concluída. Retorna o novo estado e o resumo para a tela. */
export function applyResult(
  profile: Profile,
  progress: Progress,
  settings: Settings,
  input: ApplyInput,
): { profile: Profile; progress: Progress; attempt: Attempt; summary: ResultSummary } {
  const { song, difficulty, stats } = input;
  const now = input.now ?? Date.now();
  const grade = gradeFor(stats.score, difficulty, stats.completed, stats.completed && stats.counts.miss === 0);
  const prog: Progress = structuredClone(progress);
  const prof: Profile = { ...profile };
  const prevRec = prog.records[song.id]?.[difficulty];
  const prevBest = prevRec?.bestScore ?? 0;
  const starsBefore = totalStars(progress);
  const unlockedSongsBefore = new Set(input.catalog.filter((s) => !songLock(s, progress, settings).locked).map((s) => s.id));
  const unlockedDiffBefore = new Set(
    input.catalog.flatMap((s) => DIFFICULTIES.filter((d) => !difficultyLock(s, d, progress, settings).locked).map((d) => `${s.id}/${d}`)),
  );
  const fullCombo = stats.completed && stats.counts.miss === 0;
  const rec: SongRecord = prevRec
    ? { ...prevRec }
    : { bestScore: 0, bestStars: 0, bestMedal: null, bestAccuracy: 0, maxStreak: 0, plays: 0, clears: 0, fullCombo: false, lastPlayedAt: 0 };
  rec.plays += 1;
  rec.lastPlayedAt = now;
  if (stats.completed) rec.clears += 1;
  rec.maxStreak = Math.max(rec.maxStreak, stats.maxStreak);
  rec.fullCombo = rec.fullCombo || fullCombo;
  rec.bestAccuracy = Math.max(rec.bestAccuracy, stats.accuracy);
  const newBest = stats.score > prevBest;
  if (newBest) rec.bestScore = stats.score;
  rec.bestStars = Math.max(rec.bestStars, grade.stars);
  if (grade.medal) {
    const cur = MEDALS.findIndex((m) => m.id === rec.bestMedal);
    const got = MEDALS.findIndex((m) => m.id === grade.medal);
    if (got > cur) rec.bestMedal = grade.medal;
  }
  prog.records[song.id] = { ...(prog.records[song.id] ?? {}), [difficulty]: rec };
  if (!prog.seenSongs.includes(song.id)) prog.seenSongs.push(song.id);
  const starsAfter = totalStars(prog);
  const starsGained = starsAfter - starsBefore;

  // XP: participação + estrelas novas + bônus por dificuldade e precisão
  const diffMult = { normal: 1, hard: 1.4, extreme: 1.9 }[difficulty];
  const xpGained = stats.completed
    ? Math.round((25 + stats.accuracy * 45) * diffMult + starsGained * 40 + (prevRec ? 0 : 30))
    : 0;
  const levelBefore = levelFromXp(prof.xp).level;
  prof.xp += xpGained;
  const levelAfter = levelFromXp(prof.xp).level;
  if (song.tutorial && stats.completed) prof.tutorialDone = true;

  // conquistas
  const earned: Achievement[] = [];
  const give = (id: string) => {
    if (prog.achievements[id]) return;
    prog.achievements[id] = now;
    const a = ACHIEVEMENTS.find((x) => x.id === id);
    if (a) earned.push(a);
  };
  if (stats.completed) give('primeira');
  if (song.tutorial && stats.completed) give('tutorial');
  if (stats.maxStreak >= 100) give('seq100');
  if (stats.maxStreak >= 300) give('seq300');
  if (grade.stars >= 5) give('cinco');
  if (grade.fraction >= 0.97) give('ouro');
  if (grade.fraction >= 0.99) give('diamante');
  if (fullCombo) give('semerro');
  if (difficulty === 'extreme' && stats.completed) give('extremo');
  if (input.catalog.every((s) => prog.seenSongs.includes(s.id))) give('colecao');
  if (starsAfter >= 25) give('estrelas25');

  const unlockedSongs = input.catalog
    .filter((s) => !songLock(s, prog, settings).locked && !unlockedSongsBefore.has(s.id))
    .map((s) => s.id);
  const unlockedDifficulties = input.catalog.flatMap((s) =>
    DIFFICULTIES.filter((d) => !difficultyLock(s, d, prog, settings).locked && !unlockedDiffBefore.has(`${s.id}/${d}`))
      .filter((d) => !unlockedSongs.includes(s.id) || d !== 'normal')
      .map((d) => ({ songId: s.id, difficulty: d })),
  );

  const attempt: Attempt = {
    songId: song.id,
    difficulty,
    score: stats.score,
    stars: grade.stars,
    medal: grade.medal,
    accuracy: stats.accuracy,
    counts: stats.counts,
    maxStreak: stats.maxStreak,
    completed: stats.completed,
    abandoned: false,
    playedSeconds: input.playedSeconds,
    meanOffsetMs: stats.meanOffsetMs,
    at: now,
    chartVersion: input.chartVersion,
    appVersion: APP_VERSION,
    autoplay: input.autoplay,
  };
  return {
    profile: prof,
    progress: prog,
    attempt,
    summary: {
      score: stats.score,
      stars: grade.stars,
      medal: grade.medal,
      previousBest: prevBest,
      newBest,
      xpGained,
      levelBefore,
      levelAfter,
      starsGained,
      unlockedSongs,
      unlockedDifficulties,
      newAchievements: earned,
      nextGrade: grade.next ? { label: grade.next.label, score: grade.next.score } : null,
      fullCombo,
    },
  };
}

/** Tentativa abandonada (saiu no meio): entra no histórico, não mexe em recordes. */
export function abandonedAttempt(
  song: SongMeta,
  difficulty: Difficulty,
  stats: AttemptStats,
  chartVersion: string,
  playedSeconds: number,
  autoplay: boolean,
): Attempt {
  return {
    songId: song.id,
    difficulty,
    score: stats.score,
    stars: 0,
    medal: null,
    accuracy: stats.accuracy,
    counts: stats.counts,
    maxStreak: stats.maxStreak,
    completed: false,
    abandoned: true,
    playedSeconds,
    meanOffsetMs: stats.meanOffsetMs,
    at: Date.now(),
    chartVersion,
    appVersion: APP_VERSION,
    autoplay,
  };
}

/** Médias por dificuldade (perfil). */
export function averages(attempts: Attempt[]): Record<Difficulty, number | null> {
  const out = { normal: null, hard: null, extreme: null } as Record<Difficulty, number | null>;
  for (const d of DIFFICULTIES) {
    const xs = attempts.filter((a) => a.difficulty === d && a.completed && !a.autoplay).map((a) => a.score);
    out[d] = xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null;
  }
  return out;
}
