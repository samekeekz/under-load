// Таблица из страниц по 8 мест. Строки не меняются на месте: update пишет новую версию, delete помечает старую.
export interface Version { id: number; v: number; xmin: number; xmax: number } // xmax 0: версия живая
export interface World { pages: (Version | null)[][]; xid: number; report: number; peak: number } // report: номер, с которого отчёт видит базу; 0 если закрыт
export const SLOTS = 8, ROWS = 12;
export function fresh(): World {
  const pages: World['pages'] = [[], []];
  for (let i = 0; i < SLOTS * 2; i++) pages[Math.floor(i / SLOTS)].push(i < ROWS ? { id: i + 1, v: 1, xmin: 1, xmax: 0 } : null);
  return { pages, xid: 2, report: 0, peak: 2 };
}
const copy = (w: World): World => ({ ...w, pages: w.pages.map((p) => p.map((s) => (s ? { ...s } : null))) });
export function change(w: World, ids: number[], remove = false): World {
  const n = copy(w), x = n.xid++;
  for (const id of ids) {
    const home = n.pages.findIndex((p) => p.some((s) => s?.id === id && !s.xmax)); if (home < 0) continue;
    const old = n.pages[home].find((s) => s?.id === id && !s.xmax)!; old.xmax = x; if (remove) continue;
    let to = n.pages[home].includes(null) ? home : n.pages.findIndex((p) => p.includes(null)); // сначала своя страница, потом любая с местом
    if (to < 0) to = n.pages.push(Array(SLOTS).fill(null)) - 1;
    n.pages[to][n.pages[to].indexOf(null)] = { id, v: old.v + 1, xmin: x, xmax: 0 };
  }
  n.peak = Math.max(n.peak, n.pages.length);
  return n;
}
export const dead = (w: World) => w.pages.flat().filter((s) => s?.xmax).length;
export const needed = (w: World, s: Version) => !!w.report && s.xmin < w.report && s.xmax >= w.report; // отчёт ещё видит эту версию
export function vacuum(w: World): World {
  const n = copy(w), horizon = n.report || n.xid; // убирать можно только то, что умерло раньше самого старого снимка
  n.pages = n.pages.map((p) => p.map((s) => (s?.xmax && s.xmax < horizon ? null : s)));
  while (n.pages.length > 1 && n.pages.at(-1)!.every((s) => !s)) n.pages.pop(); // пустой хвост файла возвращается системе
  return n;
}
