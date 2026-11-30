// Análise da voz separada, no aparelho: sílabas (o ritmo do canto) e notas sustentadas ("aaaaaa" = uma nota
// longa do começo ao fim). Trabalha direto na magnitude do espectrograma da voz (n_fft 6144, hop 1024).
// Mesmo algoritmo validado em Python contra as notas sustentadas medidas com pYIN na voz separada.
import type { MotorEvento } from '../motor';
import { VOZ_HOP, VOZ_NFFT, VOZ_SR, type VozEspectro } from './separar';

export const VOZ_PARAMS = {
  /** Duração mínima de uma nota sustentada (s). */
  minimo: 0.45,
  /** Salto de altura que separa duas notas (semitons). */
  salto: 1.3,
  /** Energia mínima da voz (fração do pico de 95%). */
  limiarE: 0.1,
  /** Quanto a altura principal precisa se destacar (voz afinada, não ruído). */
  pico: 2.8,
  /** Quadros ruins seguidos que encerram a nota. */
  falta: 3,
  /** Queda de volume que encerra a nota (fração do pico recente). */
  queda: 0.35,
  /**
   * Voz forte (acima desta fração do pico recente): nota aguda com vibrato forte faz a altura "piscar" (o
   * detector perde a voz por instantes); enquanto o volume segue forte, a nota aguenta até `faltaForte` quadros.
   */
  forte: 0.3,
  faltaForte: 5,
};

const FR = VOZ_HOP / VOZ_SR;
const binOf = (hz: number) => (hz * VOZ_NFFT) / VOZ_SR;

function percentile(a: Float32Array | number[], q: number): number {
  const s = Array.from(a).sort((x, y) => x - y);
  if (!s.length) return 0;
  return s[Math.min(s.length - 1, Math.max(0, Math.floor((q / 100) * (s.length - 1))))];
}

interface Quadros {
  rms: Float32Array;
  midi: Float32Array;
  pico: Float32Array;
  flux: Float32Array;
  onset: Float32Array;
}

/** Medidas por quadro: volume, altura (soma de harmônicos), quanto ela se destaca, mudança de timbre, ataque. */
export function quadros(v: VozEspectro): Quadros {
  const { nFrames: n, bins, mag } = v;
  const rms = new Float32Array(n);
  const midi = new Float32Array(n);
  const pico = new Float32Array(n);
  const flux = new Float32Array(n);
  const onset = new Float32Array(n);
  const b80 = Math.floor(binOf(80)), b5k = Math.min(bins - 1, Math.ceil(binOf(5000)));
  for (let f = 0; f < n; f++) {
    let e = 0;
    const o = f * bins;
    for (let k = b80; k < b5k; k++) e += mag[o + k] * mag[o + k];
    rms[f] = Math.sqrt(e);
  }
  // escala do log (como o protótipo: p99 da magnitude, numa amostra)
  const sample: number[] = [];
  for (let i = 0; i < mag.length; i += 97) sample.push(mag[i]);
  const p99 = percentile(sample, 99) + 1e-9;
  const scale = 50 / p99;
  // candidatos de altura: MIDI 43..96 em passos de 0,1 (até Dó 7: notas agudas esticadas, belting e falsete;
  // antes ia só até 85 e a nota mais alta da música — a mais marcante — ficava de fora)
  const nc = 530;
  const cand = new Float32Array(nc);
  const idx: Float32Array[] = [];
  for (let c = 0; c < nc; c++) {
    cand[c] = 43 + c * 0.1;
    const f0 = 440 * Math.pow(2, (cand[c] - 69) / 12);
    const hs = new Float32Array(8);
    for (let h = 1; h <= 8; h++) hs[h - 1] = binOf(f0 * h);
    idx.push(hs);
  }
  const L = new Float32Array(bins);
  // bandas de timbre (24, geométricas de 100 Hz a 8 kHz)
  const NB = 24;
  const edges: number[] = [];
  for (let i = 0; i <= NB; i++) edges.push(binOf(100 * Math.pow(80, i / NB)));
  const bandPrev2 = new Float32Array(NB), bandPrev1 = new Float32Array(NB), band = new Float32Array(NB);
  const prevLog = new Float32Array(bins);
  for (let f = 0; f < n; f++) {
    const o = f * bins;
    for (let k = 0; k < bins; k++) L[k] = Math.log1p(mag[o + k] * scale);
    let best = 0, bestC = 0, sum = 0;
    for (let c = 0; c < nc; c++) {
      const hs = idx[c];
      let s = 0, w = 1;
      for (let h = 0; h < 8; h++) {
        const x = hs[h];
        if (x >= bins - 2) break;
        const i0 = x | 0, fr = x - i0;
        s += w * (L[i0] * (1 - fr) + L[i0 + 1] * fr);
        w *= 0.85;
      }
      sum += s;
      if (s > best) {
        best = s;
        bestC = c;
      }
    }
    midi[f] = cand[bestC];
    pico[f] = best / (sum / nc + 1e-9);
    // timbre: energia (log) por banda, sem a média; distância de cosseno para 2 quadros atrás
    let mean = 0;
    for (let b = 0; b < NB; b++) {
      const a = Math.floor(edges[b]), z = Math.max(a + 1, Math.floor(edges[b + 1]));
      let e = 0;
      for (let k = a; k < Math.min(z, bins); k++) e += mag[o + k];
      band[b] = Math.log(e / (z - a) + 1e-6);
      mean += band[b];
    }
    mean /= NB;
    let nn = 0;
    for (let b = 0; b < NB; b++) {
      band[b] -= mean;
      nn += band[b] * band[b];
    }
    nn = Math.sqrt(nn) + 1e-9;
    for (let b = 0; b < NB; b++) band[b] /= nn;
    if (f >= 2) {
      let dot = 0;
      for (let b = 0; b < NB; b++) dot += band[b] * bandPrev2[b];
      flux[f] = 1 - dot;
    }
    bandPrev2.set(bandPrev1);
    bandPrev1.set(band);
    // ataque: aumento de energia (log) entre 150 Hz e 5 kHz
    let on = 0;
    for (let k = Math.floor(binOf(150)); k < b5k; k++) {
      const d = L[k] - prevLog[k];
      if (d > 0) on += d;
    }
    onset[f] = on;
    prevLog.set(L);
  }
  return { rms, midi, pico, flux, onset };
}

export interface Sustentada {
  t: number;
  fim: number;
  altura: number;
  alturaFim: number;
}

/** Notas sustentadas da voz (vogal esticada). */
export function sustentadas(q: Quadros, P = VOZ_PARAMS): Sustentada[] {
  const { rms, midi, pico, flux } = q;
  const n = rms.length;
  const pos: number[] = [];
  for (let i = 0; i < n; i++) if (rms[i] > 0) pos.push(rms[i]);
  const ref = percentile(pos, 95) + 1e-9;
  const voz = new Uint8Array(n);
  const fv: number[] = [];
  for (let i = 0; i < n; i++) {
    voz[i] = rms[i] > ref * P.limiarE && pico[i] > P.pico ? 1 : 0;
    if (voz[i]) fv.push(flux[i]);
  }
  if (fv.length < 10) return [];
  const lim = percentile(fv, 85);
  const out: Sustentada[] = [];
  let i = 0;
  const median = (a: number[]) => {
    const s = [...a].sort((x, y) => x - y);
    return s[s.length >> 1];
  };
  // distância de altura sem contar oitava: em nota aguda o detector às vezes lê uma oitava abaixo (erro de
  // oitava), e isso não pode quebrar a nota longa
  const dist = (a: number, b: number) => {
    const d = Math.abs(a - b) % 12;
    return Math.min(d, 12 - d);
  };
  while (i < n) {
    if (!voz[i]) {
      i++;
      continue;
    }
    let j = i, k = i + 1, ruim = 0, pk = rms[i];
    const buf = [midi[i]];
    while (k < n) {
      pk = Math.max(pk * 0.99, rms[k]);
      const med = median(buf.slice(-10));
      const forte = rms[k] > pk * P.forte && rms[k] > ref * 0.15;
      const quebra = !voz[k] || rms[k] < pk * P.queda || (flux[k] > lim && dist(midi[k], med) > 0.6);
      const salto = voz[k] && dist(midi[k], med) > P.salto && dist(midi[Math.min(n - 1, k + 1)], med) > P.salto;
      if (salto) break;
      ruim = quebra ? ruim + 1 : 0;
      if (ruim >= (forte ? P.faltaForte : P.falta)) break;
      if (!quebra) {
        j = k;
        buf.push(midi[k]);
      }
      k++;
    }
    if ((j - i) * FR >= P.minimo) {
      const qn = Math.max(1, Math.floor(buf.length / 3));
      out.push({ t: i * FR, fim: (j + 1) * FR, altura: median(buf.slice(0, qn)), alturaFim: median(buf.slice(-qn)) });
    }
    i = Math.max(j, i) + 1;
  }
  return out;
}

/** Sílabas: picos de ataque com a voz presente (o ritmo do canto). */
export function silabas(q: Quadros): { t: number; forca: number; i: number }[] {
  const { rms, onset, pico } = q;
  const n = rms.length;
  const pos: number[] = [];
  for (let i = 0; i < n; i++) if (rms[i] > 0) pos.push(rms[i]);
  const ref = percentile(pos, 95) + 1e-9;
  const on: number[] = [];
  for (let i = 0; i < n; i++) if (rms[i] > ref * 0.1) on.push(onset[i]);
  const p90 = percentile(on, 90) + 1e-9;
  const out: { t: number; forca: number; i: number }[] = [];
  const W = 4; // ~93 ms
  for (let i = 1; i < n - 1; i++) {
    if (rms[i] < ref * 0.1 && rms[Math.min(n - 1, i + 2)] < ref * 0.12) continue;
    let mx = true, mean = 0, c = 0;
    for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) {
      if (onset[k] > onset[i]) mx = false;
      mean += onset[k];
      c++;
    }
    mean /= c;
    if (!mx || onset[i] < p90 * 0.35 || onset[i] < mean * 1.4) continue;
    if (out.length && (i - out[out.length - 1].i) * FR < 0.07) continue;
    const forca = Math.min(1, 0.5 * Math.min(1, onset[i] / p90) + 0.5 * Math.min(1, rms[Math.min(n - 1, i + 2)] / ref)) * (pico[Math.min(n - 1, i + 2)] > 2 ? 1 : 0.7);
    out.push({ t: i * FR, forca, i });
  }
  return out;
}

/**
 * Eventos da voz no formato do motor (o mesmo que o servidor gera), para o gerador de charts: sílabas com
 * instante, fim e altura; a sílaba que abre uma vogal esticada vira nota longa até o fim dela.
 */
export function eventosVoz(v: VozEspectro, P = VOZ_PARAMS): MotorEvento[] {
  const q = quadros(v);
  const sus = sustentadas(q, P);
  const sil = silabas(q);
  const ev: MotorEvento[] = sil.map((s, k) => {
    const next = sil[k + 1]?.t ?? s.t + 0.5;
    // altura: mediana dos quadros da sílaba com voz afinada
    const a: number[] = [];
    for (let f = s.i + 1; f < Math.min(q.midi.length, Math.round(next / FR)); f++) if (q.pico[f] > P.pico) a.push(q.midi[f]);
    a.sort((x, y) => x - y);
    return {
      t: s.t,
      fim: Math.min(next, s.t + 2),
      fonte: 'vocals',
      tipo: 'vocal',
      forca: s.forca,
      confianca: 0.55 + 0.35 * s.forca,
      altura: a.length ? a[a.length >> 1] : null,
      silaba: true,
    };
  });
  for (const s of sus) {
    // a sílaba que abre a vogal (até 0,3 s antes do começo da nota sustentada)
    let dono = -1;
    for (let k = 0; k < ev.length; k++) {
      if (ev[k].t >= s.t - 0.3 && ev[k].t <= s.t + 0.12 && (dono < 0 || Math.abs(ev[k].t - s.t) < Math.abs(ev[dono].t - s.t))) dono = k;
    }
    if (dono < 0) {
      ev.push({ t: s.t, fonte: 'vocals', tipo: 'vocal', forca: 0.5, confianca: 0.6, silaba: true });
      dono = ev.length - 1;
    }
    const d = ev[dono];
    Object.assign(d, { fim: s.fim, duracao: s.fim - d.t, altura: s.altura, alturaFim: s.alturaFim, estabilidade: 1, sustentada: true, vogalLonga: true });
    d.confianca = Math.max(d.confianca, 0.6);
    // pedaços dentro da vogal (vibrato, ondas de volume) saem
    for (let k = ev.length - 1; k >= 0; k--) if (k !== dono && ev[k].t > d.t + 0.06 && ev[k].t < s.fim - 0.02) ev.splice(k, 1);
  }
  ev.sort((a, b) => a.t - b.t);
  return ev;
}
