// Editor de charts (ferramenta interna): onda, espectrograma, faixas separadas pelo motor (voz, bateria, baixo,
// outros) com seus eventos e confiança, ataques da mistura, batidas e as notas das 3 pistas. Ouve trechos (com
// clique nas notas para comparar a sincronia), move notas, troca pista e tipo, muda a duração das notas longas,
// cria e apaga notas, desfaz/refaz, confere se tudo é tocável e grava no aparelho e na nuvem.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { back } from '../app/nav';
import { audio, saveEditedCharts, useApp } from '../app/store';
import type { Analysis } from '../analysis/analyzer';
import type { Spectrogram } from '../analysis/spectrogram';
import { GENERATOR_VERSION } from '../analysis/version';
import { audioUrl } from '../data/catalog';
import { motorAnalysisUrl } from '../data/cloud';
import { parseChart, validateChart, type RawChart, type RawNote } from '../game/engine/chart';
import { planThumbs } from '../game/engine/thumbs';
import { beatToTime, timeToBeat } from '../game/engine/timing';
import type { Difficulty, SwipeDir, TempoMap } from '../game/engine/types';
import { SWIPE_DIRS } from '../game/engine/types';
import { Button, ScreenHeader } from '../ui/components';
import { toast } from '../ui/toast';

type Kind = RawNote['k'];
interface EdNote {
  t: number;
  lane: 0 | 1 | 2;
  k: Kind;
  dir?: SwipeDir;
  end?: number;
  path?: [number, number][];
}

interface MotorEvento {
  t: number;
  fim?: number;
  fonte: string;
  tipo: string;
  forca: number;
  confianca: number;
  sustentada?: boolean;
}
interface MotorDados {
  separador: string;
  energia: Record<string, number[]>;
  eventos: MotorEvento[];
  batidas?: number[];
}

interface Loaded {
  buffer: AudioBuffer;
  analysis: Analysis;
  spec: Spectrogram;
  wave: { block: number; min: Float32Array; max: Float32Array };
  charts: Record<Difficulty, RawChart>;
}

const DIFFS: Difficulty[] = ['normal', 'hard', 'extreme'];
const DIFF_LABEL: Record<Difficulty, string> = { normal: 'Normal', hard: 'Difícil', extreme: 'Extremo' };
const STEMS: { id: string; label: string; color: string }[] = [
  { id: 'vocals', label: 'Voz', color: '#7dff9b' },
  { id: 'drums', label: 'Bateria', color: '#ff5b7f' },
  { id: 'bass', label: 'Baixo', color: '#c86bff' },
  { id: 'other', label: 'Outros', color: '#ffb547' },
];
const DIR_LABEL: Record<SwipeDir, string> = {
  up: '↑', down: '↓', left: '←', right: '→', upLeft: '↖', upRight: '↗', downLeft: '↙', downRight: '↘',
};
const ROWS = { ruler: 20, wave: 48, spec: 90, stem: 26, mix: 22, lane: 30 };

function toEd(raw: RawChart, tempo: TempoMap): EdNote[] {
  return raw.notes.map((n) => ({
    t: beatToTime(tempo, n.b),
    lane: n.l as 0 | 1 | 2,
    k: n.k,
    dir: n.d,
    end: n.e !== undefined ? beatToTime(tempo, n.e) : undefined,
    path: n.p?.map(([b, x]) => [beatToTime(tempo, b), x] as [number, number]),
  }));
}

function toRaw(base: RawChart, notes: EdNote[], tempo: TempoMap): RawChart {
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  const out: RawNote[] = notes
    .slice()
    .sort((a, b) => a.t - b.t || a.lane - b.lane)
    .map((n) => {
      const raw: RawNote = { b: r6(timeToBeat(tempo, n.t)), l: n.lane, k: n.k };
      if (n.k === 'swipe') raw.d = n.dir ?? 'up';
      if (n.k === 'hold') {
        raw.e = r6(timeToBeat(tempo, Math.max(n.t + 0.2, n.end ?? n.t + 0.6)));
        if (n.dir) raw.d = n.dir;
        if (n.path?.length) raw.p = n.path.filter(([t]) => t > n.t && t < (n.end ?? 0)).map(([t, x]) => [r6(timeToBeat(tempo, t)), x]);
      }
      return raw;
    });
  const tag = base.version.split('+editado')[0];
  return { ...base, version: `${tag}+editado`, notes: out };
}

export function ChartEditor() {
  const all = useApp((s) => s.catalog);
  const catalog = useMemo(() => all.filter((x) => x.local), [all]);
  const [songId, setSongId] = useState<string>(catalog[0]?.id ?? '');
  const [diff, setDiff] = useState<Difficulty>('extreme');
  const [data, setData] = useState<Loaded | null>(null);
  const [motor, setMotor] = useState<MotorDados | null>(null);
  const [notes, setNotes] = useState<EdNote[]>([]);
  const [sel, setSel] = useState<number>(-1);
  const [status, setStatus] = useState('');
  const [pos, setPos] = useState(0);
  const [span, setSpan] = useState(6);
  const [rate, setRate] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [snap, setSnap] = useState(true);
  const [clicks, setClicks] = useState(true);
  const [dirty, setDirty] = useState(false);
  const undo = useRef<EdNote[][]>([]);
  const redo = useRef<EdNote[][]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const player = useRef<{ src: AudioBufferSourceNode; startCtx: number; startPos: number; rate: number } | null>(null);
  const posRef = useRef(0);
  const raf = useRef(0);
  const scheduled = useRef(new Set<string>());
  const drag = useRef<{ mode: 'move' | 'end'; i: number; dx: number; moved: boolean } | null>(null);
  const song = catalog.find((s) => s.id === songId) ?? null;
  const tempo: TempoMap | null = data
    ? { offset: data.charts[diff].timing.offset, bpm: data.charts[diff].timing.bpm, beatsPerBar: 4, changes: data.charts[diff].timing.changes ?? [] }
    : null;

  // ---------------------------------------------------------------- carregar
  const load = useCallback(async () => {
    if (!song?.local) return;
    stop();
    setData(null);
    setMotor(null);
    setStatus('Baixando o áudio…');
    try {
      const ctx = await audio.ensure();
      const buffer = await ctx.decodeAudioData(await (await fetch(audioUrl(song))).arrayBuffer());
      const mono = new Float32Array(buffer.length);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const ch = buffer.getChannelData(c);
        for (let i = 0; i < ch.length; i++) mono[i] += ch[i] / buffer.numberOfChannels;
      }
      setStatus('Analisando (onda, espectro, ataques)…');
      const worker = new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
      const done = await new Promise<{ analysis: Analysis; spec: Spectrogram; wave: Loaded['wave'] }>((resolve, reject) => {
        worker.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'progress') setStatus(m.stage);
          else if (m.type === 'done') resolve(m);
          else if (m.type === 'error') reject(new Error(m.message));
        };
        worker.onerror = (e) => reject(new Error(e.message));
        worker.postMessage({ audit: true, id: song.id, pcm: mono, sampleRate: buffer.sampleRate });
      });
      worker.terminate();
      const charts = song.local.charts as Record<Difficulty, RawChart>;
      setData({ buffer, analysis: done.analysis, spec: done.spec, wave: done.wave, charts: { ...charts } });
      setStatus('');
      // análise do motor de faixas (gerada no servidor), se existir
      fetch(motorAnalysisUrl(song.id))
        .then((r) => (r.ok ? r.json() : null))
        .then((m) => m && setMotor(m))
        .catch(() => undefined);
    } catch (e) {
      setStatus(`Não deu para carregar: ${(e as Error).message}`);
    }
  }, [song?.id]);

  useEffect(() => {
    void load();
    return () => stop();
  }, [load]);

  useEffect(() => {
    if (!data || !tempo) return;
    setNotes(toEd(data.charts[diff], tempo));
    setSel(-1);
    undo.current = [];
    redo.current = [];
    setDirty(false);
  }, [data, diff]);

  // ---------------------------------------------------------------- edição
  const commit = (next: EdNote[], snapshot = true) => {
    if (snapshot) {
      undo.current.push(notes);
      if (undo.current.length > 200) undo.current.shift();
      redo.current = [];
    }
    setNotes(next);
    setDirty(true);
  };
  const doUndo = () => {
    const prev = undo.current.pop();
    if (!prev) return;
    redo.current.push(notes);
    setNotes(prev);
    setSel(-1);
  };
  const doRedo = () => {
    const nx = redo.current.pop();
    if (!nx) return;
    undo.current.push(notes);
    setNotes(nx);
  };
  const update = (i: number, patch: Partial<EdNote>, snapshot = true) => {
    const next = notes.slice();
    next[i] = { ...next[i], ...patch };
    commit(next, snapshot);
  };

  /** Instantes para onde uma nota "gruda": ataques da mistura, eventos do motor e subdivisões da batida. */
  const snapTargets = useMemo(() => {
    if (!data) return [] as number[];
    const s = new Set<number>(data.analysis.onsets.map((o) => o.t));
    for (const e of motor?.eventos ?? []) s.add(e.t);
    const bs = data.analysis.beats;
    for (let i = 0; i + 1 < bs.length; i++) for (let k = 0; k < 4; k++) s.add(bs[i] + ((bs[i + 1] - bs[i]) * k) / 4);
    return [...s].sort((a, b) => a - b);
  }, [data, motor]);

  const snapT = (t: number, pxPerS: number): number => {
    if (!snap || !snapTargets.length) return t;
    let lo = 0, hi = snapTargets.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (snapTargets[m] < t) lo = m;
      else hi = m;
    }
    const c = Math.abs(snapTargets[lo] - t) < Math.abs(snapTargets[hi] - t) ? snapTargets[lo] : snapTargets[hi];
    return Math.abs(c - t) * pxPerS <= 10 ? c : t;
  };

  // ---------------------------------------------------------------- reprodução
  function songNow(): number {
    const p = player.current;
    const ctx = audio.context;
    if (!p || !ctx) return posRef.current;
    const ts = ctx.getOutputTimestamp?.();
    const out = ts && ts.contextTime ? ts.contextTime + (performance.now() - (ts.performanceTime ?? performance.now())) / 1000 : ctx.currentTime - (ctx.outputLatency || 0);
    return p.startPos + Math.max(0, out - p.startCtx) * p.rate;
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
    src.start(startCtx, Math.max(0, posRef.current));
    player.current = { src, startCtx, startPos: posRef.current, rate };
    setPlaying(true);
    const tick = () => {
      const t = songNow();
      posRef.current = t;
      setPos(t);
      const p = player.current;
      if (p && clicks) {
        const ahead = 0.25 * p.rate;
        for (const n of notesRef.current) {
          if (n.t > t + ahead) break;
          const key = `${n.t.toFixed(4)}:${n.lane}`;
          if (n.t < t || scheduled.current.has(key)) continue;
          scheduled.current.add(key);
          audio.playSfx('tap', 'ui', p.startCtx + (n.t - p.startPos) / p.rate);
        }
      }
      if (t > data.buffer.duration) stop();
      else raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }
  const notesRef = useRef(notes);
  notesRef.current = useMemo(() => notes.slice().sort((a, b) => a.t - b.t), [notes]);
  const seek = (t: number) => {
    const was = playing;
    stop();
    posRef.current = Math.max(0, Math.min(data?.buffer.duration ?? 0, t));
    setPos(posRef.current);
    if (was) void play();
  };

  // ---------------------------------------------------------------- geometria do desenho
  const stemRows = motor ? STEMS.length : 0;
  const lanesTop = ROWS.ruler + ROWS.wave + ROWS.spec + stemRows * ROWS.stem + ROWS.mix + 4 * (5 + stemRows);
  const H = lanesTop + 3 * ROWS.lane + 8;
  const view = () => {
    const W = wrapRef.current?.clientWidth ?? 360;
    const t0 = pos - span * 0.3;
    return { W, t0, X: (t: number) => ((t - t0) / span) * W, T: (x: number) => t0 + (x / W) * span, pxPerS: W / span };
  };
  const laneY = (l: number) => lanesTop + l * ROWS.lane + ROWS.lane / 2;

  // ---------------------------------------------------------------- desenho
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !data) return;
    const { W, t0, X } = view();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.height = `${H}px`;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b0b12';
    g.fillRect(0, 0, W, H);
    const t1 = t0 + span;
    let y = 0;
    const row = (h: number, label?: string) => {
      const top = y;
      g.fillStyle = '#16161f';
      g.fillRect(0, top, W, h);
      if (label) {
        g.fillStyle = '#9a9aab';
        g.font = '10px system-ui, sans-serif';
        g.fillText(label, 4, top + 11);
      }
      y += h + 4;
      return top;
    };
    // régua
    const rTop = row(ROWS.ruler);
    const stepS = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10].find((st) => (st / span) * W >= 60) ?? 10;
    g.fillStyle = '#9a9aab';
    g.font = '10px ui-monospace, monospace';
    for (let t = Math.ceil(t0 / stepS) * stepS; t < t1; t += stepS) {
      g.fillRect(X(t), rTop + 14, 1, 6);
      g.fillText(t.toFixed(stepS < 1 ? 1 : 0), X(t) + 2, rTop + 11);
    }
    // onda
    const wTop = row(ROWS.wave, 'Onda');
    const sr = data.buffer.sampleRate;
    g.fillStyle = '#6b6b80';
    for (let px = 0; px < W; px++) {
      const a = Math.floor(((t0 + (px / W) * span) * sr) / data.wave.block);
      const b = Math.max(a + 1, Math.floor(((t0 + ((px + 1) / W) * span) * sr) / data.wave.block));
      let mn = 0, mx = 0;
      for (let k = Math.max(0, a); k < Math.min(data.wave.min.length, b); k++) {
        mn = Math.min(mn, data.wave.min[k]);
        mx = Math.max(mx, data.wave.max[k]);
      }
      const mid = wTop + ROWS.wave / 2;
      g.fillRect(px, mid - mx * ROWS.wave * 0.48, 1, Math.max(1, (mx - mn) * ROWS.wave * 0.48));
    }
    // espectrograma
    const sTop = row(ROWS.spec, 'Espectro');
    const sp = data.spec;
    const bh = ROWS.spec / sp.bands;
    for (let px = 0; px < W; px += 2) {
      const ci = Math.floor((t0 + (px / W) * span) / sp.hop);
      if (ci < 0 || ci >= sp.cols) continue;
      for (let b = 0; b < sp.bands; b++) {
        const v = sp.data[ci * sp.bands + b] / 255;
        if (v < 0.25) continue;
        g.fillStyle = `rgba(168,85,247,${Math.min(1, (v - 0.25) * 1.6)})`;
        g.fillRect(px, sTop + ROWS.spec - (b + 1) * bh, 2, bh + 0.5);
      }
    }
    // faixas do motor: energia + eventos (altura = força, opacidade = confiança)
    if (motor) {
      for (const st of STEMS) {
        const top = row(ROWS.stem, st.label);
        const en = motor.energia[st.id] ?? [];
        g.fillStyle = `${st.color}33`;
        for (let px = 0; px < W; px += 2) {
          const v = en[Math.floor((t0 + (px / W) * span) * 20)] ?? 0;
          g.fillRect(px, top + ROWS.stem - v * ROWS.stem, 2, v * ROWS.stem);
        }
        for (const e of motor.eventos) {
          if (e.fonte !== st.id || e.t < t0 || e.t > t1) continue;
          g.globalAlpha = 0.3 + 0.7 * e.confianca;
          g.fillStyle = st.color;
          const x = X(e.t);
          g.fillRect(x, top + ROWS.stem - e.forca * ROWS.stem, 2, e.forca * ROWS.stem);
          if (e.sustentada && e.fim) g.fillRect(x, top + ROWS.stem - 3, X(e.fim) - x, 2);
          g.globalAlpha = 1;
        }
      }
    }
    // ataques da mistura
    const mTop = row(ROWS.mix, 'Ataques');
    g.fillStyle = '#5ee0ff';
    for (const o of data.analysis.onsets) {
      if (o.t < t0 || o.t > t1) continue;
      g.globalAlpha = 0.3 + 0.7 * (o.confidence ?? 0.5);
      g.fillRect(X(o.t), mTop + ROWS.mix - o.strength * ROWS.mix, 2, o.strength * ROWS.mix);
    }
    g.globalAlpha = 1;
    // batidas (linhas por toda a altura)
    for (const b of data.analysis.beats) {
      if (b < t0 || b > t1) continue;
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(X(b), 0, 1, H);
    }
    // pistas e notas
    for (let l = 0; l < 3; l++) {
      g.fillStyle = l % 2 ? '#1b1b26' : '#16161f';
      g.fillRect(0, lanesTop + l * ROWS.lane, W, ROWS.lane);
    }
    notes.forEach((n, i) => {
      const x = X(n.t);
      if (x < -40 || (n.end === undefined && x > W + 10)) return;
      const yy = laneY(n.lane);
      const isSel = i === sel;
      if (n.k === 'hold' && n.end !== undefined) {
        g.strokeStyle = isSel ? '#ffd27a' : 'rgba(255,255,255,0.7)';
        g.lineWidth = 6;
        g.beginPath();
        g.moveTo(x, yy);
        for (const [pt, px] of n.path ?? []) g.lineTo(X(pt), laneY(px));
        g.lineTo(X(n.end), laneY(n.path?.length ? n.path[n.path.length - 1][1] : n.lane));
        g.stroke();
        g.fillStyle = isSel ? '#ffd27a' : '#ffffff';
        g.fillRect(X(n.end) - 2, laneY(n.path?.length ? n.path[n.path.length - 1][1] : n.lane) - 8, 4, 16);
      }
      g.fillStyle = isSel ? '#ffd27a' : n.k === 'swipe' ? '#ffb547' : n.k === 'stage' ? '#a855f7' : '#ffffff';
      g.fillRect(x - 6, yy - 9, 12, 18);
      if (n.k === 'swipe') {
        g.fillStyle = '#111';
        g.font = '12px system-ui';
        g.fillText(DIR_LABEL[n.dir ?? 'up'], x - 5, yy + 4);
      }
    });
    // cursor
    g.fillStyle = '#ffd27a';
    g.fillRect(X(pos), 0, 1.5, H);
  });

  // ---------------------------------------------------------------- ponteiro na linha do tempo
  const hitNote = (x: number, y: number): { i: number; part: 'body' | 'end' } | null => {
    const { X } = view();
    for (let i = notes.length - 1; i >= 0; i--) {
      const n = notes[i];
      if (n.k === 'hold' && n.end !== undefined) {
        const ly = laneY(n.path?.length ? n.path[n.path.length - 1][1] : n.lane);
        if (Math.abs(X(n.end) - x) <= 8 && Math.abs(ly - y) <= 12) return { i, part: 'end' };
      }
      if (Math.abs(X(n.t) - x) <= 8 && Math.abs(laneY(n.lane) - y) <= 12) return { i, part: 'body' };
    }
    return null;
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const { T, X } = view();
    if (y >= lanesTop) {
      const h = hitNote(x, y);
      if (h) {
        setSel(h.i);
        drag.current = { mode: h.part === 'end' ? 'end' : 'move', i: h.i, dx: x - X(h.part === 'end' ? notes[h.i].end! : notes[h.i].t), moved: false };
        undo.current.push(notes);
        redo.current = [];
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      if (e.detail >= 2) {
        // duplo toque numa pista vazia: nova nota
        const lane = Math.max(0, Math.min(2, Math.floor((y - lanesTop) / ROWS.lane))) as 0 | 1 | 2;
        const t = snapT(T(x), view().pxPerS);
        const next = [...notes, { t, lane, k: 'tap' as Kind }];
        commit(next);
        setSel(next.length - 1);
        return;
      }
    }
    setSel(-1);
    seek(T(x));
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const { T, pxPerS } = view();
    const t = snapT(T(x - d.dx), pxPerS);
    const n = notes[d.i];
    d.moved = true;
    if (d.mode === 'end') {
      setNotes((cur) => {
        const next = cur.slice();
        next[d.i] = { ...n, end: Math.max(n.t + 0.15, t) };
        return next;
      });
    } else {
      const lane = Math.max(0, Math.min(2, Math.floor((y - lanesTop) / ROWS.lane))) as 0 | 1 | 2;
      const shift = t - n.t;
      setNotes((cur) => {
        const next = cur.slice();
        next[d.i] = {
          ...n, t, lane,
          end: n.end !== undefined ? n.end + shift : undefined,
          path: n.path?.map(([pt, px]) => [pt + shift, px] as [number, number]),
        };
        return next;
      });
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) undo.current.pop();
    else setDirty(true);
  };

  // ---------------------------------------------------------------- teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        if (playing) stop();
        else void play();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel >= 0) {
        commit(notes.filter((_, i) => i !== sel));
        setSel(-1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const step = (e.shiftKey ? 0.01 : e.altKey ? 0.001 : 0.005) * (e.key === 'ArrowLeft' ? -1 : 1);
        if (sel >= 0) {
          const n = notes[sel];
          update(sel, { t: n.t + step, end: n.end !== undefined ? n.end + step : undefined, path: n.path?.map(([a, b]) => [a + step, b] as [number, number]) });
        } else seek(posRef.current + step * 20);
      } else if (sel >= 0 && ['1', '2', '3'].includes(e.key)) update(sel, { lane: (Number(e.key) - 1) as 0 | 1 | 2 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------------------------------------------------------------- conferência
  const check = useMemo(() => {
    if (!data || !tempo) return null;
    try {
      const raw = toRaw(data.charts[diff], notes, tempo);
      const c = parseChart(raw);
      const errors = validateChart(c).filter((x) => x.level === 'error');
      const impossible = planThumbs(c).impossible.length;
      return { raw, errors, impossible, count: c.notes.length };
    } catch (e) {
      return { raw: null, errors: [{ level: 'error' as const, message: (e as Error).message }], impossible: 0, count: notes.length };
    }
  }, [notes, data, diff]);

  const save = async () => {
    if (!song || !data || !check?.raw) return;
    if (check.errors.length || check.impossible) {
      toast('Corrija os problemas antes de gravar');
      return;
    }
    const charts = { ...data.charts, [diff]: check.raw };
    const cloud = await saveEditedCharts(song, charts);
    setData({ ...data, charts });
    setDirty(false);
    toast(cloud ? 'Gravado no aparelho e na nuvem' : 'Gravado no aparelho (a nuvem não respondeu)');
  };

  const exportJson = () => {
    if (!check?.raw) return;
    const blob = new Blob([JSON.stringify(check.raw)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${songId}-${diff}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importMotor = async (f: File) => {
    try {
      setMotor(JSON.parse(await f.text()) as MotorDados);
    } catch {
      toast('Arquivo de análise inválido');
    }
  };

  const n = sel >= 0 ? notes[sel] : null;
  return (
    <main className="screen audit">
      <ScreenHeader title="Editor de charts" onBack={() => { stop(); back(); }} />
      {!catalog.length && <p className="prose">Envie uma música primeiro: o editor trabalha com as músicas enviadas.</p>}
      <div className="audit__controls">
        <label className="audit__field">
          Música
          <select id="editor-song" value={songId} onChange={(e) => setSongId(e.target.value)}>
            {catalog.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
        <div className="audit__seg" role="group" aria-label="Dificuldade">
          {DIFFS.map((d) => (
            <button key={d} type="button" className={d === diff ? 'is-on' : ''} onClick={() => setDiff(d)}>{DIFF_LABEL[d]}</button>
          ))}
        </div>
      </div>
      {status && <p className="prose" role="status">{status}</p>}
      {data && (
        <>
          <div className="audit__transport">
            <Button icon={playing ? 'pause' : 'play'} onClick={() => (playing ? stop() : void play())}>{playing ? 'Pausar' : 'Ouvir'}</Button>
            <div className="audit__seg" role="group" aria-label="Velocidade">
              {[1, 0.5, 0.25].map((r) => (
                <button key={r} type="button" className={r === rate ? 'is-on' : ''} onClick={() => { setRate(r); if (playing) { stop(); } }}>{r}×</button>
              ))}
            </div>
            <div className="audit__seg" role="group" aria-label="Zoom">
              {[2, 4, 6, 12, 30].map((z) => (
                <button key={z} type="button" className={z === span ? 'is-on' : ''} onClick={() => setSpan(z)}>{z} s</button>
              ))}
            </div>
            <label className="audit__check"><input id="editor-snap" type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Grudar nos ataques</label>
            <label className="audit__check"><input id="editor-clicks" type="checkbox" checked={clicks} onChange={(e) => setClicks(e.target.checked)} /> Clique nas notas</label>
          </div>
          <div className="audit__view" ref={wrapRef}>
            <canvas
              ref={canvasRef}
              className="audit__canvas"
              style={{ touchAction: 'none' }}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              aria-label="Linha do tempo: onda, espectro, faixas, ataques e notas"
              role="img"
            />
          </div>
          <div className="audit__transport">
            <Button variant="secondary" onClick={doUndo}>Desfazer</Button>
            <Button variant="secondary" onClick={doRedo}>Refazer</Button>
            {n && (
              <>
                <label className="audit__field">
                  Tipo
                  <select id="editor-kind" value={n.k} onChange={(e) => {
                    const k = e.target.value as Kind;
                    update(sel, { k, end: k === 'hold' ? (n.end ?? n.t + 0.6) : undefined, dir: k === 'swipe' ? (n.dir ?? 'up') : k === 'hold' ? n.dir : undefined, path: k === 'hold' ? n.path : undefined });
                  }}>
                    <option value="tap">Toque</option>
                    <option value="swipe">Arrastar</option>
                    <option value="hold">Longa</option>
                    <option value="stage">Fase</option>
                  </select>
                </label>
                {(n.k === 'swipe' || n.k === 'hold') && (
                  <label className="audit__field">
                    Direção
                    <select id="editor-dir" value={n.dir ?? ''} onChange={(e) => update(sel, { dir: (e.target.value || undefined) as SwipeDir | undefined })}>
                      {n.k === 'hold' && <option value="">sem arrastar no fim</option>}
                      {SWIPE_DIRS.map((d) => <option key={d} value={d}>{DIR_LABEL[d]}</option>)}
                    </select>
                  </label>
                )}
                <span className="prose">{n.t.toFixed(3)} s{n.end !== undefined ? ` → ${n.end.toFixed(3)} s (${((n.end - n.t) * 1000).toFixed(0)} ms)` : ''}</span>
                <Button variant="ghost" onClick={() => { commit(notes.filter((_, i) => i !== sel)); setSel(-1); }}>Apagar</Button>
              </>
            )}
          </div>
          <div className="audit__panels">
            <section className="audit__panel">
              <h2>Conferência</h2>
              <dl>
                <span className="audit__pair"><dt>Notas</dt><dd>{check?.count ?? 0}</dd></span>
                <span className="audit__pair"><dt>Problemas</dt><dd>{check?.errors.length ? check.errors[0].message : 'nenhum'}</dd></span>
                <span className="audit__pair"><dt>Dois polegares</dt><dd>{check?.impossible ? `${check.impossible} notas impossíveis` : 'tudo tocável'}</dd></span>
                <span className="audit__pair"><dt>Faixas</dt><dd>{motor ? `motor (${motor.separador})` : 'só a mistura'}</dd></span>
                <span className="audit__pair"><dt>Versão</dt><dd>{data.charts[diff].version}</dd></span>
              </dl>
            </section>
          </div>
          <div className="audit__transport">
            <Button className="btn--hero" onClick={() => void save()} disabled={!dirty}>Gravar</Button>
            <Button variant="secondary" onClick={exportJson}>Exportar JSON</Button>
            <label className="audit__check">
              Análise do motor (.json)
              <input id="editor-motor" type="file" accept="application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importMotor(f); }} />
            </label>
          </div>
          <p className="prose audit__help">
            Toque na linha do tempo para ir ao ponto; arraste uma nota para mover (gruda no ataque mais próximo) ou para outra
            pista; arraste a ponta de uma nota longa para mudar a duração; toque duas vezes numa pista vazia para criar uma
            nota. Teclado: espaço ouve/pausa, ← → movem a nota 5 ms (Shift 10 ms, Alt 1 ms), 1/2/3 trocam a pista, Delete
            apaga, Ctrl+Z desfaz. As faixas do motor mostram energia e eventos (altura = força, opacidade = confiança).
            Gravar usa a versão {GENERATOR_VERSION}+editado: o jogo nunca refaz um chart editado.
          </p>
        </>
      )}
    </main>
  );
}
