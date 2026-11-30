// Sequência, multiplicador, pontuação bruta e normalização para a pontuação exibida.
import { holdTicks } from './chart';
import {
  DIFFICULTY_RULES,
  HOLD_FULL_BONUS,
  HOLD_TICK_POINTS,
  JUDGMENT_POINTS,
  MEDALS,
  STAGE_BONUS_FRACTION,
  STREAK_EFFECT,
  isStreakAnnouncement,
} from './rules';
import type { MedalId, MissPenalty, StreakMilestone } from './rules';
import type { Chart, Difficulty, Judgment } from './types';

/** Multiplicador para uma sequência. */
export function multiplierFor(streak: number, milestones: StreakMilestone[]): number {
  let m = 1;
  for (const ms of milestones) if (streak >= ms.streak) m = Math.max(m, ms.multiplier);
  return m;
}

export interface StreakChange {
  before: number;
  after: number;
  multiplierBefore: number;
  multiplierAfter: number;
  /** Marco atingido nesta mudança (se houver). */
  milestone?: StreakMilestone;
  /** Mostrar aviso "N EM SEQUÊNCIA". */
  announce: boolean;
}

export class StreakTracker {
  streak = 0;
  maxStreak = 0;

  constructor(
    readonly milestones: StreakMilestone[],
    readonly penalty: MissPenalty,
  ) {}

  get multiplier(): number {
    return multiplierFor(this.streak, this.milestones);
  }

  apply(j: Judgment): StreakChange {
    const before = this.streak;
    const multiplierBefore = this.multiplier;
    const effect = STREAK_EFFECT[j];
    if (effect === 'inc') this.streak += 1;
    else if (effect === 'reduce') this.streak = this.dropLevel(before);
    else if (effect === 'break') this.streak = this.penalty === 'reset' ? 0 : this.dropLevel(before);
    this.maxStreak = Math.max(this.maxStreak, this.streak);
    const after = this.streak;
    const milestone = after > before ? this.milestones.find((m) => m.streak === after) : undefined;
    return {
      before,
      after,
      multiplierBefore,
      multiplierAfter: this.multiplier,
      milestone,
      announce: after > before && isStreakAnnouncement(after, this.milestones),
    };
  }

  /** Volta ao marco anterior ao atual (ex.: 137 → 50 no Extremo). */
  private dropLevel(streak: number): number {
    const reached = this.milestones.filter((m) => m.streak <= streak && m.multiplier > 1);
    if (reached.length <= 1) return 0;
    // Dois marcos de multiplicador abaixo do atual: cai para o penúltimo.
    return reached[reached.length - 2].streak;
  }

  /** Progresso do arco (0..1) até o próximo marco; cheio depois do último. */
  progress(): number {
    const ms = this.milestones;
    const last = ms[ms.length - 1];
    if (this.streak >= last.streak) return 1;
    let prev = 0;
    for (const m of ms) {
      if (this.streak < m.streak) return (this.streak - prev) / (m.streak - prev);
      prev = m.streak;
    }
    return 1;
  }

  /** Intensidade visual atual (0..1). */
  intensity(): number {
    let v = 0;
    for (const m of this.milestones) if (this.streak >= m.streak) v = m.intensity;
    return v;
  }

  /** Tom do multiplicador atual, usado no arco e nos avisos. */
  tone(): 'white' | StreakMilestone['tone'] {
    let t: 'white' | StreakMilestone['tone'] = 'white';
    for (const m of this.milestones) if (this.streak >= m.streak && m.multiplier > 1) t = m.tone;
    return t;
  }
}

/** Unidades de pontuação de um chart: toque/swipe/fase = 1, hold = 2 (cabeça + fim). */
export function totalUnits(chart: Chart): number {
  let u = 0;
  for (const n of chart.notes) u += n.kind === 'hold' ? 2 : 1;
  return u;
}

interface SimEvent {
  t: number;
  order: number;
  kind: 'note' | 'tick' | 'stage';
}

export interface ScoreScale {
  /** Pontos brutos de uma partida perfeita (denominador da normalização). */
  rawMax: number;
  /** Bônus bruto de cada nota de fase acertada. */
  stageBonus: number;
}

/**
 * Escala de pontuação: simula a partida perfeita (tudo PERFEITO+, holds até o fim) na mesma ordem de
 * eventos da sessão e calcula o bônus de fase para que cada nota de fase valha STAGE_BONUS_FRACTION do
 * máximo. Perfeição = pontuação máxima exibida.
 */
export function computeScoreScale(chart: Chart, penalty: MissPenalty = 'reset'): ScoreScale {
  const rules = DIFFICULTY_RULES[chart.difficulty];
  const events: SimEvent[] = [];
  for (const n of chart.notes) {
    if (n.kind === 'hold') {
      events.push({ t: n.t, order: 0, kind: 'note' });
      for (const tt of holdTicks(n, chart.tempo)) events.push({ t: tt, order: 1, kind: 'tick' });
      events.push({ t: n.end, order: 2, kind: 'note' });
    } else {
      events.push({ t: n.t, order: 0, kind: n.kind === 'stage' ? 'stage' : 'note' });
    }
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order);
  const tracker = new StreakTracker(rules.milestones, penalty);
  let raw = 0;
  let stages = 0;
  for (const e of events) {
    if (e.kind === 'tick') {
      raw += HOLD_TICK_POINTS * tracker.multiplier;
      continue;
    }
    const ch = tracker.apply('perfectPlus');
    raw += JUDGMENT_POINTS.perfectPlus * ch.multiplierBefore;
    if (e.kind === 'note' && e.order === 2) raw += HOLD_FULL_BONUS * tracker.multiplier;
    if (e.kind === 'stage') stages++;
  }
  const f = STAGE_BONUS_FRACTION;
  const stageBonus = stages > 0 ? (f * raw) / (1 - f * stages) : 0;
  return { rawMax: raw + stages * stageBonus, stageBonus };
}

/** Pontuação bruta de uma partida perfeita. */
export function computeRawMax(chart: Chart, penalty: MissPenalty = 'reset'): number {
  return computeScoreScale(chart, penalty).rawMax;
}

/** Converte pontos brutos na pontuação exibida (inteira, limitada ao máximo da dificuldade). */
export function displayScore(raw: number, rawMax: number, difficulty: Difficulty): number {
  if (rawMax <= 0) return 0;
  const max = DIFFICULTY_RULES[difficulty].displayMax;
  return Math.min(max, Math.round((raw / rawMax) * max));
}

export interface Grade {
  /** 0..5 estrelas. */
  stars: number;
  medal: MedalId | null;
  /** Fração da pontuação máxima. */
  fraction: number;
  /** Próximo grau a conquistar: fração e pontuação exibida. */
  next: { label: string; fraction: number; score: number } | null;
}

/** Estrelas e medalha para uma pontuação. Concluir a música já garante ★1. [APK] */
export function gradeFor(score: number, difficulty: Difficulty, completed = true, fullCombo = false): Grade {
  const rules = DIFFICULTY_RULES[difficulty];
  const fraction = score / rules.displayMax;
  let stars = 0;
  rules.starFractions.forEach((f, i) => {
    if (i === 0 ? completed : fraction >= f) stars = i + 1;
  });
  // acertou todas as notas da música (sem nenhum erro): no mínimo ★3
  if (completed && fullCombo) stars = Math.max(stars, 3);
  let medal: MedalId | null = null;
  if (stars === 5) for (const m of MEDALS) if (fraction >= m.fraction) medal = m.id;
  let next: Grade['next'] = null;
  if (stars < 5) {
    const f = rules.starFractions[stars];
    next = { label: `${stars + 1}★`, fraction: f, score: Math.ceil(f * rules.displayMax) };
  } else {
    const m = MEDALS.find((x) => fraction < x.fraction);
    if (m) next = { label: m.label, fraction: m.fraction, score: Math.ceil(m.fraction * rules.displayMax) };
  }
  return { stars, medal, fraction, next };
}
