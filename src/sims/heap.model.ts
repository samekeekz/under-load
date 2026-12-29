// Куча с тремя поколениями. Объект живёт, пока на него кто-то ссылается; сборка поколения N смотрит только поколения 0…N.
export interface Obj { id: number; gen: 0 | 1 | 2; alive: boolean; cached: boolean }
export interface Heap { objs: Obj[]; next: number; gcs: [number, number, number]; moved: number; pause: number; freed: number }
export const GEN0 = 16;
export const fresh = (): Heap => ({ objs: [], next: 1, gcs: [0, 0, 0], moved: 0, pause: 0, freed: 0 });
export function collect(h: Heap, gen: 0 | 1 | 2): Heap {
  const seen = h.objs.filter((o) => o.gen <= gen), live = seen.filter((o) => o.alive);
  const gcs = [...h.gcs] as Heap['gcs']; gcs[gen]++;
  // цена сборки это обход и перенос живых; мёртвые ничего не стоят
  return { ...h, gcs, moved: h.moved + live.length, pause: live.length, freed: h.freed + seen.length - live.length, objs: h.objs.filter((o) => o.gen > gen || o.alive).map((o) => (o.gen <= gen ? { ...o, gen: Math.min(2, o.gen + 1) as Obj['gen'] } : o)) };
}
function add(h: Heap, alive: boolean, cached: boolean): Heap {
  const n = h.objs.filter((o) => o.gen === 0).length >= GEN0 ? collect(h, h.gcs[0] % 4 === 3 ? 1 : 0) : h; // поколение 0 заполнилось, сборка сама
  return { ...n, objs: [...n.objs, { id: n.next, gen: 0, alive, cached }], next: n.next + 1 };
}
export function request(h: Heap): Heap { let n = h; for (let i = 0; i < 5; i++) n = add(n, false, false); return n; }
export const cache = (h: Heap): Heap => add(h, true, true);
export const evict = (h: Heap): Heap => { const o = h.objs.find((x) => x.cached && x.alive); return o ? { ...h, objs: h.objs.map((x) => (x === o ? { ...x, alive: false } : x)) } : h; };
