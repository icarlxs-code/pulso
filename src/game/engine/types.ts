// Tipos centrais do motor de jogo. Nada aqui depende de DOM, áudio ou React.

/** Índice da pista: 0 = esquerda, 1 = centro, 2 = direita. */
export type Lane = 0 | 1 | 2;
export const LANES: readonly Lane[] = [0, 1, 2];

export type Difficulty = 'normal' | 'hard' | 'extreme';
export const DIFFICULTIES: readonly Difficulty[] = ['normal', 'hard', 'extreme'];

/** Direções de swipe observadas nas referências (8 direções). */
export type SwipeDir =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'upLeft'
  | 'upRight'
  | 'downLeft'
  | 'downRight';
export const SWIPE_DIRS: readonly SwipeDir[] = [
  'up',
  'down',
  'left',
  'right',
  'upLeft',
  'upRight',
  'downLeft',
  'downRight',
];

/** Ângulo de cada direção em graus, convenção matemática (0° = direita, 90° = cima). */
export const DIR_ANGLE: Record<SwipeDir, number> = {
  right: 0,
  upRight: 45,
  up: 90,
  upLeft: 135,
  left: 180,
  downLeft: 225,
  down: 270,
  downRight: 315,
};

/**
 * Categorias de julgamento. As quatro primeiras são acertos (com pontos 250/200/100/0, como no original);
 * `miss` é erro (nota passou sem ação ou ação errada).
 */
export type Judgment = 'perfectPlus' | 'perfect' | 'great' | 'good' | 'miss';
export const JUDGMENTS: readonly Judgment[] = ['perfectPlus', 'perfect', 'great', 'good', 'miss'];

export type NoteKind = 'tap' | 'swipe' | 'hold' | 'stage';

/** Ponto do caminho de um hold curvo: no instante t (s), o centro do hold está na posição x (0..2). */
export interface PathPoint {
  t: number;
  x: number;
}

export interface NoteBase {
  /** Identificador estável dentro do chart (ex.: "hard-0042"). */
  id: string;
  /** Índice na lista ordenada do chart. */
  index: number;
  /** Tempo musical do acerto, em segundos desde o início do áudio. */
  t: number;
  lane: Lane;
}

export interface TapNote extends NoteBase {
  kind: 'tap';
}

export interface SwipeNote extends NoteBase {
  kind: 'swipe';
  dir: SwipeDir;
}

export interface HoldNote extends NoteBase {
  kind: 'hold';
  /** Fim do hold (s). */
  end: number;
  /** Caminho (curvas entre pistas). Sempre começa em (t, lane) e termina em `end`. */
  path: PathPoint[];
  /** Se definido, o hold termina com um swipe nessa direção. */
  endDir?: SwipeDir;
}

export interface StageNote extends NoteBase {
  kind: 'stage';
  /** Índice da fase que começa quando esta nota é resolvida (1 = "Fase 2"...). */
  stage: number;
}

export type Note = TapNote | SwipeNote | HoldNote | StageNote;

export interface TempoChange {
  /** Batida (contada desde a batida 0) em que o novo BPM começa. */
  beat: number;
  bpm: number;
}

export interface TempoMap {
  /** Segundo do áudio em que cai a batida 0. */
  offset: number;
  /** BPM inicial. */
  bpm: number;
  beatsPerBar: number;
  changes: TempoChange[];
}

export interface Chart {
  songId: string;
  difficulty: Difficulty;
  version: string;
  tempo: TempoMap;
  /** Janela de visualização sugerida (s): quanto tempo a nota fica visível antes do acerto. */
  approach: number;
  notes: Note[];
  /** Duração do áudio (s), usada para validação e fim de partida. */
  duration: number;
  /** Primeiro som no áudio analisado (s): referência para corrigir o deslocamento do decodificador. */
  refSound?: number;
}

/** Resultado consolidado de uma tentativa, vindo do motor (nunca simulado pela interface). */
export interface AttemptStats {
  score: number;
  counts: Record<Judgment, number>;
  maxStreak: number;
  /** Unidades julgadas (toque/swipe = 1, hold = 2, fase = 1). */
  judgedUnits: number;
  totalUnits: number;
  /** Precisão ponderada 0..1 (PERFEITO+ = 1, PERFEITO = 0,8, ÓTIMO = 0,4). */
  accuracy: number;
  /** Desvio médio dos acertos em ms (negativo = adiantado). */
  meanOffsetMs: number;
  /** Quantos acertos foram adiantados / atrasados além da janela PERFEITO+. */
  early: number;
  late: number;
  stagesReached: number;
  completed: boolean;
}
