import { useEffect, useRef, useState } from 'react';
import { back, navigate, type ResultsData } from '../app/nav';
import { audio, useApp } from '../app/store';
import { coverUrl } from '../data/catalog';
import { ACHIEVEMENTS } from '../data/progression';
import { starRate } from '../game/audio/sfx';
import { DIFFICULTY_RULES, MEDALS } from '../game/engine/rules';
import { gradeFor } from '../game/engine/scoring';
import { formatScore } from '../game/render/Playfield';
import { Button, DifficultyBadge, MedalBadge, Stars } from '../ui/components';
import { Icon } from '../ui/icons';

function useCountUp(target: number, ms: number, instant: boolean): number {
  const [v, setV] = useState(instant ? target : 0);
  useEffect(() => {
    if (instant) {
      setV(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      setV(Math.round(target * e));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, instant]);
  return v;
}

/** Resultado real da tentativa (números vindos do motor e da progressão salva). */
export function Results({ data }: { data: ResultsData }) {
  const song = useApp((s) => s.catalog.find((x) => x.id === data.songId));
  const reduce = useApp((s) => s.settings.reduceMotion);
  const { stats, summary, difficulty } = data;
  const rules = DIFFICULTY_RULES[difficulty];
  const shown = useCountUp(stats.score, 1600, reduce);
  const counting = shown < stats.score;
  const liveGrade = gradeFor(shown, difficulty, stats.completed, stats.completed && stats.counts.miss === 0);
  const [phase2, setPhase2] = useState(reduce);
  const played = useRef(false);
  const lastTick = useRef(0);
  const starsLit = useRef(0);

  // sons da contagem: tique cada vez mais agudo enquanto os pontos sobem e um sino a cada estrela que acende
  useEffect(() => {
    if (reduce || !counting) return;
    const now = performance.now();
    if (now - lastTick.current >= 65) {
      lastTick.current = now;
      audio.playSfx('count', 'ui', 0, 0.9 + 0.6 * (shown / Math.max(1, stats.score)));
    }
  }, [shown, counting, reduce, stats.score]);
  useEffect(() => {
    if (reduce) return;
    if (liveGrade.stars > starsLit.current) {
      // várias estrelas de uma vez (sem erros já garante 3): uma nota atrás da outra
      const base = audio.context?.currentTime ?? 0;
      for (let k = starsLit.current; k < liveGrade.stars; k++) {
        audio.playSfx('star', 'ui', base ? base + (k - starsLit.current) * 0.09 : 0, starRate(k));
      }
      starsLit.current = liveGrade.stars;
    }
  }, [liveGrade.stars, reduce]);

  useEffect(() => {
    if (!counting && !played.current) {
      played.current = true;
      const t = window.setTimeout(() => setPhase2(true), reduce ? 0 : 250);
      // medalha ou recorde: assinatura curta; sem nada novo, só um acorde de fechamento
      if (summary.medal || summary.newBest) audio.playSfx('medal', 'ui', 0);
      else if (!reduce) audio.playSfx('stage', 'ui');
      return () => window.clearTimeout(t);
    }
  }, [counting, reduce, summary.medal, summary.newBest]);

  if (!song) return null;

  // anel: progresso da fração da pontuação até o próximo grau
  const frac = shown / rules.displayMax;
  const ring = Math.min(1, frac);
  const R = 92;
  const C = 2 * Math.PI * R;
  const nextMarker = summary.nextGrade ? summary.nextGrade.score / rules.displayMax : null;
  const mean = Math.round(stats.meanOffsetMs);
  const timingAdvice =
    stats.judgedUnits > 20 && Math.abs(mean) >= 35
      ? `Em média você tocou ${Math.abs(mean)} ms ${mean < 0 ? 'adiantado' : 'atrasado'}.`
      : null;
  const medalLabel = summary.medal ? MEDALS.find((m) => m.id === summary.medal)!.label : null;

  return (
    <main
      className="screen results"
      style={{
        ['--theme-bg2' as string]: song.theme.bg2,
        ['--album-bg' as string]: song.theme.bg,
        ['--album-bg2' as string]: song.theme.bg2,
        ['--album-accent' as string]: song.theme.accent,
        ['--album-glow' as string]: song.theme.glow,
      }}
    >
      <h1 className="results__title">{song.title}</h1>
      <div className="results__artist">{song.artist}</div>
      <DifficultyBadge d={difficulty} />
      {!stats.completed && (
        <p className="results__failed" role="status">
          Partida encerrada no erro · {Math.round((stats.judgedUnits / Math.max(1, stats.totalUnits)) * 100)}% da música
        </p>
      )}

      <div className="results__disc">
        <svg viewBox="0 0 200 200" aria-hidden="true">
          <circle cx="100" cy="100" r={R} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="6" />
          <circle
            cx="100"
            cy="100"
            r={R}
            fill="none"
            stroke="#fff"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${C * ring} ${C}`}
            transform="rotate(90 100 100)"
          />
          {nextMarker !== null && (
            <circle
              cx={100 + R * Math.cos(Math.PI / 2 + nextMarker * 2 * Math.PI)}
              cy={100 + R * Math.sin(Math.PI / 2 + nextMarker * 2 * Math.PI)}
              r="5"
              fill={song.theme.accent}
            />
          )}
        </svg>
        <img src={coverUrl(song)} alt={`Capa de ${song.title}`} />
        {summary.previousBest > 0 && counting && (
          <span className="results__best-tag">
            RECORDE
            <br />
            {formatScore(summary.previousBest)}
          </span>
        )}
      </div>

      <Stars value={liveGrade.stars} size={30} label={`${summary.stars} de 5 estrelas`} />

      <div className="score-pill" aria-label={`Pontuação ${formatScore(stats.score)} de ${formatScore(rules.displayMax)}`}>
        {formatScore(shown)}
        {phase2 && summary.newBest && <span className="new-best">NOVO RECORDE</span>}
      </div>
      {phase2 && medalLabel && (
        <div className="medal-burst">
          <MedalBadge medal={summary.medal} />
        </div>
      )}
      {summary.nextGrade && phase2 && (
        <p className="prose" style={{ margin: 0 }}>
          Próximo grau: {summary.nextGrade.label} em {formatScore(summary.nextGrade.score)}
        </p>
      )}

      <div className="stats-row" aria-label="Acertos">
        <div>
          <strong>{stats.counts.perfectPlus}</strong>
          <span>Perfeito+</span>
        </div>
        <div>
          <strong>{stats.counts.perfect}</strong>
          <span>Perfeito</span>
        </div>
        <div>
          <strong>{stats.counts.great}</strong>
          <span>Ótimo</span>
        </div>
        <div>
          <strong>{stats.counts.good}</strong>
          <span>Bom</span>
        </div>
        <div>
          <strong>{stats.counts.miss}</strong>
          <span>Erros</span>
        </div>
      </div>

      {phase2 && (
        <>
          <div className="kv-grid">
            <div className="kv">
              <strong>{(stats.accuracy * 100).toFixed(1)}%</strong>
              <span>Precisão</span>
            </div>
            <div className="kv">
              <strong>{stats.maxStreak}</strong>
              <span>Maior sequência</span>
            </div>
            <div className="kv">
              <strong>
                {mean > 0 ? '+' : ''}
                {mean} ms
              </strong>
              <span>Desvio médio</span>
            </div>
          </div>

          <div className="reward-list">
            {data.autoplay && (
              <div className="reward">
                <Icon name="info" />
                Partida automática de teste (modo de desenvolvimento).
              </div>
            )}
            {summary.xpGained > 0 && (
              <div className="reward">
                <Icon name="sparkle" />
                <span>
                  +{summary.xpGained} XP
                  {summary.levelAfter > summary.levelBefore ? ` · subiu para o nível ${summary.levelAfter}!` : ''}
                </span>
              </div>
            )}
            {summary.starsGained > 0 && (
              <div className="reward">
                <Icon name="trophy" />
                <span>+{summary.starsGained} estrela{summary.starsGained > 1 ? 's' : ''} na sua coleção</span>
              </div>
            )}
            {summary.fullCombo && (
              <div className="reward">
                <Icon name="check" />
                <span>Nenhum erro na música inteira</span>
              </div>
            )}
            {summary.newAchievements.map((a) => (
              <div className="reward" key={a.id}>
                <Icon name="trophy" />
                <span>
                  Conquista: <strong>{a.title}</strong> · {ACHIEVEMENTS.find((x) => x.id === a.id)?.description}
                </span>
              </div>
            ))}
            {summary.unlockedSongs.map((id) => (
              <div className="reward" key={id}>
                <Icon name="music" />
                <span>Nova música liberada na coleção</span>
              </div>
            ))}
            {summary.unlockedDifficulties.map((u) => (
              <div className="reward" key={`${u.songId}-${u.difficulty}`}>
                <Icon name="flame" />
                <span>Dificuldade {DIFFICULTY_RULES[u.difficulty].label} liberada</span>
              </div>
            ))}
            {!!data.calibrationMs && (
              <div className="reward" role="status">
                <Icon name="timer" />
                <span style={{ flex: 1 }}>
                  Sincronia ajustada sozinha em {data.calibrationMs > 0 ? '+' : ''}{data.calibrationMs} ms: seus toques vinham
                  {data.calibrationMs > 0 ? ' um pouco depois' : ' um pouco antes'} do som neste fone/alto-falante.
                </span>
              </div>
            )}
            {timingAdvice && !data.calibrationMs && (
              <div className="reward">
                <Icon name="timer" />
                <span style={{ flex: 1 }}>{timingAdvice} A calibração pode ajudar.</span>
                <Button variant="secondary" onClick={() => navigate({ name: 'calibration' })}>
                  Calibrar
                </Button>
              </div>
            )}
          </div>
        </>
      )}

      <div className="actions-row">
        <Button
          variant="secondary"
          className="pill-outline"
          icon="restart"
          onClick={() => navigate({ name: 'game', songId: song.id, difficulty, tutorial: song.tutorial && difficulty === 'normal' }, { replace: true })}
        >
          Repetir
        </Button>
        <Button className="pill-white" onClick={() => back()}>
          Continuar
        </Button>
      </div>
    </main>
  );
}
