import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
// Lua для уроков Redis (fengari) умеет работать и в Node. Говорим при сборке, что Node нет: ветки для него выпадают.
const rolldownOptions = { transform: { define: { 'process.env.FENGARICONF': 'undefined', 'typeof process': '"undefined"' } } };
// base './' — сайт работает из любой папки, в том числе https://<имя>.github.io/<репозиторий>/
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5299, strictPort: true, headers },
  preview: { port: 5298, strictPort: true }, // без заголовков, как на GitHub Pages
  worker: { format: 'es' },
  optimizeDeps: { include: ['graphql', 'fengari'], exclude: ['@electric-sql/pglite'], rolldownOptions },
  build: { target: 'es2022', chunkSizeWarningLimit: 900, rolldownOptions },
});
