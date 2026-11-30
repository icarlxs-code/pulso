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
/**
 * Bônus de nota longa segurada até o fim (× multiplicador). [D] A longa vale de forma acumulativa: cada batida
 * segurada soma; soltar antes ganha só o que segurou (e a nota final cai na proporção); segurar até o fim
 * ganha este bônus a mais. A cada 5 longas completas seguidas, a tela comemora.
 */
export const HOLD_FULL_BONUS = 100;
export const HOLD_COMBO_EVERY = 5;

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
 * Janelas de julgamento em milissegundos, fixas (não dependem do BPM nem da velocidade da pista). [D]
 * Antes eram frações da área-alvo convertidas pelo BPM, com o BOM chegando a ±285 ms no Extremo a 146 BPM e
 * ±355 ms no Normal: tocar rápido sem parar nas três pistas pegava quase toda tecla. Agora a tecla só vale perto
 * do instante dela: PERFEITO+ até ±30 ms, como pedido; o resto em degraus que um polegar de verdade consegue
 * (dispersão típica de toque no celular: 20–40 ms). O Difícil e o Normal ganham uma folga pequena (×1,1 e ×1,2):
 * a dificuldade também está na precisão exigida.
 * Ajuste de 01/12 (pedido do jogador: "aceitar um pouquinho fora"): a tecla ainda um pouco acima ou um pouco
 * abaixo dos blocos vale, com nota menor. No Extremo o BOM vai até ±170 ms (≈ 3/4 do comprimento da tecla na
 * tela); o centro (PERFEITO+) quase não mudou. Tocar sem parar continua perdendo: toque sem tecla perto é erro.
 */
export interface Windows {
  perfectPlus: number;
  perfect: number;
  great: number;
  good: number;
}

/** Toque, cabeça de nota longa e nota de fase (Extremo). */
export const TAP_WINDOWS_MS: Windows = { perfectPlus: 35, perfect: 65, great: 110, good: 170 };
/**
 * Arrastar: o instante medido é o começo do movimento reconhecido (o dedo precisa andar um pouco antes de o
 * gesto existir), então a janela é um pouco maior. (Extremo)
 */
export const FLICK_WINDOWS_MS: Windows = { perfectPlus: 55, perfect: 90, great: 135, good: 190 };
/** Folga por dificuldade (multiplica as janelas). */
export const WINDOW_SCALE: Record<Difficulty, number> = { normal: 1.2, hard: 1.1, extreme: 1 };
/**
 * Tocar cedo demais (mais cedo que o BOM, até este limite) gasta a tecla como ERROU: quem toca sem parar nas
 * pistas erra em vez de "pegar" a tecla que vem chegando.
 */
export const EARLY_MISS_MS = 300;
/**
 * Toque adiantado ainda vale BOM até esta fração a mais da janela do BOM (a tecla um pouco acima do bloco).
 * Medido no vídeo do jogador (01/12): com a tecla ainda em cima do bloco o toque chegava ~170–230 ms antes.
 */
export const EARLY_GOOD_SCALE = 1.4;

const scaled = (w: Windows, k: number): Windows => ({
  perfectPlus: Math.round(w.perfectPlus * k),
  perfect: Math.round(w.perfect * k),
  great: Math.round(w.great * k),
  good: Math.round(w.good * k),
});

/** Janelas da dificuldade. O BPM não muda nada (mantido no parâmetro por compatibilidade). */
export function computeWindows(_bpm: number, difficulty: Difficulty): { tap: Windows; flick: Windows } {
  const k = WINDOW_SCALE[difficulty];
  return { tap: scaled(TAP_WINDOWS_MS, k), flick: scaled(FLICK_WINDOWS_MS, k) };
}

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
