// content/ -> src/generated: уроки, термины и карта курса. Ошибка формата останавливает сборку.
import fs from 'node:fs';
import path from 'node:path';
import { StreamLanguage } from '@codemirror/language';
import { csharp } from '@codemirror/legacy-modes/mode/clike';
import { pgSQL } from '@codemirror/legacy-modes/mode/sql';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { json, typescript } from '@codemirror/legacy-modes/mode/javascript';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { yaml } from '@codemirror/legacy-modes/mode/yaml';
import { highlightCode, classHighlighter } from '@lezer/highlight';
import { gqlMode } from '../src/engines/gql.mode.ts';
import { redisMode } from '../src/engines/redis.mode.ts';
import course from '../content/course.mjs';
import labs from '../labs/labs.mjs';
import { parseLesson, parseQuestions } from './parse-lesson.mjs';

const ROOT = path.resolve(import.meta.dirname, '..'), OUT = path.join(ROOT, 'src/generated');
const LANGS = Object.fromEntries(Object.entries({ cs: csharp, sql: pgSQL, sh: shell, json, ts: typescript, yaml, lua, redis: redisMode, gql: gqlMode }).map(([k, v]) => [k, StreamLanguage.define(v)]));
export const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function codeLines(code, lang) {
  if (!lang || lang === 'text') return code.split('\n').map(esc);
  if (!LANGS[lang]) throw new Error('неизвестный язык кода: ' + lang);
  const lines = [''];
  highlightCode(code, LANGS[lang].parser.parse(code), classHighlighter,
    (text, cls) => { lines[lines.length - 1] += cls ? `<span class="${cls}">${esc(text)}</span>` : esc(text); }, () => lines.push(''));
  return lines;
}
const pre = (code, lang) => `<pre class="code"><code>${codeLines(code, lang).join('\n')}</code></pre>`;

const terms = {};
const used = new Set();
function inline(s, where) {
  return s.split(/(`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\((?:https:\/\/[^)\s]+|#\/(?:lesson|lab)\/[\w-]+)\)|\*\*(?:[^*]|\*(?!\*))+\*\*)/).map((t) => {
    if (/^`.+`$/.test(t)) return `<code>${esc(t.slice(1, -1))}</code>`;
    let m = t.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
    if (m) {
      const id = Object.keys(terms).find((k) => k === m[1] || terms[k].title.toLowerCase() === m[1].toLowerCase());
      if (!id) throw new Error(`${where}: нет термина ${m[1]}`);
      used.add(id);
      return `<button type="button" class="term" data-term="${id}">${esc(m[2] ?? m[1])}</button>`;
    }
    m = t.match(/^\[([^\]]+)\]\((.+)\)$/);
    if (m?.[2].startsWith('#')) { const [, kind, id] = m[2].slice(1).split('/'); if (!(kind === 'lab' ? labs.some((l) => l.id === id) : course.some((t) => t.chapters.some((c) => c.id === id)))) throw new Error(`${where}: ссылка в никуда ${m[2]}`); return `<a href="${m[2]}">${esc(m[1])}</a>`; }
    if (m) return `<a href="${esc(m[2])}" target="_blank" rel="noopener">${esc(m[1])}</a>`;
    if (/^\*\*.+\*\*$/s.test(t)) return `<strong>${inline(t.slice(2, -2), where)}</strong>`;
    if (/`|\*\*|\[\[/.test(t)) throw new Error(`${where}: непарная разметка: ${t.slice(0, 80)}`);
    return esc(t);
  }).join('').replace(/(<button type="button" class="term"[^>]*>[^<]*<\/button>)([.,:;!?»)]+)/g, '<span class="glue">$1$2</span>').replace(/ — /g, '\u00a0— ').replace(/(\d) (?=\d{3}(?!\d))/g, '$1\u00a0');
}
function markdown(src, where) {
  const out = [], lines = src.split('\n');
  let para = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join(' '), where)}</p>`); para = []; };
  const ITEM = /^(-|\d+\.) (.*)$/;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('```')) { flush(); const code = []; while (!lines[++i].startsWith('```')) code.push(lines[i]); out.push(pre(code.join('\n'), l.slice(3).trim())); }
    else if (l.startsWith('## ')) { flush(); out.push(`<h3>${inline(l.slice(3), where)}</h3>`); }
    else if (l.startsWith('|')) {
      flush(); const rows = []; for (; lines[i]?.startsWith('|'); i++) rows.push(lines[i].slice(1, lines[i].lastIndexOf('|')).split(/(?<!\\)\|(?![^[\]]*\]\])/).map((c) => inline(c.trim().replace(/\\\|/g, '|'), where))); i--;
      const cols = rows[0].map((c) => c.replace(/<[^>]+>/g, '')); out.push(`<div class="table${cols.length > 2 ? ' many' : ''}"><table><thead><tr>${rows[0].map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(2).map((r) => `<tr>${r.map((c, k) => `<td${cols.length > 2 && k && cols[k] ? ` data-label="${cols[k]}"` : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (ITEM.test(l)) {
      flush(); const tag = /^\d/.test(l) ? 'ol' : 'ul', items = [];
      for (; i < lines.length && (ITEM.test(lines[i]) || /^ {2,}\S/.test(lines[i])); i++) { const m = lines[i].match(ITEM); if (m) items.push(m[2]); else items[items.length - 1] += ' ' + lines[i].trim(); } i--;
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x, where)}</li>`).join('')}</${tag}>`);
    } else if (!l.trim()) flush(); else para.push(l.trim());
  }
  flush();
  return out.join('');
}

// Термины: «## id | Термин | english», дальше текст
for (const part of fs.readFileSync(path.join(ROOT, 'content/glossary.md'), 'utf8').split(/^## /m).slice(1)) {
  const nl = part.indexOf('\n'), [id, title, en] = part.slice(0, nl).split(' | ').map((s) => s.trim());
  if (!id || !title || !en || terms[id]) throw new Error('термин: ' + part.slice(0, nl));
  terms[id] = { id, title, en, src: part.slice(nl + 1).trim() };
}
for (const t of Object.values(terms)) { t.html = markdown(t.src, 'термин ' + t.id); delete t.src; }

const question = (q, w) => ({ ...(q.hint && { hint: inline(q.hint, w) }), key: hash(q.text + (q.code ?? '') + (q.answer ?? '')), text: inline(q.text, w), ...(q.code && { code: pre(q.code, q.lang) }), ...(q.options && { options: q.options.map((o) => ({ ok: o.ok, text: inline(o.text, w), ...(o.why && { why: inline(o.why, w) }) })) }), ...(q.answer && { answer: q.answer }), why: inline(q.why, w) });
const hash = (s) => { let h = 7; for (const c of s) h = Math.imul(h, 31) + c.codePointAt(0); return (h >>> 0).toString(36); };

function render(b, w) {
  switch (b.kind) {
    case 'text': return { kind: 'text', html: markdown(b.text, w) };
    case 'run': { const { output, match, rows, error, ...shown } = b; return shown; } // чего ждём от примера, знает только проверка
    case 'predict': case 'q': return { ...b, q: question(b.q, w) };
    case 'quiz': return { ...b, list: b.list.map((q) => question(q, w)) };
    case 'task': return { ...b, text: markdown(b.text, w), hints: b.hints.map((h) => markdown(h, w)), bads: undefined };
    case 'order': return { ...b, text: inline(b.text, w), items: b.items.map((x) => inline(x, w)), why: inline(b.why, w) };
    case 'bug': return { ...b, text: inline(b.text, w), code: codeLines(b.code, b.lang), why: inline(b.why, w), ...(b.hint && { hint: inline(b.hint, w) }) };
    case 'explain': return { ...b, text: inline(b.text, w), points: b.points.map((p) => inline(p, w)), sample: inline(b.sample, w) };
    case 'trace': return { ...b, title: inline(b.title, w), panes: b.panes.map((x) => inline(x, w)), code: b.code ? codeLines(b.code, b.lang) : undefined, frames: b.frames.map((f) => ({ ...f, values: f.values.map((x) => inline(x, w)), say: markdown(f.say, w), ...(f.q && { q: question(f.q, w) }) })) };
    case 'sim': return { ...b, goal: b.goal ? markdown(b.goal, w) : '' };
    case 'design': return { ...b, title: inline(b.title, w), why: inline(b.why, w), choices: b.choices.map((c) => ({ ...c, text: inline(c.text, w), options: c.options.map((o) => ({ ...o, text: inline(o.text, w) })) })), cases: b.cases.map((c) => ({ text: inline(c.text, w), rules: c.rules.map((r) => ({ ...r, say: inline(r.say, w) })) })) };
    case 'scheme': return { ...b, title: inline(b.title, w), why: inline(b.why, w) };
    case 'lanes': return { ...b, title: inline(b.title, w), why: inline(b.why, w) };
    case 'asked': return { ...b, list: b.list.map((x) => ({ q: inline(x.q, w), a: markdown(x.a, w) })) };
    case 'note': return { ...b, title: inline(b.title, w), text: markdown(b.text, w) };
    default: return b;
  }
}

fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(path.join(OUT, 'lessons'), { recursive: true });
const ready = {};
for (const f of fs.readdirSync(path.join(ROOT, 'content/lessons')).filter((x) => x.endsWith('.md'))) {
  const id = f.slice(0, -3), lesson = parseLesson(fs.readFileSync(path.join(ROOT, 'content/lessons', f), 'utf8'), id);
  if (!course.some((t) => t.chapters.some((c) => c.id === id))) throw new Error(`урок ${id} не входит в программу`);
  lesson.steps = lesson.steps.map((s) => ({ ...s, blocks: s.blocks.map((b) => render(b, `${id}/${s.id}`)) }));
  fs.writeFileSync(path.join(OUT, 'lessons', id + '.json'), JSON.stringify(lesson));
  ready[id] = { min: lesson.min, about: lesson.about, steps: lesson.steps.map((s) => ({ id: s.id, title: s.title, need: s.blocks.filter((b) => ['predict', 'q', 'task', 'order', 'bug', 'explain', 'trace', 'design'].includes(b.kind) || (b.kind === 'sim' && b.goal)).map((b) => b.id), quiz: s.blocks.some((b) => b.kind === 'quiz') })) };
}
// Диагностика: по четыре вопроса на трек, у каждого «@ глава», куда отправить, если ответ неверный
const quick = fs.readFileSync(path.join(ROOT, 'content/check.md'), 'utf8').split(/^# /m).slice(1).flatMap((part) => {
  const [track, ...items] = part.split(/^@ /m), t = course.find((x) => x.id === track.trim());
  if (!t || items.length !== 4) throw new Error('диагностика: в треке нужно четыре вопроса: ' + track.trim());
  return items.map((item) => { const nl = item.indexOf('\n'), chapter = item.slice(0, nl).trim(), where = 'диагностика ' + chapter, list = parseQuestions(item.slice(nl + 1), where); if (list.length !== 1 || !t.chapters.some((c) => c.id === chapter)) throw new Error(where + ': один вопрос и глава из своего трека'); return { track: t.id, chapter, q: question(list[0], where) }; });
});
const place = new Map(course.flatMap((t) => t.chapters).map((c, i) => [c.id, i])); quick.sort((a, b) => place.get(a.chapter) - place.get(b.chapter)); // порядок курса: глава может опираться на прежние
if (quick.length !== course.length * 4 || new Set(quick.map((x) => x.chapter)).size !== quick.length) throw new Error('диагностика: по четыре разных главы на трек');
fs.writeFileSync(path.join(OUT, 'check.json'), JSON.stringify(quick));
// Лаборатории: условие из labs/<id>/README.md, первая строка это заголовок
fs.mkdirSync(path.join(OUT, 'labs'));
for (const lab of labs) {
  if (!course.some((t) => t.id === lab.track)) throw new Error('лаборатория без трека: ' + lab.id);
  const src = fs.readFileSync(path.join(ROOT, 'labs', lab.id, 'README.md'), 'utf8'), cut = src.indexOf('\n');
  if (src.slice(0, cut) !== '# ' + lab.title) throw new Error(`лаборатория ${lab.id}: заголовок в README и labs.mjs разный`);
  fs.writeFileSync(path.join(OUT, 'labs', lab.id + '.json'), JSON.stringify({ html: markdown(src.slice(cut + 1), 'лаборатория ' + lab.id) }));
}
const ids = course.flatMap((t) => t.chapters.map((c) => c.id));
if (new Set(ids).size !== ids.length) throw new Error('повтор id главы');
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ course: course.map((t) => ({ ...t, chapters: t.chapters.map((c) => ({ ...c, hook: inline(c.hook, c.id), ...(ready[c.id] && { ready: ready[c.id] }) })) })), terms, labs, probes: quick.map(({ track, chapter }) => ({ track, chapter })) }));
const idle = Object.keys(terms).filter((k) => !used.has(k));
console.log(`глав ${ids.length}, готово уроков ${Object.keys(ready).length}, лабораторий ${labs.length}, терминов ${Object.keys(terms).length}${idle.length ? ', не упомянуты: ' + idle.join(', ') : ''}`);
