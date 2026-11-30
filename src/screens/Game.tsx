import { useCallback, useEffect, useRef, useState } from 'react';
import { back, navigate, onBack } from '../app/nav';
import { audio, autoCalibrateFromMatch, getState, recordAbandon, recordResult, syncCalibrationForRoute, upgradeSongCharts, useApp } from '../app/store';
import { GameController, type FinishInfo, type GamePhase } from '../game/GameController';
import { DIFFICULTY_RULES } from '../game/engine/rules';
import type { Difficulty, NoteKind } from '../game/engine/types';
import { formatScore } from '../game/render/Playfield';
import { Button, ConfirmDialog, DifficultyBadge, IconButton } from '../ui/components';

const TIPS = [
  'Use os dois polegares: o esquerdo cuida da esquerda e do centro, o direito da direita e do centro.',
  'Na nota longa, segurar um pouco já vale; segurar até o fim dá a pontuação completa.',
  'Cada PERFEITO em sequência esquenta a tela e sobe o multiplicador até ×5.',
  'Errou? Dá para continuar: a música volta um pouquinho e você reconquista o ritmo.',
  'A sincronia é automática: o jogo desconta o atraso do fone ou alto-falante e se ajusta pelos seus toques.',
  'Envie músicas ou vídeos do celular: as notas são criadas sozinhas, no ritmo da bateria, da voz e da melodia.',
  'A cada fase as teclas ficam um pouco mais rápidas e mais cheias, sempre no ritmo da música.',
];
const tipIndex = Math.floor(Math.random() * 1000);
import { Icon, Wordmark } from '../ui/icons';

const HINTS: Record<string, string> = {
  tap: 'Toque quando a nota cobrir a faixa',
  hold: 'Segure até o fim da nota longa',
  swipe: 'Deslize na direção da seta',
  stage: 'Nota de fase: toque para avançar',
  curve: 'Acompanhe a curva com o dedo',
  holdFlick: 'No fim, deslize na direção da seta',
};

/** Permite autoplay (jogador automático) só em desenvolvimento/testes, nunca na versão publicada. */
function autoplayAllowed(): boolean {
  return import.meta.env.DEV && new URLSearchParams(location.search).has('autoplay');
}

export function Game({
  songId,
  difficulty,
  tutorial,
}: {
  songId: string;
  difficulty: Difficulty;
  tutorial?: boolean;
  autoplay?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const ctrlRef = useRef<GameController | null>(null);
  const [phase, setPhase] = useState<GamePhase>('loading');
  const [error, setError] = useState<{ msg: string; retry: boolean } | null>(null);
  const [count, setCount] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const [loadStatus, setLoadStatus] = useState<string | null>(null);
  const [readyThumbs, setReadyThumbs] = useState<[boolean, boolean]>([false, false]);
  const [attempt, setAttempt] = useState(0);
  const song = useApp((s) => s.catalog.find((x) => x.id === songId));
  const record = useApp((s) => s.progress.records[songId]?.[difficulty]);
  const autoplay = autoplayAllowed();

  const finish = useCallback(
    async (info: FinishInfo) => {
      if (!song) return;
      const summary = await recordResult({
        song,
        difficulty,
        stats: info.stats,
        chartVersion: info.chartVersion,
        playedSeconds: info.playedSeconds,
        autoplay: info.autoplay,
      });
      const calibrationMs = info.autoplay || tutorial ? 0 : await autoCalibrateFromMatch(info.tapDeltasMs).catch(() => 0);
      navigate(
        { name: 'results', data: { songId: song.id, difficulty, stats: info.stats, summary, autoplay: info.autoplay, calibrationMs } },
        { replace: true },
      );
    },
    [song, difficulty, tutorial],
  );

  useEffect(() => {
    if (!song || !canvasRef.current) return;
    syncCalibrationForRoute();
    const s = getState().settings;
    const ctrl = new GameController(
      canvasRef.current,
      audio,
      {
        song,
        difficulty,
        tutorial,
        autoplay,
        upgradeCharts: upgradeSongCharts,
        settings: {
          musicVolume: s.musicVolume,
          sfxVolume: s.sfxVolume,
          uiVolume: s.uiVolume,
          offsetMs: s.offsetMs,
          visualOffsetMs: s.visualOffsetMs ?? 0,
          speed: 1, // velocidade única do jogo (sem ajuste do jogador)
          haptics: s.haptics,
          reduceMotion: s.reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches,
          reduceFlash: s.reduceFlash,
          showDeltas: s.showDeltas,
        },
      },
      {
        onPhase: setPhase,
        onLoadStatus: setLoadStatus,
        onReadyFingers: (l, r) => setReadyThumbs([l, r]),
        onCountdown: setCount,
        onError: (msg, retry) => setError({ msg, retry }),
        onFinish: (info) => void finish(info),
        onHint: (k: NoteKind | 'curve' | 'holdFlick') => {
          setHint(HINTS[k] ?? null);
          window.setTimeout(() => setHint(null), 2600);
        },
      },
      s.lightFx === false ? null : fxRef.current
    );
    ctrlRef.current = ctrl;
    if (import.meta.env.DEV) (window as unknown as { __pulso?: unknown }).__pulso = { ctrl };
    setError(null);
    void ctrl.load();
    if (autoplay) {
      // no modo automático (testes), começa sozinho assim que carregar
      const id = window.setInterval(() => {
        if (ctrl.currentPhase === 'ready') {
          window.clearInterval(id);
          void ctrl.start();
        }
      }, 100);
    }
    return () => {
      ctrl.destroy();
      ctrlRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song?.id, difficulty, attempt]);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const quit = useCallback(async () => {
    const ctrl = ctrlRef.current;
    const partial = ctrl?.partialStats();
    if (song && partial && phaseRef.current !== 'finished') {
      await recordAbandon(song, difficulty, partial.stats, partial.chartVersion, partial.playedSeconds, autoplay);
    }
    ctrl?.destroy();
    back();
  }, [song, difficulty, autoplay]);

  // "Voltar" do sistema: pausa em vez de sair no meio da música.
  useEffect(
    () =>
      onBack(() => {
        const p = phaseRef.current;
        if (p === 'playing' || p === 'countdown') {
          ctrlRef.current?.pause();
          return true;
        }
        if (p === 'paused') {
          setConfirmQuit(true);
          return true;
        }
        return p === 'finishing' || p === 'finished';
      }),
    [],
  );

  if (!song) {
    return (
      <main className="screen">
        <p>Música indisponível.</p>
        <Button onClick={() => back()}>Voltar</Button>
      </main>
    );
  }

  return (
    <main className="screen screen--flush" style={{ ['--theme-bg2' as string]: song.theme.bg2 }}>
      <div className="game">
        <canvas ref={fxRef} className="game__fx" aria-hidden="true" />
        <canvas ref={canvasRef} aria-label={`Partida: ${song.title}, ${DIFFICULTY_RULES[difficulty].label}`} role="img" />

        {(phase === 'playing' || phase === 'countdown') && (
          <button type="button" className="game__pause" aria-label="Pausar" onClick={() => ctrlRef.current?.pause()}>
            <Icon name="pause" size={20} />
          </button>
        )}

        {hint && phase === 'playing' && (
          <div className="hint" role="status">
            {hint}
          </div>
        )}

        {phase === 'loading' && (
          <div className="load-splash" role="status" aria-label={`Carregando ${song.title}`} style={{ ['--album-accent' as string]: song.theme.accent }}>
            <div className="load-splash__rings" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <div className="load-splash__logo">
              <Wordmark size={84} light={song.theme.glow} dark />
            </div>
            <div className="load-splash__bar" aria-hidden="true">
              <i />
            </div>
            <p className="load-splash__tip">
              <strong>{loadStatus ?? 'Você sabia?'}</strong>
              {loadStatus ? 'Só na primeira vez: as notas desta música estão sendo refeitas no ritmo exato do som.' : TIPS[tipIndex % TIPS.length]}
            </p>
            <Button variant="ghost" onClick={() => back()} style={{ color: '#111318' }}>
              Cancelar
            </Button>
          </div>
        )}

        {phase === 'error' && error && (
          <div className="game__overlay game__overlay--dim" role="alert">
            <Icon name="wifiOff" size={40} />
            <h2 style={{ margin: 0 }}>Não deu para carregar</h2>
            <p className="prose">{error.msg}</p>
            {error.retry && (
              <Button icon="restart" onClick={() => setAttempt((a) => a + 1)}>
                Tentar de novo
              </Button>
            )}
            <Button variant="secondary" onClick={() => back()}>
              Voltar
            </Button>
          </div>
        )}

        {phase === 'ready' && (
          <div className="game__overlay ready">
            <div className="ready__panel">
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-3)', marginBottom: 'var(--s-3)' }}>
                <IconButton icon="back" label="Voltar" onClick={() => back()} />
                <div style={{ flex: 1, textAlign: 'left', minWidth: 0 }}>
                  <div style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{song.title}</div>
                  <DifficultyBadge d={difficulty} small />
                </div>
              </div>
              <p className="ready__title">Seu recorde</p>
              <div className="ready__best">
                <span>{record ? `${record.plays} partida${record.plays === 1 ? '' : 's'}` : 'Primeira vez'}</span>
                <strong>{record ? formatScore(record.bestScore) : '—'}</strong>
              </div>
            </div>
            <div className="thumbs" aria-hidden="true">
              <span className={readyThumbs[0] ? 'is-on' : ''} />
              <span className={readyThumbs[1] ? 'is-on' : ''} />
            </div>
            <div className="ready__cta">
              <strong>{readyThumbs[0] !== readyThumbs[1] ? (readyThumbs[0] ? 'AGORA O POLEGAR DIREITO' : 'AGORA O POLEGAR ESQUERDO') : 'TOQUE OS DOIS BLOCOS'}</strong>
              <span>Um polegar em cada bloco, ao mesmo tempo, para começar</span>
            </div>
          </div>
        )}

        {phase === 'countdown' && count > 0 && (
          <div className="game__overlay">
            <div className="countdown" key={count} aria-live="assertive">
              {count}
            </div>
          </div>
        )}

        {phase === 'failed' && (
          <div className="game__overlay game__overlay--dim">
            <div className="pause-menu" role="dialog" aria-label="Errou">
              <h2>Errou</h2>
              {ctrlRef.current?.failReason && (
                <p className="fail-reason" style={{ margin: 0 }}>{ctrlRef.current.failReason}</p>
              )}
              {ctrlRef.current?.failDetail && <p className="fail-detail">{ctrlRef.current.failDetail}</p>}
              <p className="prose" style={{ margin: 0 }}>Quer continuar daqui ou ver o resultado?</p>
              <Button block className="btn--hero" icon="restart" onClick={() => ctrlRef.current?.continueFromFail()} autoFocus>
                Continuar de onde errou
              </Button>
              <Button block variant="secondary" onClick={() => ctrlRef.current?.giveUpAfterFail()}>
                Ver resultado
              </Button>
            </div>
          </div>
        )}

        {phase === 'paused' && (
          <div className="game__overlay game__overlay--dim">
            <div className="pause-menu" role="dialog" aria-label="Pausa">
              <h2>Pausa</h2>
              <Button block className="btn--hero" icon="play" onClick={() => ctrlRef.current?.resume()} autoFocus>
                Continuar
              </Button>
              <Button block variant="secondary" icon="restart" onClick={() => ctrlRef.current?.restart()}>
                Recomeçar
              </Button>
              <Button block variant="ghost" icon="close" onClick={() => setConfirmQuit(true)}>
                Sair da música
              </Button>
            </div>
          </div>
        )}

        <ConfirmDialog
          open={confirmQuit}
          title="Sair da música?"
          message="O progresso desta tentativa não conta para recordes. Ela fica registrada no histórico como abandonada."
          confirmLabel="Sair"
          cancelLabel="Continuar jogando"
          danger
          onCancel={() => setConfirmQuit(false)}
          onConfirm={() => {
            setConfirmQuit(false);
            void quit();
          }}
        />
      </div>
    </main>
  );
}
