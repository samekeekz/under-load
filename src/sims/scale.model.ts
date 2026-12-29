// Модели к главам о масштабировании. Всё считается по событиям с фиксированным зерном: одинаковые ручки дают одинаковый ответ.
export const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const exp = (r: () => number, mean: number) => -Math.log(1 - r()) * mean;
export const rank = (sorted: ArrayLike<number>, p: number) => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
export interface Times { mean: number; p50: number; p95: number; p99: number; sorted: Float64Array }
const sum = (list: Float64Array): Times => { const sorted = list.slice().sort(); let s = 0; for (const v of sorted) s += v; return { mean: s / sorted.length, p50: rank(sorted, 0.5), p95: rank(sorted, 0.95), p99: rank(sorted, 0.99), sorted }; };

/** Очередь к обработчикам. Дело в среднем занимает 10 мс; spread говорит, насколько дела разные. */
export type Spread = 'flat' | 'exp' | 'rare';
export const WORK = 10, RARE = 200;
export function line(load: number, workers: number, spread: Spread, shared: boolean, n = 120_000): Times {
  const r = rng(7), free = new Float64Array(workers), out = new Float64Array(n), gap = WORK / (workers * load), warm = 5000; let now = 0;
  for (let i = -warm; i < n; i++) {
    now += exp(r, gap);
    const work = spread === 'flat' ? WORK : spread === 'exp' ? exp(r, WORK) : r() < 0.01 ? RARE : (WORK - RARE * 0.01) / 0.99;
    let k = 0; if (shared) { for (let j = 1; j < workers; j++) if (free[j] < free[k]) k = j; } else k = Math.floor(r() * workers);
    const start = Math.max(now, free[k]); free[k] = start + work; if (i >= 0) out[i] = free[k] - now;
  }
  return sum(out);
}

// Куча: ближайшее окончание сверху. У захлебнувшегося сервера в очереди десятки тысяч дел, перебирать их на каждый запрос нельзя.
function push(h: number[], x: number) { let i = h.length; h.push(x); while (i > 0) { const up = (i - 1) >> 1; if (h[up] <= x) break; h[i] = h[up]; i = up; } h[i] = x; }
function pop(h: number[]) { const x = h.pop()!; if (!h.length) return; let i = 0; for (;;) { let k = 2 * i + 1; if (k >= h.length) break; if (k + 1 < h.length && h[k + 1] < h[k]) k++; if (h[k] >= x) break; h[i] = h[k]; i = k; } h[i] = x; }

/** Балансировщик и десять серверов. Каждый делает четыре дела разом, дело в среднем 20 мс. */
export type Way = 'round' | 'random' | 'least' | 'two' | 'sticky';
export type Trouble = 'none' | 'slow' | 'broken';
export const SERVERS = 10, SLOTS = 4, TASK = 20;
export interface Balance { share: number[]; busy: number[]; times: Times; errors: number }
export function balance(way: Way, trouble: Trouble, eject: boolean, load = 0.6, n = 60_000): Balance {
  const r = rng(11), gap = TASK / (SERVERS * SLOTS * load), out = new Float64Array(n), count = Array(SERVERS).fill(0), work = Array(SERVERS).fill(0), slots = Array.from({ length: SERVERS }, () => new Float64Array(SLOTS)), flying: number[][] = Array.from({ length: SERVERS }, () => []);
  const pins = Array.from({ length: 12 }, () => Math.floor(r() * SERVERS)); let now = 0, errors = 0, turn = 0, badAt = 0, away = -1;
  for (let i = 0; i < n; i++) {
    now += exp(r, gap); for (const f of flying) while (f.length && f[0] <= now) pop(f);
    const can = (s: number) => !(s === 0 && now < away);
    let s = 0; const any = () => { let x; do x = Math.floor(r() * SERVERS); while (!can(x)); return x; };
    if (way === 'round') do s = turn++ % SERVERS; while (!can(s));
    else if (way === 'random') s = any();
    else if (way === 'sticky') { s = pins[Math.floor(r() * pins.length)]; if (!can(s)) s = any(); }
    else if (way === 'two') { const a = any(), b = any(); s = flying[b].length < flying[a].length ? b : a; }
    else { let best = Infinity, ties = 0; for (let k = 0; k < SERVERS; k++) if (can(k)) { const l = flying[k].length; if (l < best) { best = l; ties = 1; s = k; } else if (l === best && r() < 1 / ++ties) s = k; } }
    const sick = s === 0 && trouble !== 'none', own = slots[s]; let j = 0; for (let k = 1; k < SLOTS; k++) if (own[k] < own[j]) j = k;
    const took = sick && trouble === 'broken' ? 1 : exp(r, TASK) * (sick ? 5 : 1), start = Math.max(now, own[j]); own[j] = start + took; push(flying[s], own[j]); count[s]++; work[s] += took; out[i] = own[j] - now;
    if (sick && trouble === 'broken') { errors++; if (eject && ++badAt >= 5) { badAt = 0; away = now + 30_000; } }
  }
  return { share: count.map((c) => c / n), busy: work.map((w) => Math.min(1, w / (now * SLOTS))), times: sum(out), errors: errors / n };
}

/** Чтение после записи. Покупка в нулевую секунду, потом страницу открывают пять раз. */
export type Reads = 'any' | 'pin' | 'window' | 'token' | 'main';
export const OPENS = [0.2, 0.6, 1.5, 4, 8], WINDOW = 2, FRESH = 0.1;
export interface Look { at: number; from: 'главный' | 'копия А' | 'копия Б'; seen: boolean }
export function reads(way: Reads, lag: number): Look[] {
  return OPENS.map((at, i) => {
    const lags = { 'копия А': FRESH, 'копия Б': lag, главный: 0 } as const, turn = i % 2 ? 'копия Б' : 'копия А' as const;
    const from: Look['from'] = way === 'main' || (way === 'window' && at <= WINDOW) ? 'главный' : way === 'pin' ? 'копия Б' : way === 'token' ? (at >= lags[turn] ? turn : at >= FRESH ? 'копия А' : 'главный') : turn;
    return { at, from, seen: at >= lags[from] };
  });
}

/** Ключи по серверам. Хеш настоящий: FNV-1a с перемешиванием. */
export function hash(text: string) { let h = 0x811c9dc5; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193); h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0; }
export type Spot = 'mod' | 'ring';
export const KEYS = 10_000;
export function points(servers: number, virtual: number) { const list: { at: number; s: number }[] = []; for (let s = 0; s < servers; s++) for (let v = 0; v < virtual; v++) list.push({ at: hash(`server-${s}#${v}`), s }); return list.sort((a, b) => a.at - b.at); }
export function place(way: Spot, servers: number, virtual: number): Int32Array {
  const out = new Int32Array(KEYS), ring = way === 'ring' ? points(servers, virtual) : [];
  for (let k = 0; k < KEYS; k++) { const h = hash(`order:${k}`); if (way === 'mod') { out[k] = h % servers; continue; } let lo = 0, hi = ring.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ring[m].at < h) lo = m + 1; else hi = m; } out[k] = ring[lo % ring.length].s; }
  return out;
}
export function move(way: Spot, servers: number, virtual: number) {
  const was = place(way, servers, virtual), now = place(way, servers + 1, virtual), load = Array(servers + 1).fill(0); let moved = 0;
  for (let k = 0; k < KEYS; k++) { load[now[k]]++; if (was[k] !== now[k]) moved++; }
  return { moved: moved / KEYS, load, ideal: 1 / (servers + 1), skew: Math.max(...load) / (KEYS / (servers + 1)) };
}

/** Перегрузка: сервер успевает 1 000 в секунду, человек ждёт секунду. Каждый пятый запрос это покупка. */
export type Queue = 'long' | 'short' | 'last' | 'paid';
export const CAN = 1000, WAIT = 1, BUYS = 0.2;
export function shed(load: number, way: Queue) {
  const DT = 0.01, SPAN = 30, come = CAN * load * DT, cap = way === 'long' || way === 'last' ? Infinity : CAN * 0.1; let list: { at: number; buy: number; other: number }[] = [], good = 0, bought = 0, done = 0, waited = 0; const line: number[] = Array(SPAN).fill(0);
  for (let i = 0; i < SPAN / DT; i++) {
    const now = i * DT, c = { at: now, buy: come * BUYS, other: come * (1 - BUYS) }, size = list.reduce((s, x) => s + x.buy + x.other, 0);
    let room = cap - size; if (way === 'paid') { const b = Math.min(c.buy, room + list.reduce((s, x) => s + x.other, 0)); let push = b - Math.max(0, room); for (const x of list) { if (push <= 0) break; const cut = Math.min(push, x.other); x.other -= cut; push -= cut; } c.buy = b; room = Math.max(0, room - b); c.other = Math.min(c.other, room); } else if (come > room) { const k = Math.max(0, room) / come; c.buy *= k; c.other *= k; }
    list.push(c); let can = CAN * DT; const order = way === 'last' ? [...list].reverse() : list;
    const take = (x: typeof c, kind: 'buy' | 'other') => { const n = Math.min(can, x[kind]); x[kind] -= n; can -= n; done += n; const w = now - x.at; if (w < WAIT) { line[Math.floor(now)] += n; if (now >= 10) { good += n; waited += n * w; if (kind === 'buy') bought += n; } } };
    if (way === 'paid') { for (const x of order) take(x, 'buy'); for (const x of order) take(x, 'other'); }
    else for (const x of order) { const left = x.buy + x.other; if (left > can) { const k = can / left, buy = x.buy * k, other = x.other * k, rest = { at: x.at, buy: x.buy - buy, other: x.other - other }; x.buy = buy; x.other = other; take(x, 'buy'); take(x, 'other'); Object.assign(x, rest); } else { take(x, 'buy'); take(x, 'other'); } if (can <= 1e-9) break; }
    list = list.filter((x) => x.buy + x.other > 1e-9);
  }
  const span = SPAN - 10; return { good: good / span, line: line.map(Math.round), buys: bought / (CAN * load * BUYS * span), wait: good ? waited / good : 0 };
}

/** Оценка ёмкости: из людей и привычек получаем запросы, ядра, серверы и диск. */
export interface Plan { people: number; acts: number; peak: number; cpu: number; bytes: number }
export const DAY = 86_400, CORES = 8, KEEP = 0.6;
export function plan(p: Plan) { const mean = (p.people * p.acts) / DAY, top = mean * p.peak, cores = (top * p.cpu) / 1000 / KEEP; return { mean, top, cores, servers: Math.ceil(cores / CORES) + 1, year: p.people * p.acts * p.bytes * 365, net: top * p.bytes * 8 }; }
