// Слоты Redis Cluster: CRC16 (XMODEM) от ключа или от куска в фигурных скобках, по модулю 16384. Номера сверены с CLUSTER KEYSLOT.
export const SLOTS = 16384;
export function crc16(s: string) {
  let c = 0; for (const b of new TextEncoder().encode(s)) { c ^= b << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff; } return c;
}
/** Что именно хешируют: содержимое первых {…}, если оно не пустое. */
export function hashed(key: string) { const a = key.indexOf('{'), b = a < 0 ? -1 : key.indexOf('}', a + 1); return b > a + 1 ? key.slice(a + 1, b) : key; }
export const slot = (key: string) => crc16(hashed(key)) % SLOTS;
/** Узлы делят слоты подряд и поровну. */
export const node = (s: number, nodes: number) => Math.floor((s * nodes) / SLOTS);
