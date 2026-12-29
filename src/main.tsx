import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geologica';
import '@fontsource-variable/onest';
import '@fontsource-variable/jetbrains-mono';
import './style.css';
import { App } from './App';

// Первый заход: service worker включает изоляцию вкладки, для этого нужна одна перезагрузка.
async function isolate() {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  if (crossOriginIsolated) return;
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  if (sessionStorage.getItem('isolated')) return; // уже пробовали: браузер не поддерживает
  sessionStorage.setItem('isolated', '1');
  location.reload();
}
// Вышла новая версия, а вкладка старая: её файлов на сервере уже нет. Обновляемся один раз.
addEventListener('vite:preloadError', (e) => { const last = +(sessionStorage.getItem('renewed') ?? 0); if (!navigator.onLine || Date.now() - last < 60_000) return; e.preventDefault(); sessionStorage.setItem('renewed', String(Date.now())); location.reload(); });
void isolate();
createRoot(document.getElementById('root')!).render(<App />);
