// Andamento do processamento das músicas, ao vivo: quanto falta, em que etapa está e se já dá para jogar com
// tudo atualizado. Vale para o servidor (motor completo) e para a separação da voz aqui no aparelho.
import { useEffect, useState } from 'react';
import { navigate } from '../app/nav';
import { songStatus, useApp, type SongStatus } from '../app/store';
import type { SongMeta } from '../data/catalog';

/** Re-renderiza a cada `ms` (para "rodada parada" aparecer mesmo sem notícia nova). */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

export function useSongStatus(song: SongMeta | undefined): SongStatus | null {
  const voice = useApp((s) => (song ? s.voice[song.id] : undefined));
  const now = useNow(5000);
  return song ? songStatus(song, voice, now) : null;
}

const pct = (p: number) => `${Math.round(p * 100)}%`;

/** Selo curto para a lista de músicas. */
export function ProcessingTag({ song }: { song: SongMeta }) {
  const st = useSongStatus(song);
  if (!st || st.estado === 'pronta') return null;
  const label = st.estado === 'processando' ? pct(st.p) : st.estado === 'fila' ? 'Na fila' : st.estado === 'erro' ? 'Falhou' : 'Aguardando';
  return (
    <span className={`proc-tag proc-tag--${st.estado}`} title={st.texto}>
      {st.estado === 'processando' && <span className="proc-tag__spin" aria-hidden="true" />}
      {label}
    </span>
  );
}

/** Cartão completo (tela da música): etapa, porcentagem e se já está tudo atualizado. */
export function SongProgress({ song }: { song: SongMeta }) {
  const st = useSongStatus(song);
  if (!st) return null;
  if (st.estado === 'pronta') {
    return (
      <div className="proc-card proc-card--pronta" role="status">
        <span className="proc-card__check" aria-hidden="true">✓</span>
        <span className="prose">{st.texto}</span>
      </div>
    );
  }
  const where = st.onde === 'aparelho' ? 'aqui no aparelho' : 'no servidor';
  return (
    <div className={`proc-card proc-card--${st.estado}`} role="status" aria-live="polite">
      <div className="proc-card__head">
        <strong>{st.estado === 'processando' ? `Atualizando ${where}` : st.estado === 'erro' ? 'Falhou' : 'Ainda não atualizada'}</strong>
        <span className="proc-card__pct">{pct(st.p)}</span>
      </div>
      <div className="pbar" aria-hidden="true">
        <div className={`pbar__fill${st.estado === 'processando' ? ' pbar__fill--live' : ''}`} style={{ width: pct(Math.max(0.02, st.p)) }} />
      </div>
      <span className="prose">
        {st.texto}. Já dá para jogar a versão anterior; as notas novas entram sozinhas quando chegar a 100%.
      </span>
    </div>
  );
}

/** Painel da tela inicial: todas as músicas que ainda não estão prontas. Some quando está tudo atualizado. */
export function ProcessingPanel() {
  const catalog = useApp((s) => s.catalog);
  const voice = useApp((s) => s.voice);
  const now = useNow(5000);
  const rows = catalog.map((s) => ({ s, st: songStatus(s, voice[s.id], now) })).filter((r) => r.st.estado !== 'pronta');
  if (!rows.length) return null;
  const done = catalog.length - rows.length;
  return (
    <section className="proc-panel" aria-label="Processamento das músicas" aria-live="polite">
      <div className="proc-panel__head">
        <strong>Processando músicas</strong>
        <span>
          {done} de {catalog.length} prontas
        </span>
      </div>
      <ul>
        {rows.map(({ s, st }) => (
          <li key={s.id}>
            <button type="button" onClick={() => navigate({ name: 'song', songId: s.id })}>
              <span className="proc-panel__title">{s.title}</span>
              <span className="proc-panel__pct">{st.estado === 'processando' ? pct(st.p) : st.estado === 'fila' ? 'na fila' : st.estado === 'erro' ? 'falhou' : 'aguardando'}</span>
              <span className="pbar" aria-hidden="true">
                <span className={`pbar__fill${st.estado === 'processando' ? ' pbar__fill--live' : ''}`} style={{ width: pct(st.p) }} />
              </span>
              <span className="proc-panel__text">{st.texto}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
