// Расчёты для дерева и составного индекса. Размеры как у Postgres: страница 8 КБ, запись индекса по bigint 16 байт и 4 байта указатель, заполнение 90 %.
export const LEAF = 366, INNER = 290; // INNER чуть меньше: заполнение внутренних страниц 70 %
export function depth(rows: number) { let pages = Math.ceil(rows / LEAF), levels = 1; while (pages > 1) { pages = Math.ceil(pages / INNER); levels++; } return levels; }
export const tablePages = (rows: number, perPage = 118) => Math.ceil(rows / perPage);

export interface Row { user: number; day: number }
export interface Cond { user?: number; userFrom?: number; day?: number; dayFrom?: number }
export const match = (r: Row, c: Cond) => (c.user === undefined || r.user === c.user) && (c.userFrom === undefined || r.user >= c.userFrom) && (c.day === undefined || r.day === c.day) && (c.dayFrom === undefined || r.day >= c.dayFrom);
export type Order = 'user-day' | 'day-user';
export const sorted = (rows: Row[], o: Order) => [...rows].sort((a, b) => (o === 'user-day' ? a.user - b.user || a.day - b.day : a.day - b.day || a.user - b.user));
// Какой непрерывный кусок отсортированного индекса придётся прочитать при одном спуске по дереву.
export function scan(rows: Row[], o: Order, c: Cond): { from: number; to: number } {
  const [eq1, ge1, eq2, ge2, a, b] = o === 'user-day' ? [c.user, c.userFrom, c.day, c.dayFrom, 'user', 'day'] as const : [c.day, c.dayFrom, c.user, c.userFrom, 'day', 'user'] as const;
  const inside = (r: Row) => {
    if (eq1 !== undefined) return r[a] === eq1 && (eq2 === undefined || r[b] === eq2) && (ge2 === undefined || r[b] >= ge2);
    return ge1 === undefined || r[a] >= ge1;
  };
  const from = rows.findIndex(inside);
  if (from < 0) return { from: 0, to: 0 };
  let to = from; while (to < rows.length && inside(rows[to])) to++;
  return { from, to };
}
