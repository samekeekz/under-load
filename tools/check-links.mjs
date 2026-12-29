// Запуск: npm run check:links (с --use-system-ca, иначе в сети со своим корневым сертификатом Node не доверяет никому).
// Открываются ли все внешние источники. Видео проверяем через oEmbed: страница удалённого ролика тоже отвечает 200.
import fs from 'node:fs';
import path from 'node:path';
import { parseLesson } from './parse-lesson.mjs';
const dir = path.resolve(import.meta.dirname, '../content/lessons'), urls = new Map();
for (const f of fs.readdirSync(dir)) for (const b of parseLesson(fs.readFileSync(path.join(dir, f), 'utf8'), f.slice(0, -3)).steps.flatMap((s) => s.blocks)) if (b.kind === 'sources') for (const s of b.list) urls.set(s.url, f);
let bad = 0;
await Promise.all([...urls].map(async ([url, file]) => {
  const target = /youtube\.com\/watch/.test(url) ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}` : url;
  const status = await fetch(target, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) }).then((r) => r.status, (e) => e.cause?.code ?? e.name);
  // 401 от oEmbed: ролик есть, но автор запретил вставку. Тогда смотрим на заголовок самой страницы: у удалённого он пустой
  if (status === 401 && /<title>(?! - YouTube)[^<]+<\/title>/.test(await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) }).then((r) => r.text(), () => ''))) return;
  if (status !== 200) { bad++; console.log(`НЕТ ${file}: ${url} (${status})`); }
}));
console.log(`ссылок ${urls.size}, не открылось ${bad}`); process.exit(bad ? 1 : 0);
