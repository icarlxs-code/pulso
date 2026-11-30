import { useMemo, useState } from 'react';
import { back, navigate } from '../app/nav';
import { refreshCatalog, useApp } from '../app/store';
import { coverUrl, type SongMeta } from '../data/catalog';
import { medalCounts, songLock, totalStars } from '../data/progression';
import { DIFFICULTIES } from '../game/engine/types';
import { Button, EmptyState, MedalBadge, ScreenHeader, Stars } from '../ui/components';
import { Icon } from '../ui/icons';
import { ProcessingTag } from '../ui/Processing';

type Filter = 'all' | 'open' | 'locked' | 'new' | 'done';
type Sort = 'default' | 'title' | 'bpm' | 'best';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'open', label: 'Liberadas' },
  { id: 'new', label: 'Novas' },
  { id: 'done', label: 'Concluídas' },
  { id: 'locked', label: 'Bloqueadas' },
];

const SORTS: { id: Sort; label: string }[] = [
  { id: 'default', label: 'Padrão' },
  { id: 'title', label: 'Título' },
  { id: 'bpm', label: 'BPM' },
  { id: 'best', label: 'Recorde' },
];

/** Coleção de músicas com busca, filtros e ordenação. */
export function Collection() {
  const { catalog, catalogError, progress, settings } = useApp((s) => s);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('default');
  const stars = totalStars(progress);
  const medals = medalCounts(progress);

  const best = (s: SongMeta) => Math.max(0, ...DIFFICULTIES.map((d) => progress.records[s.id]?.[d]?.bestScore ?? 0));
  const bestStars = (s: SongMeta) => Math.max(0, ...DIFFICULTIES.map((d) => progress.records[s.id]?.[d]?.bestStars ?? 0));

  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    let out = catalog.filter((s) => {
      if (term && !`${s.title} ${s.artist} ${s.genre}`.toLowerCase().includes(term)) return false;
      const locked = songLock(s, progress, settings).locked;
      const played = progress.seenSongs.includes(s.id);
      switch (filter) {
        case 'open':
          return !locked;
        case 'locked':
          return locked;
        case 'new':
          return !locked && !played;
        case 'done':
          return bestStars(s) > 0;
        default:
          return true;
      }
    });
    if (sort === 'title') out = [...out].sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
    if (sort === 'bpm') out = [...out].sort((a, b) => a.bpm - b.bpm);
    if (sort === 'best') out = [...out].sort((a, b) => best(b) - best(a));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, q, filter, sort, progress, settings]);

  const nextSort = () => setSort(SORTS[(SORTS.findIndex((s) => s.id === sort) + 1) % SORTS.length].id);

  return (
    <main className="screen">
      <ScreenHeader
        title="Coleção"
        onBack={() => back()}
        right={
          <button type="button" className="icon-btn" onClick={nextSort} aria-label={`Ordenar: ${SORTS.find((s) => s.id === sort)!.label}`}>
            <Icon name="sort" />
          </button>
        }
      />
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--s-3)', flexWrap: 'wrap' }}>
        <span className="title-spaced" style={{ fontSize: 'var(--fs-sm)', flex: 'none' }}>
          {catalog.length} músicas
        </span>
        <span style={{ display: 'flex', gap: 'var(--s-3)', alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="home__stars">★ {stars}</span>
          <span className="medal medal--ouro">
            <span className="medal__gem" />
            {medals.ouro}
          </span>
          <span className="medal medal--platina">
            <span className="medal__gem" />
            {medals.platina}
          </span>
          <span className="medal medal--diamante">
            <span className="medal__gem" />
            {medals.diamante}
          </span>
        </span>
      </div>
      <label className="search" style={{ marginTop: 'var(--s-3)' }}>
        <Icon name="search" size={20} />
        <span className="sr-only">Buscar música</span>
        <input type="search" placeholder="Buscar por título, artista ou gênero" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <div className="chip-row" role="toolbar" aria-label="Filtros" style={{ marginTop: 'var(--s-3)' }}>
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
        <span className="chip" aria-hidden="true" style={{ cursor: 'default' }}>
          Ordem: {SORTS.find((s) => s.id === sort)!.label}
        </span>
      </div>

      {catalogError ? (
        <EmptyState icon="wifiOff" title="Sem catálogo" text={catalogError} action={<Button onClick={() => refreshCatalog()}>Tentar de novo</Button>} />
      ) : list.length === 0 ? (
        <EmptyState icon="search" title="Nada encontrado" text="Tente outro termo ou limpe os filtros." action={<Button variant="secondary" onClick={() => { setQ(''); setFilter('all'); }}>Limpar</Button>} />
      ) : (
        <ul className="song-list">
          {list.map((s) => {
            const lock = songLock(s, progress, settings);
            const isNew = !lock.locked && !progress.seenSongs.includes(s.id);
            const recs = progress.records[s.id] ?? {};
            const medal = DIFFICULTIES.map((d) => recs[d]?.bestMedal ?? null).find(Boolean) ?? null;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  className={`song-row${lock.locked ? ' is-locked' : ''}`}
                  style={{ ['--album-accent' as string]: s.theme.accent, ['--album-bg2' as string]: s.theme.bg2 }}
                  onClick={() => navigate({ name: 'song', songId: s.id })}
                  aria-label={`${s.title}, ${s.artist}${lock.locked ? `, bloqueada: ${lock.reason}` : ''}`}
                >
                  <span className="song-row__cover">
                    <img src={coverUrl(s)} alt="" loading="lazy" />
                    {lock.locked && (
                      <span className="song-row__lock">
                        <Icon name="lock" />
                      </span>
                    )}
                  </span>
                  <span className="song-row__main">
                    <span className="song-row__title">{s.title}</span>
                    <span className="song-row__meta">
                      {lock.locked ? lock.reason : `${s.artist} · ${s.estilo?.nome ?? s.genre} · ${Math.round(s.bpm)} BPM`}
                    </span>
                  </span>
                  <span className="song-row__side">
                    <ProcessingTag song={s} />
                    {isNew && <span className="tag-new">NOVA</span>}
                    <Stars value={bestStars(s)} size={13} />
                    <MedalBadge medal={medal} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
