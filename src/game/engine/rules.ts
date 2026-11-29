// Regras configuráveis do jogo. Valores marcados [APK] vêm da análise estática do app de referência
// (docs/reference-analysis/apk-analysis.md); os demais são decisões do Pulso (docs/gameplay-spec.md).
import type { Difficulty, Judgment } from './types';

export interface StreakMilestone {
  /** Sequência necessária. */
  streak: number;
  /** Multiplicador a partir deste marco. */
  multiplier: number;
  /** Intensidade visual (0..1) que o cenário assume a partir deste marco. [APK] */
  intensity: number;
  /** Cor de destaque do marco (tokens do Pulso, não as cores do original). */
  tone: 'green' | 'yellow' | 'purple';
  /** Último marco: a barra fica cheia. */
  full?: boolean;
}

export interface DifficultyRules {
  label: string;
  /** Pontuação máxima exibida. [D] proporção 1 : 1,5 : 2 [APK], escala de 100 mil no Extremo [vídeos]. */
  displayMax: number;
  /** Batidas visíveis na pista (velocidade relativa ao BPM). [APK: padrão 2,0] */
  visibleBeats: number;
  milestones: StreakMilestone[];
  /** Frações da pontuação máxima para ★1..★5. [APK] */
  starFractions: [number, number, number, number, number];
}

/**
 * Frações da pontuação máxima para ★1..★5 (iguais nas três dificuldades). [D] Acertar todas as notas com
 * ÓTIMO (64%) dá ★3; PERFEITO (86%) dá ★4; quase tudo PERFEITO+ dá ★5. Concluir a música garante ★1.
 */
const STARS: [number, number, number, number, number] = [0, 0.4, 0.6, 0.8, 0.93];

const GREEN = 'green' as const;
const YELLOW = 'yellow' as const;
const PURPLE = 'purple' as const;

export const DIFFICULTY_RULES: Record<Difficulty, DifficultyRules> = {
  normal: {
    label: 'Normal',
    displayMax: 50_000,
    visibleBeats: 2.8,
    milestones: [
      { streak: 5, multiplier: 1, intensity: 0.1, tone: GREEN },
      { streak: 10, multiplier: 2, intensity: 0.2, tone: GREEN },
      { streak: 25, multiplier: 3, intensity: 0.5, tone: YELLOW },
      { streak: 50, multiplier: 3, intensity: 1, tone: PURPLE, full: true },
    ],
    starFractions: STARS,
  },
  hard: {
    label: 'Difícil',
    displayMax: 75_000,
    visibleBeats: 2.4,
    milestones: [
      { streak: 10, multiplier: 2, intensity: 0.1, tone: GREEN },
      { streak: 25, multiplier: 3, intensity: 0.2, tone: YELLOW },
      { streak: 50, multiplier: 4, intensity: 0.5, tone: PURPLE },
      { streak: 100, multiplier: 4, intensity: 1, tone: PURPLE, full: true },
    ],
    starFractions: STARS,
  },
  extreme: {
    label: 'Extremo',
    displayMax: 100_000,
    visibleBeats: 2.0,
    milestones: [
      { streak: 10, multiplier: 2, intensity: 0.1, tone: GREEN },
      { streak: 25, multiplier: 3, intensity: 0.2, tone: YELLOW },
      { streak: 50, multiplier: 4, intensity: 0.5, tone: PURPLE },
      { streak: 100, multiplier: 5, intensity: 1, tone: PURPLE },
      { streak: 200, multiplier: 5, intensity: 1, tone: PURPLE, full: true },
    ],
    starFractions: STARS,
  },
};

/**
 * Pontos brutos por categoria. O APK de referência usa 250 / 200 / 100 / 0, mas isso fazia quem acerta todas as
 * notas com um pouco de folga terminar com 1 estrela. [D] Toda nota acertada vale pontos de verdade.
 */
export const JUDGMENT_POINTS: Record<Judgment, number> = {
  perfectPlus: 250,
  perfect: 215,
  great: 160,
  good: 90,
  miss: 0,
};

/** Fator de precisão usado na estatística "precisão %" (proporcional aos pontos). */
export const JUDGMENT_ACCURACY: Record<Judgment, number> = {
  perfectPlus: 1,
  perfect: 0.86,
  great: 0.64,
  good: 0.36,
  miss: 0,
};

/**
 * Efeito de cada categoria na sequência. [D] Toda nota acertada soma (no APK só APLUS e A somavam e um ÓTIMO
 * derrubava um nível: quem acertava tudo com folga perdia o ×4/×5). Só o erro derruba; ERROU encerra a partida
 * (exceto no tutorial). Acertos imprecisos não tiram pontos da sequência, mas esfriam um pouco o fogo da tela.
 */
export const STREAK_EFFECT: Record<Judgment, 'inc' | 'keep' | 'reduce' | 'break'> = {
  perfectPlus: 'inc',
  perfect: 'inc',
  great: 'inc',
  good: 'inc',
  miss: 'break',
};

/**
 * O que um erro faz com a sequência. 'dropLevel' volta ao marco anterior (o original tem
 * `ReduceStreak`/`StreakMilestoneReduced` [APK, nomes]); 'reset' zera.
 */
export type MissPenalty = 'dropLevel' | 'reset';
export const DEFAULT_MISS_PENALTY: MissPenalty = 'dropLevel';

/**
 * Bônus de cada nota de fase como fração da pontuação máxima exibida. Medido no video_01: +1.195 e +1.163
 * em 100.000 (~1,2%). O APK tem bônus fixo por fase; aqui a fração mantém o mesmo peso em qualquer chart.
 */
export const STAGE_BONUS_FRACTION = 0.012;

/** Pontos brutos por batida intermediária de hold mantido. [APK: 50] */
export const HOLD_TICK_POINTS = 50;

/** Graus acima de ★5 (frações da pontuação máxima). [APK] Nomes próprios do Pulso. */
export const MEDALS = [
  { id: 'ouro', label: 'Ouro', fraction: 0.97 },
  { id: 'platina', label: 'Platina', fraction: 0.98 },
  { id: 'diamante', label: 'Diamante', fraction: 0.99 },
] as const;
export type MedalId = (typeof MEDALS)[number]['id'];

/** Avisos de sequência (além dos marcos de multiplicador): 150, 200, 300, 400... */
export function isStreakAnnouncement(streak: number, milestones: StreakMilestone[]): boolean {
  if (milestones.some((m) => m.streak === streak && m.streak >= 10)) return true;
  return streak >= 100 && streak % 100 === 0;
}

// ---------------------------------------------------------------------------------------------
// Janelas de tempo
// ---------------------------------------------------------------------------------------------

/**
 * Altura da área-alvo como fração da janela visível. Medido no video_01: a nota ocupa ~0,22 s
 * de pista na zona de acerto, para ~1,03 s visíveis.
 */
export const TARGET_FRACTION = 0.21;
/** Margem extra (ms) para o toque ainda contar como BOM. */
export const TAP_LENIENCY_MS = 35;

export interface WindowFractions {
  perfectPlus: number;
  perfect: number;
  great: number;
  good: number;
}

/** Frações da área-alvo para cada categoria. [APK: 0,2 / 0,3 / 1,0 / resto] */
export const DEFAULT_FRACTIONS: WindowFractions = { perfectPlus: 0.2, perfect: 0.3, great: 1.0, good: 1.45 };
/**
 * Swipes: o original é mais tolerante (1,0 / 2,0) [APK]. Usamos valores intermediários porque o
 * instante medido é o do reconhecimento do gesto, que já vem um pouco depois do início do movimento.
 */
export const FLICK_FRACTIONS: WindowFractions = { perfectPlus: 0.6, perfect: 1.0, great: 1.6, good: 2.0 };

/** Limites em ms para que músicas muito lentas ou rápidas continuem justas. [D] */
const CLAMP_DEFAULT: Record<keyof WindowFractions, [number, number]> = {
  perfectPlus: [32, 60],
  perfect: [50, 90],
  great: [110, 250],
  good: [150, 320],
};
const CLAMP_FLICK: Record<keyof WindowFractions, [number, number]> = {
  perfectPlus: [60, 120],
  perfect: [90, 170],
  great: [140, 260],
  good: [180, 320],
};

/** Janelas (±ms) de uma categoria de nota. */
export interface Windows {
  perfectPlus: number;
  perfect: number;
  great: number;
  good: number;
}

function clamp(v: number, [lo, hi]: [number, number]): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Calcula as janelas a partir do BPM e da dificuldade. Não depende da velocidade escolhida pelo jogador,
 * para que deixar as notas mais lentas não facilite o julgamento.
 */
export function computeWindows(bpm: number, difficulty: Difficulty): { tap: Windows; flick: Windows } {
  const visible = (DIFFICULTY_RULES[difficulty].visibleBeats * 60) / bpm;
  const targetMs = visible * TARGET_FRACTION * 1000;
  const make = (fr: WindowFractions, cl: typeof CLAMP_DEFAULT): Windows => ({
    perfectPlus: clamp(fr.perfectPlus * targetMs, cl.perfectPlus),
    perfect: clamp(fr.perfect * targetMs, cl.perfect),
    great: clamp(fr.great * targetMs, cl.great),
    good: clamp(fr.good * targetMs, cl.good),
  });
  const tap = make(DEFAULT_FRACTIONS, CLAMP_DEFAULT);
  // margem leve para toques: quem toca um pouco antes ou depois ainda acerta (conta como BOM), sem mudar
  // as janelas de PERFEITO e ÓTIMO
  const flick = make(FLICK_FRACTIONS, CLAMP_FLICK);
  return { tap: { ...tap, good: tap.good + TAP_LENIENCY_MS }, flick: { ...flick, good: flick.good + TAP_LENIENCY_MS } };
}

/** Classifica um desvio (ms, negativo = adiantado). Retorna null se estiver fora de todas as janelas. */
export function classify(deltaMs: number, w: Windows): Exclude<Judgment, 'miss'> | null {
  const a = Math.abs(deltaMs);
  if (a <= w.perfectPlus) return 'perfectPlus';
  if (a <= w.perfect) return 'perfect';
  if (a <= w.great) return 'great';
  if (a <= w.good) return 'good';
  return null;
}

/** Tolerância angular do swipe em graus. [APK: 60° retas, 45° diagonais] */
export const FLICK_ANGLE_CARDINAL = 60;
export const FLICK_ANGLE_DIAGONAL = 45;
