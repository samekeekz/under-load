// Сколько запросов, строк и времени стоит загрузить список с вложенными коллекциями. Счёт запросов и строк точный, время расчётное.
export type Way = 'loop' | 'include' | 'split' | 'project';
export interface Setup { parents: number; orders: number; reviews: number; ping: number } // ping: мс на дорогу до базы и обратно
export function cost(way: Way, { parents: p, orders: o, reviews: r, ping }: Setup) {
  const queries = way === 'loop' ? 1 + 2 * p : way === 'split' ? 3 : 1;
  const rows = way === 'include' ? p * Math.max(o, 1) * Math.max(r, 1) : way === 'project' ? p : p + p * o + p * r;
  const width = way === 'include' ? 160 : way === 'project' ? 60 : 80; // байт на строку: у соединения каждая строка несёт и концерт, и заказ, и отзыв
  return { queries, rows, kb: Math.round((rows * width) / 1024), ms: queries * (ping + 0.3) + rows * 0.003 };
}
