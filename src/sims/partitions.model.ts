// Как ключ выбирает партицию. .NET (librdkafka) берёт CRC32, Java берёт murmur2: оба сверены с настоящей Kafka 4.3.
export type Hash = 'net' | 'java';
export type Key = 'none' | 'concert' | 'order';
const bytes = (s: string) => new TextEncoder().encode(s);
export function crc32(s: string) { let c = ~0; for (const b of bytes(s)) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; }
export function murmur2(s: string) {
  const d = bytes(s), m = 0x5bd1e995; let h = 0x9747b28c ^ d.length, i = 0;
  for (; i + 4 <= d.length; i += 4) { let k = d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24); k = Math.imul(k, m); k ^= k >>> 24; k = Math.imul(k, m); h = Math.imul(h, m) ^ k; }
  const left = d.length - i; if (left > 2) h ^= d[i + 2] << 16; if (left > 1) h ^= d[i + 1] << 8; if (left > 0) { h ^= d[i]; h = Math.imul(h, m); }
  h ^= h >>> 13; h = Math.imul(h, m); return (h ^ (h >>> 15)) >>> 0;
}
export const partition = (key: string, parts: number, hash: Hash) => (hash === 'net' ? crc32(key) : murmur2(key) & 0x7fffffff) % parts;

export const STEPS = ['создан', 'оплачен', 'выдан'];
export interface Event { order: number; concert: number; step: number; part: number; done: number; broken: boolean }
const ORDERS: [number, number][] = [[41, 7], [42, 7], [43, 7], [44, 7], [45, 8]];
/** Шаги всех заказов идут вперемешку: сначала все созданы, потом все оплачены, потом выданы. Партиции читают независимо, у каждой своё отставание. */
export function route(key: Key, parts: number, hash: Hash, grow: boolean): { events: Event[]; parts: number } {
  const events: Event[] = [], total = grow ? parts + 1 : parts, busy = Array.from({ length: total }, (_, p) => (total - 1 - p) * 4); let n = 0;
  for (let step = 0; step < 3; step++) for (const [order, concert] of ORDERS) {
    const now = grow && step > 0 ? total : parts, part = key === 'none' ? n % now : partition(key === 'order' ? `order-${order}` : `concert-${concert}`, now, hash);
    busy[part] = Math.max(busy[part], n) + 1; events.push({ order, concert, step, part, done: busy[part], broken: false }); n++;
  }
  for (const e of events) e.broken = events.some((x) => x.order === e.order && x.step < e.step && x.done > e.done);
  return { events, parts: total };
}
