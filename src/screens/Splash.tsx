import { useEffect } from 'react';
import { navigate } from '../app/nav';
import { boot, getState } from '../app/store';
import { Wordmark } from '../ui/icons';

/** Abertura: carrega dados salvos e catálogo, depois decide entre onboarding e início. */
export function Splash() {
  useEffect(() => {
    // o fundo do navegador (atrás do app, inclusive na barra inferior) acompanha a abertura, sem faixa escura
    const prev = document.documentElement.style.background;
    document.documentElement.style.background = '#e6e8ee';
    let alive = true;
    const minDelay = new Promise((r) => setTimeout(r, 900));
    Promise.all([boot(), minDelay]).then(() => {
      if (!alive) return;
      const { profile } = getState();
      navigate({ name: profile.onboarded ? 'home' : 'onboarding' }, { reset: true });
    });
    return () => {
      alive = false;
      document.documentElement.style.background = prev;
    };
  }, []);
  return (
    <main className="screen splash splash--brand" aria-busy="true">
      <div className="splash__rings" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <h1 className="splash__mark">
        <Wordmark size={112} dark />
      </h1>
    </main>
  );
}
