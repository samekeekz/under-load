// 1. Включает изоляцию вкладки (COOP и COEP): без неё браузер не даёт потоки, а GitHub Pages заголовки ставить не умеет.
// 2. Хранит компилятор C# и Postgres, чтобы не качать их повторно. Имена этих файлов меняются вместе с содержимым.
const CACHE = 'heavy-1';
const HEAVY = [/\/cs\/_framework\/.+\.[a-z0-9]{10}\.(wasm|js|mjs|dat)$/, /\/cs\/refs\/[\d.]+\//, /\/assets\/.+-[\w-]{8}\.(wasm|data)$/];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE && name.startsWith('heavy-')) await caches.delete(name);
  await self.clients.claim();
})()));

// Новая версия файла вытесняет старую: имена отличаются только отпечатком содержимого, а у библиотек для компилятора номером версии.
const stem = (p) => (p.includes('/refs/') ? p.replace(/\/refs\/[\d.]+\//, '/refs/') : p.replace(/[-.][\w-]{8,10}(?=\.\w+$)/, ''));
const forget = async (cache, path) => { for (const k of await cache.keys()) { const old = new URL(k.url).pathname; if (old !== path && stem(old) === stem(path)) await cache.delete(k); } };

const isolate = (r) => {
  if (r.status === 0) return r;
  const headers = new Headers(r.headers);
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers });
};

// GitHub Pages изредка бросает большой файл на полпути, и загрузка стоит молча. Дочитываем сами: затихло на QUIET, просим файл заново.
const QUIET = [8_000, 15_000, 30_000];
async function whole(request) {
  for (let i = 0; ; i++) {
    const stop = new AbortController(); let timer;
    const beat = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), QUIET[i]); };
    try {
      beat(); const r = await fetch(request.url, { signal: stop.signal, cache: i ? 'reload' : 'default' });
      if (!r.ok || !r.body) return r;
      const parts = [], reader = r.body.getReader();
      for (let x; beat(), !(x = await reader.read()).done; ) parts.push(x.value);
      const headers = new Headers(r.headers); headers.delete('content-encoding'); headers.delete('content-length'); // тело уже распаковано
      return new Response(new Blob(parts), { status: r.status, statusText: r.statusText, headers });
    } catch (e) { if (!stop.signal.aborted || i + 1 === QUIET.length) throw e; } finally { clearTimeout(timer); }
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  if (!HEAVY.some((x) => x.test(url.pathname))) return e.respondWith(fetch(e.request).then(isolate));
  e.respondWith((async () => {
    const cache = await caches.open(CACHE), hit = await cache.match(url.pathname);
    if (hit) return isolate(hit);
    const r = await whole(e.request);
    if (r.ok) { const copy = r.clone(); e.waitUntil(cache.put(url.pathname, copy).then(() => forget(cache, url.pathname)).catch(() => {})); }
    return isolate(r);
  })());
});
