// Горячий ключ истекает через 2 секунды после начала. Каждый промах идёт в базу: очередь за соединением, потом ядра поровну между запросами.
export type Guard = 'none' | 'process' | 'lock' | 'early';
export interface Storm { points: number[]; queries: number; peak: number; worst: number; calm: number }
export const CORES = 16, POOL = 100, APPS = 4, EXPIRES = 2000, SPAN = 12_000;
const TICK = 5, EVERY = 250;

export function storm(rps: number, work: number, guard: Guard): Storm {
  let fresh = false, sum = 0, worst = 0, peak = 0, queries = 0, done = 0;
  const running: { left: number; born: number; app: number }[] = [], waiting: { left: number; born: number; app: number }[] = [], asleep: { born: number; app: number }[] = [], points: number[] = [], flying = new Set<number>();
  const ask = (born: number, app: number) => { queries++; waiting.push({ left: work, born, app }); };
  let quiet = -1, most = 0, refreshed = guard !== 'early';
  for (let t = 0; t < SPAN + 60_000 && (t < SPAN || running.length + waiting.length); t += TICK) {
    // раннее обновление: один фоновый запрос за секунду до срока, все пока читают старое
    if (!refreshed && t >= EXPIRES - 1000) { refreshed = true; ask(-1, 0); }
    const expired = t >= EXPIRES && !fresh;
    if (t < SPAN) for (sum += (rps * TICK) / 1000; sum >= 1; sum--) {
      const app = done++ % APPS; if (!expired || guard === 'early') continue;
      const who = guard === 'none' ? -1 : guard === 'process' ? app : 0;
      if (who < 0) ask(t, app); else if (flying.has(who)) asleep.push({ born: t, app: who }); else { flying.add(who); ask(t, who); }
    }
    while (running.length < POOL && waiting.length) running.push(waiting.shift()!);
    const share = TICK * Math.min(1, CORES / Math.max(1, running.length));
    for (let i = running.length - 1; i >= 0; i--) if ((running[i].left -= share) <= 0) {
      const [q] = running.splice(i, 1); fresh = true; if (q.born >= 0) worst = Math.max(worst, t + TICK - q.born);
      if (guard !== 'none') for (let k = asleep.length - 1; k >= 0; k--) if (asleep[k].app === q.app) worst = Math.max(worst, t + TICK - asleep.splice(k, 1)[0].born);
    }
    const inside = running.length + waiting.length; peak = Math.max(peak, inside); if (inside) quiet = t + TICK;
    most = Math.max(most, inside); if (t < SPAN && t % EVERY === 0) { points.push(most); most = 0; } // самый полный миг за четверть секунды
  }
  return { points, queries, peak, worst, calm: quiet < EXPIRES ? 0 : quiet - EXPIRES };
}
