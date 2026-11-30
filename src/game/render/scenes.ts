// Cenários da partida: cinco variações da mesma direção de arte (pista 3D de vidro, cores da música).
// Cada um muda o fundo, o espectro ao lado do placar, o disco (com ou sem fogo), a quantidade de fogo nas
// laterais e o brilho. O sistema escolhe pela música (estilo ouvido pelo motor e a própria música), sempre o
// mesmo cenário para a mesma música.

export type SceneId = 'brasa' | 'cristal' | 'neon' | 'aurora' | 'eclipse';

export interface Scene {
  id: SceneId;
  nome: string;
  /** Fundo: anéis e raios quentes, luz de vidro, grade neon, manchas de aurora, céu escuro com estrelas. */
  bg: 'aneis' | 'luz' | 'grade' | 'aurora' | 'estrelas';
  /** Espectro ao lado do placar. */
  spectrum: 'barras' | 'onda' | 'blocos' | 'pontos' | 'anel';
  /** O disco do placar pega fogo com a sequência alta. */
  discFire: boolean;
  /** Quanto fogo nas laterais (1 = normal). */
  fire: number;
  /** Reflexo de vidro varrendo a pista. */
  sheen: boolean;
  /** Bordas da pista em neon pulsando na batida. */
  neonEdges: boolean;
}

export const SCENES: Record<SceneId, Scene> = {
  brasa: { id: 'brasa', nome: 'Brasa', bg: 'aneis', spectrum: 'barras', discFire: true, fire: 1, sheen: false, neonEdges: false },
  cristal: { id: 'cristal', nome: 'Cristal', bg: 'luz', spectrum: 'onda', discFire: false, fire: 0.45, sheen: true, neonEdges: false },
  neon: { id: 'neon', nome: 'Neon', bg: 'grade', spectrum: 'blocos', discFire: false, fire: 0.6, sheen: false, neonEdges: true },
  aurora: { id: 'aurora', nome: 'Aurora', bg: 'aurora', spectrum: 'pontos', discFire: false, fire: 0.55, sheen: true, neonEdges: false },
  eclipse: { id: 'eclipse', nome: 'Eclipse', bg: 'estrelas', spectrum: 'anel', discFire: true, fire: 0.85, sheen: false, neonEdges: true },
};

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Cenários que combinam com cada estilo (o primeiro é o preferido; a música decide entre eles). */
const POR_ESTILO: Record<string, SceneId[]> = {
  metal: ['brasa', 'eclipse'],
  rock: ['brasa', 'eclipse', 'neon'],
  dubstep: ['neon', 'eclipse'],
  eletronica: ['neon', 'aurora', 'cristal'],
  funk: ['neon', 'brasa'],
  hiphop: ['eclipse', 'neon'],
  rnb: ['cristal', 'aurora'],
  pop: ['cristal', 'aurora', 'neon'],
  kpop: ['cristal', 'neon'],
  pagode: ['aurora', 'cristal'],
  forro: ['aurora', 'brasa'],
  latina: ['aurora', 'brasa'],
  reggae: ['aurora', 'cristal'],
  country: ['brasa', 'aurora'],
  gospel: ['cristal', 'aurora'],
  blues: ['eclipse', 'brasa'],
  jazz: ['eclipse', 'cristal'],
  classica: ['cristal', 'eclipse'],
};

/** Cenário da música: pelo estilo ouvido (quando há) e, entre os que combinam, pela própria música. */
export function sceneFor(song: { id: string; estilo?: { id?: string } | null; genre?: string; bpm?: number }): Scene {
  const est = song.estilo?.id ?? '';
  const ops = POR_ESTILO[est] ?? (['brasa', 'cristal', 'neon', 'aurora', 'eclipse'] as SceneId[]);
  return SCENES[ops[hash(song.id) % ops.length]];
}
