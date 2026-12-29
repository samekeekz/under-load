// Отставание группы. Партицию читает ровно один обработчик, один обработчик может читать несколько.
export const BACKLOG = 120_000;
export interface Reader { id: number; parts: number[]; inflow: number; capacity: number }
export function group(parts: number, readers: number, rate: number, ms: number) {
  const list: Reader[] = Array.from({ length: readers }, (_, id) => ({ id, parts: [], inflow: 0, capacity: 1000 / ms })), base = Math.floor(parts / readers), more = parts % readers; let next = 0;
  for (const r of list) { const n = base + (r.id < more ? 1 : 0); for (let i = 0; i < n; i++) r.parts.push(next++); r.inflow = (rate * n) / parts; }
  const busy = list.filter((r) => r.parts.length), idle = readers - busy.length, grows = busy.some((r) => r.inflow >= r.capacity);
  const drain = grows ? Infinity : Math.max(...busy.map((r) => ((BACKLOG / parts) * r.parts.length) / (r.capacity - r.inflow)));
  const after = busy.reduce((s, r) => s + Math.max(0, (BACKLOG / parts) * r.parts.length + (r.inflow - r.capacity) * 600), 0);
  return { list, idle, grows, drain, after };
}
