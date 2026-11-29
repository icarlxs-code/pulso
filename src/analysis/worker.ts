// Web Worker: analisa a música e gera os charts sem travar a tela. Envia o progresso e os ataques
// encontrados ao vivo, para a tela mostrar as notas surgindo.
import { analyze } from './analyzer';
import { generateChart } from './generate';

self.onmessage = (e: MessageEvent<{ pcm: Float32Array; sampleRate: number; id: string }>) => {
  const { pcm, sampleRate, id } = e.data;
  try {
    const a = analyze(pcm, sampleRate, (p) => {
      postMessage({
        type: 'progress',
        stage: p.stage,
        p: p.p,
        onsets: p.onsets?.map((o) => ({ t: o.t, band: o.band, s: o.strength, sus: o.sustain })),
      });
    });
    postMessage({ type: 'progress', stage: 'Criando as notas…', p: 0.93 });
    const charts = {
      normal: generateChart(a, 'normal', id),
      hard: generateChart(a, 'hard', id),
      extreme: generateChart(a, 'extreme', id),
    };
    postMessage({
      type: 'done',
      analysis: { bpm: a.bpm, offset: a.offset, duration: a.duration, firstSound: a.firstSound, steady: a.steady, gridFit: a.gridFit },
      charts,
    });
  } catch (err) {
    postMessage({ type: 'error', message: (err as Error).message });
  }
};
