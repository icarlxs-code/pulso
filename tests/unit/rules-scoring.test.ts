import { describe, expect, it } from 'vitest';
import { DIFFICULTY_RULES, classify, computeWindows } from '../../src/game/engine/rules';
import { StreakTracker, computeRawMax, computeScoreScale, displayScore, gradeFor, multiplierFor } from '../../src/game/engine/scoring';
import { angleDiff, angleOf, FlickRecognizer, matchesDir, nearestDir } from '../../src/game/engine/gesture';
import { makeChart } from './helpers';

describe('janelas de julgamento', () => {
  it('são proporcionais à área-alvo e respeitam os limites', () => {
    const w = computeWindows(125, 'extreme').tap;
    // 2 batidas a 125 BPM = 0,96 s; área-alvo = 0,21 × 0,96 = 0,2016 s.
    expect(w.perfectPlus).toBeCloseTo(40.3, 0);
    expect(w.perfect).toBeCloseTo(60.5, 0);
    expect(w.great).toBeCloseTo(201.6, 0);
    const lento = computeWindows(60, 'normal').tap;
    expect(lento.perfectPlus).toBe(60);
    expect(lento.great).toBe(250);
  });

  it('classifica desvios adiantados e atrasados igualmente', () => {
    const w = computeWindows(120, 'hard').tap;
    expect(classify(0, w)).toBe('perfectPlus');
    expect(classify(-w.perfectPlus, w)).toBe('perfectPlus');
    expect(classify(w.perfectPlus + 1, w)).toBe('perfect');
    expect(classify(-(w.perfect + 1), w)).toBe('great');
    expect(classify(w.great + 1, w)).toBe('good');
    expect(classify(w.good + 1, w)).toBeNull();
  });

  it('swipes têm janelas mais tolerantes', () => {
    const { tap, flick } = computeWindows(120, 'hard');
    expect(flick.perfectPlus).toBeGreaterThan(tap.perfectPlus);
    expect(flick.good).toBeGreaterThanOrEqual(tap.good);
  });
});

describe('sequência e multiplicador', () => {
  const ext = DIFFICULTY_RULES.extreme.milestones;

  it('segue os marcos 10/25/50/100 do Extremo', () => {
    expect(multiplierFor(9, ext)).toBe(1);
    expect(multiplierFor(10, ext)).toBe(2);
    expect(multiplierFor(25, ext)).toBe(3);
    expect(multiplierFor(50, ext)).toBe(4);
    expect(multiplierFor(100, ext)).toBe(5);
    expect(multiplierFor(500, ext)).toBe(5);
  });

  it('limita o multiplicador por dificuldade (×3, ×4, ×5)', () => {
    expect(multiplierFor(1000, DIFFICULTY_RULES.normal.milestones)).toBe(3);
    expect(multiplierFor(1000, DIFFICULTY_RULES.hard.milestones)).toBe(4);
  });

  it('o 10º acerto ainda vale ×1 e o 11º vale ×2', () => {
    const tr = new StreakTracker(ext, 'reset');
    for (let i = 0; i < 9; i++) tr.apply('perfectPlus');
    const tenth = tr.apply('perfectPlus');
    expect(tenth.multiplierBefore).toBe(1);
    expect(tenth.multiplierAfter).toBe(2);
    expect(tenth.announce).toBe(true);
    expect(tr.apply('perfect').multiplierBefore).toBe(2);
  });

  it('ÓTIMO reduz um nível da sequência (esfria) e BOM mantém', () => {
    const tr = new StreakTracker(ext, 'reset');
    for (let i = 0; i < 60; i++) tr.apply('perfectPlus');
    tr.apply('good');
    expect(tr.streak).toBe(60);
    tr.apply('great');
    expect(tr.streak).toBeLessThan(60);
    expect(tr.intensity()).toBeLessThan(0.5);
  });

  it('erro zera (reset) ou volta um marco (dropLevel)', () => {
    const a = new StreakTracker(ext, 'reset');
    const b = new StreakTracker(ext, 'dropLevel');
    for (let i = 0; i < 137; i++) {
      a.apply('perfectPlus');
      b.apply('perfectPlus');
    }
    a.apply('miss');
    b.apply('miss');
    expect(a.streak).toBe(0);
    expect(b.streak).toBe(50);
    expect(b.multiplier).toBe(4);
    expect(a.maxStreak).toBe(137);
  });

  it('o arco mostra o progresso até o próximo marco e fica cheio no último', () => {
    const tr = new StreakTracker(ext, 'reset');
    for (let i = 0; i < 30; i++) tr.apply('perfectPlus');
    expect(tr.progress()).toBeCloseTo((30 - 25) / 25);
    for (let i = 0; i < 300; i++) tr.apply('perfectPlus');
    expect(tr.progress()).toBe(1);
    expect(tr.intensity()).toBe(1);
  });
});

describe('pontuação', () => {
  it('normaliza a partida perfeita para o máximo da dificuldade', () => {
    const c = makeChart(
      Array.from({ length: 40 }, (_, i) => ({ b: i, l: (i % 3) as 0 | 1 | 2, k: 'tap' as const })),
      'extreme',
    );
    const rawMax = computeRawMax(c);
    expect(displayScore(rawMax, rawMax, 'extreme')).toBe(100_000);
    expect(displayScore(rawMax / 2, rawMax, 'extreme')).toBe(50_000);
    expect(displayScore(rawMax * 2, rawMax, 'extreme')).toBe(100_000);
  });

  it('usa 250/200/100 pontos brutos com multiplicador', () => {
    const c = makeChart([{ b: 0, l: 0, k: 'tap' }], 'hard');
    expect(computeRawMax(c)).toBe(250);
    // cada nota de fase vale ~1,2% do máximo (medido no video_01)
    const notes = Array.from({ length: 200 }, (_, i) => ({ b: i, l: (i % 3) as 0 | 1 | 2, k: 'tap' as const }));
    const s = makeChart([...notes, ...[40, 80, 120, 160, 201].map((b) => ({ b: b + 0.5, l: 1 as const, k: 'stage' as const }))], 'extreme');
    const sc = computeScoreScale(s);
    expect(displayScore(sc.stageBonus, sc.rawMax, 'extreme')).toBe(1200);
  });

  it('dá estrelas e medalhas pelas frações da pontuação máxima', () => {
    expect(gradeFor(0, 'extreme').stars).toBe(1);
    expect(gradeFor(0, 'extreme', false).stars).toBe(0);
    expect(gradeFor(20_000, 'extreme').stars).toBe(2);
    expect(gradeFor(49_999, 'extreme').stars).toBe(2);
    expect(gradeFor(17_500, 'normal').stars).toBe(3); // 35% no Normal
    expect(gradeFor(95_000, 'extreme').stars).toBe(5);
    expect(gradeFor(98_217, 'extreme').medal).toBe('platina'); // video_01
    expect(gradeFor(98_217, 'extreme').next?.score).toBe(99_000);
    expect(gradeFor(100_000, 'extreme').medal).toBe('diamante');
  });
});

describe('gesto de swipe', () => {
  it('calcula ângulos em coordenadas de tela', () => {
    expect(angleOf(10, 0)).toBe(0);
    expect(angleOf(0, -10)).toBe(90);
    expect(angleOf(-10, 0)).toBe(180);
    expect(angleOf(0, 10)).toBe(270);
    expect(angleDiff(350, 10)).toBe(20);
  });

  it('aplica a tolerância de 60° (retas) e 45° (diagonais)', () => {
    expect(matchesDir(140, 'up')).toBe(true);
    expect(matchesDir(155, 'up')).toBe(false);
    expect(matchesDir(90, 'upRight')).toBe(true);
    expect(matchesDir(95, 'upRight')).toBe(false);
    expect(nearestDir(200)).toBe('left');
  });

  it('reconhece um swipe e marca o início do movimento', () => {
    const r = new FlickRecognizer({ minDistance: 30 });
    r.down(1, 100, 100, 0);
    expect(r.move(1, 100, 95, 10)).toBeNull();
    expect(r.move(1, 100, 90, 20)).toBeNull();
    const f = r.move(1, 100, 60, 40);
    expect(f).not.toBeNull();
    expect(nearestDir(f!.angle)).toBe('up');
    expect(f!.t).toBe(20);
  });

  it('polegar parado reancora antes do swipe', () => {
    const r = new FlickRecognizer({ minDistance: 30, restMs: 100 });
    r.down(1, 0, 0, 0);
    r.move(1, 0, 20, 10); // desliza um pouco (não chega ao limite)
    r.move(1, 0, 20, 200); // fica parado
    const f = r.move(1, 35, 20, 230);
    expect(f && nearestDir(f.angle)).toBe('right');
  });
});

import { hexA, mixHex } from '../../src/game/render/sprites';
describe('cores', () => {
  it('transparência funciona em cor misturada (antes virava preto)', () => {
    expect(hexA(mixHex('#ff0000', '#0000ff', 0.5), 0.5)).toBe('rgba(128,0,128,0.5)');
    expect(hexA('#38bdf8', 1)).toBe('rgba(56,189,248,1)');
  });
});
