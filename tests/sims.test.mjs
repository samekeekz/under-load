// Модели симуляторов: цель достижима, а выводы, которые на них опираются в уроках, верны.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ASKS, PARTS, send } from '../src/sims/pipeline.model.ts';
import { cache, collect, evict, fresh, request } from '../src/sims/heap.model.ts';
import { naive, play, STATES, STORIES } from '../src/sims/fsm.model.ts';
import { CASES, hit, own } from '../src/sims/waterfall.model.ts';
import { ask, empty, leave } from '../src/sims/lockqueue.model.ts';
import { change, dead, fresh as table, vacuum } from '../src/sims/versions.model.ts';
import { connections } from '../src/sims/connections.model.ts';
import { storm } from '../src/sims/stampede.model.ts';
import { decide, densest, traffic } from '../src/sims/ratelimit.model.ts';
import { slot } from '../src/sims/slots.model.ts';

const orders = (list) => (list.length < 2 ? [list] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((r) => [x, ...r])));
test('порядок middleware: верные есть, их мало, и привычный среди них', () => {
  const good = orders(Object.keys(PARTS)).filter((o) => Object.keys(ASKS).every((a) => send(o, a).good));
  assert.ok(good.some((o) => o.join() === 'log,errors,static,auth,limit,rights'), good.map((o) => o.join()).join('\n')); assert.ok(good.length <= 24, String(good.length));
  for (const o of orders(Object.keys(PARTS))) for (const a of Object.keys(ASKS)) { const r = send(o, a); assert.ok(r.good || r.why, `${o} ${a}: нет объяснения`); }
});
test('куча: короткоживущие бесплатны, мусор во втором поколении ждёт полной сборки', () => {
  let h = fresh(); for (let i = 0; i < 12; i++) h = request(h); assert.ok(h.gcs[0] + h.gcs[1] >= 2 && h.moved === 0);
  h = fresh(); for (let i = 0; i < 3; i++) h = cache(h); h = collect(collect(h, 0), 1); for (let i = 0; i < 3; i++) h = evict(h);
  assert.equal(collect(h, 0).objs.length, 3); assert.equal(collect(h, 2).objs.length, 0);
});
test('трассы: у виновника больше всего своего времени', () => {
  for (const [id, c] of Object.entries(CASES)) { const most = [...c.spans].sort((a, b) => own(c.spans, b) - own(c.spans, a))[0]; assert.ok(hit(c, most.id), `${id}: ${most.id}`); assert.ok(c.spans.every((s) => s.from + s.ms <= c.spans[0].ms), id); }
});
test('очередь за таблицей: alter за чтением останавливает чтение', () => {
  let d = ask(ask(ask(empty, { id: 1, mode: 'AccessShare', what: '' }), { id: 2, mode: 'AccessExclusive', what: '' }), { id: 3, mode: 'AccessShare', what: '' });
  assert.deepEqual([d.held.length, d.queue.length], [1, 2]); d = leave(d, 2); assert.equal(d.held.length, 2);
});
test('версии строк: отчёт держит мусор', () => {
  let w = { ...table(), report: 2 }; w = change(w, [1, 2, 3]); assert.equal(dead(vacuum(w)), 3); assert.equal(dead(vacuum({ ...w, report: 0 })), 0);
});
test('пул соединений: цель достижима, исходные настройки нет', () => {
  const good = (x) => { const r = connections({ bouncer: false, ...x }); return !r.refused && r.tps >= 10_000 && r.ms < 10; };
  assert.ok(good({ apps: 6, pool: 6, hold: 0 })); assert.ok(!good({ apps: 6, pool: 100, hold: 20 })); assert.ok(!good({ apps: 6, pool: 50, hold: 0 }));
});

test('таблица состояний: наивная ломает большинство историй, решение есть, каждая правка нужна', () => {
  const broken = (table) => STORIES.filter((s) => s.check(play(table, s.events))).map((s) => s.name);
  const right = { new: { pay: 'paid', cancel: 'cancelled', expire: 'cancelled', enter: 'deny' }, paid: { pay: 'same', cancel: 'refunded', expire: 'same', enter: 'used' }, used: { pay: 'same', cancel: 'deny', expire: 'same', enter: 'deny' }, cancelled: { pay: 'refunded', cancel: 'same', expire: 'same', enter: 'deny' }, refunded: { pay: 'same', cancel: 'same', expire: 'same', enter: 'deny' } };
  assert.deepEqual(broken(right), []); assert.equal(broken(naive).length, 9, broken(naive).join('; '));
  for (const s of Object.keys(STATES)) for (const e of Object.keys(naive.new)) { if (right[s][e] === naive[s][e]) continue; const t = structuredClone(right); t[s][e] = naive[s][e]; if (STORIES.some((x) => play(right, x.events).steps.some((q) => q.from === s && q.event === e))) assert.ok(broken(t).length, `${s} ${e}: правка ни на что не влияет`); }
});

test('шторм кэша: обе цели достижимы, защита держит один запрос, на процесс или на всех', () => {
  assert.ok(storm(2000, 100, 'none').calm > 5000); assert.ok(storm(500, 100, 'none').calm < 5000); assert.deepEqual(['process', 'lock', 'early'].map((g) => storm(2000, 200, g).queries), [4, 1, 1]); assert.equal(storm(2000, 200, 'early').worst, 0);
});
test('ограничители: окно пропускает вдвое на границе, журнал никогда не больше предела', () => {
  const most = (a, t) => densest(t, decide(a, t)), edge = traffic(55, 60, 10); assert.equal(most('fixed', edge), 20); assert.equal(most('log', edge), 10); assert.equal(most('counter', edge), 11);
  for (let a = 0; a < 170; a += 7) for (let b = 0; b < 170; b += 7) for (const n of [3, 10, 20]) { const t = traffic(a, b, n); assert.ok(most('log', t) <= 10); assert.ok(most('bucket', t) <= 20, `${a} ${b} ${n}`); }
});
test('слоты кластера как у настоящего CLUSTER KEYSLOT', () => {
  for (const [k, s] of [['user:1', 10778], ['order:{42}:items', 8000], ['{42}', 8000], ['42', 8000], ['a{}b', 13694], ['{a}{b}', 15495], ['x{y', 2740], ['привет', 7365]]) assert.equal(slot(k), s, k);
});
