import fs from 'node:fs';
// Модели симуляторов: цель достижима, а выводы, которые на них опираются в уроках, верны.
import { chain, health, split } from '../src/sims/micro.model.ts';
import { retryStorm } from '../src/sims/storm.model.ts';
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
import { partition, route } from '../src/sims/partitions.model.ts';
import { group } from '../src/sims/lag.model.ts';
import { fail, fresh as nodes, replicate, rise, send as write } from '../src/sims/acks.model.ts';
import { STORIES as FALLS, crash } from '../src/sims/crash.model.ts';
import { run as retry } from '../src/sims/retry.model.ts';
import { pause } from '../src/sims/rebalance.model.ts';
import { slot } from '../src/sims/slots.model.ts';
import { CAN, KEYS, balance, line, move, plan, reads, shed } from '../src/sims/scale.model.ts';
import * as raft from '../src/sims/raft.model.ts';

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
test('партиции: номера те же, что дала настоящая Kafka 4.3 клиентам .NET и Java', () => {
  const real = { net3: '10221021', net4: '31302023', java3: '10022012', java4: '23322111' };
  for (const [k, v] of Object.entries(real)) assert.equal([1, 2, 3, 4, 5, 6, 7, 8].map((i) => partition(`order-${i}`, +k.at(-1), k.slice(0, -1))).join(''), v, k);
  const hurt = (...a) => route(...a).events.some((e) => e.broken); for (let n = 1; n <= 5; n++) for (const h of ['net', 'java']) assert.ok(!hurt('order', n, h, false) && !hurt('concert', n, h, false));
  assert.ok(hurt('none', 3, 'net', false) && hurt('order', 3, 'net', true)); assert.ok(new Set(route('order', 4, 'net', false).events.map((e) => e.part)).size >= 3);
});
test('группа: обработчик сверх числа партиций не помогает', () => {
  assert.ok(group(6, 3, 200, 20).grows); assert.equal(group(6, 6, 200, 20).drain, group(6, 9, 200, 20).drain); assert.equal(group(6, 9, 200, 20).idle, 3); assert.ok(group(12, 12, 200, 20).drain < 600);
});
test('acks: один теряет подтверждённое, все не теряют никогда', () => {
  let c = fail(write(nodes(), 'one', 2), 0); assert.deepEqual([c.lost, c.lead], [[1], 1]); c = rise(c, 0); assert.deepEqual(c.nodes[0].log, []);
  c = write(fail(fail(nodes(), 1), 2), 'all', 2); assert.equal(c.refused, 1);
  c = fail(fail(write(nodes(), 'all', 2), 1), 2); assert.deepEqual([c.acked, c.refused], [[], 1]); assert.match(c.say, /AfterAppend/);   // синхронных осталось меньше min
  let seed = 7; const dice = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (const min of [1, 2, 3]) for (let round = 0; round < 400; round++) { let x = nodes(); for (let i = 0; i < 30; i++) { const k = dice(5), n = dice(3); x = k < 2 ? write(x, 'all', min) : k === 2 ? replicate(x) : x.nodes[n].up ? fail(x, n) : rise(x, n); assert.equal(x.lost.length, 0); if (x.lead >= 0) { assert.ok(x.nodes[x.lead].up && x.isr.includes(x.lead)); for (const m of x.acked) assert.ok(x.nodes[x.lead].log.includes(m)); } } }
});
test('где упасть: у плохих вариантов есть плохое место, у хороших нет', () => {
  const bad = (s, id) => { const v = FALLS[s].variants.find((x) => x.id === id); return v.steps.map((_, i) => crash(FALLS[s], v, i)).filter((r) => !r.ok).length; };
  assert.deepEqual(['commit-first', 'work-first', 'inbox'].map((x) => bad('consume', x)), [1, 1, 0]); assert.deepEqual(['save-first', 'send-first', 'outbox'].map((x) => bad('publish', x)), [1, 1, 0]);
  for (const s of Object.values(FALLS)) for (const v of s.variants) assert.equal(crash(s, v, v.steps.length).short, 'верно');
});
test('повторы: каждое простое правило ломается на одной из бед', () => {
  assert.equal(retry('forever', 'poison').healthy, 2); assert.equal(retry('forever', 'outage').healthy, 10); assert.equal(retry('dlq', 'poison').healthy, 9); assert.ok(retry('dlq', 'outage').fates.filter((f) => f.state === 'dlq').length === 5);
  assert.deepEqual([retry('smart', 'poison').healthy, retry('smart', 'outage').healthy], [9, 10]);
});
test('перебалансировка: запись говорит то, что написано в уроке', () => { assert.deepEqual(['range', 'coop', 'consumer'].map((p) => pause(p).touched), [6, 2, 2]); assert.ok(pause('range').worst < 0.5 && pause('coop').worst > 3 && pause('consumer').worst > 3); });
test('сага: просто вызовы ломаются в двух местах, запись шага без ключа списывает дважды, с ключом всё верно', () => {
  const bad = (id) => { const v = FALLS.saga.variants.find((x) => x.id === id); return v.steps.map((_, i) => crash(FALLS.saga, v, i).short).filter((x) => x !== 'верно'); };
  assert.deepEqual(bad('calls'), ['место зависло', 'деньги без билета']); assert.deepEqual(bad('state'), ['списали дважды']); assert.deepEqual(bad('key'), []);
});
test('шторм повторов: модель восстанавливается тогда же, когда программа на .NET', () => {
  const { runs } = JSON.parse(fs.readFileSync(new URL('storm.json', import.meta.url), 'utf8')), back = (good) => { let b; for (let s = good.length - 1; s >= 15 && good[s] >= 680; s--) b = s; return b; };
  for (const r of runs) {
    if (r.extra === 'deadline') continue; const guard = r.breaker ? 'breaker' : r.extra ?? 'none', m = retryStorm(1, r.retries, r.pause === 'now' ? 'now' : 'jitter', guard), real = back(r.good);
    assert.equal(m.back === undefined, real === undefined, JSON.stringify([r.retries, r.pause, guard])); if (real !== undefined) assert.ok(Math.abs(m.back - real) <= 5, `${guard}: модель ${m.back}, программа ${real}`);
    const total = (x) => x.reduce((a, b) => a + b, 0); assert.ok(Math.abs(total(m.load) - total(r.load)) < total(r.load) * 0.05, `${guard}: приход ${total(m.load)} и ${total(r.load)}`);
  }
  for (const g of ['none', 'budget', 'breaker', 'bound']) for (let n = 0; n <= 5; n++) for (const t of [0.2, 0.5, 1, 2, 3]) for (const p of ['now', 'jitter']) { const x = retryStorm(t, n, p, g); assert.ok(x.good.slice(0, 10).every((v) => v === 800) && x.load.every((v) => v >= 0 && v < 5200), JSON.stringify([g, n, t, p])); if (g === 'none' && n === 0 && t <= 1) assert.ok(x.back !== undefined); }
});
test('границы, цепочка, проверки здоровья', () => {
  const one = { catalog: 0, seats: 0, orders: 0, pay: 0, mail: 0, reports: 0 }, apart = { catalog: 0, seats: 1, orders: 2, pay: 3, mail: 4, reports: 5 };
  assert.deepEqual([split(one).calls, split(one).oneTx, split(one).heavy], [0, true, true]); assert.deepEqual([split(apart).calls, split(apart).oneTx, split(apart).changes[0].n], [3, false, 3]); const good = split({ ...one, mail: 1, reports: 2 }); assert.ok(good.oneTx && !good.heavy && !good.mail && good.calls === 0);
  const call = { event: false, down: false }, all = { seats: call, pay: call, mail: call, bonus: call }; assert.equal(chain(all).ms, 670); assert.equal(chain({ ...all, mail: { event: false, down: true } }).broke, 'mail'); const calm = chain({ ...all, mail: { event: true, down: true }, bonus: { event: true, down: true } }); assert.deepEqual([calm.ms, calm.broke, calm.fate.mail], [360, undefined, 'queued']);
  assert.ok(health('db', 'none').restarts > 1 && health('db', 'self').cachedDown > 0); const h = health('self', 'self'); assert.deepEqual([h.restarts, h.cachedDown, h.stuck], [1, 0, false]); assert.ok(health('none', 'self').stuck && health('self', 'db').cachedDown > 0);
});

test('очередь: хвост растёт у края, а общая очередь лучше личных', () => {
  const calm = line(0.5, 8, 'exp', true), edge = line(0.95, 8, 'exp', true), own = line(0.8, 8, 'exp', false), one = line(0.8, 8, 'exp', true);
  assert.ok(edge.p99 > calm.p99 * 1.5, `${calm.p99} ${edge.p99}`); assert.ok(own.p99 > one.p99 * 2, `${one.p99} ${own.p99}`); assert.ok(line(0.8, 1, 'flat', true).p99 < line(0.8, 1, 'exp', true).p99);
});
test('балансировка: сломанный сервер собирает запросы у «самого свободного», выбор из двух сдержаннее, исключение лечит', () => {
  const round = balance('round', 'broken', false), least = balance('least', 'broken', false), two = balance('two', 'broken', false);
  assert.ok(Math.abs(round.share[0] - 0.1) < 0.01); assert.ok(least.share[0] > 0.4, String(least.share[0])); assert.ok(two.share[0] < 0.25, String(two.share[0])); assert.ok(balance('least', 'broken', true).errors < least.errors / 20);
  assert.ok(balance('round', 'slow', false).times.p99 > balance('least', 'slow', false).times.p99 * 2);
});
test('чтение после записи: номер версии спасает при любом отставании, окно в две секунды нет', () => {
  for (const lag of [0, 1, 3, 10]) { assert.ok(reads('token', lag).every((x) => x.seen)); assert.ok(reads('main', lag).every((x) => x.seen)); const pin = reads('pin', lag).map((x) => x.seen); assert.deepEqual(pin, [...pin].sort(), 'закреплённый не видит, как время идёт назад'); }
  assert.ok(reads('window', 1).every((x) => x.seen)); assert.ok(reads('window', 10).some((x) => !x.seen)); assert.ok(reads('any', 3).some((x, i, l) => !x.seen && l[i - 1]?.seen));
});
test('шарды: остаток от деления увозит почти всё, кольцо одну долю, а точки ровняют доли', () => {
  for (const n of [3, 7, 12]) { const mod = move('mod', n, 1), ring = move('ring', n, 200); assert.ok(mod.moved > 0.7, `${n}: ${mod.moved}`); assert.ok(ring.moved < 1.6 / (n + 1), `${n}: ${ring.moved}`); assert.ok(ring.skew < 1.3, `${n}: ${ring.skew}`); assert.equal(ring.load.reduce((a, b) => a + b), KEYS); }
  assert.ok(move('ring', 7, 1).skew > move('ring', 7, 200).skew);
});
test('перегрузка: длинная очередь губит всех, короткая спасает силу сервера, приоритет спасает покупки', () => {
  assert.ok(shed(0.8, 'long').good > CAN * 0.79); assert.ok(shed(1.2, 'long').good < 50); assert.ok(shed(2, 'short').good > CAN * 0.95); assert.ok(shed(2, 'short').buys < 0.6); const paid = shed(2, 'paid'); assert.ok(paid.buys > 0.99 && paid.good > CAN * 0.95);
});
test('оценка: миллион человек по десять запросов', () => { const p = plan({ people: 1e6, acts: 10, peak: 5, cpu: 7, bytes: 1000 }); assert.equal(Math.round(p.mean), 116); assert.equal(Math.round(p.top), 579); assert.equal(p.servers, 2); assert.equal(p.year, 3.65e12); });
test('Raft: в пяти тысячах случайных историй подтверждённое не теряется и не расходится', () => {
  let seed = 1; const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647, sides = ['left', 'right', 'off'];
  for (let k = 0; k < 5000; k++) {
    let c = raft.start(); const story = [];
    for (let i = 0; i < 40; i++) {
      if (r() < 0.35) { const side = sides[Math.floor(r() * 2)]; story.push(`пишем ${side}`); c = raft.write(c, side); } else { const id = Math.floor(r() * raft.SIZE), side = sides[Math.floor(r() * 3)]; story.push(`${id} ${side}`); c = raft.put(c, id, side); }
      const boss = ['left', 'right'].map((s) => raft.leader(c, s)).filter(Boolean); assert.ok(boss.length < 2 || boss[0].term !== boss[1].term, `два лидера в одном сроке: ${story}`); assert.ok(!c.lost.some((v) => c.acked.includes(v)), `подтверждённое потеряно: ${story}`);
      for (const a of c.nodes) for (const b of c.nodes) for (let j = 0; j < Math.min(a.commit, b.commit); j++) assert.equal(a.log[j]?.v, b.log[j]?.v, `журналы разошлись: ${story}`);
    }
  }
});
