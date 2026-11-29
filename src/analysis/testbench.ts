// Banco de testes de sincronização: faixas sintetizadas na hora (originais, determinísticas) com o
// gabarito exato de cada evento (bumbo, caixa, chimbal, prato, baixo, voz/melodia). Serve aos testes
// automatizados e à ferramenta de auditoria. Nada de áudio externo.

export type EventKind = 'kick' | 'snare' | 'hihat' | 'crash' | 'bass' | 'melody';

export interface TruthEvent {
  t: number;
  kind: EventKind;
  /** Duração audível (s) para sons sustentados (baixo, melodia). */
  dur: number;
}

export interface TestTrack {
  id: string;
  title: string;
  description: string;
  sampleRate: number;
  pcm: Float32Array;
  events: TruthEvent[];
  /** Batidas verdadeiras (s) com som. */
  beats: number[];
  /** Todas as batidas da grade, inclusive durante as pausas. */
  allBeats: number[];
  /** BPM nominal (início) e se o andamento muda. */
  bpm: number;
  tempoVaries: boolean;
}

const SR = 44100;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
}

class Mixer {
  readonly buf: Float32Array;
  readonly events: TruthEvent[] = [];
  private noise: () => number;
  constructor(readonly seconds: number, seed: number) {
    this.buf = new Float32Array(Math.ceil(seconds * SR));
    this.noise = rng(seed);
  }

  private add(t: number, len: number, fn: (u: number) => number): void {
    const i0 = Math.round(t * SR);
    const n = Math.min(this.buf.length - i0, Math.ceil(len * SR));
    // fim suave (25 ms): um corte seco seria um estalo, ou seja, um ataque real fora do gabarito
    const fade = Math.round(0.025 * SR);
    for (let i = 0; i < n; i++) {
      const g = i > n - fade ? (n - i) / fade : 1;
      this.buf[i0 + i] += fn(i / SR) * g;
    }
  }

  kick(t: number, g = 1): void {
    this.events.push({ t, kind: 'kick', dur: 0 });
    let ph = 0;
    this.add(t, 0.35, (u) => {
      const f = 45 + 95 * Math.exp(-u / 0.03);
      ph += (2 * Math.PI * f) / SR;
      return Math.sin(ph) * Math.exp(-u / 0.12) * Math.min(1, u / 0.0008) * 0.9 * g;
    });
  }

  snare(t: number, g = 1): void {
    this.events.push({ t, kind: 'snare', dur: 0 });
    let lp = 0;
    this.add(t, 0.25, (u) => {
      const n = this.noise();
      lp += 0.55 * (n - lp);
      const body = Math.sin(2 * Math.PI * 190 * u) * Math.exp(-u / 0.05) * 0.5;
      return (body + (n - lp) * 0.9 * Math.exp(-u / 0.07)) * Math.min(1, u / 0.0005) * 0.6 * g;
    });
  }

  hihat(t: number, g = 1, open = false): void {
    this.events.push({ t, kind: 'hihat', dur: 0 });
    let prev = 0;
    const tau = open ? 0.12 : 0.025;
    this.add(t, open ? 0.3 : 0.08, (u) => {
      const n = this.noise();
      const hp = n - prev;
      prev = n;
      return hp * Math.exp(-u / tau) * Math.min(1, u / 0.0003) * 0.22 * g;
    });
  }

  crash(t: number, g = 1): void {
    this.events.push({ t, kind: 'crash', dur: 0 });
    let prev = 0;
    this.add(t, 1.6, (u) => {
      const n = this.noise();
      const hp = n - prev;
      prev = n;
      return hp * Math.exp(-u / 0.5) * Math.min(1, u / 0.0005) * 0.3 * g;
    });
  }

  bass(t: number, dur: number, hz: number, g = 1): void {
    this.events.push({ t, kind: 'bass', dur });
    this.add(t, dur + 0.05, (u) => {
      const env = Math.min(1, u / 0.004) * (u > dur ? Math.exp(-(u - dur) / 0.015) : 1) * Math.exp(-u / 3);
      let v = 0;
      for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * hz * h * u) / (h * h);
      return v * env * 0.45 * g;
    });
  }

  melody(t: number, dur: number, hz: number, g = 1): void {
    this.events.push({ t, kind: 'melody', dur });
    this.add(t, dur + 0.08, (u) => {
      const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * u);
      const env = Math.min(1, u / 0.012) * (u > dur ? Math.exp(-(u - dur) / 0.03) : 1);
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * hz * vib * h * u) * (h === 1 ? 1 : 0.5 / h);
      return v * env * 0.22 * g;
    });
  }

  finish(): Float32Array {
    let peak = 0;
    for (const v of this.buf) peak = Math.max(peak, Math.abs(v));
    const k = peak > 0 ? 0.89 / peak : 1;
    for (let i = 0; i < this.buf.length; i++) this.buf[i] *= k;
    this.events.sort((a, b) => a.t - b.t);
    return this.buf;
  }
}

/** Gera instantes de batida para um andamento que pode variar: bpmAt(beat) = BPM naquela batida. */
function beatTimes(start: number, count: number, bpmAt: (b: number) => number): number[] {
  const out: number[] = [];
  let t = start;
  for (let b = 0; b < count; b++) {
    out.push(t);
    // integra o período no meio do intervalo (andamento contínuo)
    t += 60 / bpmAt(b + 0.5);
  }
  return out;
}

/** Subdivide o intervalo entre batidas (funciona com andamento variável). */
function sub(beats: number[], b: number, frac: number): number {
  const i = Math.floor(b);
  const a = beats[i], c = beats[i + 1] ?? beats[i] + (beats[i] - beats[i - 1]);
  return a + (c - a) * (b - i + frac);
}

const NOTES = [55, 61.74, 65.41, 73.42, 82.41, 49];
const MEL = [329.63, 392, 440, 493.88, 587.33, 523.25];

interface Spec {
  id: string;
  title: string;
  description: string;
  seconds: number;
  bpm: (b: number) => number;
  tempoVaries: boolean;
  /** Retorna false para silenciar a batida inteira (pausas). */
  active?: (b: number) => boolean;
  pattern: (m: Mixer, beats: number[], b: number, r: () => number) => void;
}

const basic = (m: Mixer, beats: number[], b: number) => {
  const t = beats[b];
  if (b % 2 === 0) m.kick(t);
  else m.snare(t);
  m.hihat(t, 0.8);
  m.hihat(sub(beats, b, 0.5), 0.6);
  if (b % 4 === 0) m.bass(t, (beats[b + 2] ?? t + 1) - t - 0.08, NOTES[(b / 4) % 4]);
};

const SPECS: Spec[] = [
  {
    id: 'constante', title: 'BPM constante', description: '120 BPM, bumbo, caixa, chimbal em colcheias e baixo longo.',
    seconds: 30, bpm: () => 120, tempoVaries: false, pattern: basic,
  },
  {
    id: 'acelerando', title: 'BPM variável', description: 'Acelera de 96 a 132 BPM ao longo da música (rampa contínua).',
    seconds: 34, bpm: (b) => 96 + Math.min(36, b * 0.6), tempoVaries: true, pattern: basic,
  },
  {
    id: 'mudanca', title: 'Mudança de andamento', description: '100 BPM, salta para 140 BPM na batida 32 e volta a 110 na 80.',
    seconds: 36, bpm: (b) => (b < 32 ? 100 : b < 80 ? 140 : 110), tempoVaries: true, pattern: basic,
  },
  {
    id: 'pausas', title: 'Pausas e silêncio', description: '110 BPM com silêncios de 2 compassos e uma virada antes de cada volta.',
    seconds: 34, bpm: () => 110, tempoVaries: false,
    active: (b) => !(b % 24 >= 16 && b % 24 < 22),
    pattern: (m, beats, b) => {
      basic(m, beats, b);
      if (b % 24 === 15) for (let k = 0; k < 4; k++) m.snare(sub(beats, b, k * 0.25), 0.7 + k * 0.1);
      if (b % 24 === 22) m.crash(beats[b]);
    },
  },
  {
    id: 'sincope', title: 'Síncopes', description: '100 BPM: bumbo no contratempo, acentos em semicolcheias deslocadas.',
    seconds: 30, bpm: () => 100, tempoVaries: false,
    pattern: (m, beats, b) => {
      const t = beats[b];
      if (b % 4 === 0) m.kick(t);
      if (b % 4 === 1) m.kick(sub(beats, b, 0.75));
      if (b % 4 === 2) m.snare(t);
      if (b % 4 === 3) { m.kick(sub(beats, b, 0.5)); m.snare(sub(beats, b, 0.75), 0.6); }
      m.hihat(sub(beats, b, 0.25), 0.7);
      m.hihat(sub(beats, b, 0.75), 0.7);
      if (b % 8 === 0) m.bass(sub(beats, b, 0.75), 0.9, NOTES[(b / 8) % 5]);
    },
  },
  {
    id: 'bateria', title: 'Bateria complexa', description: '128 BPM com ghost notes, viradas em semicolcheias e pratos.',
    seconds: 30, bpm: () => 128, tempoVaries: false,
    pattern: (m, beats, b, r) => {
      const t = beats[b];
      if (b % 2 === 0) m.kick(t);
      else m.snare(t);
      if (b % 4 === 3) m.kick(sub(beats, b, 0.5), 0.8);
      for (let k = 0; k < 4; k++) m.hihat(sub(beats, b, k * 0.25), k === 0 ? 0.8 : 0.45);
      if (b % 8 === 2 && r() > 0) m.snare(sub(beats, b, 0.75), 0.35);
      if (b % 16 === 15) for (let k = 0; k < 4; k++) m.snare(sub(beats, b, k * 0.25), 0.6 + k * 0.1);
      if (b % 16 === 0) m.crash(t, 0.8);
    },
  },
  {
    id: 'agudos', title: 'Muitos agudos', description: '118 BPM dominado por chimbal em semicolcheias e prato aberto.',
    seconds: 28, bpm: () => 118, tempoVaries: false,
    pattern: (m, beats, b) => {
      for (let k = 0; k < 4; k++) m.hihat(sub(beats, b, k * 0.25), k % 2 ? 0.7 : 1, k === 2 && b % 4 === 3);
      if (b % 4 === 0) m.kick(beats[b], 0.5);
      if (b % 8 === 0) m.melody(beats[b], 0.6, MEL[(b / 8) % 6] * 2);
    },
  },
  {
    id: 'graves', title: 'Graves fortes', description: '90 BPM de baixo sustentado e bumbo pesado (sub-grave).',
    seconds: 32, bpm: () => 90, tempoVaries: false,
    pattern: (m, beats, b) => {
      const t = beats[b];
      m.kick(t, 1.2);
      if (b % 2 === 1) m.kick(sub(beats, b, 0.5), 0.9);
      if (b % 4 === 2) m.snare(t, 0.5);
      if (b % 2 === 0) m.bass(t, (beats[b + 1] ?? t + 0.6) - t + 0.3, NOTES[(b / 2) % 6] * 0.5, 1.3);
    },
  },
  {
    id: 'rapidos', title: 'Ataques rápidos', description: '170 BPM com caixas em semicolcheias (88 ms entre ataques).',
    seconds: 26, bpm: () => 170, tempoVaries: false,
    pattern: (m, beats, b) => {
      const t = beats[b];
      if (b % 2 === 0) m.kick(t);
      if (b % 8 >= 6) for (let k = 0; k < 4; k++) m.snare(sub(beats, b, k * 0.25), 0.6);
      else if (b % 2 === 1) m.snare(t);
      m.hihat(sub(beats, b, 0.5), 0.6);
    },
  },
  {
    id: 'melodia', title: 'Voz e melodia', description: '84 BPM com melodia sustentada sobre bateria leve (notas longas).',
    seconds: 32, bpm: () => 84, tempoVaries: false,
    pattern: (m, beats, b) => {
      const t = beats[b];
      if (b % 4 === 0) m.kick(t, 0.7);
      if (b % 4 === 2) m.snare(t, 0.5);
      m.hihat(t, 0.4);
      if (b % 2 === 0) m.melody(t, b % 8 === 0 ? 1.9 : 0.55, MEL[(b / 2) % 6]);
    },
  },
];

export const TEST_TRACK_IDS = SPECS.map((s) => ({ id: s.id, title: s.title, description: s.description }));

export function makeTestTrack(id: string): TestTrack {
  const spec = SPECS.find((s) => s.id === id);
  if (!spec) throw new Error(`Faixa de teste desconhecida: ${id}`);
  const m = new Mixer(spec.seconds, id.length * 977 + 13);
  const start = 1.0;
  const beats = beatTimes(start, 400, spec.bpm).filter((t) => t < spec.seconds - 1.5);
  const r = rng(id.charCodeAt(0));
  const kept: number[] = [];
  for (let b = 0; b < beats.length - 1; b++) {
    if (spec.active && !spec.active(b)) continue;
    spec.pattern(m, beats, b, r);
    kept.push(beats[b]);
  }
  const pcm = m.finish();
  // eventos fora da faixa (ex.: a nota longa que termina depois) já foram cortados pelo mixer
  return {
    id: spec.id,
    title: spec.title,
    description: spec.description,
    sampleRate: SR,
    pcm,
    events: m.events.filter((e) => e.t < spec.seconds),
    beats: kept,
    allBeats: beats.slice(0, -1),
    bpm: spec.bpm(0),
    tempoVaries: spec.tempoVaries,
  };
}
