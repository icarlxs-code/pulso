// Web Worker: analisa a música e gera os charts sem travar a tela. Envia o progresso e os ataques
// encontrados ao vivo, para a tela mostrar as notas surgindo. No modo auditoria devolve tudo (eventos com
// tipo, confiança e grade; batidas; mapa de tempo; espectrograma e forma de onda).
import { analyze } from './analyzer';
import { generateChart } from './generate';
import { spectrogram, wavePeaks } from './spectrogram';
import { makeTestTrack } from './testbench';

type Msg =
  | { pcm: Float32Array; sampleRate: number; id: string; audit?: false }
  | { pcm?: Float32Array; sampleRate?: number; id: string; audit: true; testTrack?: string };

self.onmessage = (e: MessageEvent<Msg>) => {
  const msg = e.data;
  try {
    let pcm = msg.pcm;
    let sampleRate = msg.sampleRate ?? 44100;
    let truth: unknown = null;
    if (msg.audit && msg.testTrack) {
      const tr = makeTestTrack(msg.testTrack);
      pcm = tr.pcm;
      sampleRate = tr.sampleRate;
      truth = { events: tr.events, beats: tr.allBeats, bpm: tr.bpm, tempoVaries: tr.tempoVaries };
    }
    if (!pcm) throw new Error('Áudio ausente');
    const a = analyze(pcm, sampleRate, (p) => {
      postMessage({
        type: 'progress',
        stage: p.stage,
        p: p.p,
        onsets: msg.audit ? undefined : p.onsets?.map((o) => ({ t: o.t, band: o.band, kind: o.kind, s: o.strength, sus: o.sustain })),
      });
    });
    postMessage({ type: 'progress', stage: 'Criando as notas…', p: 0.93 });
    const charts = {
      normal: generateChart(a, 'normal', msg.id),
      hard: generateChart(a, 'hard', msg.id),
      extreme: generateChart(a, 'extreme', msg.id),
    };
    if (msg.audit) {
      postMessage({ type: 'progress', stage: 'Desenhando o espectrograma…', p: 0.96 });
      postMessage({
        type: 'done',
        analysis: { ...a, energy: undefined },
        charts,
        spec: spectrogram(pcm, sampleRate),
        wave: wavePeaks(pcm),
        pcm: msg.testTrack ? pcm : undefined,
        sampleRate,
        truth,
      });
      return;
    }
    postMessage({
      type: 'done',
      analysis: {
        bpm: a.bpm,
        offset: a.offset,
        duration: a.duration,
        firstSound: a.firstSound,
        steady: a.steady,
        gridFit: a.gridFit,
        version: a.version,
        tempoChanges: a.tempo.changes.length,
      },
      charts,
    });
  } catch (err) {
    postMessage({ type: 'error', message: (err as Error).message });
  }
};
