// Разбор урока content/lessons/<id>.md.
//
//   title: …   about: …   min: 45
//   # id | Заголовок шага
//   Обычный Markdown: абзацы, списки, таблицы, ```cs, **жирный**, `код`, [ссылка](url), [[термин]], [[термин|как показать]]
//
//   ::: predict | q           ? вопрос, «+ верный», «- неверный», «  > почему» под вариантом, «= ответ» (число можно с допуском: «= 120 ±10%»), «> объяснение»
//   ::: run cs | run sql      код; части: --- output (точный вывод), --- match (регулярное выражение; у SQL по строке «узлы плана | страниц»), --- hang (должен зависнуть); у SQL ещё --- before (что выполнить заранее), --- rows (выражение для строк ответа), --- error (ждём ошибку базы)
//   ::: task cs | task sql    условие; части: --- start, --- solution, --- tests (cs), --- rules (cs, «yes|no | регулярное выражение | что проверяем»), --- check (sql, JSON), --- bad (должно не пройти, можно несколько), --- hint
//   ::: order                 ? вопрос, «1. строка» в верном порядке, «> объяснение»
//   ::: bug                   ? вопрос, код в ```, «= 7» или «= 7 8» — строки с ошибкой, «* подсказка» после промаха, «> объяснение»
//   ::: explain               ? вопрос, «* что должно прозвучать», «> пример ответа»
//   ::: trace Заголовок       пошаговый разбор: «| Колонка | Колонка |», код в ```, шаги «@ 2,3 | значение | значение», текст, при желании вопрос
//   ::: sim имя {json}        цель словами или пусто
//   ::: design Название       собери схему: «node id 1,0 | Имя | подпись | условие», «wire a > b | подпись | условие» (~> это событие), «choice id | вопрос» и «- id | вариант»,
//                             «case испытание» и «yes|no | условие | что будет» (первое подошедшее), «> вывод». Условие: «cache=redis/memory, key=seq» или «*». Столбец 0–3, строка 0–2.
//   ::: note Заголовок        врезка
//   ::: scheme Название       схема в теории: «node id 1,0 | Имя | подпись», «wire a > b | подпись» (~> пунктир), «> что на ней видно»
//   ::: lanes Название        лента времени: «time 0-50 мс», «key work | считает» (виды work, ready, wait, bad), «Поток А | work 0-10 текст | wait 10-34», «> что на ней видно»
//   ::: asked                 вопросы с собеседований: «? вопрос», «> ответ»; ответ раскрывается по щелчку
//   ::: sources               «вид | язык | название | адрес | зачем открывать»
//   ::: quiz                  вопросы подряд
//   :::                       конец блока
import { box, crosses, every, judge, match, span } from '../src/blocks/design.model.ts';

export const ACTIVE = ['predict', 'q', 'run', 'task', 'order', 'bug', 'explain', 'trace', 'sim', 'design'];
const KINDS = [...ACTIVE, 'note', 'sources', 'quiz', 'scheme', 'lanes', 'asked'];
const SOURCE_KINDS = ['документация', 'статья', 'книга', 'видео', 'инструмент', 'курс'];

export function parseQuestions(text, where) {
  const list = [];
  let q, option, code = null;
  for (const line of text.split('\n')) {
    if (code) { if (line.startsWith('```')) { q.code = code.lines.join('\n'); q.lang = code.lang; code = null; } else code.lines.push(line); continue; }
    if (line.startsWith('```')) { if (!q) throw new Error(`${where}: код до вопроса`); code = { lang: line.slice(3).trim(), lines: [] }; continue; }
    if (!line.trim()) continue;
    if (line.startsWith('? ')) { list.push((q = { text: line.slice(2) })); option = null; continue; }
    if (!q) throw new Error(`${where}: строка до вопроса: ${line}`);
    if (/^[+-] /.test(line)) (q.options ??= []).push((option = { ok: line[0] === '+', text: line.slice(2) }));
    else if (line.startsWith('= ')) q.answer = line.slice(2).trim();
    else if (line.startsWith('* ')) q.hint = line.slice(2);
    else if (/^\s+> /.test(line) && option) option.why = line.trim().slice(2);
    else if (line.startsWith('> ')) q.why = q.why ? `${q.why} ${line.slice(2)}` : line.slice(2);
    else throw new Error(`${where}: непонятная строка: ${line}`);
  }
  if (code) throw new Error(`${where}: код не закрыт`);
  if (!list.length) throw new Error(`${where}: нет вопроса`);
  for (const x of list) {
    if (!x.options === !x.answer) throw new Error(`${where}: нужны варианты или ответ: ${x.text}`);
    if (x.options && !x.options.some((o) => o.ok)) throw new Error(`${where}: нет верного варианта: ${x.text}`);
    if (x.options && x.options.every((o) => o.ok)) throw new Error(`${where}: нет неверных вариантов: ${x.text}`);
    if (!x.why) throw new Error(`${where}: нет объяснения: ${x.text}`);
  }
  return list;
}

const MANY = { hint: 'hints', bad: 'bads' }; // этих частей может быть несколько
function splitParts(body, where) {
  const out = { main: '' };
  let name = 'main';
  for (const line of body.split('\n')) {
    const m = line.match(/^--- (\w+)$/);
    if (!m) { if (MANY[name]) out[MANY[name]][out[MANY[name]].length - 1] += line + '\n'; else out[name] += line + '\n'; continue; }
    name = m[1];
    if (MANY[name]) (out[MANY[name]] ??= []).push('');
    else if (name in out) throw new Error(`${where}: часть ${name} повторяется`);
    else out[name] = '';
  }
  for (const k of Object.keys(out)) out[k] = Array.isArray(out[k]) ? out[k].map((h) => h.trim()) : out[k].replace(/\s+$/, '');
  return out;
}
const only = (o, keys, where) => { for (const k of Object.keys(o)) if (!['main', ...keys].includes(k)) throw new Error(`${where}: лишняя часть ${k}`); };
const need = (o, keys, where) => { for (const k of keys) if (!o[k]) throw new Error(`${where}: нет части ${k}`); };
const one = (list, where) => { if (list.length !== 1) throw new Error(`${where}: нужен ровно один вопрос`); return list[0]; };

/** Проверки GraphQL: «max N» обращений, «waves N», «least N» строк, «yes|no | выражение | название», потом «# название», переменные JSON или запрос к схеме, «= выражение» (для схемы «= да» или «= нет»). */
function gqlCheck(text, where, sdl) {
  const out = { try: [], code: [] }; let t;
  for (const l of text.split('\n').filter((x) => x.trim())) {
    let m;
    if (l.startsWith('# ')) out.try.push((t = { name: l.slice(2), run: '', want: '' }));
    else if (t && !t.want && l.startsWith('= ')) { t.want = l.slice(2).trim(); if (sdl ? !['да', 'нет'].includes(t.want) : (new RegExp(t.want), t.run.trim() && !JSON.parse(t.run))) throw new Error(`${where}: ответ проверки: ${l}`); }
    else if (t && !t.want) t.run += l + '\n';
    else if ((m = l.match(/^(max|waves|least) (\d+)$/))) out[m[1]] = +m[2];
    else if ((m = l.match(/^(yes|no) \| (.+) \| (.+)$/))) { new RegExp(m[2]); out.code.push([m[1], m[2], m[3]]); }
    else throw new Error(`${where}: проверка GraphQL: ${l}`);
  }
  if (!out.try.length && out.least === undefined || out.try.some((x) => !x.want)) throw new Error(`${where}: проверка GraphQL без ответа`);
  return out;
}
/** Проверки Redis: «max N», «yes|no | выражение | название», а потом куски «# название», команды, «= выражение для ответов». */
function redisCheck(text, where) {
  const out = { try: [], code: [] }; let t;
  for (const l of text.split('\n').map((x) => x.trim()).filter(Boolean)) {
    let m;
    if (l.startsWith('# ')) out.try.push((t = { name: l.slice(2), run: '', want: '' }));
    else if (t && !t.want && l.startsWith('= ')) { t.want = l.slice(2); new RegExp(t.want); }
    else if (t && !t.want) t.run += l + '\n';
    else if ((m = l.match(/^max (\d+)$/))) out.max = +m[1];
    else if ((m = l.match(/^(yes|no) \| (.+) \| (.+)$/))) { new RegExp(m[2]); out.code.push([m[1], m[2], m[3]]); }
    else throw new Error(`${where}: проверка Redis: ${l}`);
  }
  if (!out.try.length || out.try.some((x) => !x.want || !x.run)) throw new Error(`${where}: у проверки Redis нет команд или ответа`);
  return out;
}
export function parseBlock(head, body, where) {
  const [kind, ...rest] = head.split(' ');
  const arg = rest.join(' ').trim();
  const lines = body.split('\n').filter((l) => l.trim());
  switch (kind) {
    case 'predict': case 'q': return { kind, q: one(parseQuestions(body, where), where) };
    case 'quiz': return { kind, list: parseQuestions(body, where) };
    case 'run': case 'task': {
      if (!['cs', 'sql', 'redis', 'lua', 'gql', 'sdl'].includes(arg)) throw new Error(`${where}: язык cs, sql, redis, lua, gql или sdl`);
      const small = arg === 'redis' || arg === 'lua', gql = arg === 'gql' || arg === 'sdl';
      const p = splitParts(body, where), extra = gql && { ...(p.with && { with: JSON.parse(p.with) }), ...(p.vars && { vars: JSON.parse(p.vars) }), ...(p.toggles && { toggles: p.toggles.trim().split(/\s+/) }) };
      if (gql && kind === 'run') { only(p, ['match', 'with', 'vars', 'toggles'], where); if (!p.main.trim() || !p.match) throw new Error(`${where}: нужны запрос и match`); new RegExp(p.match); return { kind, lang: arg, code: p.main, match: p.match, ...extra }; }
      if (kind === 'run') {
        only(p, small ? ['output', 'match', 'before', ...(arg === 'lua' ? ['call'] : [])] : arg === 'cs' ? ['output', 'match', 'hang'] : ['match', 'before', 'rows', 'error'], where);
        if (!p.main.trim()) throw new Error(`${where}: пустой код`);
        return { kind, lang: arg, code: p.main, ...(p.output !== undefined && { output: p.output }), ...(p.match && { match: p.match }), ...('hang' in p && { hang: true }), ...(p.before && { before: p.before }), ...(p.rows && { rows: p.rows }), ...(p.error && { error: p.error }), ...(p.call && { call: p.call }) };
      }
      const checks = arg === 'cs' ? 'tests' : 'check';
      only(p, ['start', 'solution', checks, 'bads', 'hints', ...(arg === 'cs' ? ['rules'] : gql ? ['with', 'vars', 'toggles'] : ['before']), ...(arg === 'lua' ? ['call'] : [])], where); need(p, ['start', 'solution', checks], where);
      if (!p.main.trim()) throw new Error(`${where}: нет условия`);
      const rules = p.rules?.split('\n').map((l) => { const [want, re, name, more] = l.split(' | '); if (!['yes', 'no'].includes(want) || !name || more) throw new Error(`${where}: правило: ${l}`); new RegExp(re); return { want: want === 'yes', re, name }; });
      return { kind, lang: arg, text: p.main.trim(), start: p.start, solution: p.solution, [checks]: arg === 'sql' ? JSON.parse(p.check) : small ? redisCheck(p.check, where) : gql ? gqlCheck(p.check, where, arg === 'sdl') : p.tests, ...extra, ...(p.call && { call: p.call }), ...(rules && { rules }), ...(p.before && { before: p.before }), ...(p.bads && { bads: p.bads }), hints: p.hints ?? [] };
    }
    case 'order': {
      const ask = lines.find((l) => l.startsWith('? ')), items = lines.filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, '')), why = lines.filter((l) => l.startsWith('> ')).map((l) => l.slice(2)).join(' ');
      if (!ask || items.length < 3 || !why || new Set(items).size !== items.length) throw new Error(`${where}: нужны вопрос, три разные строки и объяснение`);
      return { kind, text: ask.slice(2), items, why };
    }
    case 'bug': {
      const m = body.match(/^\? (.+)\n+```(\w+)\n([\s\S]*?)\n```\n+= ([\d ]+)\n+([\s\S]*)$/);
      if (!m) throw new Error(`${where}: формат поиска ошибки`);
      const rows = m[4].trim().split(' ').map(Number), why = m[5].split('\n').filter((l) => l.startsWith('> ')).map((l) => l.slice(2)).join(' ');
      if (!why || rows.some((r) => r < 1 || r > m[3].split('\n').length)) throw new Error(`${where}: строка ошибки или объяснение`);
      const hint = m[5].split('\n').find((l) => l.startsWith('* '))?.slice(2);
      return { kind, text: m[1], lang: m[2], code: m[3], rows, why, ...(hint && { hint }) };
    }
    case 'explain': {
      const ask = lines.find((l) => l.startsWith('? ')), points = lines.filter((l) => l.startsWith('* ')).map((l) => l.slice(2)), sample = lines.filter((l) => l.startsWith('> ')).map((l) => l.slice(2)).join(' ');
      if (!ask || points.length < 2 || !sample) throw new Error(`${where}: нужны вопрос, два пункта и пример ответа`);
      return { kind, text: ask.slice(2), points, sample };
    }
    case 'trace': {
      const m = body.match(/^\|(.+)\|\n(?:```(\w+)\n([\s\S]*?)\n```\n)?([\s\S]*)$/);
      if (!m || !arg) throw new Error(`${where}: формат разбора`);
      const panes = m[1].split('|').map((s) => s.trim()), rows = m[3]?.split('\n').length ?? 0;
      const frames = m[4].split(/^@ ?/m).slice(1).map((part) => {
        const [head, ...rest] = part.trimEnd().split('\n'), [at, ...values] = head.split(/\s+\|(?=\s|$)/).map((s) => s.trim()); // пустая ячейка: «a | | b»
        const lines = at === '-' ? [] : at.split(',').map(Number), q = rest.findIndex((l) => l.startsWith('? ')), say = (q < 0 ? rest : rest.slice(0, q)).join('\n').trim();
        if (values.length !== panes.length || lines.some((n) => !(n >= 1 && n <= rows)) || !say) throw new Error(`${where}: шаг разбора: ${head}`);
        return { lines, values, say, ...(q >= 0 && { q: one(parseQuestions(rest.slice(q).join('\n'), where), where) }) };
      });
      if (frames.length < 3) throw new Error(`${where}: в разборе меньше трёх шагов`);
      return { kind, title: arg, panes, ...(m[3] && { code: m[3], lang: m[2] }), frames };
    }
    case 'sim': {
      const m = arg.match(/^([\w-]+)\s*(\{.*\})?$/);
      if (!m) throw new Error(`${where}: формат симулятора`);
      return { kind, name: m[1], params: m[2] ? JSON.parse(m[2]) : {}, goal: body.trim() };
    }
    case 'design': return parseDesign(lines.filter((l) => l.trim()), arg, where);
    case 'scheme': return parseScheme(lines, arg, where);
    case 'lanes': return parseLanes(lines, arg, where);
    case 'asked': {
      const list = []; for (const l of lines) { if (l.startsWith('? ')) list.push({ q: l.slice(2), a: '' }); else if (l.startsWith('> ') && list.length) list.at(-1).a += (list.at(-1).a ? '\n\n' : '') + l.slice(2); else throw new Error(`${where}: вопрос с собеседования: ${l}`); }
      if (list.length < 3 || list.some((x) => !x.a)) throw new Error(`${where}: нужны хотя бы три вопроса с ответами`);
      return { kind, list };
    }
    case 'note': if (!arg) throw new Error(`${where}: врезка без заголовка`); return { kind, title: arg, text: body.trim() };
    case 'sources': return { kind, list: lines.map((l) => {
      const [type, lang, title, url, why] = l.split(' | ').map((s) => s.trim());
      if (!SOURCE_KINDS.includes(type) || !/^https:\/\//.test(url ?? '') || !why) throw new Error(`${where}: источник: ${l}`);
      return { type, lang, title, url, why };
    }) };
    default: throw new Error(`${where}: неизвестный блок ${kind}`);
  }
}

// Схема без выбора: те же узлы и стрелки, что в «собери схему».
function parseScheme(lines, title, where) {
  const nodes = [], wires = [], bad = (t) => { throw new Error(`${where}: схема: ${t}`); }; let why = '';
  for (const line of lines) {
    const [head, ...rest] = line.split(/\s+\|(?=\s|$)/).map((s) => s.trim()); let m;
    if ((m = head.match(/^node ([\w-]+) ([0-3]),([0-2])$/))) { const [name, sub = ''] = rest; if (!name || name.length > 12 || sub.length > 16) bad(`узел ${line}`); nodes.push({ id: m[1], col: +m[2], row: +m[3], name, sub, when: [] }); }
    else if ((m = head.match(/^wire ([\w-]+) (~?>) ([\w-]+)$/))) { const [text = ''] = rest; if (text.length > 11) bad(`подпись ${text}`); wires.push({ from: m[1], to: m[3], event: m[2] === '~>', text, when: [] }); }
    else if (line.startsWith('> ')) why = why ? `${why} ${line.slice(2)}` : line.slice(2);
    else bad(`непонятная строка: ${line}`);
  }
  const by = new Map(nodes.map((n) => [n.id, n]));
  if (!title || !why || nodes.length < 2 || !wires.length || by.size !== nodes.length) bad('нужны название, вывод, два разных узла и стрелка');
  if (wires.some((w) => !by.has(w.from) || !by.has(w.to)) || nodes.some((n) => !wires.some((w) => w.from === n.id || w.to === n.id))) bad('стрелка в никуда или узел без стрелок');
  if (new Set(nodes.map((n) => `${n.col},${n.row}`)).size !== nodes.length || new Set(wires.map((w) => [w.from, w.to].sort().join())).size !== wires.length) bad('два узла на одном месте или две стрелки между одной парой');
  for (const tall of [false, true]) for (const w of wires) for (const n of nodes) if (n.id !== w.from && n.id !== w.to && crosses(span(box(by.get(w.from), tall), box(by.get(w.to), tall)), box(n, tall))) bad(`стрелка ${w.from}-${w.to} идёт через ${n.id}`);
  return { kind: 'scheme', title, nodes, wires, why };
}
// Лента времени: у каждой дорожки отрезки подряд, без наложений.
function parseLanes(lines, title, where) {
  const d = { from: 0, to: 0, unit: '', keys: [], lanes: [], why: '' }, bad = (t) => { throw new Error(`${where}: лента: ${t}`); };
  for (const line of lines) {
    let m;
    if ((m = line.match(/^time ([\d.]+)-([\d.]+) (.+)$/))) Object.assign(d, { from: +m[1], to: +m[2], unit: m[3] });
    else if ((m = line.match(/^key (work|ready|wait|bad) \| (.+)$/))) d.keys.push({ kind: m[1], text: m[2] });
    else if (line.startsWith('> ')) d.why = d.why ? `${d.why} ${line.slice(2)}` : line.slice(2);
    else { const [name, ...parts] = line.split(' | ').map((s) => s.trim()); let at = d.from; d.lanes.push({ name, parts: parts.map((p) => { const x = p.match(/^(work|ready|wait|bad) ([\d.]+)-([\d.]+)(?: (.+))?$/); if (!x || +x[2] < at || +x[3] <= +x[2] || +x[3] > d.to || !d.keys.some((k) => k.kind === x[1])) bad(`отрезок ${p}`); at = +x[3]; return { kind: x[1], from: +x[2], to: +x[3], text: x[4] ?? '' }; }) }); }
  }
  if (!title || !d.why || !(d.to > d.from) || !d.keys.length || !d.lanes.length || d.lanes.some((l) => !l.name || l.name.length > 16 || !l.parts.length)) bad('нужны название, время, виды, дорожки и вывод');
  return { kind: 'lanes', title, ...d };
}

// Перебираем все сочетания решений: на каждое испытание есть ответ, верная сборка существует, случайно её не соберёшь, мёртвых текстов нет.
function parseDesign(lines, title, where) {
  const d = { nodes: [], wires: [], choices: [], cases: [], why: '' }, bad = (t) => { throw new Error(`${where}: схема: ${t}`); };
  const cond = (s = '*') => (s.trim() === '*' || !s.trim() ? [] : s.split(',').map((x) => { const m = x.trim().match(/^([\w-]+)=([\w/-]+)$/); if (!m) bad(`условие ${s}`); return [m[1], m[2].split('/')]; }));
  for (const line of lines) {
    const [head, ...rest] = line.split(/\s+\|(?=\s|$)/).map((s) => s.trim()); let m; // пустая подпись: «a > b | | условие»
    if ((m = head.match(/^node ([\w-]+) ([0-3]),([0-2])$/))) { const [name, sub = '', when] = rest; if (!name || name.length > 13 || sub.length > 16) bad(`узел ${line}`); d.nodes.push({ id: m[1], col: +m[2], row: +m[3], name, sub, when: cond(when) }); }
    else if ((m = head.match(/^wire ([\w-]+) (~?>) ([\w-]+)$/))) { const [text = '', when] = rest; if (text.length > 13) bad(`подпись ${text}`); d.wires.push({ from: m[1], to: m[3], event: m[2] === '~>', text, when: cond(when) }); }
    else if ((m = head.match(/^choice ([\w-]+)$/)) && rest[0]) d.choices.push({ id: m[1], text: rest[0], options: [] });
    else if ((m = head.match(/^- ([\w-]+)$/)) && rest[0] && d.choices.length && !d.cases.length) d.choices.at(-1).options.push({ id: m[1], text: rest.join(' | ') });
    else if (line.startsWith('case ')) d.cases.push({ text: line.slice(5).trim(), rules: [] });
    else if (/^(yes|no)$/.test(head) && rest.length === 2 && d.cases.length) d.cases.at(-1).rules.push({ ok: head === 'yes', when: cond(rest[0]), say: rest[1] });
    else if (line.startsWith('> ')) d.why = d.why ? `${d.why} ${line.slice(2)}` : line.slice(2);
    else bad(`непонятная строка: ${line}`);
  }
  if (!title || !d.why || d.nodes.length < 3 || d.choices.length < 3 || d.cases.length < 4) bad('нужны название, вывод, три узла, три решения и четыре испытания');
  const ids = new Set(d.nodes.map((n) => n.id)), opts = new Map(d.choices.map((c) => [c.id, new Set(c.options.map((o) => o.id))]));
  if (d.choices.some((c) => c.options.length < 2) || d.wires.some((w) => !ids.has(w.from) || !ids.has(w.to))) bad('решение из одного варианта или стрелка в никуда');
  for (const when of [...d.nodes, ...d.wires, ...d.cases.flatMap((c) => c.rules)].map((x) => x.when)) for (const [k, list] of when) for (const v of list) if (!opts.get(k)?.has(v)) bad(`нет варианта ${k}=${v}`);
  const all = every(d.choices), used = new Set(), wins = [];
  for (const p of all) {
    const res = judge(d.cases, p), at = JSON.stringify(p); res.forEach((r, i) => { if (!r) bad(`испытание «${d.cases[i].text}» не знает ответа для ${at}`); used.add(r); }); if (res.every((r) => r.ok)) wins.push(p);
    const nodes = d.nodes.filter((n) => match(n.when, p)), by = new Map(nodes.map((n) => [n.id, n])), wires = d.wires.filter((w) => match(w.when, p) && by.has(w.from) && by.has(w.to)), pairs = wires.map((w) => [w.from, w.to].sort().join());
    if (new Set(nodes.map((n) => `${n.col},${n.row}`)).size !== nodes.length) bad(`два узла на одном месте при ${at}`); if (new Set(pairs).size !== pairs.length) bad(`две стрелки между одной парой при ${at}`);
    for (const n of nodes) if (!wires.some((w) => w.from === n.id || w.to === n.id)) bad(`узел ${n.id} висит один при ${at}`);
    for (const tall of [false, true]) for (const w of wires) for (const n of nodes) if (n.id !== w.from && n.id !== w.to && crosses(span(box(by.get(w.from), tall), box(by.get(w.to), tall)), box(n, tall))) bad(`стрелка ${w.from}-${w.to} идёт через ${n.id} при ${at}`);
  }
  for (const c of d.cases) for (const r of c.rules) if (!used.has(r)) bad(`до текста не дойти: ${r.say.slice(0, 60)}`);
  if (!wins.length) bad('верной сборки нет'); if (wins.length > all.length * 0.15) bad(`верных сборок ${wins.length} из ${all.length}: слишком легко`);
  for (const c of d.choices) if (new Set(wins.map((p) => p[c.id])).size === c.options.length) bad(`решение ${c.id} ни на что не влияет`);
  return { kind: 'design', title, ...d };
}

export function parseLesson(src, id) {
  const meta = {}, steps = [];
  let step, text = [], fence = false, block = null;
  const flush = () => { if (text.join('').trim()) step.blocks.push({ kind: 'text', text: text.join('\n').trim() }); text = []; };
  src.split('\n').forEach((line, i) => {
    const where = `${id}:${i + 1}`;
    if (block) {
      if (line === ':::' && !block.fence) { const parsed = parseBlock(block.head, block.lines.join('\n'), block.where); const n = step.blocks.filter((b) => b.kind === parsed.kind).length + 1; step.blocks.push({ id: `${parsed.kind}${n}`, ...parsed }); block = null; return; }
      if (line.startsWith('```')) block.fence = !block.fence;
      block.lines.push(line);
      return;
    }
    if (!step && /^\w+: /.test(line)) { const [, k, v] = line.match(/^(\w+): (.*)$/); meta[k] = k === 'min' ? +v : v.trim(); return; }
    if (line.startsWith('```')) fence = !fence;
    if (!fence && line.startsWith('# ')) {
      if (step) flush();
      const [sid, title] = line.slice(2).split(' | ').map((s) => s.trim());
      if (!/^[a-z][\w-]*$/.test(sid) || !title || steps.some((s) => s.id === sid)) throw new Error(`${where}: заголовок шага: ${line}`);
      steps.push((step = { id: sid, title, blocks: [] }));
      return;
    }
    if (!step) { if (line.trim()) throw new Error(`${where}: строка до первого шага: ${line}`); return; }
    if (!fence && line.startsWith('::: ')) {
      flush();
      const head = line.slice(4).trim();
      if (!KINDS.includes(head.split(' ')[0])) throw new Error(`${where}: неизвестный блок: ${head}`);
      block = { head, lines: [], where, fence: false };
      return;
    }
    text.push(line);
  });
  if (block) throw new Error(`${block.where}: блок не закрыт`);
  if (fence) throw new Error(`${id}: код не закрыт`);
  if (!step) throw new Error(`${id}: нет шагов`);
  flush();
  for (const k of ['title', 'about', 'min']) if (!meta[k]) throw new Error(`${id}: нет ${k}`);
  const all = steps.flatMap((s) => s.blocks);
  const kinds = new Set(all.map((b) => b.kind).filter((k) => ACTIVE.includes(k)));
  if (kinds.size < 3) throw new Error(`${id}: меньше трёх видов действий`);
  const src3 = new Set(all.filter((b) => b.kind === 'sources').flatMap((b) => b.list.map((s) => s.type)));
  if (src3.size < 3) throw new Error(`${id}: меньше трёх видов источников`);
  if (all.filter((b) => b.kind === 'quiz').length !== 1) throw new Error(`${id}: нужен один квиз`);
  return { id, ...meta, steps };
}
