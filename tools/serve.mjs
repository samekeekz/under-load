// Раздаёт dist/ как GitHub Pages: без особых заголовков и из подпапки /under-load/.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
export function serve(dir = path.resolve(import.meta.dirname, '../dist'), port = 0) {
  const stall = new Map(); // часть имени файла → сколько раз отдать половину и замолчать, как бывает у GitHub Pages
  const server = http.createServer((q, r) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    if (!p.startsWith('/under-load/')) { r.writeHead(302, { location: '/under-load/' }); return r.end(); }
    p = path.join(dir, p.slice('/under-load/'.length) || 'index.html');
    if (!p.startsWith(dir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
    const cut = [...stall.keys()].find((k) => p.includes(k) && stall.get(k) > 0);
    if (cut) { stall.set(cut, stall.get(cut) - 1); const all = fs.readFileSync(p); r.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream', 'content-length': all.length }); return r.write(all.subarray(0, all.length >> 1)); }
    r.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' }); fs.createReadStream(p).pipe(r);
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}/under-load/`, stall, close: () => { server.close(); server.closeAllConnections(); } })));
}
if (process.argv[1] === import.meta.filename) console.log((await serve(undefined, +process.argv[2] || 5298)).url);
