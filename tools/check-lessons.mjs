// Запускает каждый пример и задание уроков теми же движками, что и сайт, в настоящем Chrome.
// Пример: вывод совпал с ожидаемым. Задание: эталон прошёл, заготовка и вариант bad не прошли.
// Один урок: npm run check:lessons -- race
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { parseLesson } from './parse-lesson.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), only = process.argv.slice(2).filter((x) => !x.startsWith('-')), verbose = process.argv.includes('-v');
setTimeout(() => { console.log('НЕТ: проверка не уложилась в 8 минут, что-то зависло'); process.exit(1); }, 480_000).unref();
const vite = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, strictPort: false } });
await vite.listen();
const url = vite.resolvedUrls.local[0] + 'check.html';
const browser = await chromium.launch({ channel: 'chrome' });
let bad = 0, good = 0, solo = false; const again = new Set();
const tell = (ok, where, text) => { ok ? good++ : bad++; if (!ok || verbose) console.log(`${ok ? 'ок ' : 'НЕТ'} ${where}: ${text}`); };
const short = (s) => String(s ?? '').replace(/\n/g, ' / ').slice(0, 260);

const jobs = { cs: [], sql: [], redis: [], lua: [], gql: [], sdl: [] };
for (const f of fs.readdirSync(path.join(ROOT, 'content/lessons')).filter((x) => x.endsWith('.md') && (!only.length || only.includes(x.slice(0, -3))))) {
  const lesson = parseLesson(fs.readFileSync(path.join(ROOT, 'content/lessons', f), 'utf8'), f.slice(0, -3));
  for (const s of lesson.steps) for (const b of s.blocks) if (b.kind === 'run' || b.kind === 'task') jobs[b.lang].push([`${lesson.id}/${s.id}/${b.id}`, b]);
}
async function work(lang) {
  if (!jobs[lang].length) return;
  let hits = [];
  const page = await browser.newPage();
  // C#: соседние вкладки могли исказить гонку, поэтому неудачу перепроверяем в одиночку, а до того не засчитываем
  const say = (ok, where, text) => hits.push([ok, where, text]);
  page.on('pageerror', (e) => say(false, lang, 'ошибка страницы ' + e.message));
  await page.goto(url); await page.waitForFunction('window.check');
  const run = (code, extra) => page.evaluate(([l, c, x]) => window.check[l](c, x), [lang, code, extra]);
  for (let job; (job = jobs[lang].shift()); ) {
    const [where, b] = job; hits = [];
    if (b.kind === 'run') {
      // гонка вправе не проявиться с первого раза, урок об этом говорит; поэтому примерам с --- match даём три попытки
      let r, errors, ok, tries = 0;
      do {
        r = await run(b.code, lang !== 'cs' ? { before: b.before, call: b.call, with: b.with, vars: b.vars } : undefined); errors = r.diagnostics?.filter((d) => d.error).map((d) => `${d.line}: ${d.message}`).join('; ');
        ok = b.hang ? r.hung : b.error ? new RegExp(b.error).test(r.error ?? '') : !(b.rows && !new RegExp(b.rows).test(r.rows)) && !r.error && !r.hung && !errors && (b.output !== undefined ? r.text === b.output : b.match ? new RegExp(b.match).test(r.text) : true);
      } while (!ok && lang === 'cs' && b.match && !errors && ++tries < 3);
      if (ok && tries) console.log(`внимание ${where}: получилось с попытки ${tries + 1}`);
      say(ok, where, `${errors || r.error || (r.hung ? 'завис' : '')} [${short(r.text)}]${r.rows ? ` {${short(r.rows)}}` : ''}${ok ? '' : ' ожидалось ' + short(b.error ?? b.rows ?? b.output ?? b.match)}`);
    } else {
      const extra = lang === 'cs' ? { tests: b.tests, rules: b.rules } : { check: b.check, before: b.before, call: b.call, with: b.with, vars: b.vars }, why = (r) => short(r.diagnostics?.filter((d) => d.error).map((d) => `${d.file}:${d.line} ${d.message}`).join('; ') || r.error || (r.hung && 'завис') || (r.tests ?? r.checks ?? []).filter((t) => !t.ok).map((t) => `${t.name}: ${t.detail}`).join('; ') || r.text);
      const right = await run(b.solution, extra); say(right.solved, where + ' эталон', why(right));
      const raw = await run(b.start, extra); say(!raw.solved, where + ' заготовка', raw.solved ? 'прошла, задание ничего не проверяет' : why(raw));
      for (const [i, code] of (b.bads ?? []).entries()) { const r = await run(code, extra); say(!r.solved, `${where} плохой вариант ${i + 1}`, r.solved ? 'прошёл' : why(r)); }
    }
    if (lang === 'cs' && !solo && hits.some(([ok]) => !ok)) again.add(job); else hits.forEach((x) => tell(...x));
  }
  await page.close();
}
// у каждого SQL-блока своя база, вкладок три; у каждой вкладки C# своя среда .NET, их тоже три
await Promise.all([work('cs'), work('cs'), work('cs'), work('sql'), work('sql'), work('sql'), work('redis'), work('lua'), work('gql'), work('sdl')]);
if (again.size) { console.log(`в одиночку перепроверяю: ${[...again].map(([w]) => w).join(', ')}`); solo = true; jobs.cs.push(...again); await work('cs'); }
await browser.close(); await vite.close();
console.log(`${bad ? 'Есть ошибки' : 'Все примеры и задания в порядке'}: верно ${good}, неверно ${bad}`);
process.exit(bad ? 1 : 0);
