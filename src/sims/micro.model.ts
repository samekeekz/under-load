// Границы сервисов, цепочка вызовов и проверки здоровья.
export const MODULES = [['catalog', 'Каталог'], ['seats', 'Места'], ['orders', 'Заказы'], ['pay', 'Оплата'], ['mail', 'Письма'], ['reports', 'Отчёты']] as const;
export type Module = (typeof MODULES)[number][0];
export type Place = Record<Module, number>;
const CHANGES: [string, Module[]][] = [['танцпол без номеров мест', ['catalog', 'seats', 'orders']], ['промокод', ['catalog', 'orders', 'pay']], ['новое письмо', ['mail']]];
/** Что покупке нужно сразу, пока человек ждёт. Письма и отчёты в другом сервисе получают события. */
const NEED: Module[] = ['catalog', 'seats', 'pay'];
export function split(p: Place) {
  const at = (m: Module) => p[m], far = NEED.filter((m) => at(m) !== at('orders')), live = new Set([at('orders'), ...NEED.map(at)]);
  return { services: new Set(Object.values(p)).size, calls: far.length, oneTx: at('seats') === at('orders'), up: 0.999 ** live.size, changes: CHANGES.map(([name, ms]) => ({ name, n: new Set(ms.map(at)).size })), heavy: live.has(at('reports')), mail: live.has(at('mail')) };
}

export const LINKS = [['seats', 'Места', 40], ['pay', 'Оплата', 300], ['mail', 'Письма', 250], ['bonus', 'Бонусы', 60]] as const;
export type Link = (typeof LINKS)[number][0];
export interface Wire { event: boolean; down: boolean }
export const WAIT = 2000;
export function chain(w: Record<Link, Wire>) {
  let ms = 20, broke: Link | undefined; const fate: Record<string, 'done' | 'later' | 'queued' | 'failed' | 'never'> = {};
  for (const [id, , cost] of LINKS) if (!w[id].event) { if (broke) { fate[id] = 'never'; continue; } if (w[id].down) { broke = id; ms += WAIT; fate[id] = 'failed'; } else { ms += cost; fate[id] = 'done'; } }
  for (const [id] of LINKS) if (w[id].event) fate[id] = broke ? 'never' : w[id].down ? 'queued' : 'later'; // событие пишут вместе с заказом, поэтому упавшая покупка его не создаёт
  return { ms, broke, fate, up: 0.999 ** (1 + LINKS.filter(([id]) => !w[id].event).length) };
}

export type Check = 'none' | 'self' | 'db';
export const PODS = 4, BOOT = 25, PERIOD = 10, FAILS = 3, DB: [number, number] = [30, 75], STUCK = 120, END = 200, CACHED = 0.6;
/** Доля удачных ответов по секундам. Афиша (60 % запросов) живёт в памяти пода, покупке нужна база. На 120-й секунде один под зависает. */
export function health(live: Check, ready: Check) {
  const pods = Array.from({ length: PODS }, (_, i) => ({ up: -100, bad: 0, off: false, miss: 0, stuck: false, restarts: 0, shift: i * 2 })), ok: number[] = []; let restarts = 0, cachedDown = 0;
  for (let t = 0; t < END; t++) {
    const db = t < DB[0] || t >= DB[1]; if (t === STUCK) pods[0].stuck = true;
    for (const p of pods) {
      const booted = t >= p.up + BOOT, good = (c: Check) => (c === 'none' ? true : booted && !p.stuck && (c === 'self' || db));
      if ((t + p.shift) % PERIOD === 0) {
        // проверка живости во время старта не идёт: её держит startupProbe
        if (live !== 'none' && booted) { p.bad = good(live) ? 0 : p.bad + 1; if (p.bad >= FAILS) { p.up = t; p.bad = 0; p.stuck = false; p.restarts++; restarts++; p.off = ready !== 'none'; p.miss = 0; } }
        if (ready !== 'none') { if (good(ready) && t >= p.up + BOOT) { p.off = false; p.miss = 0; } else if (++p.miss >= FAILS || !booted) p.off = true; }
      }
    }
    const serving = pods.filter((p) => !p.off); let share = 0;
    if (serving.length) for (const p of serving) { const alive = t >= p.up + BOOT && !p.stuck; share += (alive ? CACHED + (db ? 1 - CACHED : 0) : 0) / serving.length; }
    ok.push(Math.round(share * 100)); if (share < CACHED - 1e-9) cachedDown++;
  }
  return { ok, restarts, cachedDown, stuck: pods[0].stuck };
}
