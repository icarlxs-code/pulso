// Banco de músicas: o que está no Supabase, ligado direto ao app. Excluir uma música, todas de uma vez, ou
// limpar arquivos soltos (sobras de exclusões antigas). Tudo vale para todos os jogadores.
import { useCallback, useEffect, useState } from 'react';
import { back } from '../app/nav';
import { refreshCatalog } from '../app/store';
import { dbOverview, deleteSongFiles, hardDeleteSong, STORAGE_LIMIT_BYTES, type DbOverview } from '../data/cloud';
import { Button, ScreenHeader } from '../ui/components';

const mb = (b: number) => (b / 1024 ** 2).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

export function DatabaseScreen() {
  const [ov, setOv] = useState<DbOverview | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string>('');
  const load = useCallback(() => {
    setErr('');
    dbOverview()
      .then(setOv)
      .catch((e) => setErr(`Não foi possível ler o banco: ${(e as Error).message ?? e}`));
  }, []);
  useEffect(load, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message ?? String(e));
    } finally {
      setBusy('');
      load();
      void refreshCatalog();
    }
  };

  const removeOne = (id: string, title: string) => {
    if (!window.confirm(`Excluir "${title}" do banco de dados? Ela some para todos os jogadores. Não dá para desfazer.`)) return;
    void run(id, () => hardDeleteSong(id));
  };
  const removeAll = () => {
    if (!ov) return;
    const typed = window.prompt(`Isso apaga TODAS as ${ov.songs.length} músicas do banco (e os arquivos). Para confirmar, digite EXCLUIR:`);
    if (typed?.trim().toUpperCase() !== 'EXCLUIR') return;
    void run('tudo', async () => {
      for (const s of ov.songs) await hardDeleteSong(s.id);
      for (const o of ov.orphans) await deleteSongFiles(o.id);
    });
  };
  const cleanOrphans = () => {
    if (!ov?.orphans.length) return;
    void run('soltos', async () => {
      for (const o of ov.orphans) await deleteSongFiles(o.id);
    });
  };

  return (
    <main className="screen db-screen">
      <ScreenHeader title="Banco de músicas" onBack={() => back()} />
      {err && <p className="banner" role="alert">{err}</p>}
      {!ov ? (
        <p className="prose">{err ? '' : 'Lendo o banco de dados…'}</p>
      ) : (
        <>
          <section className="card db-summary">
            <strong>
              {ov.songs.length} {ov.songs.length === 1 ? 'música' : 'músicas'} · {mb(ov.usedBytes)} MB de {mb(STORAGE_LIMIT_BYTES)} MB
            </strong>
            <div className="pbar" aria-hidden="true">
              <div className="pbar__fill" style={{ width: `${Math.min(100, (ov.usedBytes / STORAGE_LIMIT_BYTES) * 100)}%` }} />
            </div>
            {ov.orphans.length > 0 && (
              <Button variant="secondary" loading={busy === 'soltos'} onClick={cleanOrphans}>
                Limpar {ov.orphans.length} {ov.orphans.length === 1 ? 'pasta solta' : 'pastas soltas'} ({mb(ov.orphans.reduce((s, o) => s + o.bytes, 0))} MB)
              </Button>
            )}
          </section>
          <ul className="db-list">
            {ov.songs.map((s) => (
              <li key={s.id} className={`db-row${s.removed ? ' is-removed' : ''}`}>
                <span className="db-row__text">
                  <strong>{s.title}</strong>
                  <small className="prose">
                    {s.artist ? `${s.artist} · ` : ''}
                    {mb(s.bytes)} MB · {new Date(s.createdAt).toLocaleDateString('pt-BR')}
                    {s.removed ? ' · marcada como excluída' : ''}
                    {s.version.includes('+motor') ? ' · voz separada' : ''}
                  </small>
                </span>
                <Button variant="ghost" icon="trash" loading={busy === s.id} disabled={!!busy} onClick={() => removeOne(s.id, s.title)} aria-label={`Excluir ${s.title}`}>
                  Excluir
                </Button>
              </li>
            ))}
          </ul>
          {ov.songs.length > 0 && (
            <Button variant="secondary" className="db-danger" loading={busy === 'tudo'} disabled={!!busy && busy !== 'tudo'} onClick={removeAll}>
              Excluir todas as músicas do banco
            </Button>
          )}
        </>
      )}
    </main>
  );
}
