// Модель чередования: потоки делают неделимые шаги, порядок выбирает человек или полный перебор.
export interface World { mem: Record<string, number>; reg: Record<string, number>[]; at: number[]; buf: [string, number][][]; held: Record<string, number> }
export interface Op { code: string; run: (w: World, t: number) => void | 'end'; can?: (w: World, t: number) => boolean; wait?: string }
export interface Program { title: string; mem: Record<string, number>; threads: Op[][]; buffers?: boolean; labels: Record<string, string>; result: (w: World) => string; good: string[]; names?: string[] }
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
export const PROGRAMS: Record<string, Program> = { counter, seat, 'seat-lock': seatLock, store: store(false), 'store-fence': store(true), swap: swap(false), 'swap-sorted': swap(true), cas };
