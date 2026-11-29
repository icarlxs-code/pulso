// Gera os charts (Normal, Difícil, Extremo) de uma música analisada. Cada nota fica no instante exato do
// ataque real; sons sustentados viram holds; acentos fortes viram swipes.
import { parseChart, validateChart, type RawChart, type RawNote } from '../game/engine/chart';
import type { Difficulty, SwipeDir } from '../game/engine/types';
import { timeToBeat } from '../game/engine/timing';
import { thumbRepair } from '../game/engine/thumbs';
import { ANALYZER_VERSION } from './analyzer';
import type { Analysis, Onset } from './analyzer';

interface P {
  minGapS: number;
  laneGapS: number;
  threshold: number;
  holdMinS: number;
  holdRate: number;
  swipeRate: number;
  doubleRate: number;
  curveRate: number;
  endFlickRate: number;
  dirs: SwipeDir[];
}

/** Densidade (notas/s) sem chimbal acima da qual o chimbal deixa de virar nota. */
const HAT_FREE_DENSITY: Record<Difficulty, number> = { normal: 0.8, hard: 1.4, extreme: 2.2 };

const CARD: SwipeDir[] = ['up', 'down', 'left', 'right'];
const ALL8: SwipeDir[] = [...CARD, 'upLeft', 'upRight', 'downLeft', 'downRight'];

const PARAMS: Record<Difficulty, P> = {
  normal: { minGapS: 0.42, laneGapS: 0.6, threshold: 0.32, holdMinS: 0.55, holdRate: 1, swipeRate: 0.07, doubleRate: 0, curveRate: 0, endFlickRate: 0, dirs: ['up', 'down'] },
  hard: { minGapS: 0.21, laneGapS: 0.3, threshold: 0.2, holdMinS: 0.5, holdRate: 0.9, swipeRate: 0.12, doubleRate: 0.08, curveRate: 0.2, endFlickRate: 0.25, dirs: CARD },
  extreme: { minGapS: 0.12, laneGapS: 0.16, threshold: 0.12, holdMinS: 0.42, holdRate: 0.85, swipeRate: 0.16, doubleRate: 0.15, curveRate: 0.4, endFlickRate: 0.4, dirs: ALL8 },
};

/** Gerador pseudoaleatório determinístico (o mesmo áudio sempre gera o mesmo chart). */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function generateChart(a: Analysis, d: Difficulty, songId: string, seed = 7): RawChart {
  const P = PARAMS[d];
  const rnd = rng(seed * 31 + d.length);
  const spb = 60 / a.bpm;
  // posição em batidas pelo mapa de tempo detectado (com as mudanças de andamento); a conversão de volta
  // para segundos é exata, então cada nota continua no instante real do ataque
  const tempo = a.tempo ?? { offset: a.offset, bpm: a.bpm, beatsPerBar: 4, changes: [] };
  const beatOf = (t: number) => timeToBeat(tempo, t);
  const start = Math.max(a.firstSound + 0.3, 1.8);
  // como no original: partidas de ~1:30. Se a música for mais longa, o fim vai para um trecho calmo
  // (pouca energia e poucos ataques), num início de compasso entre 80 e 100 s; depois disso a música
  // some em fade de ~7 s.
  const end = chooseEnd(a);
  const stageTimes = [...a.sectionTimes.filter((t) => t > start + 6 && t < end - 6).slice(0, 4), end - 0.3];
  const clear = d === 'normal' ? 0.75 : 0.5;
  const energyAt = (t: number) => a.energy[Math.min(a.energy.length - 1, Math.max(0, Math.floor(t)))] ?? 0.5;

  // ---------------- candidatos com prioridade
  type C = { o: Onset; prio: number };
  const cands: C[] = [];
  for (const o of a.onsets) {
    if (o.t < start || o.t > end - 0.4) continue;
    if (stageTimes.some((s) => Math.abs(o.t - s) < clear)) continue;
    const e = energyAt(o.t);
    const drum = o.kind === 'kick' || o.kind === 'snare';
    if (o.strength < P.threshold * (e < 0.35 ? 1.6 : 1) * (drum ? 0.7 : 1)) continue;
    let prio = o.strength + e * 0.2;
    // eventos na batida ganham prioridade, mas contratempos e síncopes continuam (o BPM só orienta)
    if (o.grid === 1) prio += 0.25;
    else if (o.grid === 2) prio += 0.1;
    else if (o.grid === undefined && a.steady) {
      const b = beatOf(o.t);
      if (Math.abs(b - Math.round(b)) * spb < 0.035) prio += 0.25;
    }
    prio += 0.1 * (o.confidence ?? 0.5);
    // bumbo e caixa mandam: as notas seguem a bateria; chimbal e prato só completam nos níveis altos
    if (o.kind === 'kick' || o.kind === 'snare') prio += 0.35;
    else if (o.kind === 'hihat' || o.kind === 'cymbal') prio -= 0.2;
    else if (o.kind === 'other') prio -= 0.1;
    if (o.band === 'low' || o.band === 'mid') prio += 0.08;
    if (o.sustain >= P.holdMinS) prio += 0.15;
    cands.push({ o, prio });
  }
  // A bateria dá o ritmo: chimbal e prato saem do Normal e do Difícil (e só os fortes ficam no Extremo),
  // a não ser que a música tenha pouca bateria (aí eles seguram o ritmo).
  const isHat = (o: Onset) => o.kind === 'hihat' || o.kind === 'cymbal';
  const span = Math.max(1, end - start);
  const others = cands.filter((c) => !isHat(c.o)).length;
  if (others / span >= HAT_FREE_DENSITY[d]) {
    for (let i = cands.length - 1; i >= 0; i--) {
      const c = cands[i];
      if (isHat(c.o) && (d !== 'extreme' || c.o.strength < 0.5)) cands.splice(i, 1);
    }
  }
  const chosen: Onset[] = [];
  const taken: number[] = [];
  // Normal: notas longas reservam o trecho em que soam (nada mais entra ali)
  const blocked: [number, number][] = [];
  for (const c of cands.sort((p, q) => q.prio - p.prio)) {
    const gap = energyAt(c.o.t) < 0.35 ? P.minGapS * 1.6 : P.minGapS;
    if (blocked.some(([x, y]) => c.o.t > x && c.o.t < y)) continue;
    if (taken.every((t) => Math.abs(t - c.o.t) >= gap - 1e-6)) {
      if (d === 'normal' && c.o.sustain >= P.holdMinS + 0.05) {
        if (taken.some((t) => t > c.o.t && t < c.o.t + c.o.sustain + 0.35)) continue;
        blocked.push([c.o.t, c.o.t + c.o.sustain + 0.35]);
      }
      chosen.push(c.o);
      taken.push(c.o.t);
    }
  }
  chosen.sort((p, q) => p.t - q.t);

  // ---------------- tipos e pistas
  const notes: RawNote[] = [];
  const laneFree = [0, 0, 0];
  let lastLane = 1;
  let lastCent = 0.3;
  for (let i = 0; i < chosen.length; i++) {
    const o = chosen[i];
    const next = chosen[i + 1]?.t ?? end;
    let want: number;
    if (o.band === 'low') want = lastLane >= 1 ? 0 : 2;
    else if (o.band === 'mid' && Math.abs(o.centroid - lastCent) < 0.02) want = 1;
    else want = o.centroid > lastCent + 0.015 ? lastLane + 1 : o.centroid < lastCent - 0.015 ? lastLane - 1 : lastLane === 1 ? (rnd() < 0.5 ? 0 : 2) : 1;
    want = Math.max(0, Math.min(2, want));
    let lane = -1;
    for (const L of [0, 1, 2].sort((x, y) => Math.abs(x - want) - Math.abs(y - want) || rnd() - 0.5)) {
      if (laneFree[L] <= o.t - P.laneGapS + 1e-6) { lane = L; break; }
    }
    if (lane < 0) continue;
    const b = round3(beatOf(o.t));
    const n: RawNote = { b, l: lane as 0 | 1 | 2, k: 'tap' };
    // nota longa: o som continua soando (voz, sintetizador, nota esticada)
    // Normal: a nota longa não se sobrepõe a outras. Difícil/Extremo: o outro polegar toca em outra pista.
    const sus = d === 'normal' ? Math.min(o.sustain - 0.05, next - o.t - 0.35, 4) : Math.min(o.sustain - 0.05, 4);
    if (sus >= P.holdMinS && rnd() < P.holdRate) {
      n.k = 'hold';
      n.e = round3(beatOf(o.t + sus));
      if (d !== 'normal' && sus >= 1.0 && rnd() < P.curveRate) {
        const target = lane === 1 ? (rnd() < 0.5 ? 0 : 2) : d === 'extreme' ? 2 - lane : 1;
        const m0 = b + (n.e! - b) * 0.3, m1 = b + (n.e! - b) * 0.7;
        n.p = [[round3(m0), lane], [round3(m1), target]];
      }
      if (next - (o.t + sus) >= 0.3 && rnd() < P.endFlickRate) n.d = P.dirs[Math.floor(rnd() * P.dirs.length)];
    }
    if (n.k === 'tap') {
      // swipe nos acentos: prato, ataques muito fortes e o início de cada frase (compasso 1 de 4)
      const phraseStart = o.grid === 1 && o.beat !== undefined && Math.round(o.beat) % 16 === 0;
      const accent = o.strength > 0.8 || o.kind === 'cymbal' || phraseStart || (o.band === 'high' && o.strength > 0.6);
      const phraseEnd = next - o.t > 0.9;
      if (rnd() < P.swipeRate * (accent ? 2.2 : 1) * (phraseEnd ? 1.6 : 1)) {
        n.k = 'swipe';
        const up = o.centroid >= lastCent;
        let dir: SwipeDir = up ? 'up' : 'down';
        if (d === 'extreme' && lane !== lastLane) dir = ((up ? 'up' : 'down') + (lane > lastLane ? 'Right' : 'Left')) as SwipeDir;
        else if (d === 'hard' && lane !== lastLane && rnd() < 0.4) dir = lane > lastLane ? 'right' : 'left';
        n.d = P.dirs.includes(dir) ? dir : 'up';
      }
    }
    notes.push(n);
    const endT = n.k === 'hold' ? o.t + sus : o.t;
    const occ = new Set<number>([lane, ...(n.p?.map((q) => Math.round(q[1])) ?? [])]);
    for (const L of occ) laneFree[L] = Math.max(laneFree[L], endT + (n.k === 'hold' ? 0.12 : 0));
    lastLane = n.p ? Math.round(n.p[n.p.length - 1][1]) : lane;
    lastCent = o.centroid;
    // nota dupla: ataque forte em mais de uma faixa ao mesmo tempo
    if (P.doubleRate > 0 && n.k !== 'hold' && o.strength > 0.7 && (o.bands & 5) === 5 && rnd() < P.doubleRate * 2) {
      for (const L2 of [0, 1, 2].sort((x, y) => Math.abs(y - lane) - Math.abs(x - lane))) {
        if (L2 === lane || laneFree[L2] > o.t - P.laneGapS + 1e-6) continue;
        notes.push({ b, l: L2 as 0 | 1 | 2, k: n.k, d: n.k === 'swipe' ? n.d : undefined });
        laneFree[L2] = o.t;
        break;
      }
    }
  }
  const stageLanes = [1, 0, 2, 1, 2] as const;
  stageTimes.forEach((t, i) => notes.push({ b: round3(beatOf(t)), l: stageLanes[i % 5], k: 'stage' }));
  const raw: RawChart = {
    format: 1,
    song: songId,
    difficulty: d,
    version: `1.0.0+a${a.version ?? ANALYZER_VERSION}`,
    timing: {
      bpm: Math.round(tempo.bpm * 1e6) / 1e6,
      offset: round5(tempo.offset),
      beatsPerBar: 4,
      ...(tempo.changes.length ? { changes: tempo.changes.map((c) => ({ beat: c.beat, bpm: Math.round(c.bpm * 1e6) / 1e6 })) } : {}),
    },
    duration: round3(a.duration),
    notes: repair(notes.sort((p, q) => p.b - q.b || p.l - q.l), spb),
  };
  // garantia final: sem erros de jogabilidade
  for (let round = 0; round < 3; round++) {
    // tudo tem de ser tocável com os dois polegares
    {
      const sorted = [...raw.notes].sort((p, q) => p.b - q.b || p.l - q.l);
      const chart = parseChart({ ...raw, notes: sorted });
      const drop = thumbRepair(chart);
      raw.notes = sorted.filter((_, i) => !drop.has(chart.notes[i].index));
    }
    for (let pass = 0; pass < 6; pass++) {
      const chart = parseChart(raw);
      const bad = new Set(validateChart(chart).filter((x) => x.level === 'error').map((x) => x.noteId));
      if (!bad.size) break;
      const sorted = [...raw.notes].sort((p, q) => p.b - q.b || p.l - q.l);
      raw.notes = sorted.filter((n, i) => !bad.has(chart.notes[i]?.id) || n.k === 'stage');
    }
  }

  return raw;
}

/** Fim da partida: a música inteira se for curta; senão um ponto calmo entre 80 e 100 s. */
export function chooseEnd(a: Analysis): number {
  const full = a.duration - 1.2;
  if (a.duration <= 105) return full;
  const lo = 80, hi = Math.min(100, a.duration - 9);
  const strong = a.onsets.filter((o) => o.strength > 0.3).map((o) => o.t);
  const density = (t: number) => strong.filter((x) => x > t - 3 && x < t + 3).length / 6;
  const energy = (t: number) => {
    let s = 0, n = 0;
    for (let k = Math.floor(t - 3); k <= Math.ceil(t + 5); k++) if (a.energy[k] !== undefined) { s += a.energy[k]; n++; }
    return n ? s / n : 1;
  };
  const beats = a.beats?.length ? a.beats : [];
  const cands = beats.filter((t, i) => i % 4 === 0 && t >= lo && t <= hi);
  if (!cands.length) for (let t = lo; t <= hi; t += 2) cands.push(t);
  const maxD = Math.max(1, ...cands.map(density));
  let best = cands[0], bestSc = Infinity;
  for (const t of cands) {
    const sc = energy(t) + density(t) / maxD + (Math.abs(t - 90) / 40) * 0.3;
    if (sc < bestSc) { bestSc = sc; best = t; }
  }
  return best;
}

function occupied(n: RawNote): number[] {
  return [n.l, ...(n.p?.map((q) => Math.round(q[1])) ?? [])];
}

function repair(notes: RawNote[], spb: number): RawNote[] {
  const out: RawNote[] = [];
  // na mesma pista, duas notas precisam de ~170 ms entre elas (vídeos de referência): sem notas empilhadas
  const gap = Math.max(0.17, Math.min(0.09, spb * 0.2)) / spb;
  for (const n of notes) {
    let ok = out.every((x) => {
      const xe = x.e ?? x.b;
      return !(occupied(x).some((l) => occupied(n).includes(l)) && n.b < xe + gap - 1e-9 && n.b >= x.b);
    });
    if (ok) {
      const sim = out.filter((x) => Math.abs(x.b - n.b) < 1e-6).length;
      const holding = out.filter((x) => x.k === 'hold' && x.b < n.b - 1e-6 && (x.e ?? 0) > n.b + 1e-6).length;
      if (sim + holding + 1 > 2) ok = n.k === 'stage';
    }
    if (ok) out.push(n);
  }
  return out;
}

// batidas com 6 casas: 1 µs a 60 BPM; nada de arredondar o instante do ataque
const round3 = (v: number) => Math.round(v * 1e6) / 1e6;
const round5 = (v: number) => Math.round(v * 1e7) / 1e7;
