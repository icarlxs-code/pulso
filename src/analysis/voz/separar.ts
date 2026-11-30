// Separação da voz NO APARELHO: o mesmo modelo do servidor (MDX-Net da KUIELab, licença MIT, ONNX), rodando
// com o onnxruntime-web (MIT) — WebGPU quando o aparelho tem, senão o processador (WebAssembly).
// O modelo recebe o espectrograma da música (n_fft 6144, hop 1024, 2048 faixas, blocos de 512 quadros) e
// devolve o espectrograma da voz. Para a análise basta a magnitude da voz (sem voltar para áudio), então
// guardamos só as faixas até ~8 kHz.
import { Fft6144 } from './fft';

export const VOZ_NFFT = 6144;
export const VOZ_HOP = 1024;
export const VOZ_SR = 44100;
const DIM_F = 2048;
const DIM_T = 512;
/** Faixas guardadas da voz separada (até ~8,2 kHz: 8 harmônicos de uma voz de 1 kHz). */
export const VOZ_BINS = 1150;
/** Quadros de sobreposição entre blocos (descartados nas bordas). */
const EDGE = 16;

export interface VozEspectro {
  nFrames: number;
  bins: number;
  /** Magnitude da voz, quadro a quadro: mag[frame * bins + bin]. */
  mag: Float32Array;
  /** Como rodou: 'webgpu' ou 'wasm'. */
  backend: string;
  /** Segundos gastos na separação. */
  seconds: number;
}

export interface SepararOpcoes {
  modelUrl: string;
  /** Progresso 0..1. */
  onProgress?: (p: number) => void;
  /** Força o processador (testes). */
  forceWasm?: boolean;
  /** Chamado antes de cada bloco: devolve uma promessa que segura a separação (pausa durante a partida). */
  gate?: () => Promise<void>;
}

type Ort = typeof import('onnxruntime-web');

async function criarSessao(ort: Ort, model: ArrayBuffer, forceWasm: boolean) {
  ort.env.wasm.numThreads = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const gpu = !forceWasm && typeof navigator !== 'undefined' && 'gpu' in navigator;
  if (gpu) {
    try {
      const s = await ort.InferenceSession.create(model, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
      return { s, backend: 'webgpu' };
    } catch {
      // sem WebGPU de verdade (ou operador não suportado): processador
    }
  }
  const s = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  return { s, backend: 'wasm' };
}

/** Separa a voz (estéreo 44,1 kHz) e devolve a magnitude do espectrograma da voz. */
export async function separarVoz(left: Float32Array, right: Float32Array, model: ArrayBuffer, opts: SepararOpcoes & { ort: Ort }): Promise<VozEspectro> {
  const t0 = performance.now();
  const { ort } = opts;
  const { s, backend } = await criarSessao(ort, model, !!opts.forceWasm);
  const n = left.length;
  const nFrames = 1 + Math.floor(n / VOZ_HOP);
  const mag = new Float32Array(nFrames * VOZ_BINS);
  const fft = new Fft6144();
  const win = new Float64Array(VOZ_NFFT);
  for (let k = 0; k < VOZ_NFFT; k++) win[k] = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / VOZ_NFFT);
  const frame = new Float64Array(VOZ_NFFT);
  const re = new Float32Array(DIM_F);
  const im = new Float32Array(DIM_F);
  const input = new Float32Array(4 * DIM_F * DIM_T);
  const plane = DIM_F * DIM_T;
  const pad = VOZ_NFFT / 2;
  // amostra com reflexão nas bordas (como o STFT centrado do servidor)
  const at = (x: Float32Array, i: number) => {
    if (i < 0) i = -i;
    if (i >= n) i = 2 * n - 2 - i;
    return i < 0 || i >= n ? 0 : x[i];
  };
  const step = DIM_T - 2 * EDGE;
  const blocks = Math.max(1, Math.ceil(nFrames / step));
  for (let b = 0; b < blocks; b++) {
    if (opts.gate) await opts.gate();
    const f0 = b * step - EDGE; // primeiro quadro do bloco (pode ser negativo: completa com silêncio)
    input.fill(0);
    for (let t = 0; t < DIM_T; t++) {
      const fi = f0 + t;
      if (fi < 0 || fi >= nFrames) continue;
      const c = fi * VOZ_HOP - pad;
      for (let ch = 0; ch < 2; ch++) {
        const x = ch === 0 ? left : right;
        for (let k = 0; k < VOZ_NFFT; k++) frame[k] = at(x, c + k) * win[k];
        fft.run(frame, re, im, DIM_F);
        const baseR = ch * plane, baseI = (2 + ch) * plane;
        for (let f = 0; f < DIM_F; f++) {
          input[baseR + f * DIM_T + t] = re[f];
          input[baseI + f * DIM_T + t] = im[f];
        }
      }
    }
    const out = await s.run({ input: new ort.Tensor('float32', input, [1, 4, DIM_F, DIM_T]) });
    const pred = out[Object.keys(out)[0]].data as Float32Array;
    const keepFrom = b === 0 ? 0 : EDGE, keepTo = b === blocks - 1 ? DIM_T : DIM_T - EDGE;
    for (let t = keepFrom; t < keepTo; t++) {
      const fi = f0 + t;
      if (fi < 0 || fi >= nFrames) continue;
      const o = fi * VOZ_BINS;
      for (let f = 0; f < VOZ_BINS; f++) {
        const i = f * DIM_T + t;
        // voz mono: média dos dois canais (complexa)
        const zr = (pred[i] + pred[plane + i]) * 0.5;
        const zi = (pred[2 * plane + i] + pred[3 * plane + i]) * 0.5;
        mag[o + f] = Math.hypot(zr, zi);
      }
    }
    opts.onProgress?.((b + 1) / blocks);
  }
  await s.release?.();
  return { nFrames, bins: VOZ_BINS, mag, backend, seconds: (performance.now() - t0) / 1000 };
}
