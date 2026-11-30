import { useEffect, useMemo, useRef, useState } from 'react';
import { navigate } from '../app/nav';
import { audio, refreshCatalog, useApp } from '../app/store';
import { audioUrl, coverUrl, type SongMeta } from '../data/catalog';
import { difficultyLock, levelFromXp, songLock, totalStars } from '../data/progression';
import { DIFFICULTIES, type Difficulty } from '../game/engine/types';
import { Button, DifficultyBadge, EmptyState, ProgressBar, Stars } from '../ui/components';
import { Icon } from '../ui/icons';
import { ProcessingPanel } from '../ui/Processing';

const SEL_KEY = 'pulso.home.sel';

function loadSel(): string | null {
  try {
    return localStorage.getItem(SEL_KEY);
  } catch {
    return null;
  }
}

function saveSel(id: string): void {
  try {
    localStorage.setItem(SEL_KEY, id);
  } catch {
    /* sem armazenamento: só não lembra a escolha */
  }
}

/** A prévia só toca depois do primeiro toque do jogador (regra dos navegadores). */
let interacted = false;

/**
 * Prévia da música selecionada (como no original): começa num trecho do meio, com fade, e alimenta o
 * anel do equalizador em volta do disco.
 */
function usePreview(song: SongMeta | undefined, enabled: boolean): React.RefObject<AnalyserNode | null> {
  const analyser = useRef<AnalyserNode | null>(null);
  useEffect(() => {
    if (!song || !enabled) return;
    const ctx = audio.context;
    if (!ctx) return;
    const el = new Audio();
    // o áudio vem da nuvem (outro domínio): sem isto o navegador entrega silêncio para o Web Audio
    el.crossOrigin = 'anonymous';
    el.src = audioUrl(song);
    el.preload = 'auto';
    el.loop = true;
    const src = ctx.createMediaElementSource(el);
    const gain = ctx.createGain();
    const an = ctx.createAnalyser();
    an.fftSize = 128;
    an.smoothingTimeConstant = 0.75;
    gain.gain.value = 0;
    src.connect(an);
    an.connect(gain);
    gain.connect(ctx.destination);
    analyser.current = an;
    let alive = true;
    el.addEventListener(
      'loadedmetadata',
      () => {
        if (!alive) return;
        // um trecho aleatório da música (entre 15% e 70%), nunca o começo
        el.currentTime = Math.max(0, (el.duration || song.duration) * (0.15 + Math.random() * 0.55));
        void el
          .play()
          .then(() => {
            gain.gain.setValueAtTime(0, ctx.currentTime);
            gain.gain.linearRampToValueAtTime(0.6, ctx.currentTime + 0.9); // entra em fade in
          })
          .catch(() => undefined);
      },
      { once: true },
    );
    return () => {
      alive = false;
      analyser.current = null;
      // sai em fade out enquanto a próxima entra (cruzamento)
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.8);
      window.setTimeout(() => {
        el.pause();
        el.removeAttribute('src');
        el.load();
        src.disconnect();
        gain.disconnect();
      }, 900);
    };
  }, [song?.id, enabled]);
  return analyser;
}

/** Anel de equalizador em volta do disco: barras radiais que respiram com a prévia da música. */
function EqRing({ analyser, color }: { analyser: React.RefObject<AnalyserNode | null>; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext('2d')!;
    const data = new Uint8Array(64);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const draw = (ms: number) => {
      const dpr = Math.min(2, devicePixelRatio || 1);
      const S = cv.clientWidth || 1;
      if (cv.width !== Math.round(S * dpr)) cv.width = cv.height = Math.round(S * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, S, S);
      const an = analyser.current;
      if (an) an.getByteFrequencyData(data);
      const n = 72;
      const r0 = S * 0.37;
      g.translate(S / 2, S / 2);
      g.strokeStyle = color;
      g.lineCap = 'round';
      g.lineWidth = Math.max(2, S * 0.008);
      for (let i = 0; i < n; i++) {
        const k = i < n / 2 ? i : n - 1 - i; // espelhado
        const v = an ? data[2 + Math.floor((k / (n / 2)) * 40)] / 255 : 0.3 + 0.2 * Math.sin(ms / 400 + i * 0.6);
        const len = S * (reduce ? 0.03 : 0.02 + 0.12 * v * v);
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        g.globalAlpha = 0.35 + 0.65 * v;
        g.beginPath();
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        g.lineTo(Math.cos(a) * (r0 + len), Math.sin(a) * (r0 + len));
        g.stroke();
      }
      g.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [analyser, color]);
  return <canvas ref={ref} className="hub-eq" aria-hidden="true" />;
}

/**
 * Versão do app e se é a última publicada: compara com version.json do site (sem cache).
 * Se houver versão nova, um toque atualiza.
 */
function VersionStamp() {
  const [state, setState] = useState<'checking' | 'latest' | 'outdated' | 'offline'>('checking');
  const [latest, setLatest] = useState('');
  useEffect(() => {
    if (!import.meta.env.PROD) {
      setState('latest');
      return;
    }
    fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((v: { id: string; label: string }) => {
        setLatest(v.label);
        setState(v.id === __BUILD_ID__ ? 'latest' : 'outdated');
      })
      .catch(() => setState('offline'));
  }, []);
  const update = async () => {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update().catch(() => undefined);
    location.reload();
  };
  return (
    <div className={`build-stamp is-${state}`} role="status">
      <span>Versão de {__BUILD__}</span>
      {state === 'latest' && <strong>✓ É a última versão</strong>}
      {state === 'checking' && <span>Conferindo atualizações…</span>}
      {state === 'offline' && <span>Sem conexão para conferir</span>}
      {state === 'outdated' && (
        <button type="button" className="build-stamp__update" onClick={() => void update()}>
          Nova versão de {latest}: toque para atualizar
        </button>
      )}
    </div>
  );
}

/**
 * Início no estilo do original: o fundo toma as cores do álbum selecionado, o disco gira no centro com o
 * equalizador da prévia em volta, os discos vizinhos aparecem nas bordas, setas e JOGAR embaixo.
 */
export function Home() {
  const { profile, progress, settings, catalog, catalogError, online } = useApp((s) => s);
  const stars = totalStars(progress);
  const lvl = levelFromXp(profile.xp);
  const unlocked = useMemo(() => catalog.filter((s) => !songLock(s, progress, settings).locked), [catalog, progress, settings]);
  const [selId, setSelId] = useState<string | null>(() => loadSel());
  const [canPreview, setCanPreview] = useState(interacted);
  const list = unlocked.length ? unlocked : catalog;
  const idx = Math.max(0, list.findIndex((s) => s.id === selId));
  const song = list[idx];
  const prev = list[(idx - 1 + list.length) % list.length];
  const next = list[(idx + 1) % list.length];
  const analyser = usePreview(song, canPreview);
  const touchX = useRef<number | null>(null);

  // o fundo do próprio navegador (inclusive a faixa da barra inferior do iPhone) segue a cor do álbum
  useEffect(() => {
    if (!song) return;
    const root = document.documentElement;
    const before = root.style.background;
    root.style.background = song.theme.bg2;
    return () => {
      root.style.background = before;
    };
  }, [song?.theme.bg2]);

  useEffect(() => {
    if (interacted) return;
    const on = () => {
      interacted = true;
      void audio.ensure().then(() => setCanPreview(true));
    };
    window.addEventListener('pointerdown', on, { once: true });
    return () => window.removeEventListener('pointerdown', on);
  }, []);

  const select = (s: SongMeta) => {
    setSelId(s.id);
    saveSel(s.id);
  };

  const bestDiff = (s: SongMeta): Difficulty =>
    [...DIFFICULTIES].reverse().find((d) => !difficultyLock(s, d, progress, settings).locked && (progress.records[s.id]?.[d]?.plays ?? 0) > 0) ??
    'normal';
  const best = (s: SongMeta) => Math.max(0, ...DIFFICULTIES.map((d) => progress.records[s.id]?.[d]?.bestStars ?? 0));

  if (catalogError || !song) {
    return (
      <main className="screen">
        {catalogError ? (
          <EmptyState icon="wifiOff" title="Catálogo indisponível" text={catalogError} action={<Button onClick={() => refreshCatalog()}>Tentar de novo</Button>} />
        ) : (
          <EmptyState
            icon="music"
            title="Nenhuma música ainda"
            text="Envie suas músicas para começar a jogar."
            action={<Button icon="upload" onClick={() => navigate({ name: 'upload' })}>Enviar música</Button>}
          />
        )}
      </main>
    );
  }

  const diff = bestDiff(song);
  const tutorial = !!song.tutorial && !profile.tutorialDone;
  return (
    <main
      className="screen hub"
      style={{
        ['--album-bg' as string]: song.theme.bg,
        ['--album-bg2' as string]: song.theme.bg2,
        ['--album-accent' as string]: song.theme.accent,
        ['--album-glow' as string]: song.theme.glow,
        // endereço absoluto: dentro do CSS um caminho relativo seria lido a partir da pasta do CSS
        ['--album-cover' as string]: `url("${new URL(coverUrl(song), location.href).href}")`,
      }}
    >
      <div className="hub__bg" aria-hidden="true" key={`bg-${song.id}`} />
      <div className="hub__top">
        <button type="button" className="hub-player" onClick={() => navigate({ name: 'profile' })} aria-label="Abrir perfil">
          <span className="avatar" aria-hidden="true">
            {profile.name.slice(0, 1).toUpperCase()}
            <span className="avatar__level">{lvl.level}</span>
          </span>
          <span className="hub-player__text">
            <span className="hub-player__name">{profile.name}</span>
            <ProgressBar value={lvl.into / lvl.need} label={`Nível ${lvl.level}: ${lvl.into} de ${lvl.need} XP`} />
          </span>
          <span className="hub-player__stars" aria-label={`${stars} estrelas`}>
            ★ {stars}
          </span>
        </button>
        <button type="button" className="hub-icon" onClick={() => navigate({ name: 'settings' })} aria-label="Ajustes">
          <Icon name="settings" />
        </button>
      </div>

      {!online && (
        <p className="banner" role="status">
          <Icon name="wifiOff" size={18} /> Sem conexão. Músicas já abertas continuam disponíveis.
        </p>
      )}

      <ProcessingPanel />

      <section className="hub-song" aria-live="polite" key={`t-${song.id}`}>
        <h1 className="hub-song__title">{song.title}</h1>
        <div className="hub-song__artist">{song.artist}</div>
      </section>

      <div
        className="hub-carousel"
        onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          if (touchX.current === null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          touchX.current = null;
          if (Math.abs(dx) > 40) select(dx < 0 ? next : prev);
        }}
      >
        {list.length > 1 && (
          <button type="button" className="hub-side hub-side--l" onClick={() => select(prev)} aria-label={`Anterior: ${prev.title}`}>
            <img src={coverUrl(prev)} alt="" />
          </button>
        )}
        <button
          type="button"
          className="hub-disc"
          key={song.id}
          onClick={() => navigate({ name: 'song', songId: song.id })}
          aria-label={`Ver ${song.title}`}
        >
          <EqRing analyser={analyser} color={song.theme.glow} />
          <span className="hub-disc__ring" />
          <img src={coverUrl(song)} alt="" />
          <span className="hub-disc__hole" />
          <span className="hub-disc__badge">
            <DifficultyBadge d={diff} small />
          </span>
        </button>
        {list.length > 1 && (
          <button type="button" className="hub-side hub-side--r" onClick={() => select(next)} aria-label={`Próxima: ${next.title}`}>
            <img src={coverUrl(next)} alt="" />
          </button>
        )}
      </div>

      <div className="hub-stars">
        <Stars value={best(song)} size={22} label={`${best(song)} de 5 estrelas`} />
        {best(song) === 0 && <span className="hub-new">Nova música</span>}
      </div>

      <div className="hub-play">
        <button type="button" className="hub-arrow" onClick={() => select(prev)} aria-label="Música anterior" disabled={list.length < 2}>
          <Icon name="back" />
        </button>
        <button
          type="button"
          className="hub-go"
          onClick={() => navigate({ name: 'game', songId: song.id, difficulty: diff, tutorial })}
        >
          <Icon name="play" size={20} /> Jogar
        </button>
        <button type="button" className="hub-arrow" onClick={() => select(next)} aria-label="Próxima música" disabled={list.length < 2}>
          <Icon name="next" />
        </button>
      </div>

      <nav className="hub-cards" aria-label="Atalhos">
        <button type="button" className="hub-card" onClick={() => navigate({ name: 'upload' })}>
          <Icon name="download" style={{ transform: 'rotate(180deg)' }} />
          <span>Enviar música</span>
        </button>
        <button type="button" className="hub-card" onClick={() => navigate({ name: 'profile' })}>
          <Icon name="trophy" />
          <span>Perfil</span>
        </button>
        <button type="button" className="hub-card hub-card--count" onClick={() => navigate({ name: 'collection' })}>
          <strong>{catalog.length}</strong>
          <span>Músicas</span>
        </button>
      </nav>

      <VersionStamp />

      <nav className="hub-tabs" aria-label="Seções">
        <button type="button" onClick={() => navigate({ name: 'collection' })} aria-label="Coleção">
          <Icon name="music" />
        </button>
        <button type="button" onClick={() => navigate({ name: 'upload' })} aria-label="Envio">
          <Icon name="download" style={{ transform: 'rotate(180deg)' }} />
        </button>
        <button type="button" className="is-on" aria-label="Início" aria-current="page">
          <Icon name="play" />
        </button>
        <button type="button" onClick={() => navigate({ name: 'profile' })} aria-label="Perfil">
          <Icon name="trophy" />
        </button>
        <button type="button" onClick={() => navigate({ name: 'settings' })} aria-label="Configurações">
          <Icon name="settings" />
        </button>
      </nav>
    </main>
  );
}
