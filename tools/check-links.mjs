// Запуск: npm run check:links (с --use-system-ca, иначе в сети со своим корневым сертификатом Node не доверяет никому).
// Открываются ли все внешние источники. Видео проверяем через oEmbed: страница удалённого ролика тоже отвечает 200.
import fs from 'node:fs';
import path from 'node:path';
import { parseLesson } from './parse-lesson.mjs';
const dir = path.resolve(import.meta.dirname, '../content/lessons'), urls = new Map();
for (const f of fs.readdirSync(dir)) for (const b of parseLesson(fs.readFileSync(path.join(dir, f), 'utf8'), f.slice(0, -3)).steps.flatMap((s) => s.blocks)) if (b.kind === 'sources') for (const s of b.list) urls.set(s.url, f);
let bad = 0;
const browser = { 'user-agent': 'Mozilla/5.0' }, get = (url) => fetch(url, { headers: browser, signal: AbortSignal.timeout(20000) });
async function status(url) {
  const target = /youtube\.com\/watch/.test(url) ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}` : url;
  const code = await get(target).then((r) => r.status, (e) => e.cause?.code ?? e.name);
  // 401 от oEmbed: ролик есть, но автор запретил вставку. Тогда смотрим на заголовок самой страницы: у удалённого он пустой
  return code === 401 && /<title>(?! - YouTube)[^<]+<\/title>/.test(await get(url).then((r) => r.text(), () => '')) ? 200 : code;
}
const queue = [...urls]; // по 12 разом: иначе своя же сеть отвечает таймаутами
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let next; (next = queue.shift()); ) {
    let code; for (let i = 0; i < 3 && (code = await status(next[0])) !== 200 && typeof code !== 'number'; i++) await new Promise((r) => setTimeout(r, 1500));
    if (code !== 200) { bad++; console.log(`НЕТ ${next[1]}: ${next[0]} (${code})`); }
  }
}));
console.log(`ссылок ${urls.size}, не открылось ${bad}`); process.exit(bad ? 1 : 0);
