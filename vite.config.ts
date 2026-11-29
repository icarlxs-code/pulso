import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Configuração do Vite. Base relativa para o build funcionar em qualquer subpasta (PWA estática).
export default defineConfig({
  define: { __BUILD__: JSON.stringify(new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })) },
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5180,
  },
});
