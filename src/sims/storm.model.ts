// Шторм повторов. Сервер берёт 1 000 запросов в секунду, приходит 800. С 10-й по 15-ю секунду он в десять раз медленнее.
// Числа и поведение сверены с программой на .NET (SemaphoreSlim на 50 мест, Polly): запись её прогонов лежит в tests/storm.json.
export type Pause = 'now' | 'jitter';
export type Guard = 'none' | 'budget' | 'breaker' | 'bound';
export interface StormRun { good: number[]; load: number[]; lost: number; back?: number }
export const BASE = 800, POWER = 1000, SICK = 100, FROM = 10, TO = 15, SPAN = 50;
const DT = 0.05, QUEUE = 200, REST = 3;

export function retryStorm(timeout: number, retries: number, pause: Pause, guard: Guard): StormRun {
  const good = Array(SPAN).fill(0), load = Array(SPAN).fill(0), ticks = Math.round(SPAN / DT), later: Map<number, { n: number; attempt: number }[]> = new Map();
  let queue: { born: number; n: number; attempt: number; gone: boolean }[] = [], waiting = 0, lost = 0, tokens = 100, open = -1, probe = false; const seen: { ok: number; bad: number }[] = [];
  const fail = (n: number, attempt: number, tick: number) => {
    let again = attempt < retries ? n : 0; if (guard === 'budget') { again = Math.min(again, tokens); tokens -= again; } lost += n - again; if (again < 1e-6) return;
    const base = pause === 'now' ? DT : 0.5 * 2 ** attempt, at = pause === 'now' ? [1] : [0.6, 0.9, 1.1, 1.4]; for (const k of at) { const t = tick + Math.max(1, Math.round((base * k) / DT)); later.set(t, [...(later.get(t) ?? []), { n: again / at.length, attempt: attempt + 1 }]); }
  };
  for (let i = 0; i < ticks; i++) {
    const now = i * DT, sec = Math.floor(now + 1e-9), score = { ok: 0, bad: 0 }; seen.push(score); if (seen.length > 2 / DT) seen.shift();
    if (guard === 'budget') tokens = Math.min(100, tokens + BASE * DT * 0.1);
    // кто ждал дольше таймаута, ушёл; его запрос остаётся в очереди, сервер об этом не знает
    for (const c of queue) if (!c.gone && now - c.born >= timeout - 1e-9) { c.gone = true; score.bad += c.n; fail(c.n, c.attempt, i); }
    if (guard === 'breaker') {
      const ok = seen.reduce((s, x) => s + x.ok, 0), bad = seen.reduce((s, x) => s + x.bad, 0);
      if (open < 0 && !probe && ok + bad > 100 && bad / (ok + bad) >= 0.5) { open = now + REST; seen.length = 0; }
      if (open >= 0 && now >= open) { open = -1; probe = true; queue.push({ born: now, n: 1, attempt: retries, gone: false }); waiting++; load[sec]++; }
    }
    const come = [{ n: BASE * DT, attempt: 0 }, ...(later.get(i) ?? [])]; later.delete(i);
    for (const c of come) {
      if (open >= 0 || probe) { lost += c.n; continue; } // предохранитель разомкнут: отказ сразу, сервер не трогаем
      load[sec] += c.n; if (guard === 'bound') { const fit = Math.max(0, Math.min(c.n, QUEUE - waiting)); if (c.n - fit > 1e-6) { score.bad += c.n - fit; fail(c.n - fit, c.attempt, i); } c.n = fit; }
      if (c.n > 1e-6) { queue.push({ born: now, n: c.n, attempt: c.attempt, gone: false }); waiting += c.n; }
    }
    let can = (now >= FROM && now < TO ? SICK : POWER) * DT;
    for (const c of queue) { if (can <= 0) break; const take = Math.min(can, c.n); can -= take; c.n -= take; waiting -= take; if (!c.gone) { good[sec] += take; score.ok += take; if (probe) { probe = false; seen.length = 0; } } else if (probe && c.attempt === retries && c.n < 1e-6 && c.born >= now - timeout - DT * 2 && c.born > TO) probe = false; }
    if (probe && !queue.some((c) => !c.gone && c.n > 1e-6)) { probe = false; open = now + REST; } // проба не ответила вовремя
    queue = queue.filter((c) => c.n > 1e-6);
  }
  let back: number | undefined; for (let s = SPAN - 1; s >= TO && good[s] >= BASE * 0.95; s--) back = s;
  return { good: good.map(Math.round), load: load.map(Math.round), lost: Math.round(lost), back };
}
