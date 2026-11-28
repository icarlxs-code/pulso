import { useState } from 'react';
import { navigate } from '../app/nav';
import { getState, updateProfile, useApp } from '../app/store';
import { Button } from '../ui/components';
import { Icon, Logo } from '../ui/icons';

const SLIDES = [
  {
    key: 'tap',
    title: 'Toque no tempo',
    text: 'As notas descem pelas três pistas. Toque quando elas cobrirem a faixa de acerto.',
  },
  {
    key: 'hold',
    title: 'Segure as longas',
    text: 'Notas longas pedem o dedo pressionado até o fim. Algumas mudam de pista: acompanhe com o dedo.',
  },
  {
    key: 'swipe',
    title: 'Deslize nas setas',
    text: 'Setas pedem um gesto rápido na direção indicada, no momento em que chegam.',
  },
] as const;

function Demo({ kind }: { kind: 'tap' | 'hold' | 'swipe' }) {
  return (
    <div className="onb__demo" aria-hidden="true">
      <div className={`onb__note onb__note--${kind}`}>{kind === 'swipe' && <Icon name="back" style={{ transform: 'rotate(90deg)' }} />}</div>
      <div className={`onb__finger onb__finger--${kind}`} />
    </div>
  );
}

/** Primeiro acesso: três telas de explicação, nome do jogador e faixa de aprendizado. */
export function Onboarding() {
  const [i, setI] = useState(0);
  const [name, setName] = useState(getState().profile.name === 'Jogador' ? '' : getState().profile.name);
  const catalog = useApp((s) => s.catalog);
  const tutorial = catalog.find((s) => s.tutorial);
  const last = i === SLIDES.length;

  const finish = async (playTutorial: boolean) => {
    await updateProfile({ name: name.trim() || 'Jogador', onboarded: true });
    navigate({ name: 'home' }, { reset: true });
    if (playTutorial && tutorial) navigate({ name: 'game', songId: tutorial.id, difficulty: 'normal', tutorial: true });
  };

  return (
    <main className="screen onb">
      <header className="screen-header">
        <span className="icon-btn-spacer" />
        <span />
        <Button variant="ghost" onClick={() => finish(false)}>
          Pular
        </Button>
      </header>
      {!last ? (
        <section className="onb__stage" aria-live="polite">
          <Demo kind={SLIDES[i].key} />
          <h2>{SLIDES[i].title}</h2>
          <p>{SLIDES[i].text}</p>
        </section>
      ) : (
        <section className="onb__stage">
          <Logo size={88} />
          <h2>Como podemos te chamar?</h2>
          <p>O nome aparece no seu perfil. Dá para mudar depois.</p>
          <label className="sr-only" htmlFor="onb-name">
            Nome do jogador
          </label>
          <input
            id="onb-name"
            className="text-input"
            maxLength={20}
            placeholder="Seu nome"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="nickname"
          />
        </section>
      )}
      <footer>
        <div className="dots" aria-hidden="true">
          {[...SLIDES, null].map((_, k) => (
            <span key={k} className={k === i ? 'on' : ''} />
          ))}
        </div>
        {!last ? (
          <Button block className="btn--hero" onClick={() => setI(i + 1)}>
            Continuar
          </Button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}>
            <Button block className="btn--hero" icon="play" onClick={() => finish(true)} disabled={!tutorial}>
              Jogar o aprendizado
            </Button>
            <Button block variant="secondary" onClick={() => finish(false)}>
              Ir para o início
            </Button>
          </div>
        )}
      </footer>
    </main>
  );
}
