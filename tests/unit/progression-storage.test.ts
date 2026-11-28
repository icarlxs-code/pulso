import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { parseChart, validateChart, type RawChart } from '../../src/game/engine/chart';
import type { SongMeta } from '../../src/data/catalog';
import { DEFAULT_SETTINGS, emptyProgress, newProfile, type Attempt } from '../../src/data/model';
import {
  abandonedAttempt,
  applyResult,
  averages,
  difficultyLock,
  levelFromXp,
  songLock,
  totalStars,
} from '../../src/data/progression';
import { MemoryStorage, openStorage } from '../../src/data/storage/storage';
import { GameSession } from '../../src/game/engine/session';
import { buildAutoplay, feedAutoplay } from '../../src/game/engine/autoplay';
import type { AttemptStats } from '../../src/game/engine/types';

const SONGS_DIR = join(__dirname, '..', '..', 'public', 'songs');
const catalog: SongMeta[] = JSON.parse(readFileSync(join(SONGS_DIR, 'catalog.json'), 'utf-8')).songs;

function stats(score: number, extra: Partial<AttemptStats> = {}): AttemptStats {
  return {
    score,
    counts: { perfectPlus: 10, perfect: 0, great: 0, good: 0, miss: 0 },
    maxStreak: 10,
    judgedUnits: 10,
    totalUnits: 10,
    accuracy: 1,
    meanOffsetMs: 0,
    early: 0,
    late: 0,
    stagesReached: 5,
    completed: true,
    ...extra,
  };
}

describe('charts publicados (pipeline de conteúdo)', () => {
  for (const song of catalog) {
    for (const d of ['normal', 'hard', 'extreme'] as const) {
      it(`${song.id}/${d}: válido, dentro da música e jogável do início ao fim`, () => {
        const raw = JSON.parse(readFileSync(join(SONGS_DIR, song.id, `${d}.json`), 'utf-8')) as RawChart;
        const chart = parseChart(raw);
        const errors = validateChart(chart).filter((i) => i.level === 'error');
        expect(errors).toEqual([]);
        expect(chart.notes.length).toBe(song.charts[d].notes);
        expect(chart.notes.filter((n) => n.kind === 'stage').length).toBe(5);
        expect(chart.notes[0].t).toBeGreaterThanOrEqual(1.5);
        const s = new GameSession(chart);
        feedAutoplay(s, buildAutoplay(chart), 0, chart.duration);
        expect(s.stats().completed).toBe(true);
        expect(s.score).toBe(s.rules.displayMax);
      });
    }
  }
});

describe('progressão', () => {
  const song = catalog.find((s) => s.id === 'neon-carioca')!;

  it('salva recorde, estrelas e XP; segundo resultado pior não derruba o recorde', () => {
    const p0 = newProfile();
    const r1 = applyResult(p0, emptyProgress(), DEFAULT_SETTINGS, {
      song, difficulty: 'normal', stats: stats(40_000), chartVersion: '1', playedSeconds: 100, autoplay: false, catalog, now: 1,
    });
    expect(r1.summary.newBest).toBe(true);
    expect(r1.summary.stars).toBe(4); // 80% no Normal: 4★ (70%)
    expect(r1.progress.records[song.id]!.normal!.bestScore).toBe(40_000);
    expect(r1.summary.xpGained).toBeGreaterThan(0);
    const r2 = applyResult(r1.profile, r1.progress, DEFAULT_SETTINGS, {
      song, difficulty: 'normal', stats: stats(30_000), chartVersion: '1', playedSeconds: 100, autoplay: false, catalog, now: 2,
    });
    expect(r2.summary.newBest).toBe(false);
    expect(r2.summary.previousBest).toBe(40_000);
    expect(r2.progress.records[song.id]!.normal!.bestScore).toBe(40_000);
    expect(r2.progress.records[song.id]!.normal!.plays).toBe(2);
    expect(totalStars(r2.progress)).toBe(4);
  });

  it('desbloqueia Difícil com 3★ no Normal e músicas por estrelas totais', () => {
    const mare = catalog.find((s) => s.id === 'mare-alta')!;
    expect(songLock(mare, emptyProgress(), DEFAULT_SETTINGS).locked).toBe(true);
    expect(difficultyLock(song, 'hard', emptyProgress(), DEFAULT_SETTINGS).locked).toBe(true);
    const r = applyResult(newProfile(), emptyProgress(), DEFAULT_SETTINGS, {
      song, difficulty: 'normal', stats: stats(48_000), chartVersion: '1', playedSeconds: 1, autoplay: false, catalog,
    });
    expect(difficultyLock(song, 'hard', r.progress, DEFAULT_SETTINGS).locked).toBe(false);
    expect(difficultyLock(song, 'extreme', r.progress, DEFAULT_SETTINGS).locked).toBe(true);
    expect(r.summary.unlockedDifficulties).toContainEqual({ songId: song.id, difficulty: 'hard' });
    expect(songLock(mare, r.progress, DEFAULT_SETTINGS).locked).toBe(false); // 5★ >= 3
    expect(r.summary.unlockedSongs).toContain('mare-alta');
    expect(songLock(mare, emptyProgress(), { ...DEFAULT_SETTINGS, unlockAll: true }).locked).toBe(false);
  });

  it('dá conquistas uma única vez', () => {
    const r1 = applyResult(newProfile(), emptyProgress(), DEFAULT_SETTINGS, {
      song, difficulty: 'extreme', stats: stats(100_000, { maxStreak: 320 }), chartVersion: '1', playedSeconds: 1, autoplay: false, catalog,
    });
    const ids = r1.summary.newAchievements.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining(['primeira', 'seq100', 'seq300', 'cinco', 'ouro', 'diamante', 'semerro', 'extremo']));
    const r2 = applyResult(r1.profile, r1.progress, DEFAULT_SETTINGS, {
      song, difficulty: 'extreme', stats: stats(100_000, { maxStreak: 320 }), chartVersion: '1', playedSeconds: 1, autoplay: false, catalog,
    });
    expect(r2.summary.newAchievements).toEqual([]);
  });

  it('calcula nível pelo XP acumulado', () => {
    expect(levelFromXp(0)).toEqual({ level: 1, into: 0, need: 120 });
    expect(levelFromXp(120).level).toBe(2);
    expect(levelFromXp(120 + 200).level).toBe(3);
  });

  it('tentativa abandonada não conta nas médias', () => {
    const a = abandonedAttempt(song, 'hard', stats(10_000, { completed: false }), '1', 30, false);
    expect(a.abandoned).toBe(true);
    const done: Attempt = { ...a, abandoned: false, completed: true, score: 60_000 };
    expect(averages([a, done]).hard).toBe(60_000);
  });
});

describe('armazenamento', () => {
  it('memória: chave-valor e histórico em ordem do mais recente', async () => {
    const s = new MemoryStorage();
    await s.set('x', { a: 1 });
    expect(await s.get('x')).toEqual({ a: 1 });
    const base = abandonedAttempt(catalog[0], 'normal', stats(1), '1', 1, false);
    await s.addAttempt({ ...base, score: 1 });
    await s.addAttempt({ ...base, score: 2 });
    expect((await s.listAttempts(10)).map((a) => a.score)).toEqual([2, 1]);
    await s.clear();
    expect(await s.countAttempts()).toBe(0);
  });

  it('IndexedDB: persiste entre aberturas do banco', async () => {
    const factory = new IDBFactory();
    const s1 = await openStorage(factory);
    expect(s1.kind).toBe('indexeddb');
    await s1.set('profile', { name: 'Ana' });
    await s1.addAttempt({ ...abandonedAttempt(catalog[0], 'normal', stats(5), '1', 1, false), score: 5 });
    const s2 = await openStorage(factory);
    expect(await s2.get('profile')).toEqual({ name: 'Ana' });
    expect(await s2.countAttempts()).toBe(1);
  });

  it('sem IndexedDB cai para memória (falha de armazenamento tratada)', async () => {
    const s = await openStorage(null);
    expect(s.kind).toBe('memory');
  });
});
