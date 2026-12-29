// Четыре ограничителя на одном и том же трафике. Время в секундах, предел LIMIT запросов за WINDOW секунд.
export const LIMIT = 10, WINDOW = 60, SPAN = 180;
export type Algo = 'fixed' | 'log' | 'counter' | 'bucket';
export const ALGOS: Record<Algo, string> = { fixed: 'окно по минутам', log: 'журнал запросов', counter: 'скользящий счётчик', bucket: 'ведро с жетонами' };

export function decide(algo: Algo, times: number[]): boolean[] {
  const windows = new Map<number, number>(); let log: number[] = [], tokens = LIMIT, last = 0;
  return times.map((t) => {
    const w = Math.floor(t / WINDOW), here = windows.get(w) ?? 0;
    if (algo === 'fixed') { windows.set(w, here + 1); return here < LIMIT; }
    if (algo === 'log') { log = log.filter((x) => x > t - WINDOW); if (log.length >= LIMIT) return false; log.push(t); return true; }
    // доля прошлого окна, которая ещё попадает в последнюю минуту
    if (algo === 'counter') { const part = 1 - (t % WINDOW) / WINDOW; if ((windows.get(w - 1) ?? 0) * part + here >= LIMIT) return false; windows.set(w, here + 1); return true; }
    tokens = Math.min(LIMIT, tokens + ((t - last) * LIMIT) / WINDOW); last = t; if (tokens < 1 - 1e-9) return false; tokens -= 1; return true;
  });
}
/** Два всплеска: по size запросов за пять секунд. */
export const traffic = (first: number, second: number, size: number) => [first, second].sort((a, b) => a - b).flatMap((at) => Array.from({ length: size }, (_, i) => at + (i * 5) / size));
/** Больше всего пропущенных за любые WINDOW секунд подряд. */
export const densest = (times: number[], ok: boolean[]) => { const pass = times.filter((_, i) => ok[i]); return Math.max(0, ...pass.map((t) => pass.filter((x) => x >= t && x < t + WINDOW).length)); };
