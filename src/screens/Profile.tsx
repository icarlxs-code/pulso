import { useEffect, useState } from 'react';
import { back } from '../app/nav';
import { countAttempts, listAttempts, updateProfile, useApp } from '../app/store';
import type { Attempt } from '../data/model';
import { ACHIEVEMENTS, averages, levelFromXp, medalCounts, totalStars } from '../data/progression';
import { DIFFICULTY_RULES } from '../game/engine/rules';
import { DIFFICULTIES } from '../game/engine/types';
import { formatScore } from '../game/render/Playfield';
import { Button, DifficultyBadge, EmptyState, ProgressBar, ScreenHeader, Stars } from '../ui/components';
import { Icon } from '../ui/icons';
import { toast } from '../ui/toast';

function when(ts: number): string {
  return new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Perfil: nome, nível, estatísticas, médias por dificuldade, histórico e conquistas. */
export function ProfileScreen() {
  const { profile, progress, catalog, storageKind } = useApp((s) => s);
  const [attempts, setAttempts] = useState<Attempt[] | null>(null);
  const [total, setTotal] = useState(0);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(profile.name);
  const lvl = levelFromXp(profile.xp);
  const stars = totalStars(progress);
  const medals = medalCounts(progress);

  useEffect(() => {
    let alive = true;
    Promise.all([listAttempts(30), countAttempts()]).then(([a, n]) => {
      if (!alive) return;
      setAttempts(a);
      setTotal(n);
    });
    return () => {
      alive = false;
    };
  }, []);

  const best = Math.max(0, ...Object.values(progress.records).flatMap((r) => Object.values(r).map((x) => x?.bestScore ?? 0)));
  const avg = averages(attempts ?? []);
  const titleOf = (id: string) => catalog.find((s) => s.id === id)?.title ?? id;

  return (
    <main className="screen">
      <ScreenHeader title="Perfil" onBack={() => back()} />
      <section className="card profile__card">
        <span className="avatar" aria-hidden="true">
          {profile.name.slice(0, 1).toUpperCase()}
          <span className="avatar__level">{lvl.level}</span>
        </span>
        <div style={{ flex: 1, minWidth: 0 }}>
          {editing ? (
            <form
              style={{ display: 'flex', gap: 'var(--s-2)' }}
              onSubmit={(e) => {
                e.preventDefault();
                void updateProfile({ name: name.trim() || 'Jogador' });
                setEditing(false);
                toast('Nome atualizado');
              }}
            >
              <label className="sr-only" htmlFor="pf-name">
                Nome
              </label>
              <input id="pf-name" className="text-input" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
              <Button type="submit">Salvar</Button>
            </form>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
              <strong style={{ fontSize: 'var(--fs-xl)' }}>{profile.name}</strong>
              <Button variant="ghost" onClick={() => setEditing(true)}>
                Editar
              </Button>
            </div>
          )}
          <div className="prose">
            Nível {lvl.level} · {lvl.into}/{lvl.need} XP
          </div>
          <ProgressBar value={lvl.into / lvl.need} label="Progresso do nível" />
        </div>
      </section>

      <h2 className="section-title">Estatísticas</h2>
      <div className="kv-grid">
        <div className="kv">
          <strong>{stars} ★</strong>
          <span>Estrelas</span>
        </div>
        <div className="kv">
          <strong>{formatScore(best)}</strong>
          <span>Melhor pontuação</span>
        </div>
        <div className="kv">
          <strong>{total}</strong>
          <span>Partidas</span>
        </div>
        <div className="kv">
          <strong>{medals.ouro}</strong>
          <span>Selos de ouro</span>
        </div>
        <div className="kv">
          <strong>{medals.platina}</strong>
          <span>Selos de platina</span>
        </div>
        <div className="kv">
          <strong>{medals.diamante}</strong>
          <span>Selos de diamante</span>
        </div>
      </div>

      <h2 className="section-title">Média por dificuldade</h2>
      <div className="kv-grid">
        {DIFFICULTIES.map((d) => (
          <div className="kv" key={d}>
            <strong>{avg[d] === null ? '—' : formatScore(avg[d]!)}</strong>
            <span>
              {DIFFICULTY_RULES[d].label} (máx. {formatScore(DIFFICULTY_RULES[d].displayMax)})
            </span>
          </div>
        ))}
      </div>

      <h2 className="section-title">Histórico recente</h2>
      {attempts === null ? (
        <p className="prose">Carregando…</p>
      ) : attempts.length === 0 ? (
        <EmptyState icon="music" title="Nenhuma partida ainda" text="Jogue uma música e o resultado aparece aqui." />
      ) : (
        <ul className="history">
          {attempts.map((a) => (
            <li key={a.id}>
              <div>
                <strong>{titleOf(a.songId)}</strong> <DifficultyBadge d={a.difficulty} small />
                <br />
                <small>
                  {when(a.at)} · {a.abandoned ? 'abandonada' : `${Math.round(a.accuracy * 100)}% de precisão`}
                  {a.autoplay ? ' · automática' : ''}
                </small>
              </div>
              <div style={{ textAlign: 'right', flex: 'none' }}>
                <strong>{formatScore(a.score)}</strong>
                <br />
                {!a.abandoned && <Stars value={a.stars} size={11} />}
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2 className="section-title">Conquistas</h2>
      <div className="ach-grid">
        {ACHIEVEMENTS.map((a) => {
          const got = progress.achievements[a.id];
          return (
            <div key={a.id} className={`ach${got ? '' : ' is-locked'}`}>
              <strong>
                <Icon name={got ? 'trophy' : 'lock'} size={16} />
                {a.title}
              </strong>
              <small>{got ? `Conquistada em ${new Date(got).toLocaleDateString('pt-BR')}` : a.description}</small>
            </div>
          );
        })}
      </div>
      <p className="license">
        Dados salvos neste aparelho ({storageKind === 'indexeddb' ? 'IndexedDB' : 'memória temporária: o navegador bloqueou o armazenamento'}).
      </p>
    </main>
  );
}
