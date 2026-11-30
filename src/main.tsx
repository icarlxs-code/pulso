import '@fontsource-variable/outfit';
import './styles/app.css';
import './styles/hub.css';
import './styles/motion.css';
import './styles/glass.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';

// iPhone: o Safari ignora "user-scalable=no" e, com dois dedos na tela (um segurando uma nota longa e o outro
// tocando), começa a reconhecer um gesto de pinça/zoom — o toque do segundo dedo pode atrasar ou se perder.
// Os eventos de gesto do WebKit são cancelados no app inteiro (o jogo não usa zoom).
for (const g of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(g, (e) => e.preventDefault(), { passive: false });
}
// e qualquer movimento com dois dedos ou mais em qualquer ponto da página (pinça nunca começa)
for (const k of ['touchstart', 'touchmove'] as const) {
  document.addEventListener(
    k,
    (e) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    },
    { passive: false, capture: true },
  );
}
// toque duplo rápido também não dá zoom
let lastTouchEnd = 0;
document.addEventListener(
  'touchend',
  (e) => {
    const now = e.timeStamp;
    if (now - lastTouchEnd < 320 && e.cancelable && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select')) e.preventDefault();
    lastTouchEnd = now;
  },
  { passive: false },
);
// no iPhone o "zoom" também pode vir do visualViewport: se mudar de escala, volta (página travada)
window.visualViewport?.addEventListener('resize', () => {
  if ((window.visualViewport?.scale ?? 1) > 1.01) window.scrollTo(0, 0);
});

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

// App instalado na tela inicial: mede a altura real da tela (a barra de status translúcida faz o "100%" ficar
// menor e o "100lvh" do iOS 26 ficar maior que a tela, escondendo a barra de baixo)
function medirTela(): void {
  const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone;
  if (!standalone) return;
  const retrato = matchMedia('(orientation: portrait)').matches;
  const tela = retrato ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const h = Math.min(tela, Math.max(window.innerHeight, document.documentElement.clientHeight, window.visualViewport?.height ?? 0) || tela);
  // innerHeight pode vir sem a barra de status: fica com a tela inteira se a diferença for só essa faixa
  const alvo = tela - h <= 70 ? tela : h;
  document.documentElement.style.setProperty('--app-h', `${alvo}px`);
}
medirTela();
window.addEventListener('resize', medirTela);
window.addEventListener('orientationchange', () => setTimeout(medirTela, 300));
