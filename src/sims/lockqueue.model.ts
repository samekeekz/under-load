// Очередь за таблицей, как её ведёт Postgres: запрос ждёт, если мешает тем, кто уже держит замок, ИЛИ тем, кто встал в очередь раньше.
export type Mode = 'AccessShare' | 'RowExclusive' | 'ShareUpdateExclusive' | 'Share' | 'AccessExclusive';
export interface Req { id: number; mode: Mode; what: string }
const CLASH: Record<Mode, Mode[]> = {
  AccessShare: ['AccessExclusive'],
  RowExclusive: ['Share', 'AccessExclusive'],
  ShareUpdateExclusive: ['ShareUpdateExclusive', 'Share', 'AccessExclusive'],
  Share: ['RowExclusive', 'ShareUpdateExclusive', 'AccessExclusive'],
  AccessExclusive: ['AccessShare', 'RowExclusive', 'ShareUpdateExclusive', 'Share', 'AccessExclusive'],
};
export const clash = (a: Mode, b: Mode) => CLASH[a].includes(b);
export interface Desk { held: Req[]; queue: Req[] }
export const empty: Desk = { held: [], queue: [] };
export function ask(d: Desk, r: Req): Desk {
  return [...d.held, ...d.queue].some((x) => clash(r.mode, x.mode)) ? { ...d, queue: [...d.queue, r] } : { ...d, held: [...d.held, r] };
}
export function leave(d: Desk, id: number): Desk {
  const held = d.held.filter((x) => x.id !== id), wait: Req[] = [];
  for (const r of d.queue) if (r.id !== id) [...held, ...wait].some((x) => clash(r.mode, x.mode)) ? wait.push(r) : held.push(r); // очередь разбирают по порядку
  return { held, queue: wait };
}
export const because = (d: Desk, r: Req) => { const before = d.queue.slice(0, d.queue.findIndex((x) => x.id === r.id)); return d.held.find((x) => clash(r.mode, x.mode)) ?? before.find((x) => clash(r.mode, x.mode)); };
