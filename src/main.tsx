import '@fontsource-variable/outfit';
import './styles/app.css';
import './styles/hub.css';
import './styles/motion.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';

// iPhone: o Safari ignora "user-scalable=no" e, com dois dedos na tela (um segurando uma nota longa e o outro
// tocando), começa a reconhecer um gesto de pinça/zoom — o toque do segundo dedo pode atrasar ou se perder.
// Os eventos de gesto do WebKit são cancelados no app inteiro (o jogo não usa zoom).
for (const g of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(g, (e) => e.preventDefault(), { passive: false });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * App aberto pela tela inicial do celular volta do segundo plano sem recarregar a página. Confere a versão
 * publicada e, se houver uma nova, recarrega sozinho (uma vez por versão, para nunca entrar em laço).
 */
async function reloadIfOutdated(): Promise<void> {
  try {
    const v = (await (await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' })).json()) as { id: string };
    if (!v.id || v.id === __BUILD_ID__) return;
    const key = `pulso.reloaded.${v.id}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    location.reload();
  } catch {
    /* sem conexão ou sem armazenamento: fica na versão atual */
  }
}

// PWA: cache para uso offline, só na versão de produção (em desenvolvimento atrapalharia a recarga).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // sempre a versão mais nova: o navegador confere o sw.js sem cache a cada abertura e ao voltar para o app
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // quando uma versão nova assume, recarrega uma vez para mostrar tudo atualizado
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (reloaded) return;
          reloaded = true;
          location.reload();
        });
        void reg.update();
        void reloadIfOutdated();
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) return;
          void reg.update();
          void reloadIfOutdated();
        });
      })
      .catch(() => undefined);
  });
}
