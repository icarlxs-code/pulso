import { useEffect, useRef, useState } from 'react';
import { back } from '../app/nav';
import { audio, updateProfile, updateSettings, useApp } from '../app/store';
import { Button, ScreenHeader } from '../ui/components';
import { toast } from '../ui/toast';

const BPM = 100;
const BEATS = 20;
const WARMUP = 4;

/**
 * Calibração de latência: o metrônomo toca 20 batidas; o jogador toca junto a partir da 5ª. A mediana do
 * desvio entre o toque e a batida que soou vira o ajuste (inclui latência de fone Bluetooth e de toque).
 */
export function Calibration() {
  const current = useApp((s) => s.settings.offsetMs);
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [result, setResult] = useState<number | null>(null);
  const [taps, setTaps] = useState(0);
  const [beat, setBeat] = useState(-1);
  const sched = useRef<{ startCtx: number; spb: number } | null>(null);
  const deltas = useRef<number[]>([]);
  const timer = useRef(0);

  useEffect(() => () => window.clearInterval(timer.current), []);

  const start = async () => {
    await audio.ensure();
    deltas.current = [];
    setTaps(0);
    setResult(null);
    sched.current = audio.scheduleClicks(BPM, BEATS);
    setState('running');
    timer.current = window.setInterval(() => {
      const ctx = audio.context;
      if (!ctx || !sched.current) return;
      const b = Math.floor((ctx.currentTime - sched.current.startCtx) / sched.current.spb);
      setBeat(b);
      if (b >= BEATS + 1) {
        window.clearInterval(timer.current);
        finish();
      }
    }, 30);
  };

  const finish = () => {
    const d = [...deltas.current].sort((a, b) => a - b);
    if (d.length < 6) {
      setState('idle');
      toast('Poucos toques. Tente de novo tocando junto com cada clique.');
      return;
    }
    // descarta extremos e usa a mediana
    const trimmed = d.slice(Math.floor(d.length * 0.15), Math.ceil(d.length * 0.85));
    const med = trimmed[Math.floor(trimmed.length / 2)];
    setResult(Math.round(med));
    setState('done');
  };

  const onTap = (e: React.PointerEvent) => {
    e.preventDefault();
    if (state !== 'running' || !sched.current) return;
    const ctxT = audio.ctxTimeAt(e.timeStamp);
    const { startCtx, spb } = sched.current;
    const k = Math.round((ctxT - startCtx) / spb);
    if (k < WARMUP || k >= BEATS) return;
    const delta = (ctxT - (startCtx + k * spb)) * 1000;
    if (Math.abs(delta) > spb * 500) return;
    deltas.current.push(delta);
    setTaps((n) => n + 1);
  };

  return (
    <main className="screen calib">
      <ScreenHeader title="Calibrar" onBack={() => back()} />
      <p className="prose">
        Use o fone ou alto-falante com que você joga. Toque na área abaixo junto com cada clique do metrônomo. As 4
        primeiras batidas são de aquecimento.
      </p>
      <div
        className={`calib__pad${state === 'running' && beat >= 0 && beat < BEATS ? ' is-beat' : ''}`}
        onPointerDown={onTap}
        role="button"
        tabIndex={0}
        aria-label="Área de toque da calibração"
      >
        {state === 'running'
          ? beat < WARMUP
            ? `Aquecendo… ${Math.max(0, WARMUP - beat)}`
            : `Toque junto! (${taps})`
          : state === 'done'
            ? 'Pronto'
            : 'Aperte "Começar"'}
      </div>
      {state === 'done' && result !== null && (
        <div>
          <div className="calib__value">
            {result > 0 ? '+' : ''}
            {result} ms
          </div>
          <p className="prose">
            {Math.abs(result) < 15
              ? 'Seu aparelho está bem sincronizado.'
              : result > 0
                ? 'Seus toques chegam depois do som (comum com fone Bluetooth). O jogo vai compensar.'
                : 'Seus toques chegam antes do som. O jogo vai compensar.'}{' '}
            Ajuste atual: {current} ms.
          </p>
        </div>
      )}
      <div style={{ display: 'flex', gap: 'var(--s-3)' }}>
        <Button variant="secondary" block onClick={() => void start()} disabled={state === 'running'}>
          {state === 'done' ? 'Repetir' : 'Começar'}
        </Button>
        <Button
          block
          disabled={state !== 'done' || result === null}
          onClick={async () => {
            const value = Math.max(-250, Math.min(250, result ?? 0));
            await updateSettings({ offsetMs: value });
            await updateProfile({ calibrated: true });
            toast(`Ajuste salvo: ${value} ms`);
            back();
          }}
        >
          Aplicar
        </Button>
      </div>
    </main>
  );
}
