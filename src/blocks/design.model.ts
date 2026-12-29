// Блок «собери схему»: выбираешь решения, схема меняется, испытания показывают, что держит, а что ломается.
// Условие: «cache=redis/memory, key=seq» значит «кэш один из двух И ключ счётчиком»; «*» подходит всегда. У испытания срабатывает первое подошедшее правило.
export type When = [string, string[]][];
export interface Node { id: string; col: number; row: number; name: string; sub: string; when: When }
export interface Wire { from: string; to: string; event: boolean; text: string; when: When }
export interface Choice { id: string; text: string; options: { id: string; text: string }[] }
export interface Case { text: string; rules: { ok: boolean; when: When; say: string }[] }
export type Picks = Record<string, string>;
export const match = (when: When, picks: Picks) => when.every(([k, list]) => list.includes(picks[k]));
export const judge = (cases: Case[], picks: Picks) => cases.map((c) => c.rules.find((r) => match(r.when, picks))!);
/** Узел ещё под вопросом: решённое ему не противоречит, но решено не всё. */
export const open = (when: When, picks: Picks) => when.some(([k]) => !picks[k]) && when.every(([k, list]) => !picks[k] || list.includes(picks[k]));
export const every = (choices: Choice[]): Picks[] => choices.reduce<Picks[]>((all, c) => all.flatMap((p) => c.options.map((o) => ({ ...p, [c.id]: o.id }))), [{}]);

export interface Box { x: number; y: number; w: number; h: number }
/** Широкая раскладка идёт слева направо, узкая сверху вниз. */
export const WIDE = { dx: 222, dy: 100, w: 132, h: 54 }, TALL = { dx: 120, dy: 92, w: 96, h: 48 };
export const box = (n: { col: number; row: number }, tall: boolean): Box => { const g = tall ? TALL : WIDE, a = tall ? n.row : n.col, b = tall ? n.col : n.row; return { x: a * g.dx + 4, y: b * g.dy + 6, w: g.w, h: g.h }; };
/** Отрезок от края до края двух прямоугольников по линии центров. */
export function span(a: Box, b: Box): [number, number, number, number] {
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2, dx = bx - ax, dy = by - ay;
  const out = (r: Box) => Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity), s = out(a), e = 1 - out(b);
  return [ax + dx * s, ay + dy * s, ax + dx * e, ay + dy * e];
}
/** Проходит ли отрезок через чужой прямоугольник: так стрелка врала бы, через кого идёт вызов. */
export function crosses([x1, y1, x2, y2]: [number, number, number, number], r: Box) {
  let lo = 0, hi = 1; for (const [p, d, min, max] of [[x1, x2 - x1, r.x - 3, r.x + r.w + 3], [y1, y2 - y1, r.y - 3, r.y + r.h + 3]]) { if (!d) { if (p < min || p > max) return false; continue; } const a = (min - p) / d, b = (max - p) / d; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); }
  return lo < hi;
}
