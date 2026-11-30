// Efeitos sonoros sintetizados na hora (nenhum arquivo de som, nada copiado de outro jogo).
// Os papéis seguem o que medimos no fim das partidas dos vídeos de referência (docs/reference-analysis/
// efeitos-sonoros.md): um "fim de música" quando aparece MÚSICA COMPLETA, tique na contagem dos pontos, um
// sino por estrela que acende, uma assinatura curta para medalha/recorde e um sopro na troca de tela. Durante
// a partida: subida do multiplicador (×2, ×3, ×4, ×5) e a "ignição" quando a tela pega fogo.
// Cada função devolve as amostras (mono) para a taxa pedida; o AudioEngine só copia para um AudioBuffer.

export type SfxName =
  | 'tick'
  | 'go'
  | 'tap'
  | 'ui'
  | 'stage'
  | 'miss'
  | 'complete'
  | 'star'
  | 'count'
  | 'medal'
  | 'swoosh'
  | 'mult'
  | 'fire';

type Gen = (sr: number) => Float32Array;

const TAU = Math.PI * 2;

function buf(sr: number, seconds: number): Float32Array {
  return new Float32Array(Math.max(1, Math.floor(seconds * sr)));
}

/** Ataque linear de `a` s e queda exponencial com constante `tau` s. */
function env(t: number, a: number, tau: number): number {
  return t < 0 ? 0 : Math.min(1, t / a) * Math.exp(-t / tau);
}

/** Ruído branco determinístico (o mesmo som em todo aparelho). */
function noise(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

/** Filtro de estado variável (passa-faixa); a frequência é recalculada a cada 32 amostras. */
function bandSweep(sr: number, x: Float32Array, fAt: (t: number) => number, q = 1.4): Float32Array {
  const y = new Float32Array(x.length);
  let low = 0;
  let band = 0;
  let k = 0;
  const damp = 1 / q;
  for (let i = 0; i < x.length; i++) {
    if ((i & 31) === 0) {
      const f = Math.min(0.45 * sr, Math.max(20, fAt(i / sr)));
      k = 2 * Math.sin((Math.PI * f) / sr);
    }
    const high = x[i] - low - damp * band;
    band += k * high;
    low += k * band;
    y[i] = band;
  }
  return y;
}

/**
 * Sino/vidro: parciais com razões não inteiras, as mais agudas somem antes. Cada parcial é um oscilador por
 * rotação (sem seno por amostra) com queda multiplicativa: rápido o bastante para gerar tudo num celular.
 */
function bell(out: Float32Array, sr: number, at: number, f: number, amp: number, tau: number, ratios = [1, 2.76, 5.4], glide = 0): void {
  const i0 = Math.floor(at * sr);
  const n = Math.min(out.length - i0, Math.floor(tau * 6 * sr));
  if (n <= 0) return;
  const P = ratios.length;
  const ph = new Float64Array(P);
  const gain = new Float64Array(P);
  const dec = new Float64Array(P);
  for (let k = 0; k < P; k++) {
    gain[k] = 1 / (1 + k * 1.6);
    dec[k] = Math.exp(-(1 + k * 1.3) / (tau * sr));
  }
  const atk = Math.max(1, Math.floor(0.002 * sr));
  // subida de afinação no ataque (soa "acendendo"): g = 1 - glide·e^(-t/30 ms); some em ~0,2 s
  let gl = glide;
  const glDec = Math.exp(-1 / (0.03 * sr));
  const w0 = (TAU * f) / sr;
  const glideEnd = glide ? Math.min(n, Math.floor(0.2 * sr)) : 0;
  let i = 0;
  for (; i < glideEnd; i++) {
    const g = 1 - gl;
    gl *= glDec;
    let s = 0;
    for (let k = 0; k < P; k++) {
      ph[k] += w0 * ratios[k] * g;
      s += Math.sin(ph[k]) * gain[k];
      gain[k] *= dec[k];
    }
    out[i0 + i] += s * amp * (i < atk ? i / atk : 1);
  }
  // depois do deslize, frequência fixa: oscilador por recorrência (y[n+1] = 2cos(w)·y[n] - y[n-1])
  const g = 1 - gl;
  const c = new Float64Array(P);
  const y1 = new Float64Array(P);
  const y0 = new Float64Array(P);
  for (let k = 0; k < P; k++) {
    const w = w0 * ratios[k] * g;
    c[k] = 2 * Math.cos(w);
    y1[k] = Math.sin(ph[k] + w);
    y0[k] = Math.sin(ph[k]);
  }
  for (; i < n; i++) {
    let s = 0;
    for (let k = 0; k < P; k++) {
      const y = y1[k];
      s += y * gain[k];
      y1[k] = c[k] * y - y0[k];
      y0[k] = y;
      gain[k] *= dec[k];
    }
    out[i0 + i] += s * amp * (i < atk ? i / atk : 1);
  }
}

/** Ajusta o pico para `peak` (nenhum efeito estoura nem some) e apaga o fim suavemente. */
function normalize(x: Float32Array, peak: number, sr: number): Float32Array {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) {
    const g = peak / m;
    for (let i = 0; i < x.length; i++) x[i] *= g;
  }
  // rampa final (5 ms nos curtos, 0,25 s nos longos): sem estalo nem corte seco
  const r = Math.min(x.length, x.length > sr * 0.5 ? Math.floor(sr * 0.25) : Math.floor(sr * 0.005));
  for (let i = 0; i < r; i++) x[x.length - 1 - i] *= Math.pow(i / r, 1.5);
  return x;
}

const gens: Record<SfxName, Gen> = {
  tick: (sr) => {
    const x = buf(sr, 0.12);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin((TAU * 1320 * i) / sr) * env(i / sr, 0.002, 0.03) * 0.5;
    return x;
  },
  go: (sr) => {
    const x = buf(sr, 0.3);
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      x[i] = Math.sin(TAU * (880 + 440 * t) * t) * env(t, 0.003, 0.09) * 0.5;
    }
    return x;
  },
  tap: (sr) => {
    const x = buf(sr, 0.06);
    for (let i = 0; i < x.length; i++) x[i] = Math.sin((TAU * 2100 * i) / sr) * env(i / sr, 0.001, 0.012) * 0.35;
    return x;
  },
  ui: (sr) => {
    const x = buf(sr, 0.08);
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      x[i] = Math.sin(TAU * (620 + 900 * t) * t) * env(t, 0.002, 0.02) * 0.3;
    }
    return x;
  },
  stage: (sr) => {
    const x = buf(sr, 0.9);
    const f = 523.25;
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      x[i] = (Math.sin(TAU * f * t) + 0.6 * Math.sin(TAU * f * 1.5 * t) + 0.4 * Math.sin(TAU * f * 2 * t)) * env(t, 0.005, 0.28) * 0.22;
    }
    return x;
  },
  miss: (sr) => {
    const x = buf(sr, 0.16);
    const rnd = noise(7);
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      x[i] = (rnd() * 0.4 + Math.sin(TAU * 140 * t)) * env(t, 0.002, 0.04) * 0.3;
    }
    return x;
  },

  /** MÚSICA COMPLETA: sopro subindo que abre num acorde maior brilhante, com faíscas no alto. */
  complete: (sr) => {
    const x = buf(sr, 2.3);
    const rnd = noise(11);
    const n = new Float32Array(Math.floor(0.6 * sr));
    for (let i = 0; i < n.length; i++) n[i] = rnd();
    const w = bandSweep(sr, n, (t) => 380 * Math.pow(16, Math.min(1, t / 0.36)), 1.8);
    for (let i = 0; i < w.length; i++) {
      const t = i / sr;
      x[i] += w[i] * Math.min(1, t / 0.3) * Math.exp(-Math.max(0, t - 0.32) / 0.07) * 0.9;
    }
    // acorde (dó maior aberto), notas entrando uma atrás da outra
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    notes.forEach((f, k) => bell(x, sr, 0.3 + k * 0.035, f, 0.34 - k * 0.03, 0.75, [1, 2, 3.01, 4.1], 0.02));
    // base grave curta, sem embolar com a música que ainda está sumindo
    bell(x, sr, 0.3, 130.81, 0.35, 0.45, [1]);
    // faíscas
    const sp = noise(5);
    for (let k = 0; k < 7; k++) bell(x, sr, 0.42 + k * 0.09 + Math.abs(sp()) * 0.04, 2093 * Math.pow(2, Math.round(Math.abs(sp()) * 7) / 12), 0.06, 0.12);
    return normalize(x, 0.62, sr);
  },

  /** Estrela acendendo: vidro com leve subida de afinação. A altura de cada estrela vem do playbackRate. */
  star: (sr) => {
    const x = buf(sr, 0.75);
    bell(x, sr, 0, 1046.5, 1, 0.32, [1, 2.76, 5.4, 8.9], 0.05);
    bell(x, sr, 0.004, 2093, 0.25, 0.16);
    return normalize(x, 0.5, sr);
  },

  /** Tique da contagem dos pontos (bem curto e baixo, toca várias vezes por segundo). */
  count: (sr) => {
    const x = buf(sr, 0.04);
    const rnd = noise(3);
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      x[i] = (Math.sin(TAU * 2600 * t) * 0.8 + rnd() * 0.2) * env(t, 0.0008, 0.007);
    }
    return normalize(x, 0.22, sr);
  },

  /**
   * Medalha/recorde: dois toques claros subindo e um deslize descendo com uma segunda voz grave por baixo
   * (o desenho que medimos no fim das partidas de referência, com notas e timbre nossos).
   */
  medal: (sr) => {
    const x = buf(sr, 1.6);
    bell(x, sr, 0, 987.77, 0.55, 0.14, [1, 2, 3.2], 0.03);
    bell(x, sr, 0.1, 1479.98, 0.6, 0.2, [1, 2, 3.2], 0.03);
    const g0 = Math.floor(0.32 * sr);
    let p1 = 0;
    let p2 = 0;
    let p3 = 0;
    for (let i = g0; i < x.length; i++) {
      const t = i / sr - 0.32;
      const k = Math.min(1, t / 0.55);
      const e = k * k * (3 - 2 * k);
      const f = 1661.22 * Math.pow(1108.73 / 1661.22, e); // sol#6 → dó#6
      const fl = 329.63 * Math.pow(184.99 / 329.63, e); // mi4 → fá#3
      p1 += (TAU * f) / sr;
      p2 += (TAU * f * 2.01) / sr;
      p3 += (TAU * fl) / sr;
      const shimmer = 0.75 + 0.25 * Math.sin(TAU * 17 * t);
      const a = env(t, 0.025, 0.42);
      x[i] += (Math.sin(p1) * 0.5 + Math.sin(p2) * 0.12) * a * shimmer + Math.sin(p3) * a * 0.32;
    }
    bell(x, sr, 0.95, 2217.46, 0.3, 0.3, [1, 2.76, 5.4], 0.02);
    return normalize(x, 0.55, sr);
  },

  /** Troca de tela: sopro de ar (ruído filtrado) que sobe; para voltar, o mesmo mais grave (playbackRate). */
  swoosh: (sr) => {
    const x = buf(sr, 0.32);
    const rnd = noise(21);
    for (let i = 0; i < x.length; i++) x[i] = rnd();
    const y = bandSweep(sr, x, (t) => 650 * Math.pow(5, Math.min(1, t / 0.28)), 2.2);
    for (let i = 0; i < y.length; i++) {
      const t = i / sr;
      y[i] *= Math.pow(Math.sin(Math.PI * Math.min(1, t / 0.3)), 1.6);
    }
    return normalize(y, 0.3, sr);
  },

  /**
   * Multiplicador subiu (×2, ×3, ×4, ×5): um "plim" claro e curto que se destaca da música: três sinos agudos
   * subindo (acorde maior, registro alto, para não brigar com o tom da música), um sopro de ar por baixo e um
   * brilho que some em meio segundo. ×3, ×4 e ×5 soam mais agudos (playbackRate).
   */
  mult: (sr) => {
    const x = buf(sr, 0.75);
    const rnd = noise(17);
    const n = new Float32Array(Math.floor(0.35 * sr));
    for (let i = 0; i < n.length; i++) n[i] = rnd();
    const w = bandSweep(sr, n, (t) => 2500 * Math.pow(2.4, Math.min(1, t / 0.18)), 1.4);
    for (let i = 0; i < w.length; i++) {
      const t = i / sr;
      x[i] += w[i] * Math.min(1, t / 0.01) * Math.exp(-t / 0.09) * 0.55;
    }
    // mi6, sol#6, si6 (acorde maior), um atrás do outro em 45 ms, e um mi7 de brilho no fim
    [1318.51, 1661.22, 1975.53].forEach((f, k) => bell(x, sr, k * 0.045, f, 0.55, 0.16, [1, 2.76, 5.4], 0.03));
    bell(x, sr, 0.14, 2637.02, 0.35, 0.28, [1, 2.76], 0.02);
    return normalize(x, 0.5, sr);
  },

  /** A tela pegou fogo: estrondo grave descendo + chama (ruído) subindo + estalos. */
  fire: (sr) => {
    const x = buf(sr, 1.3);
    let ph = 0;
    for (let i = 0; i < x.length; i++) {
      const t = i / sr;
      ph += (TAU * (45 + 75 * Math.exp(-t / 0.12))) / sr;
      x[i] += Math.sin(ph) * env(t, 0.004, 0.28) * 0.9;
    }
    const rnd = noise(31);
    const n = new Float32Array(x.length);
    for (let i = 0; i < n.length; i++) n[i] = rnd();
    const roar = bandSweep(sr, n, (t) => 300 * Math.pow(9, Math.min(1, t / 0.4)), 0.9);
    for (let i = 0; i < roar.length; i++) {
      const t = i / sr;
      x[i] += roar[i] * Math.min(1, t / 0.12) * Math.exp(-t / 0.45) * 0.55;
    }
    const cr = noise(41);
    for (let k = 0; k < 18; k++) {
      const at = 0.08 + Math.abs(cr()) * 0.9;
      const i0 = Math.floor(at * sr);
      for (let i = 0; i < 90 && i0 + i < x.length; i++) x[i0 + i] += cr() * Math.exp(-i / 18) * 0.35 * Math.exp(-at / 0.6);
    }
    return normalize(x, 0.42, sr);
  },
};

export const SFX_NAMES = Object.keys(gens) as SfxName[];

export function synthSfx(name: SfxName, sampleRate: number): Float32Array {
  return gens[name](sampleRate);
}

/** Altura de cada estrela (pentatônica subindo): 1ª a 5ª. */
export function starRate(index: number): number {
  const semis = [0, 2, 4, 7, 9, 12];
  return Math.pow(2, semis[Math.max(0, Math.min(semis.length - 1, index))] / 12);
}

/** Altura do som do multiplicador: ×2 base, cada nível acima sobe. */
export function multRate(mult: number): number {
  const semis: Record<number, number> = { 2: 0, 3: 2, 4: 4, 5: 7 };
  return Math.pow(2, (semis[mult] ?? 0) / 12);
}
