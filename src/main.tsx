import '@fontsource-variable/outfit';
import './styles/app.css';
import './styles/hub.css';
import './styles/motion.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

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
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) void reg.update();
        });
      })
      .catch(() => undefined);
  });
}
