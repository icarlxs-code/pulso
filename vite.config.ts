import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const BUILD = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const BUILD_ID = Date.now().toString(36);

// Configuração do Vite. Base relativa para o build funcionar em qualquer subpasta (PWA estática).
export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD), __BUILD_ID__: JSON.stringify(BUILD_ID) },
  base: './',
  plugins: [
    react(),
    // version.json no site: o app compara com a própria versão para dizer se está na última
    {
      name: 'pulso-version',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID, label: BUILD }) });
      },
    },
  ],
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5180,
  },
});
