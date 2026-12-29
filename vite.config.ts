import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
// base './' — сайт работает из любой папки, в том числе https://<имя>.github.io/<репозиторий>/
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5299, strictPort: true, headers },
  preview: { port: 5298, strictPort: true }, // без заголовков, как на GitHub Pages
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
