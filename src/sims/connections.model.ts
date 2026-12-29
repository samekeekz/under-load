// Пул соединений. Опорные точки сняты pgbench на Postgres 16 (ноутбук, 10 ядер, запись с fsync): соединений, транзакций в секунду, мс на транзакцию.
export const MEASURED: [connections: number, tps: number, ms: number][] = [[1, 2366, 0.42], [4, 5264, 0.76], [16, 8772, 1.8], [32, 12139, 2.6], [64, 11573, 5.5], [128, 11066, 11.6], [256, 6550, 39]];
export const LIMIT = 300; // max_connections
export function dbTps(n: number) {
  const m = MEASURED; if (n <= 1) return m[0][1] * n;
  for (let i = 1; i < m.length; i++) if (n <= m[i][0]) { const [a, y] = m[i - 1], [b, z] = m[i], k = (Math.log(n) - Math.log(a)) / (Math.log(b) - Math.log(a)); return y + (z - y) * k; }
  return m.at(-1)![1] * (256 / n);
}
export interface Setup { apps: number; pool: number; hold: number; bouncer: boolean } // hold: сколько мс код держит соединение без дела (зовёт чужой сервис внутри транзакции)
// Час пик: желающих больше, чем соединений, поэтому заняты все. Каждое либо работает в базе, либо простаивает по вине кода.
export function connections({ apps, pool, hold, bouncer }: Setup) {
  const asked = apps * pool, cap = Math.min(asked, bouncer ? 40 : LIMIT); let busy = cap;
  for (let i = 0; i < 60; i++) { const work = (busy / dbTps(busy)) * 1000; busy = busy * 0.5 + 0.5 * Math.max(0.02, (cap * work) / (work + hold)); }
  const tps = dbTps(busy);
  return { asked, refused: !bouncer && asked > LIMIT, tps: Math.round(tps), idle: Math.round(((cap - busy) / cap) * 100), ms: (busy / tps) * 1000 + hold };
}
