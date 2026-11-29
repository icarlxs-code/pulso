import { useEffect, useRef, useState } from 'react';
import { back } from '../app/nav';
import { audio, audioRouteKey, updateProfile, updateSettings, useApp } from '../app/store';
import type { CalibrationRecord } from '../data/model';
import { robustStats } from '../game/calibration';
import { Button, ScreenHeader } from '../ui/components';
import { toast } from '../ui/toast';

const BPM = 100;
const BEATS = 20;
const WARMUP = 4;

type Mode = 'audio' | 'visual';
type Res = { median: number; spread: number; n: number };

/**
 * Calibração em duas partes, cada uma registrada separadamente:
 *  1. Som: metrônomo; mede (toque − instante em que o clique saiu do alto-falante). Corrige o julgamento.
 *  2. Imagem: brilho sem som; mede (toque − quadro em que o brilho foi desenhado). Corrige o desenho das notas.
 * A latência de saída que o aparelho informa já é descontada pelo relógio do áudio e fica só registrada.
 */
export function Calibration() {
  const settings = useApp((s) => s.settings);
  const [mode, setMode] = useState<Mode>('audio');
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [audioRes, setAudioRes] = useState<Res | null>(null);
  const [visualRes, setVisualRes] = useState<Res | null>(null);
  const [taps, setTaps] = useState(0);
  const [beat, setBeat] = useState(-1);
  const [flash, setFlash] = useState(false);
  const sched = useRef<{ startCtx: number; spb: number } | null>(null);
  const flashTimes = useRef<number[]>([]);
  const vStart = useRef(0);
  const deltas = useRef<number[]>([]);
  const timer = useRef(0);
  const raf = useRef(0);

  useEffect(
    () => () => {
      window.clearInterval(timer.current);
      cancelAnimationFrame(raf.current);
    },
    [],
  );

  const finish = (m: Mode) => {
    const st = robustStats(deltas.current);
    if (!st) {
      setState('idle');
      toast('Poucos toques. Tente de novo tocando junto com cada batida.');
      return;
    }
    const r = { median: Math.round(st.median), spread: Math.round(st.spread), n: deltas.current.length };
    if (m === 'audio') setAudioRes(r);
    else setVisualRes(r);
    setState('done');
  };

  const start = async (m: Mode) => {
    await audio.ensure();
    setMode(m);
    deltas.current = [];
    setTaps(0);
    setBeat(-1);
    setState('running');
    if (m === 'audio') {
      sched.current = audio.scheduleClicks(BPM, BEATS);
      timer.current = window.setInterval(() => {
        const ctx = audio.context;
        if (!ctx || !sched.current) return;
        const b = Math.floor((ctx.currentTime - sched.current.startCtx) / sched.current.spb);
        setBeat(b);
        if (b >= BEATS + 1) {
          window.clearInterval(timer.current);
          finish('audio');
        }
      }, 30);
    } else {
      // brilho guiado pelo quadro: o instante registrado é o do quadro em que ele foi desenhado
      const spbMs = 60000 / BPM;
      flashTimes.current = [];
      vStart.current = performance.now() + 600;
      let lastBeat = -1;
      const tick = (now: number) => {
        const b = Math.floor((now - vStart.current) / spbMs);
        if (b !== lastBeat && b >= 0) {
          lastBeat = b;
          flashTimes.current[b] = now;
          setBeat(b);
          setFlash(true);
        } else if (b >= 0 && now - flashTimes.current[b] > 90) setFlash(false);
        if (b >= BEATS + 1) {
          setFlash(false);
          finish('visual');
          return;
        }
        raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    }
  };

  const onTap = (e: React.PointerEvent) => {
    e.preventDefault();
    if (state !== 'running') return;
    if (mode === 'audio') {
      if (!sched.current) return;
      const ctxT = audio.ctxTimeAt(e.timeStamp);
      const { startCtx, spb } = sched.current;
      const k = Math.round((ctxT - startCtx) / spb);
      if (k < WARMUP || k >= BEATS) return;
      const delta = (ctxT - (startCtx + k * spb)) * 1000;
      if (Math.abs(delta) > spb * 500) return;
      deltas.current.push(delta);
    } else {
      const spbMs = 60000 / BPM;
      const k = Math.round((e.timeStamp - vStart.current) / spbMs);
      const ft = flashTimes.current[k];
      if (k < WARMUP || k >= BEATS || ft === undefined) return;
      const delta = e.timeStamp - ft;
      if (Math.abs(delta) > spbMs / 2) return;
      deltas.current.push(delta);
    }
    setTaps((n) => n + 1);
  };

  const save = async () => {
    const route = audioRouteKey();
    const lat = audio.latencyReport();
    const prev = settings.calibrations?.[route.key];
    const rec: CalibrationRecord = {
      key: route.key,
      label: route.label,
      at: Date.now(),
      outputLatencyMs: Math.round(lat.outputMs),
      baseLatencyMs: Math.round(lat.baseMs),
      audioTapMs: audioRes ? clamp(audioRes.median) : (prev?.audioTapMs ?? null),
      audioSpreadMs: audioRes ? audioRes.spread : (prev?.audioSpreadMs ?? null),
      visualTapMs: visualRes ? clamp(visualRes.median) : (prev?.visualTapMs ?? null),
      visualSpreadMs: visualRes ? visualRes.spread : (prev?.visualSpreadMs ?? null),
      samples: (audioRes?.n ?? 0) + (visualRes?.n ?? 0),
    };
    await updateSettings({
      offsetMs: rec.audioTapMs ?? settings.offsetMs,
      visualOffsetMs: rec.visualTapMs ?? settings.visualOffsetMs ?? 0,
      calibrations: { ...(settings.calibrations ?? {}), [route.key]: rec },
    });
    await updateProfile({ calibrated: true });
    toast('Calibração salva para esta saída de áudio');
    back();
  };

  const running = state === 'running';
  const lat = audio.latencyReport();
  return (
    <main className="screen calib">
      <ScreenHeader title="Calibrar" onBack={() => back()} />
      <p className="prose">
        Use o fone ou alto-falante com que você joga. Faça os dois testes: no primeiro, toque junto com o clique; no
        segundo, toque junto com o brilho (sem som). As 4 primeiras batidas são de aquecimento.
      </p>
      <div
        className={`calib__pad${running && mode === 'audio' && beat >= 0 && beat < BEATS ? ' is-beat' : ''}${
          running && mode === 'visual' && flash ? ' is-flash' : ''
        }`}
        onPointerDown={onTap}
        role="button"
        tabIndex={0}
        aria-label="Área de toque da calibração"
      >
        {running
          ? beat < WARMUP
            ? `Aquecendo… ${Math.max(0, WARMUP - Math.max(0, beat))}`
            : `Toque junto! (${taps})`
          : 'Escolha um teste'}
      </div>

      <div className="calib__results">
        <CalibRow title="Som (toque × clique)" res={audioRes} hint="Corrige o julgamento dos toques" />
        <CalibRow title="Imagem (toque × brilho)" res={visualRes} hint="Corrige quando as notas chegam na linha" />
        <p className="prose calib__diag">
          Latência informada pelo aparelho: saída {Math.round(lat.outputMs)} ms + base {Math.round(lat.baseMs)} ms (já
          descontada pelo relógio do jogo). Ajustes atuais: som {settings.offsetMs} ms, imagem{' '}
          {settings.visualOffsetMs ?? 0} ms.
        </p>
      </div>

      <div className="calib__actions">
        <Button variant="secondary" block onClick={() => void start('audio')} disabled={running}>
          {audioRes ? 'Repetir som' : 'Teste de som'}
        </Button>
        <Button variant="secondary" block onClick={() => void start('visual')} disabled={running}>
          {visualRes ? 'Repetir imagem' : 'Teste de imagem'}
        </Button>
        <Button block disabled={running || (!audioRes && !visualRes)} onClick={() => void save()}>
          Aplicar
        </Button>
      </div>
    </main>
  );
}

function clamp(v: number): number {
  return Math.max(-250, Math.min(250, v));
}

function CalibRow({ title, res, hint }: { title: string; res: Res | null; hint: string }) {
  const unstable = !!res && res.spread > 25;
  return (
    <div className="calib__row">
      <span>
        <strong>{title}</strong>
        <br />
        <small className="prose">{hint}</small>
      </span>
      <span className="calib__num">
        {res ? (
          <>
            {res.median > 0 ? '+' : ''}
            {res.median} ms
            <small className={unstable ? 'is-warn' : ''}>
              ±{res.spread} ms · {res.n} toques{unstable ? ' · instável, repita' : ''}
            </small>
          </>
        ) : (
          '—'
        )}
      </span>
    </div>
  );
}
