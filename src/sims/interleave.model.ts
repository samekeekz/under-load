// Модель чередования: потоки делают неделимые шаги, порядок выбирает человек или полный перебор.
export interface World { mem: Record<string, number>; reg: Record<string, number>[]; at: number[]; buf: [string, number][][]; held: Record<string, number> }
export interface Op { code: string; run: (w: World, t: number) => void | 'end'; can?: (w: World, t: number) => boolean; wait?: string }
export interface Program { title: string; mem: Record<string, number>; threads: Op[][]; buffers?: boolean; labels: Record<string, string>; result: (w: World) => string; good: string[]; names?: string[]; place?: string; wrong?: string; show?: Record<string, (v: number) => string> }
export type Move = { t: number; flush?: boolean };

const put = (p: Program, w: World, t: number, k: string, v: number) => { if (p.buffers) w.buf[t].push([k, v]); else w.mem[k] = v; };
const get = (w: World, t: number, k: string) => { const own = w.buf[t].filter(([x]) => x === k).at(-1); return own ? own[1] : w.mem[k]; };

export const start = (p: Program): World => ({ mem: { ...p.mem }, reg: p.threads.map(() => ({})), at: p.threads.map(() => 0), buf: p.threads.map(() => []), held: {} });
const copy = (w: World): World => ({ mem: { ...w.mem }, reg: w.reg.map((r) => ({ ...r })), at: [...w.at], buf: w.buf.map((b) => [...b]), held: { ...w.held } });
export const finished = (p: Program, w: World, t: number) => w.at[t] >= p.threads[t].length;
export const canStep = (p: Program, w: World, t: number) => !finished(p, w, t) && (p.threads[t][w.at[t]].can?.(w, t) ?? true);
export function moves(p: Program, w: World): Move[] {
  const out: Move[] = [];
  p.threads.forEach((_, t) => { if (canStep(p, w, t)) out.push({ t }); if (w.buf[t].length) out.push({ t, flush: true }); });
  return out;
}
export function apply(p: Program, was: World, m: Move): World {
  const w = copy(was);
  if (m.flush) { const [k, v] = w.buf[m.t].shift()!; w.mem[k] = v; return w; }
  const end = p.threads[m.t][w.at[m.t]].run(w, m.t);
  w.at[m.t] = end === 'end' ? p.threads[m.t].length : w.at[m.t] + 1;
  return w;
}
export const isOver = (p: Program, w: World) => moves(p, w).length === 0;
export const isStuck = (p: Program, w: World) => isOver(p, w) && p.threads.some((_, t) => !finished(p, w, t));
export const STUCK = 'взаимная блокировка';
export const outcome = (p: Program, w: World) => (isStuck(p, w) ? STUCK : p.result(w));

// Все порядки: исход -> сколько порядков к нему ведут и один пример.
export function explore(p: Program): { total: number; outcomes: { value: string; count: number; example: Move[] }[] } {
  const memo = new Map<string, Map<string, { count: number; example: Move[] }>>();
  const walk = (w: World): Map<string, { count: number; example: Move[] }> => {
    const key = JSON.stringify(w), hit = memo.get(key);
    if (hit) return hit;
    const out = new Map<string, { count: number; example: Move[] }>(), next = moves(p, w);
    if (!next.length) out.set(outcome(p, w), { count: 1, example: [] });
    for (const m of next) for (const [v, { count, example }] of walk(apply(p, w, m))) {
      const o = out.get(v);
      if (o) o.count += count; else out.set(v, { count, example: [m, ...example] });
    }
    memo.set(key, out);
    return out;
  };
  const all = walk(start(p));
  const outcomes = [...all].map(([value, x]) => ({ value, ...x })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  return { total: outcomes.reduce((s, o) => s + o.count, 0), outcomes };
}

// ---------- программы ----------
const read = (k: string, r: string, code: string): Op => ({ code, run: (w, t) => { w.reg[t][r] = get(w, t, k); } });
const lock = (name: string, code = `lock (${name}) {`): Op => ({ code, wait: `ждёт ${name}`, can: (w) => w.held[name] === undefined, run: (w, t) => { w.held[name] = t; } });
const unlock = (name: string, code = '}'): Op => ({ code, run: (w) => { delete w.held[name]; } });
const twice = (ops: () => Op[]) => [ops(), ops()];

const counter: Program = {
  title: 'sold++ в двух потоках', mem: { sold: 0 }, labels: { sold: 'sold' },
  threads: twice(() => [read('sold', 'x', 'прочитать sold'), { code: 'прибавить 1', run: (w, t) => { w.reg[t].x++; } }, { code: 'записать sold', run: (w, t) => { w.mem.sold = w.reg[t].x; } }]),
  result: (w) => `sold = ${w.mem.sold}`, good: ['sold = 2'],
};
const seat: Program = {
  title: 'последнее место: проверил и списал', mem: { free: 1, sold: 0 }, labels: { free: 'free', sold: 'sold' },
  threads: twice(() => [{ code: 'if (free > 0)', run: (w) => (w.mem.free > 0 ? undefined : 'end') }, { code: 'free -= 1', run: (w) => { w.mem.free--; } }, { code: 'sold += 1', run: (w) => { w.mem.sold++; } }]),
  result: (w) => `продано ${w.mem.sold}, осталось ${w.mem.free}`, good: ['продано 1, осталось 0'],
};
const seatLock: Program = {
  ...seat, title: 'последнее место под lock',
  threads: twice(() => [lock('gate'), { code: '  if (free > 0)', run: (w, t) => { w.reg[t].ok = w.mem.free > 0 ? 1 : 0; } }, { code: '    free -= 1', run: (w, t) => { if (w.reg[t].ok) w.mem.free--; } }, { code: '    sold += 1', run: (w, t) => { if (w.reg[t].ok) w.mem.sold++; } }, unlock('gate')]),
};
const store = (fence: boolean): Program => ({
  title: fence ? 'с барьером между записью и чтением' : 'каждый записал своё и прочитал чужое', mem: { x: 0, y: 0 }, labels: { x: 'x', y: 'y' }, buffers: true,
  threads: ([['x', 'y', 'r1'], ['y', 'x', 'r2']] as const).map(([mine, other, r]) => [
    { code: `${mine} = 1`, run: (w: World, t: number) => put({ buffers: true } as Program, w, t, mine, 1) },
    ...(fence ? [{ code: 'Interlocked.MemoryBarrier()', wait: 'ждёт, пока буфер опустеет', can: (w: World, t: number) => !w.buf[t].length, run: () => {} }] : []),
    read(other, r, `${r} = ${other}`),
  ]),
  result: (w) => `r1 = ${w.reg[0].r1}, r2 = ${w.reg[1].r2}`, good: ['r1 = 0, r2 = 1', 'r1 = 1, r2 = 0', 'r1 = 1, r2 = 1'],
});
// перевод билета: каждый берёт свой счёт, потом чужой
const swap = (sorted: boolean): Program => ({
  title: sorted ? 'оба берут сначала меньший номер' : 'каждый берёт сначала свой', mem: { a: 5, b: 5 }, labels: { a: 'Аня', b: 'Боря' },
  threads: ([['a', 'b'], ['b', 'a']] as const).map(([from, to]) => { const [one, two] = sorted ? ['a', 'b'] : [from, to]; return [lock(one, `lock (${one === 'a' ? 'Аня' : 'Боря'}) {`), lock(two, `  lock (${two === 'a' ? 'Аня' : 'Боря'}) {`), { code: `    ${from === 'a' ? 'Аня' : 'Боря'} -= 1; ${to === 'a' ? 'Аня' : 'Боря'} += 1`, run: (w: World) => { w.mem[from]--; w.mem[to]++; } }, unlock(two, '  }'), unlock(one)]; }),
  result: (w) => `у Ани ${w.mem.a}, у Бори ${w.mem.b}`, good: ['у Ани 5, у Бори 5'],
});
// счётчик на сравнении с обменом: не совпало — повторить
const cas: Program = {
  title: 'счётчик на CompareExchange', mem: { sold: 0 }, labels: { sold: 'sold' },
  threads: twice(() => [read('sold', 'seen', 'seen = sold'), { code: 'CAS(sold, seen + 1, seen)', run: (w, t) => { if (w.mem.sold === w.reg[t].seen) { w.mem.sold++; w.reg[t].miss = 0; } else { w.reg[t].seen = w.mem.sold; w.reg[t].miss = 1; } } }, { code: 'не вышло: повторить CAS', run: (w, t) => { if (w.reg[t].miss) { if (w.mem.sold === w.reg[t].seen) w.mem.sold++; w.reg[t].miss = 0; } } }]),
  result: (w) => `sold = ${w.mem.sold}`, good: ['sold = 2'],
};
// кэш и база: читатель не нашёл ключ, покупатель в это время продаёт место. 0 свободно, 1 продано, -1 ключа нет
const sold = (v: number) => (v < 0 ? 'пусто' : v ? 'продано' : 'свободно');
const cached = (kind: 'before' | 'after' | 'version'): Program => {
  const base: Op = { code: 'записать в базу «продано»', run: (w) => { w.mem.db = 1; } }, drop: Op = { code: 'удалить ключ из кэша', run: (w) => { w.mem.cache = -1; } };
  const put2: Op = { code: 'кэш: записать «продано», версия 2', run: (w) => { if (w.mem.ver < 2) { w.mem.cache = 1; w.mem.ver = 2; } } };
  return {
    title: { before: 'удалить ключ, потом записать', after: 'записать, потом удалить ключ', version: 'записать в кэш с версией' }[kind], names: ['Покупатель', 'Читатель'], place: 'База и кэш', wrong: 'База и кэш разошлись, и так будет до конца срока жизни ключа.',
    mem: { db: 0, cache: -1, ver: 0 }, labels: { db: 'в базе', cache: 'в кэше' }, show: { db: sold, cache: sold, прочитал: sold },
    threads: [kind === 'before' ? [drop, base] : [base, kind === 'after' ? drop : put2],
      [{ code: 'кэш: ключа нет?', run: (w) => (w.mem.cache < 0 ? undefined : 'end') }, { code: 'прочитать базу', run: (w, t) => { w.reg[t]['прочитал'] = w.mem.db; } },
        { code: kind === 'version' ? 'кэш: записать, если версия новее' : 'положить прочитанное в кэш', run: (w, t) => { const v = w.reg[t]['прочитал']; if (kind !== 'version') w.mem.cache = v; else if (w.mem.ver < v + 1) { w.mem.cache = v; w.mem.ver = v + 1; } } }]],
    result: (w) => `в базе продано, в кэше ${sold(w.mem.cache)}`, good: ['в базе продано, в кэше продано', ...(kind === 'version' ? [] : ['в базе продано, в кэше пусто'])],
  };
};
// замок с арендой: у сервиса А он истёк во время паузы. token выдаёт Redis, seen помнит хранилище
const lease = (kind: 'bare' | 'write' | 'read'): Program => {
  const take = (name: string): Op => ({ code: `SET lock ${name} NX EX 10`, wait: 'замок занят', can: (w) => w.mem.lock === 0, run: (w, t) => { w.mem.lock = t + 1; w.mem.token++; if (kind !== 'bare') w.reg[t].token = w.mem.token; } });
  const late = (w: World, t: number) => kind !== 'bare' && w.reg[t].token < w.mem.seen;
  const load: Op = { code: kind === 'read' ? 'прочитать остаток, показать token' : 'прочитать остаток', run: (w, t) => { if (kind === 'read') { if (late(w, t)) { w.mem.denied++; return 'end'; } w.mem.seen = w.reg[t].token; } w.reg[t].x = w.mem.left; } };
  const save: Op = { code: kind === 'bare' ? 'записать остаток − 1' : 'записать остаток − 1, показать token', run: (w, t) => { if (late(w, t)) { w.mem.denied++; return; } if (kind !== 'bare') w.mem.seen = w.reg[t].token; w.mem.left = w.reg[t].x - 1; } };
  return {
    title: { bare: 'только замок', write: 'токен при записи', read: 'токен при чтении и записи' }[kind], names: ['Сервис А', 'Сервис Б'], place: 'Redis и склад', wrong: 'Оба сервиса уверены, что продали по билету, а списан один.',
    mem: { left: 10, lock: 0, token: 0, seen: 0, denied: 0 }, labels: { left: 'осталось', lock: 'замок у', ...(kind !== 'bare' && { seen: 'склад видел token' }) }, show: { lock: (v) => ['никого', 'А', 'Б'][v] },
    threads: [[take('A'), load, save], [{ code: 'прошло 10 секунд, замок истёк', wait: 'ждёт, пока А возьмёт замок', can: (w) => w.at[0] > 0, run: (w) => { w.mem.lock = 0; } }, take('B'), load, save]],
    result: (w) => `осталось ${w.mem.left} из 10${w.mem.denied ? ', одному отказано' : ''}`, good: ['осталось 8 из 10', ...(kind === 'bare' ? [] : ['осталось 9 из 10, одному отказано'])],
  };
};
// Отправитель outbox помнит последний номер или смотрит на флаг. Номера выдаются раньше commit, поэтому строка 1 может появиться позже строки 2.
const outbox = (how: 'last' | 'flag'): Program => {
  const ready = (w: World, n: number) => w.mem['r' + n] === 2 && (how === 'flag' || n > w.mem.last);
  const pass = (last: boolean): Op => ({ code: how === 'last' ? 'взять строки с номером больше последнего, отправить' : 'взять строки с sent = false, отправить', ...(last && { wait: 'ждёт новых строк', can: (w: World) => w.at[0] === 4 }), run: (w) => { for (const n of [1, 2]) if (ready(w, n)) { w.mem['r' + n] = 3; w.mem.sent = w.mem.sent * 10 + n; } for (const n of [1, 2]) if (w.mem['r' + n] === 3) w.mem.last = Math.max(w.mem.last, n); } });
  const row = (n: number, v: number) => (w: World) => { w.mem['r' + n] = v; };
  return {
    title: how === 'last' ? 'помним последний номер' : 'помечаем строки', names: ['Две продажи', 'Отправитель'], place: 'База и Kafka', wrong: 'Строка 1 лежит в базе, но отправитель уже ушёл дальше и не вернётся.',
    mem: { r1: 0, r2: 0, last: 0, sent: 0 }, labels: { r1: 'строка 1', r2: 'строка 2', ...(how === 'last' && { last: 'последний номер' }), sent: 'в Kafka ушли' }, show: { r1: (v) => ['нет', 'не видна', 'видна', 'отправлена'][v], r2: (v) => ['нет', 'не видна', 'видна', 'отправлена'][v], sent: (v) => (v ? [...String(v)].join(', ') : 'ничего') },
    threads: [[{ code: 'заказ 41: insert, номер 1', run: row(1, 1) }, { code: 'заказ 42: insert, номер 2', run: row(2, 1) }, { code: 'заказ 42: commit', run: row(2, 2) }, { code: 'заказ 41: commit', run: row(1, 2) }], [pass(false), pass(false), pass(true)]],
    result: (w) => (w.mem.r1 === 3 && w.mem.r2 === 3 ? 'отправлены обе строки' : 'строка 1 не уйдёт никогда'), good: ['отправлены обе строки'],
  };
};
export const PROGRAMS: Record<string, Program> = {
  'outbox-last': outbox('last'), 'outbox-flag': outbox('flag'),
  'cache-before': cached('before'), 'cache-after': cached('after'), 'cache-version': cached('version'), lease: lease('bare'), 'lease-write': lease('write'), 'lease-read': lease('read'),
  counter, seat, 'seat-lock': seatLock, store: store(false), 'store-fence': store(true), swap: swap(false), 'swap-sorted': swap(true), cas };
