import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, advice, answer, due, enroll, fixed, initial, parseState } from '../src/progress.ts';
import { PROGRAMS, STUCK, apply, explore, isOver, moves, outcome, start } from '../src/sims/interleave.model.ts';
import { depth, scan, sorted, match } from '../src/sims/btree.model.ts';
import { erlangC, limit, stations, total } from '../src/sims/load.model.ts';

test('повторение: 1, 7, 30 дней, потом закреплено', () => {
  const day = '2026-12-30';
  let r = enroll({}, ['race/quiz/a'], [], day)['race/quiz/a'];
  assert.deepEqual(r, { due: '2026-12-31', box: 0 });
  r = answer(r, true, '2026-12-31'); assert.deepEqual(r, { due: '2027-01-07', box: 1 });
  r = answer(r, true, '2027-01-07'); assert.deepEqual(r, { due: '2027-02-06', box: 2 });
  r = answer(r, true, '2027-02-06'); assert.deepEqual(r, { due: '', box: 3 });
  assert.equal(fixed({ review: { 'race/quiz/a': r }, lessons: { race: 1 } }, 'race'), true);
});
test('ошибка возвращает к первому интервалу, в том числе закреплённое', () => {
  assert.deepEqual(answer({ due: '2027-01-07', box: 2 }, false, '2027-01-07'), { due: '2027-01-08', box: 0 });
  assert.equal(enroll({ 'a/quiz/x': { due: '', box: 3 } }, ['a/quiz/x'], ['a/quiz/x'], '2027-01-01')['a/quiz/x'].box, 0);
});
test('верный ответ в уроке не сбивает идущее повторение', () => {
  const was = { 'a/quiz/x': { due: '2027-02-01', box: 2 } };
  assert.deepEqual(enroll(was, ['a/quiz/x'], [], '2027-01-01'), was);
});
test('закреплённое не приходит, просроченное приходит, переход через год и високосный день', () => {
  assert.deepEqual(due({ review: { b: { due: '', box: 3 }, c: { due: '2026-01-01', box: 1 }, d: { due: '2027-01-02', box: 0 } } }, '2027-01-01'), ['c']);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01'); assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});
test('файл прогресса: туда и обратно, чужой и битый не проходят', () => {
  const s = { ...initial(), done: { 'race/why/q1': 5 }, quiz: { race: 90 }, lessons: { race: 5 }, drafts: { 'race/fix/task1': 'код' }, review: { 'race/quiz/a': { due: '', box: 3 } }, last: 'race/why' };
  assert.deepEqual(parseState(JSON.parse(JSON.stringify(s))), s);
  for (const bad of [null, [], 'x', 5, {}, { lessons: {} }]) assert.throws(() => parseState(bad));
  const odd = parseState({ done: { '<img>': 1, 'a/b': 'x', ok: 1 }, review: { 'a/b': { due: 'завтра', box: 9 } }, quiz: { a: 900 }, theme: 'neon', last: '../x' });
  assert.deepEqual([odd.done, odd.review, odd.quiz, odd.theme, odd.last], [{ ok: 1 }, {}, {}, 'auto', undefined]);
});

const brute = (p) => { const out = new Map(); const go = (w) => { if (isOver(p, w)) { const v = outcome(p, w); out.set(v, (out.get(v) ?? 0) + 1); return; } for (const m of moves(p, w)) go(apply(p, w, m)); }; go(start(p)); return out; };
test('перебор с памятью совпадает с прямым перебором, примеры ведут к своему исходу', () => {
  for (const [name, p] of Object.entries(PROGRAMS)) {
    const direct = brute(p), smart = explore(p);
    assert.deepEqual(Object.fromEntries(smart.outcomes.map((o) => [o.value, o.count])), Object.fromEntries(direct), name);
    for (const o of smart.outcomes) assert.equal(outcome(p, o.example.reduce((w, m) => apply(p, w, m), start(p))), o.value, name);
    for (const g of p.good) assert.ok(direct.has(g), `${name}: ${g}`);
  }
});
test('счётчик: 20 порядков, верных 2', () => assert.deepEqual(explore(PROGRAMS.counter).outcomes.map((o) => [o.value, o.count]), [['sold = 1', 18], ['sold = 2', 2]]));
test('проверил и списал продаёт лишнее, под lock нет ни лишнего, ни тупика', () => {
  assert.ok(explore(PROGRAMS.seat).outcomes.some((o) => o.value === 'продано 2, осталось -1'));
  assert.deepEqual(explore(PROGRAMS['seat-lock']).outcomes.map((o) => o.value), ['продано 1, осталось 0']);
  assert.ok(!explore(PROGRAMS['seat-lock']).outcomes.some((o) => o.value === STUCK));
});
test('0 и 0 бывает только без барьера', () => {
  assert.ok(explore(PROGRAMS.store).outcomes.some((o) => o.value === 'r1 = 0, r2 = 0'));
  assert.ok(!explore(PROGRAMS['store-fence']).outcomes.some((o) => o.value === 'r1 = 0, r2 = 0'));
});
// 200 тысяч проверены на Postgres: поиск по первичному ключу читает 4 страницы, 3 в индексе и 1 в таблице.
test('высота дерева: 200 тысяч строк — три уровня, миллиард — четыре', () => assert.deepEqual([1, 366, 200_000, 1_000_000, 1_000_000_000].map(depth), [1, 1, 3, 3, 4]));
test('кусок индекса содержит все подходящие строки', () => {
  const rows = []; for (let user = 1; user <= 6; user++) for (let day = 1; day <= 8; day++) if ((user * 7 + day * 3) % 4) rows.push({ user, day });
  for (const o of ['user-day', 'day-user']) for (const c of [{ user: 3 }, { user: 3, dayFrom: 5 }, { dayFrom: 7 }, { day: 4 }, { userFrom: 5, day: 2 }, { user: 2, day: 3 }]) {
    const list = sorted(rows, o), { from, to } = scan(list, o, c);
    assert.equal(list.slice(from, to).filter((r) => match(r, c)).length, rows.filter((r) => match(r, c)).length, JSON.stringify([o, c]));
  }
  const list = sorted(rows, 'user-day'), { from, to } = scan(list, 'user-day', { user: 3, dayFrom: 5 });
  assert.ok(list.slice(from, to).every((r) => match(r, { user: 3, dayFrom: 5 })));
});
test('нагрузка: формула Эрланга и порядок узких мест', () => {
  assert.ok(Math.abs(erlangC(1, 0.5) - 0.5) < 1e-9); assert.ok(Math.abs(erlangC(2, 1) - 1 / 3) < 1e-9);
  const off = { index: false, queue: false, copies: false, cache: false };
  assert.deepEqual([off, { ...off, index: true }, { ...off, index: true, queue: true }, { ...off, index: true, queue: true, copies: true }, { index: true, queue: true, copies: true, cache: true }].map((f) => Math.round(limit(stations(f)))), [400, 500, 1000, 4000, 16000]);
  assert.equal(total(off, 500), Infinity); assert.ok(total(off, 100) < 160);
});

test('правила по коду не видят комментариев и строк', async () => {
  const { judgeSource } = await import('../src/engines/rules.ts'), no = [{ want: false, re: '\\block\\b', name: 'без lock' }];
  assert.equal(judgeSource('// lock\nvar s = "lock"; /* lock */ var c = \'"\'; var x = 1;', no)[0].ok, true);
  assert.deepEqual(judgeSource('var a = 1;\nlock (gate) { }', no)[0], { name: 'без lock', ok: false, detail: 'строка 2' });
  assert.equal(judgeSource('var a = 1;', [{ want: true, re: 'Thread', name: 'потоки' }])[0].ok, false);
});
test('среднее время ответа: без очереди это сумма узлов, у предела растёт', () => {
  const off = { index: false, queue: false, copies: false, cache: false };
  assert.equal(Math.round(total(off, 40)), 148); assert.equal(Math.round(total(off, 380)), 187); // сверено с имитацией M/M/c: 148,0 и 185,8
});

test('пул: модель сходится с замером .NET 10 (300 запросов в секунду, .Result)', async () => {
  const { simulate, need } = await import('../src/sims/pool.model.ts'), run = simulate('result', 300), at = (s) => run[s - 1];
  for (const [s, threads, queue, worst] of [[2, 54, 255, 1008], [6, 83, 1096, 4105], [12, 111, 2575, 9811]]) for (const [name, got, real] of [['потоки', at(s).threads, threads], ['очередь', at(s).queue, queue], ['ответ', at(s).worst, worst]]) assert.ok(Math.abs(got - real) <= real * 0.3, `${s} с, ${name}: модель ${got}, замер ${real}`);
  assert.ok(simulate('await', 400).at(-1).worst <= 105); const sync = simulate('sync', 200).at(-1); assert.ok(Math.abs(sync.queue - 1152) < 250 && Math.abs(sync.worst - 5842) < 1200, JSON.stringify(sync));
  assert.equal(need(8, 2, 38), 160);
});
test('взаимная блокировка возможна только при разном порядке, CAS не теряет', () => {
  assert.ok(explore(PROGRAMS.swap).outcomes.some((o) => o.value === STUCK)); assert.deepEqual(explore(PROGRAMS['swap-sorted']).outcomes.map((o) => o.value), ['у Ани 5, у Бори 5']); assert.deepEqual(explore(PROGRAMS.cas).outcomes.map((o) => o.value), ['sold = 2']);
});

test('диагностика: совет только после всех ответов, слабые разделы первыми, уроки не закрываются', () => {
  const probes = ['a', 'b', 'c'].flatMap((t) => [1, 2, 3, 4].map((n) => ({ track: t, chapter: t + n }))), check = {};
  for (const p of probes) check[p.chapter] = p.track === 'a' ? 1 : p.track === 'b' ? +(p.chapter === 'b1') : +(p.chapter !== 'c4');
  const { c4: _, ...part } = check; assert.equal(advice(part, probes), undefined); assert.equal(advice({}, []), undefined);
  const plan = advice(check, probes); assert.deepEqual(plan.map((t) => [t.track, t.level, t.right]), [['b', 'слабо', 1], ['c', 'средне', 3], ['a', 'сильно', 4]]); assert.deepEqual(plan[1].missed, ['c4']);
  const s = parseState({ done: {}, review: {}, check: { a1: 1, a2: 0, a3: 7, '<x>': 1 } }); assert.deepEqual(s.check, { a1: 1, a2: 0 }); assert.deepEqual(s.lessons, {});
  assert.deepEqual(parseState({ done: {}, review: {} }).check, {}); // файл до появления диагностики
});
