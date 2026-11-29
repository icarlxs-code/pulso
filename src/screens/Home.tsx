import { useEffect, useMemo, useState } from 'react';
import { navigate } from '../app/nav';
import { refreshCatalog, useApp } from '../app/store';
import { coverUrl } from '../data/catalog';
import { levelFromXp, songLock, totalStars } from '../data/progression';
import { Button, EmptyState, IconButton, ProgressBar, SoonChip } from '../ui/components';
import { Icon } from '../ui/icons';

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

/** Hub: jogador, música em destaque, atalhos, jornada de estrelas e áreas futuras (desabilitadas). */
export function Home() {
  const { profile, progress, settings, catalog, catalogError, online } = useApp((s) => s);
  const stars = totalStars(progress);
  const lvl = levelFromXp(profile.xp);
  const unlocked = catalog.filter((s) => !songLock(s, progress, settings).locked);
  const featured = useMemo(() => {
    if (!profile.tutorialDone) return catalog.find((s) => s.tutorial) ?? unlocked[0];
    // a música desbloqueada menos jogada
    return [...unlocked].sort((a, b) => {
      const pa = Object.values(progress.records[a.id] ?? {}).reduce((n, r) => n + (r?.plays ?? 0), 0);
      const pb = Object.values(progress.records[b.id] ?? {}).reduce((n, r) => n + (r?.plays ?? 0), 0);
      return pa - pb || (a.tutorial ? 1 : 0) - (b.tutorial ? 1 : 0);
    })[0];
  }, [catalog, unlocked, progress, profile.tutorialDone]);
  const next = catalog.filter((s) => s.unlockStars > stars && !settings.unlockAll).sort((a, b) => a.unlockStars - b.unlockStars)[0];
  const prevGoal = catalog
    .filter((s) => s.unlockStars <= stars)
    .reduce((m, s) => Math.max(m, s.unlockStars), 0);

  return (
    <main className="screen">
      <div className="home__top">
        <button type="button" className="player-chip" onClick={() => navigate({ name: 'profile' })} aria-label="Abrir perfil">
          <span className="avatar" aria-hidden="true">
            {profile.name.slice(0, 1).toUpperCase()}
            <span className="avatar__level">{lvl.level}</span>
          </span>
          <span className="player-chip__text">
            <span className="player-chip__name">{profile.name}</span>
            <ProgressBar value={lvl.into / lvl.need} label={`Nível ${lvl.level}: ${lvl.into} de ${lvl.need} XP`} />
          </span>
          <span className="home__stars" aria-label={`${stars} estrelas`}>
            ★ {stars}
          </span>
        </button>
        <IconButton icon="settings" label="Ajustes" onClick={() => navigate({ name: 'settings' })} />
      </div>

      {!online && (
        <p className="banner" role="status" style={{ marginTop: 'var(--s-3)' }}>
          <Icon name="wifiOff" size={18} /> Sem conexão. Músicas já abertas continuam disponíveis.
        </p>
      )}

      {catalogError ? (
        <EmptyState
          icon="wifiOff"
          title="Catálogo indisponível"
          text={catalogError}
          action={<Button onClick={() => refreshCatalog()}>Tentar de novo</Button>}
        />
      ) : !featured ? (
        <EmptyState icon="music" title="Nenhuma música" text="O catálogo está vazio." />
      ) : (
        <section className="home__hero">
          <button
            type="button"
            className="disc"
            onClick={() => navigate({ name: 'song', songId: featured.id })}
            aria-label={`Jogar ${featured.title}`}
          >
            <span className="disc__ring" />
            <img src={coverUrl(featured)} alt="" />
            <span className="disc__play">
              <Icon name="play" size={34} />
            </span>
          </button>
          <div className="home__now">
            <strong>{featured.title}</strong>
            <span>
              {featured.artist} · {featured.genre}
            </span>
          </div>
          <p className="tagline">Sinta cada batida</p>
        </section>
      )}

      <nav className="home__grid" aria-label="Atalhos">
        <button type="button" className="tile-btn" onClick={() => navigate({ name: 'collection' })}>
          <Icon name="music" />
          Coleção
        </button>
        <button type="button" className="tile-btn tile-btn--accent" onClick={() => navigate({ name: 'upload' })}>
          <Icon name="download" style={{ transform: 'rotate(180deg)' }} />
          Enviar música
        </button>
        <button type="button" className="tile-btn" onClick={() => navigate({ name: 'profile' })}>
          <Icon name="trophy" />
          Perfil
        </button>
        <button type="button" className="tile-btn" onClick={() => navigate({ name: 'calibration' })}>
          <Icon name="timer" />
          Calibrar
        </button>
      </nav>

      <section className="journey card" aria-label="Jornada">
        <div className="journey__head">
          <span>Jornada de estrelas</span>
          <span>{next ? `${stars} / ${next.unlockStars} ★ para "${next.title}"` : 'Todas as músicas liberadas'}</span>
        </div>
        <ProgressBar
          value={next ? (stars - prevGoal) / Math.max(1, next.unlockStars - prevGoal) : 1}
          label="Progresso até a próxima música"
        />
      </section>

      <div className="soon-row" aria-label="Recursos em desenvolvimento">
        <SoonChip icon="chart" label="Ranking online" />
        <SoonChip icon="user" label="Amigos" />
        <SoonChip icon="sparkle" label="Eventos" />
      </div>
      <VersionStamp />
    </main>
  );
}
