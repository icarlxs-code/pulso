import { useEffect, useState } from 'react';
import { back, navigate } from '../app/nav';
import { chartsHaveVoice, queueVoice, removeUserSong, useApp } from '../app/store';
import { coverUrl } from '../data/catalog';
import { difficultyLock, songLock } from '../data/progression';
import { DIFFICULTY_RULES } from '../game/engine/rules';
import { gradeFor } from '../game/engine/scoring';
import { DIFFICULTIES, type Difficulty } from '../game/engine/types';
import { formatScore } from '../game/render/Playfield';
import { Button, DifficultyBadge, EmptyState, MedalBadge, ScreenHeader, Stars } from '../ui/components';
import { Icon } from '../ui/icons';

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

/** Detalhe da faixa: capa, dados, dificuldades com recorde e botão jogar. */
export function SongScreen({ songId }: { songId: string }) {
  const { catalog, progress, settings } = useApp((s) => s);
  const song = catalog.find((s) => s.id === songId);
  const firstOpen = song
    ? ([...DIFFICULTIES].reverse().find((d) => !difficultyLock(song, d, progress, settings).locked && (progress.records[song.id]?.[d]?.plays ?? 0) > 0) ??
      'normal')
    : 'normal';
  const [diff, setDiff] = useState<Difficulty>(firstOpen);
  const voice = useApp((s) => s.voice[songId]);
  // música ainda sem a voz separada (enviada de outro aparelho, envio interrompido): separa aqui, agora
  const noVoice = !!song?.local && !chartsHaveVoice(song.local.charts as never);
  useEffect(() => {
    if (noVoice) queueVoice(songId);
  }, [noVoice, songId]);
  if (!song) {
    return (
      <main className="screen">
        <ScreenHeader title="Música" onBack={() => back()} />
        <EmptyState icon="music" title="Música indisponível" text="Ela não está mais no catálogo." />
      </main>
    );
  }
  const sLock = songLock(song, progress, settings);
  // setas: troca de música aqui mesmo (o disco e as cores mudam junto)
  const go = (dir: 1 | -1) => {
    const i = catalog.findIndex((x) => x.id === song.id);
    const next = catalog[(i + dir + catalog.length) % catalog.length];
    navigate({ name: 'song', songId: next.id }, { replace: true });
  };
  const dLock = difficultyLock(song, diff, progress, settings);
  const rec = progress.records[song.id]?.[diff];
  const grade = rec ? gradeFor(rec.bestScore, diff) : null;

  return (
    <main
      className="screen song-detail"
      style={{
        ['--album-bg' as string]: song.theme.bg,
        ['--album-bg2' as string]: song.theme.bg2,
        ['--album-accent' as string]: song.theme.accent,
        ['--album-glow' as string]: song.theme.glow,
      }}
    >
      <ScreenHeader title="Música" onBack={() => back()} />
      {/* disco com a capa do álbum girando; o fundo da tela toma as cores da capa */}
      <div className="album-row">
        <button type="button" className="album-nav" aria-label="Música anterior" onClick={() => go(-1)} disabled={catalog.length < 2}>
          <Icon name="back" />
        </button>
        <div className="album-disc" key={song.id} aria-hidden="true">
          <span className="album-disc__glow" />
          <img src={coverUrl(song)} alt="" />
          <span className="album-disc__hole" />
        </div>
        <button type="button" className="album-nav" aria-label="Próxima música" onClick={() => go(1)} disabled={catalog.length < 2}>
          <Icon name="next" />
        </button>
      </div>
      <div className="detail__head detail__head--center">
        <div style={{ minWidth: 0 }}>
          <h2 className="detail__title">{song.title}</h2>
          <div className="detail__artist">{song.artist}</div>
          <div className="detail__facts">
            {/* estilo ouvido pelo modelo: os dois mais prováveis (o modelo erra; os dois juntos quase sempre acertam um) */}
            <span>{song.estilo ? [song.estilo.nome, song.estilo.segundo].filter(Boolean).join(' · ') : song.genre}</span>
            <span>{Math.round(song.bpm)} BPM</span>
            <span>{fmtTime(song.duration)}</span>
          </div>
        </div>
      </div>
      <p className="prose" style={{ marginTop: 'var(--s-4)' }}>
        {song.description}
      </p>
      {song.instrumentos?.length ? (
        <p className="prose" style={{ marginTop: 0 }}>
          <strong>Instrumentos:</strong> {song.instrumentos.join(', ')}
        </p>
      ) : null}

      {sLock.locked ? (
        <p className="banner" role="status">
          <Icon name="lock" size={18} /> {sLock.reason}
        </p>
      ) : (
        <>
          <div className="diff-pick" role="radiogroup" aria-label="Dificuldade">
            {DIFFICULTIES.map((d) => {
              const l = difficultyLock(song, d, progress, settings);
              const r = progress.records[song.id]?.[d];
              return (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={diff === d}
                  className="diff-opt"
                  onClick={() => setDiff(d)}
                  aria-label={`${DIFFICULTY_RULES[d].label}${l.locked ? `, bloqueada: ${l.reason}` : ''}`}
                >
                  <DifficultyBadge d={d} small />
                  {l.locked ? <Icon name="lock" size={18} /> : <Stars value={r?.bestStars ?? 0} size={12} />}
                  <span className="diff-opt__score">{r ? formatScore(r.bestScore) : '—'}</span>
                  <span>{song.charts[d].notes} notas</span>
                </button>
              );
            })}
          </div>
          <section className="card" style={{ marginTop: 'var(--s-4)' }} aria-label="Seu desempenho">
            {rec ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--s-3)', flexWrap: 'wrap', alignItems: 'center' }}>
                <span>
                  Recorde <strong>{formatScore(rec.bestScore)}</strong> / {formatScore(DIFFICULTY_RULES[diff].displayMax)}
                </span>
                <MedalBadge medal={rec.bestMedal} />
                <span className="prose">
                  {rec.plays} partida{rec.plays === 1 ? '' : 's'} · precisão {Math.round(rec.bestAccuracy * 100)}%{rec.fullCombo ? ' · sem erros' : ''}
                </span>
                {grade?.next && <span className="prose">Próximo: {grade.next.label} em {formatScore(grade.next.score)}</span>}
              </div>
            ) : (
              <span className="prose">Ainda sem partidas nesta dificuldade.</span>
            )}
          </section>
          {dLock.locked && (
            <p className="banner" role="status" style={{ marginTop: 'var(--s-3)' }}>
              <Icon name="lock" size={18} /> {dLock.reason}
            </p>
          )}
        </>
      )}

      <div style={{ flex: 1 }} />
      {voice && (
        <div className="voice-progress" role="status">
          <div className="pbar" aria-hidden="true">
            <div className="pbar__fill" style={{ width: `${Math.round(voice.p * 100)}%` }} />
          </div>
          <span className="prose">
            {voice.stage} {Math.round(voice.p * 100)}% — as notas longas da voz entram sozinhas quando terminar.
          </span>
        </div>
      )}
      <Button
        block
        className="btn--hero"
        icon="play"
        disabled={sLock.locked || dLock.locked}
        onClick={() => navigate({ name: 'game', songId: song.id, difficulty: diff, tutorial: song.tutorial && diff === 'normal' })}
        style={{ marginTop: 'var(--s-6)' }}
      >
        Jogar
      </Button>
      {song.local && (
        <Button
          variant="ghost"
          icon="trash"
          onClick={async () => {
            if (!window.confirm(`Excluir "${song.title}"? Ela sai do banco de dados e some do app (para todos).`)) return;
            await removeUserSong(song.id);
            back();
          }}
        >
          Excluir esta música
        </Button>
      )}
      <p className="license">
        {song.license.type}. {song.credits}. Áudio {song.audio.codec.toUpperCase()} {song.audio.bitrateKbps} kbps,{' '}
        {song.audio.sampleRate / 1000} kHz.
      </p>
    </main>
  );
}
