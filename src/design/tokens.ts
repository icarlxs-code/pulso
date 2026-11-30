// Tokens do design system do Pulso. Fonte única de valores visuais para a interface (via CSS
// variables em tokens.css) e para o campo de jogo em Canvas (importando daqui).
// Regra: nenhuma cor, raio, duração ou camada "solta" no código; tudo sai destes tokens.

export const color = {
  bg: '#07080c',
  bgRaised: '#0d1017',
  surface: '#141822',
  surface2: '#1c2130',
  surface3: '#262c3d',
  line: 'rgba(255,255,255,0.09)',
  lineStrong: 'rgba(255,255,255,0.18)',
  text: '#f4f6fb',
  text2: '#aab1c3',
  text3: '#6d7486',
  brand: '#a855f7',
  brand2: '#22d3ee',
  success: '#34d399',
  warning: '#fbbf24',
  danger: '#f43f5e',
  star: '#fbbf24',
  // dificuldades (semântica do original: azul, laranja, vermelho [APK]; tons próprios)
  normal: '#38bdf8',
  hard: '#f59e0b',
  extreme: '#ef4444',
  // tons dos marcos de sequência
  toneWhite: '#f8fafc',
  toneGreen: '#4ade80',
  toneYellow: '#facc15',
  tonePurple: '#c084fc',
  // julgamentos (PERFEITO+ usa a cor de acerto do tema da música)
  judgePerfect: '#f8fafc',
  judgeGreat: '#fde047',
  judgeGood: '#94a3b8',
  judgeMiss: '#fb7185',
  // pista (superfície neutra; o tema tinge)
  laneLight: '#e6e9ef',
  laneMid: '#c9cfda',
  laneDark: '#9aa3b3',
  noteFace: '#14171d',
  noteEdge: '#3a404c',
  noteSide: '#05070a',
} as const;

export const font = {
  family: "'Outfit Variable', 'Outfit', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  weight: { light: 300, regular: 400, medium: 500, bold: 700, black: 800 },
  size: { xs: 12, sm: 14, md: 16, lg: 20, xl: 24, xxl: 32, display: 44, hero: 64 },
  tracking: { wide: '0.12em', wider: '0.28em', widest: '0.42em' },
} as const;

export const space = { 0: 0, 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 14: 56 } as const;

export const radius = { sm: 8, md: 12, lg: 16, xl: 24, pill: 999 } as const;

export const touch = { min: 48, comfortable: 56 } as const;

export const motion = {
  fast: 120,
  base: 220,
  slow: 420,
  countUp: 1600,
  easeOut: 'cubic-bezier(0.22, 1, 0.36, 1)',
  easeInOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
  spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
} as const;

export const layer = { base: 0, hud: 10, overlay: 20, sheet: 30, modal: 40, toast: 50 } as const;

/** Geometria do campo de jogo em frações da área útil (medida no video_01, ver visual-spec.md). */
export const field = {
  scoreCenterY: 0.117,
  scoreRadiusW: 0.25,
  judgeTextY: 0.31,
  trackTopY: 0.234,
  /** Linha dos blocos de toque: mais embaixo (antes 0,717, ficava muito no meio da tela). */
  padY: 0.752,
  /** Pista um pouco mais larga na zona de toque (antes 0,88): blocos ~5% maiores. */
  trackWidthAtPad: 0.92,
  /** Distância da câmera / comprimento visível (C/janela medido = 3,4). */
  cameraDepth: 3.4,
  /** Comprimento da nota em fração da janela visível (= área-alvo). */
  noteLength: 0.235,
  /** Largura da nota em fração da largura da pista. */
  noteWidth: 0.86,
} as const;

/** Tom de cada marco de sequência. */
export function toneColor(tone: 'white' | 'green' | 'yellow' | 'purple'): string {
  return { white: color.toneWhite, green: color.toneGreen, yellow: color.toneYellow, purple: color.tonePurple }[tone];
}

export function difficultyColor(d: 'normal' | 'hard' | 'extreme'): string {
  return color[d];
}
