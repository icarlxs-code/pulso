// Auditoria de sincronia (ferramenta interna): forma de onda, espectrograma, batidas, compassos, eventos
// detectados, notas das 3 pistas e o desvio de cada toque da última partida. Reprodução normal e lenta,
// passos de 1/10/100 ms e de uma batida, cliques nas notas para conferir de ouvido.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { back } from '../app/nav';
import { audio, useApp } from '../app/store';
import type { Analysis, Onset } from '../analysis/analyzer';
import { matchTimes, mergeClose } from '../analysis/metrics';
import type { Spectrogram } from '../analysis/spectrogram';
import { TEST_TRACK_IDS, type TruthEvent } from '../analysis/testbench';
import { audioUrl, loadChart } from '../data/catalog';
import { detectDecoderShift } from '../game/audio/AudioEngine';
import { lastRun } from '../game/GameController';
import { parseChart, type RawChart } from '../game/engine/chart';
import { timeToBeat } from '../game/engine/timing';
import type { Chart, Difficulty, Note } from '../game/engine/types';
import { Button, ScreenHeader } from '../ui/components';

type Source = { kind: 'test'; id: string } | { kind: 'song'; id: string };

interface Loaded {
  title: string;
  buffer: AudioBuffer;
  /** Deslocamento do decodificador (s): o tempo do chart t toca na posição t + shift do buffer. */
  shift: number;
  analysis: Analysis;
  generated: Record<Difficulty, Chart>;
  published: Partial<Record<Difficulty, Chart>>;
  spec: Spectrogram;
  wave: { block: number; min: Float32Array; max: Float32Array };
  sampleRate: number;
  truth: { events: TruthEvent[]; beats: number[] } | null;
}

const KIND_LABEL: Record<string, string> = {
  kick: 'Bumbo', snare: 'Caixa', hihat: 'Chimbal', cymbal: 'Prato', bass: 'Baixo', melodic: 'Melódico', other: 'Outro',
  crash: 'Prato', melody: 'Melódico',
};
const KIND_COLOR: Record<string, string> = {
  kick: '#ff5b7f', snare: '#ffb547', hihat: '#5ee0ff', cymbal: '#9fe8ff', bass: '#c86bff', melodic: '#7dff9b', other: '#bbbbbb',
  crash: '#9fe8ff', melody: '#7dff9b',
};
const RATES = [1, 0.5, 0.25];

export function Audit() {
  const catalog = useApp((s) => s.catalog);
  const [source, setSource] = useState<Source>({ kind: 'test', id: TEST_TRACK_IDS[0].id });
  const [diff, setDiff] = useState<Difficulty>('hard');
  const [chartKind, setChartKind] = useState<'published' | 'generated'>('published');
  const [data, setData] = useState<Loaded | null>(null);
  const [status, setStatus] = useState<string>('');
  const [err, setErr] = useState<string | null>(null);
  const [pos, setPos] = useState(0);
  const [span, setSpan] = useState(4);
  const [rate, setRate] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [clickNotes, setClickNotes] = useState(true);
  const [clickBeats, setClickBeats] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const player = useRef<{ src: AudioBufferSourceNode; startCtx: number; startPos: number; rate: number } | null>(null);
  const posRef = useRef(0);
  const raf = useRef(0);
  const scheduled = useRef(new Set<string>());

  // ---------------------------------------------------------------- carregar
  const load = useCallback(async (src: Source) => {
    stop();
    setData(null);
    setErr(null);
    setStatus('Preparando…');
    try {
      const ctx = await audio.ensure();
      const worker = new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
      let buffer: AudioBuffer | null = null;
      let shift = 0;
      let title = '';
      const published: Partial<Record<Difficulty, Chart>> = {};
      const msg: Record<string, unknown> = { audit: true, id: src.id };
      if (src.kind === 'test') {
        msg.testTrack = src.id;
        title = TEST_TRACK_IDS.find((t) => t.id === src.id)?.title ?? src.id;
      } else {
        const song = catalog.find((s) => s.id === src.id);
        if (!song) throw new Error('Música não encontrada');
        title = song.title;
        setStatus('Baixando o áudio…');
        const res = await fetch(audioUrl(song));
        buffer = await ctx.decodeAudioData(await res.arrayBuffer());
        shift = song.local ? 0 : detectDecoderShift(buffer, song.firstSound);
        for (const d of ['normal', 'hard', 'extreme'] as Difficulty[]) {
          published[d] = await loadChart(song, d).catch(() => undefined);
        }
        const mono = new Float32Array(buffer.length);
        for (let c = 0; c < buffer.numberOfChannels; c++) {
          const ch = buffer.getChannelData(c);
          for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buffer.numberOfChannels;
        }
        // remove o deslocamento do decodificador para que o tempo da análise seja o tempo do chart
        const off = Math.round(shift * buffer.sampleRate);
        msg.pcm = off > 0 ? mono.subarray(off) : mono;
        msg.sampleRate = buffer.sampleRate;
      }
      const done = await new Promise<{
        analysis: Analysis; charts: Record<Difficulty, RawChart>; spec: Spectrogram;
        wave: Loaded['wave']; pcm?: Float32Array; sampleRate: number; truth: Loaded['truth'];
      }>((resolve, reject) => {
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'progress') setStatus(m.stage);
          else if (m.type === 'done') resolve(m);
          else if (m.type === 'error') reject(new Error(m.message));
        };
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage(msg);
      });
      worker.terminate();
      if (!buffer && done.pcm) {
        buffer = ctx.createBuffer(1, done.pcm.length, done.sampleRate);
        buffer.copyToChannel(done.pcm as Float32Array<ArrayBuffer>, 0);
      }
      if (!buffer) throw new Error('Áudio indisponível');
      const generated = {
        normal: parseChart(done.charts.normal),
        hard: parseChart(done.charts.hard),
        extreme: parseChart(done.charts.extreme),
      };
      setData({ title, buffer, shift, analysis: done.analysis, generated, published, spec: done.spec, wave: done.wave, sampleRate: done.sampleRate, truth: done.truth });
      setChartKind(src.kind === 'test' ? 'generated' : 'published');
      posRef.current = Math.max(0, (done.analysis.firstSound ?? 0) - 0.3);
      setPos(posRef.current);
      setStatus('');
    } catch (e) {
      setErr((e as Error).message);
      setStatus('');
    }
  }, [catalog]);

  useEffect(() => {
    void load(source);
    return () => stop();
  }, [source]);

  const chart: Chart | null = data ? (chartKind === 'published' ? (data.published[diff] ?? data.generated[diff]) : data.generated[diff]) : null;
  const run = lastRun && chart && lastRun.songId === source.id && lastRun.difficulty === diff ? lastRun : null;

  // ---------------------------------------------------------------- reprodução
  function songNow(): number {
    const p = player.current;
    const ctx = audio.context;
    if (!p || !ctx) return posRef.current;
    const ts = ctx.getOutputTimestamp?.();
    const ctxOut = ts && ts.contextTime ? ts.contextTime + (performance.now() - (ts.performanceTime ?? performance.now())) / 1000 : ctx.currentTime - (ctx.outputLatency || 0);
    return p.startPos + Math.max(0, ctxOut - p.startCtx) * p.rate;
  }

  function stop() {
    cancelAnimationFrame(raf.current);
    if (player.current) {
      posRef.current = songNow();
      try { player.current.src.stop(); } catch { /* já parado */ }
      player.current.src.disconnect();
      player.current = null;
    }
    scheduled.current.clear();
    setPlaying(false);
  }

  async function play() {
    if (!data) return;
    const ctx = await audio.ensure();
    stop();
    const src = ctx.createBufferSource();
    src.buffer = data.buffer;
    src.playbackRate.value = rate;
    src.connect(ctx.destination);
    const startCtx = ctx.currentTime + 0.08;
    src.start(startCtx, Math.max(0, posRef.current + data.shift));
    player.current = { src, startCtx, startPos: posRef.current, rate };
    setPlaying(true);
    const tick = () => {
      const t = songNow();
      posRef.current = t;
      setPos(t);
      scheduleClicks(t);
      if (t > data.buffer.duration) stop();
      else raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  /** Agenda cliques nas notas/batidas da próxima janela, no relógio do áudio (não no do desenho). */
  function scheduleClicks(t: number) {
    const p = player.current;
    if (!p || !chart || !data) return;
    const ahead = 0.25 * p.rate;
    const add = (key: string, at: number, sfx: 'tap' | 'tick') => {
      if (at < t || at > t + ahead || scheduled.current.has(key)) return;
      scheduled.current.add(key);
      audio.playSfx(sfx, 'ui', p.startCtx + (at - p.startPos) / p.rate);
    };
    if (clickNotes) for (const n of chart.notes) {
      if (n.t > t + ahead) break;
      add(`n${n.id}`, n.t, 'tap');
    }
    if (clickBeats) for (const b of data.analysis.beats) {
      if (b > t + ahead) break;
      add(`b${b}`, b, 'tick');
    }
  }

  const seek = (t: number) => {
    const was = playing;
    stop();
    posRef.current = Math.max(0, Math.min(data?.buffer.duration ?? 0, t));
    setPos(posRef.current);
    if (was) void play();
  };

  const beatStep = (dir: 1 | -1) => {
    if (!data) return;
    const bs = data.analysis.beats;
    const cur = posRef.current;
    const target = dir > 0 ? bs.find((b) => b > cur + 0.001) : [...bs].reverse().find((b) => b < cur - 0.001);
    if (target !== undefined) seek(target);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const step = e.shiftKey ? 0.1 : e.altKey ? 0.001 : 0.01;
      if (e.key === 'ArrowRight') { e.preventDefault(); seek(posRef.current + step); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(posRef.current - step); }
      else if (e.key === ' ') { e.preventDefault(); if (playing) stop(); else void play(); }
      else if (e.key === '.') beatStep(1);
      else if (e.key === ',') beatStep(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------------------------------------------------------------- medidas
  const metrics = useMemo(() => {
    if (!data) return null;
    const det = data.analysis.onsets.map((o) => o.t);
    const out: { label: string; value: string }[] = [];
    const tempo = data.analysis.tempo;
    out.push({ label: 'BPM', value: `${data.analysis.bpm.toFixed(2)}${tempo.changes.length ? ` (${tempo.changes.length} mudanças)` : ' (constante)'}` });
    out.push({ label: 'Eventos', value: String(det.length) });
    out.push({ label: 'Batidas', value: String(data.analysis.beats.length) });
    out.push({ label: 'Algoritmo', value: `v${data.analysis.version}` });
    if (data.truth) {
      const truth = mergeClose(data.truth.events.map((e) => e.t));
      const m = matchTimes(det, truth, 0.05);
      const b = matchTimes(data.analysis.beats, data.truth.beats, 0.07);
      out.push({ label: 'Ataques achados', value: `${(m.recall * 100).toFixed(0)}% · ${(m.precision * 100).toFixed(0)}% certos` });
      out.push({ label: 'Erro dos ataques', value: `mediana ${m.medianMs.toFixed(1)} ms · p95 ${m.p95AbsMs.toFixed(1)} ms` });
      out.push({ label: 'Batidas certas', value: `${(b.recall * 100).toFixed(0)}% · p95 ${b.p95AbsMs.toFixed(1)} ms` });
      out.push({ label: 'Deriva', value: `${m.driftMsPerMin.toFixed(1)} ms/min` });
    }
    if (chart) {
      const nt = chart.notes.filter((n) => n.kind !== 'stage').map((n) => n.t);
      const m = matchTimes(mergeClose(nt, 0.0005), det, 0.05);
      out.push({ label: 'Notas × ataques', value: `${(m.precision * 100).toFixed(0)}% a ≤50 ms · p95 ${m.p95AbsMs.toFixed(1)} ms` });
    }
    if (run) {
      const hits = run.hits.filter((h) => h.judgment !== 'miss');
      const d = hits.map((h) => h.deltaMs).sort((a, b) => a - b);
      if (d.length) out.push({ label: 'Última partida', value: `${hits.length} toques · mediana ${d[Math.floor(d.length / 2)].toFixed(1)} ms` });
    }
    return out;
  }, [data, chart, run]);

  // ---------------------------------------------------------------- desenho
  useEffect(() => {
    const cv = canvasRef.current, wrap = wrapRef.current;
    if (!cv || !wrap || !data) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = wrap.clientWidth;
    const rows = { ruler: 20, wave: 64, spec: 120, events: 54, truth: data.truth ? 18 : 0, notes: 60, hits: run ? 34 : 0 };
    const H = Object.values(rows).reduce((a, b) => a + b + 4, 0);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.height = `${H}px`;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const col = {
      bg: css.getPropertyValue('--c-bg').trim() || '#0b0b12',
      surface: css.getPropertyValue('--c-surface').trim() || '#16161f',
      line: css.getPropertyValue('--c-line').trim() || '#2a2a36',
      text: css.getPropertyValue('--c-text').trim() || '#fff',
      text2: css.getPropertyValue('--c-text-2').trim() || '#aaa',
      brand: css.getPropertyValue('--c-brand').trim() || '#a855f7',
    };
    const t0 = pos - span * 0.35, t1 = t0 + span;
    const X = (t: number) => ((t - t0) / span) * W;
    g.fillStyle = col.bg;
    g.fillRect(0, 0, W, H);
    let y = 0;
    const row = (h: number, label?: string) => {
      const top = y;
      g.fillStyle = col.surface;
      g.fillRect(0, top, W, h);
      if (label) {
        g.fillStyle = col.text2;
        g.font = '10px system-ui, sans-serif';
        g.fillText(label, 4, top + 11);
      }
      y += h + 4;
      return top;
    };
    // régua
    const rTop = row(rows.ruler);
    g.fillStyle = col.text2;
    g.font = '10px ui-monospace, monospace';
    // passo da régua: rótulos a pelo menos ~56 px de distância
    const stepS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((st) => (st / span) * W >= 56) ?? 5;
    for (let t = Math.ceil(t0 / stepS) * stepS; t < t1; t += stepS) {
      const x = X(t);
      g.fillRect(x, rTop + 14, 1, 6);
      g.fillText(t.toFixed(stepS < 0.1 ? 2 : stepS < 1 ? 1 : 0), x + 2, rTop + 11);
    }
    // forma de onda
    const wTop = row(rows.wave, 'Onda');
    const wv = data.wave;
    g.fillStyle = col.text2;
    const mid = wTop + rows.wave / 2;
    for (let px = 0; px < W; px++) {
      const ta = t0 + (px / W) * span, tb = t0 + ((px + 1) / W) * span;
      const ia = Math.max(0, Math.floor(((ta + data.shift) * data.sampleRate) / wv.block));
      const ib = Math.min(wv.min.length, Math.ceil(((tb + data.shift) * data.sampleRate) / wv.block));
      let lo = 0, hi = 0;
      for (let i = ia; i < ib; i++) { lo = Math.min(lo, wv.min[i]); hi = Math.max(hi, wv.max[i]); }
      g.fillRect(px, mid - hi * (rows.wave / 2), 1, Math.max(1, (hi - lo) * (rows.wave / 2)));
    }
    // espectrograma (grave embaixo)
    const sTop = row(rows.spec, 'Espectro');
    const sp = data.spec;
    const img = g.createImageData(Math.max(1, Math.round(W)), rows.spec);
    for (let px = 0; px < img.width; px++) {
      const t = t0 + (px / img.width) * span;
      const c = Math.floor(t / sp.hop);
      if (c < 0 || c >= sp.cols) continue;
      for (let py = 0; py < rows.spec; py++) {
        const b = Math.floor(((rows.spec - 1 - py) / rows.spec) * sp.bands);
        const v = sp.data[c * sp.bands + b] / 255;
        const k = (py * img.width + px) * 4;
        const e = Math.pow(v, 2.2);
        img.data[k] = Math.round(255 * Math.min(1, e * 1.6));
        img.data[k + 1] = Math.round(255 * Math.min(1, Math.max(0, e * 1.6 - 0.5)));
        img.data[k + 2] = Math.round(255 * Math.min(1, 0.25 + e));
        img.data[k + 3] = 255;
      }
    }
    // a imagem é montada num canvas auxiliar e desenhada na escala da tela (putImageData ignora a escala)
    const tmp = document.createElement('canvas');
    tmp.width = img.width;
    tmp.height = img.height;
    tmp.getContext('2d')!.putImageData(img, 0, 0);
    g.drawImage(tmp, 0, sTop, W, rows.spec);
    // eventos detectados (3 faixas)
    const eTop = row(rows.events, 'Eventos');
    const bandY: Record<string, number> = { low: eTop + 44, mid: eTop + 30, high: eTop + 16 };
    for (const o of data.analysis.onsets) {
      if (o.t < t0 - 0.05 || o.t > t1) continue;
      const x = X(o.t);
      g.globalAlpha = 0.35 + 0.65 * (o.confidence ?? o.strength);
      g.fillStyle = KIND_COLOR[o.kind ?? 'other'];
      g.fillRect(x - 1, bandY[o.band] - 5, 2, 10);
      if (o.sustain > 0.15) g.fillRect(x, bandY[o.band] - 1, X(o.t + o.sustain) - x, 2);
    }
    g.globalAlpha = 1;
    // gabarito
    if (data.truth) {
      const tTop = row(rows.truth, 'Gabarito');
      for (const e of data.truth.events) {
        if (e.t < t0 || e.t > t1) continue;
        g.fillStyle = KIND_COLOR[e.kind];
        g.fillRect(X(e.t) - 1, tTop + 4, 2, rows.truth - 8);
      }
    }
    // notas nas 3 pistas
    const nTop = row(rows.notes, 'Notas');
    if (chart) {
      const laneY = (l: number) => nTop + 14 + l * 15;
      for (const n of chart.notes) {
        const end = n.kind === 'hold' ? n.end : n.t;
        if (end < t0 || n.t > t1) continue;
        drawNote(g, n, X, laneY, col.brand);
      }
    }
    // toques da última partida
    if (run) {
      const hTop = row(rows.hits, 'Toques');
      const midH = hTop + rows.hits / 2;
      g.fillStyle = col.line;
      g.fillRect(0, midH, W, 1);
      for (const h of run.hits) {
        if (h.expected < t0 || h.expected > t1) continue;
        const x = X(h.expected);
        g.fillStyle = h.judgment === 'miss' ? '#ff5b5b' : h.judgment === 'perfectPlus' ? '#7dff9b' : h.judgment === 'perfect' ? '#5ee0ff' : '#ffb547';
        const dy = Math.max(-1, Math.min(1, h.deltaMs / 80)) * (rows.hits / 2 - 3);
        g.fillRect(x - 1, Math.min(midH, midH + dy), 3, Math.max(2, Math.abs(dy)));
        g.fillRect(X(h.actual) - 2, midH + dy - 2, 4, 4);
      }
    }
    // batidas e compassos sobre tudo
    const beats = data.analysis.beats;
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i];
      if (b < t0 || b > t1) continue;
      const bar = i % 4 === 0;
      g.fillStyle = bar ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.12)';
      g.fillRect(X(b), rows.ruler + 4, bar ? 1.5 : 1, H - rows.ruler - 4);
      if (bar) {
        g.fillStyle = col.text;
        g.font = '10px ui-monospace, monospace';
        g.fillText(String(i / 4 + 1), X(b) + 3, rTop + 20 - 2 + 0);
      }
    }
    // cursor
    g.fillStyle = col.brand;
    g.fillRect(X(pos) - 1, 0, 2, H);
  }, [data, pos, span, chart, run]);

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t0 = posRef.current - span * 0.35;
    seek(t0 + ((e.clientX - r.left) / r.width) * span);
  };

  // ---------------------------------------------------------------- painel do instante
  const near = useMemo(() => {
    if (!data) return null;
    const ev = nearest(data.analysis.onsets, pos, (o) => o.t);
    const note = chart ? nearest(chart.notes, pos, (n) => n.t) : null;
    const noteOnset = note ? nearest(data.analysis.onsets, note.t, (o) => o.t) : null;
    const hit = run ? nearest(run.hits, pos, (h) => h.expected) : null;
    const tempo = data.analysis.tempo;
    const beat = timeToBeat(tempo, pos);
    const beatI = Math.floor(beat + 1e-6);
    const bpmNow = (() => {
      const bs = data.analysis.beats;
      const i = bs.findIndex((b) => b > pos);
      return i > 0 ? 60 / (bs[i] - bs[i - 1]) : data.analysis.bpm;
    })();
    return { ev, note, noteOnset, hit, beat, bar: Math.floor(beatI / 4) + 1, beatInBar: (((beatI % 4) + 4) % 4) + 1, bpmNow };
  }, [data, chart, pos, run]);

  const songs = catalog;
  return (
    <main className="screen audit">
      <ScreenHeader title="Auditoria de sincronia" onBack={() => { stop(); back(); }} />
      <div className="audit__controls">
        <label className="audit__field">
          <span>Faixa</span>
          <select
            id="audit-source"
            value={`${source.kind}:${source.id}`}
            onChange={(e) => {
              const [kind, ...rest] = e.target.value.split(':');
              setSource({ kind: kind as Source['kind'], id: rest.join(':') });
            }}
          >
            <optgroup label="Faixas de teste (com gabarito)">
              {TEST_TRACK_IDS.map((t) => (
                <option key={t.id} value={`test:${t.id}`}>{t.title}</option>
              ))}
            </optgroup>
            <optgroup label="Músicas do jogo">
              {songs.map((s) => (
                <option key={s.id} value={`song:${s.id}`}>{s.title}</option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="audit__field">
          <span>Nível</span>
          <select id="audit-diff" value={diff} onChange={(e) => setDiff(e.target.value as Difficulty)}>
            <option value="normal">Normal</option>
            <option value="hard">Difícil</option>
            <option value="extreme">Extremo</option>
          </select>
        </label>
        {source.kind === 'song' && (
          <label className="audit__field">
            <span>Chart</span>
            <select id="audit-chart" value={chartKind} onChange={(e) => setChartKind(e.target.value as 'published' | 'generated')}>
              <option value="published">Publicado</option>
              <option value="generated">Gerado agora pelo analisador</option>
            </select>
          </label>
        )}
      </div>

      {source.kind === 'test' && (
        <p className="prose">{TEST_TRACK_IDS.find((t) => t.id === source.id)?.description}</p>
      )}
      {status && <p className="prose" role="status">{status}</p>}
      {err && <p className="banner" role="alert">Não foi possível abrir: {err}</p>}

      <div className="audit__view" ref={wrapRef}>
        <canvas ref={canvasRef} className="audit__canvas" onClick={onCanvasClick} role="img" aria-label="Linha do tempo: onda, espectro, eventos, notas e toques" />
      </div>

      <div className="audit__transport">
        <Button variant="secondary" onClick={() => seek(pos - 0.1)} disabled={!data}>−100 ms</Button>
        <Button variant="secondary" onClick={() => seek(pos - 0.01)} disabled={!data}>−10</Button>
        <Button variant="secondary" onClick={() => beatStep(-1)} disabled={!data}>◀ batida</Button>
        <Button onClick={() => (playing ? stop() : void play())} disabled={!data}>{playing ? 'Pausar' : 'Tocar'}</Button>
        <Button variant="secondary" onClick={() => beatStep(1)} disabled={!data}>batida ▶</Button>
        <Button variant="secondary" onClick={() => seek(pos + 0.01)} disabled={!data}>+10</Button>
        <Button variant="secondary" onClick={() => seek(pos + 0.1)} disabled={!data}>+100 ms</Button>
      </div>
      <div className="audit__transport">
        <div className="audit__seg" role="group" aria-label="Velocidade">
          {RATES.map((r) => (
            <button key={r} type="button" className={r === rate ? 'is-on' : ''} onClick={() => { stop(); setRate(r); }}>
              {r === 1 ? '1×' : `${r}×`}
            </button>
          ))}
        </div>
        <div className="audit__seg" role="group" aria-label="Zoom">
          {[1, 2, 4, 8, 20].map((z) => (
            <button key={z} type="button" className={z === span ? 'is-on' : ''} onClick={() => setSpan(z)}>{z} s</button>
          ))}
        </div>
        <label className="audit__check"><input id="audit-click-notes" type="checkbox" checked={clickNotes} onChange={(e) => setClickNotes(e.target.checked)} /> Clique nas notas</label>
        <label className="audit__check"><input id="audit-click-beats" type="checkbox" checked={clickBeats} onChange={(e) => setClickBeats(e.target.checked)} /> Clique nas batidas</label>
      </div>
      {rate !== 1 && <p className="prose">Na velocidade lenta o tom fica mais grave; os tempos continuam exatos.</p>}

      {data && near && (
        <div className="audit__panels">
          <section className="audit__panel">
            <h2>Instante</h2>
            <dl>
              <dt>Tempo</dt><dd>{fmt(pos)} s</dd>
              <dt>Amostra</dt><dd>{Math.round((pos + data.shift) * data.sampleRate)}</dd>
              <dt>Compasso</dt><dd>{near.beat < 0 ? 'antes da 1ª batida' : `${near.bar}.${near.beatInBar} (batida ${near.beat.toFixed(3)})`}</dd>
              <dt>BPM local</dt><dd>{near.bpmNow.toFixed(2)}</dd>
            </dl>
          </section>
          {near.ev && (
            <section className="audit__panel">
              <h2>Evento mais próximo</h2>
              <dl>
                <dt>Tempo</dt><dd>{fmt(near.ev.t)} s ({((near.ev.t - pos) * 1000).toFixed(1)} ms)</dd>
                <dt>Tipo</dt><dd><span className="audit__dot" style={{ background: KIND_COLOR[near.ev.kind ?? 'other'] }} />{KIND_LABEL[near.ev.kind ?? 'other']} · faixa {near.ev.band === 'low' ? 'grave' : near.ev.band === 'mid' ? 'média' : 'aguda'}</dd>
                <dt>Frequência</dt><dd>~{near.ev.freq ?? 0} Hz</dd>
                <dt>Intensidade</dt><dd>{(near.ev.strength * 100).toFixed(0)}% · subida {(near.ev.rise ?? 0) >= 1000 ? 'do silêncio' : `×${(near.ev.rise ?? 0).toFixed(1)}`}</dd>
                <dt>Confiança</dt><dd>{((near.ev.confidence ?? 0) * 100).toFixed(0)}%</dd>
                <dt>Grade</dt><dd>{gridLabel(near.ev)}</dd>
                <dt>Sustentação</dt><dd>{(near.ev.sustain * 1000).toFixed(0)} ms</dd>
              </dl>
            </section>
          )}
          {near.note && (
            <section className="audit__panel">
              <h2>Nota mais próxima</h2>
              <dl>
                <dt>Tempo</dt><dd>{fmt(near.note.t)} s</dd>
                <dt>Pista</dt><dd>{['Esquerda', 'Centro', 'Direita'][near.note.lane]} · {kindLabel(near.note)}</dd>
                <dt>Ataque perto</dt><dd>{near.noteOnset ? `${((near.note.t - near.noteOnset.t) * 1000).toFixed(2)} ms` : '—'}</dd>
                {near.hit && <><dt>Seu toque</dt><dd>{near.hit.judgment} · {near.hit.deltaMs > 0 ? '+' : ''}{near.hit.deltaMs.toFixed(1)} ms ({near.hit.deltaMs < 0 ? 'adiantado' : near.hit.deltaMs > 0 ? 'atrasado' : 'no tempo'})</dd></>}
              </dl>
            </section>
          )}
          <section className="audit__panel">
            <h2>Medidas</h2>
            <dl>
              {metrics?.map((m) => (
                <span key={m.label} className="audit__pair"><dt>{m.label}</dt><dd>{m.value}</dd></span>
              ))}
            </dl>
          </section>
        </div>
      )}
      <p className="prose audit__help">
        Teclado: espaço toca/pausa, ← → 10 ms (Shift 100 ms, Alt 1 ms), vírgula e ponto andam uma batida. Toque na linha do
        tempo para ir ao ponto.
      </p>
    </main>
  );
}

function drawNote(g: CanvasRenderingContext2D, n: Note, X: (t: number) => number, laneY: (l: number) => number, brand: string) {
  const x = X(n.t), y = laneY(n.lane);
  if (n.kind === 'hold') {
    g.strokeStyle = 'rgba(255,255,255,0.6)';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, y);
    for (const p of n.path) g.lineTo(X(p.t), laneY(p.x));
    g.lineTo(X(n.end), laneY(n.path[n.path.length - 1]?.x ?? n.lane));
    g.stroke();
  }
  g.fillStyle = n.kind === 'swipe' ? '#ffb547' : n.kind === 'stage' ? brand : '#ffffff';
  g.beginPath();
  g.arc(x, y, n.kind === 'stage' ? 6 : 5, 0, Math.PI * 2);
  g.fill();
}

function nearest<T>(list: T[], t: number, at: (x: T) => number): T | null {
  let best: T | null = null, d = Infinity;
  for (const x of list) {
    const dd = Math.abs(at(x) - t);
    if (dd < d) { d = dd; best = x; }
  }
  return best;
}

function fmt(t: number): string {
  return t.toFixed(3);
}

function gridLabel(o: Onset): string {
  const g = o.grid;
  const names: Record<number, string> = { 1: 'na batida', 2: 'colcheia', 3: 'tercina', 4: 'semicolcheia', 8: 'fusa' };
  return g ? `${names[g]} (±${(o.gridErrMs ?? 0).toFixed(1)} ms)` : `fora da grade (${(o.gridErrMs ?? 0).toFixed(0)} ms)`;
}

function kindLabel(n: Note): string {
  return n.kind === 'tap' ? 'toque' : n.kind === 'swipe' ? `swipe ${n.dir}` : n.kind === 'hold' ? `segurar ${((n.end - n.t) * 1000).toFixed(0)} ms` : 'fase';
}
