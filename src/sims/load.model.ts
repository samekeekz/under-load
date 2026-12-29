// Учебная модель главной страницы: три узла подряд, каждый — очередь M/M/c (формула Эрланга C).
// Считаем среднее: для таких очередей подряд оно складывается точно, а перцентили складывать нельзя.
export interface Fixes { index: boolean; queue: boolean; copies: boolean; cache: boolean }
export interface Station { id: 'app' | 'db' | 'pay'; name: string; servers: number; ms: number; share: number }
export function stations(f: Fixes): Station[] {
  return [
    { id: 'app', name: 'Приложение', servers: f.copies ? 128 : 8, ms: 8, share: 1 },
    { id: 'db', name: 'Postgres', servers: 16, ms: f.index ? 4 : 40, share: f.cache ? 0.1 : 1 },
    { id: 'pay', name: 'Оплата', servers: 50, ms: 100, share: f.queue ? 0 : 1 },
  ];
}
export const capacity = (s: Station) => (s.share ? (s.servers * 1000) / s.ms / s.share : Infinity);
export const limit = (list: Station[]) => Math.min(...list.map(capacity));
export function erlangC(c: number, load: number) { // вероятность ждать
  if (load >= c) return 1;
  let b = 1; for (let k = 1; k <= c; k++) b = (load * b) / (k + load * b);
  const rho = load / c; return b / (1 - rho + rho * b);
}
export function visit(s: Station, rps: number) {
  const lambda = rps * s.share, load = (lambda * s.ms) / 1000, use = load / s.servers;
  if (!s.share) return { use: 0, mean: 0, growth: 0 };
  if (use >= 1) return { use, mean: Infinity, growth: (use - 1) * capacity(s) * s.share };
  const wait = erlangC(s.servers, load), free = (s.servers * 1000) / s.ms - lambda; // свободных обслуживаний в секунду
  return { use, mean: s.ms + (wait / free) * 1000, growth: 0 };
}
export const total = (f: Fixes, rps: number) => stations(f).reduce((sum, s) => sum + visit(s, rps).mean, 0);
