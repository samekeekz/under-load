// Записано на Kafka 4.3 с Confluent.Kafka 2.16: тема из шести партиций, работают А и Б, на 9-й секунде приходит В, на 18-й уходит.
export type Proto = 'range' | 'coop' | 'consumer';
type Row = [t: number, who: 'А' | 'Б' | 'В', got: boolean, parts: number[]];
export const TITLES: Record<Proto, string> = { range: 'все отдают всё', coop: 'только переезжающие', consumer: 'новый протокол' };
export const TAPE: Record<Proto, Row[]> = {
  range: [[0.1, 'А', true, [3, 4, 5]], [0.1, 'Б', true, [0, 1, 2]], [9.21, 'А', false, [3, 4, 5]], [9.22, 'Б', false, [0, 1, 2]], [9.22, 'В', true, [4, 5]], [9.22, 'Б', true, [0, 1]], [9.22, 'А', true, [2, 3]], [18.04, 'В', false, [4, 5]], [18.33, 'Б', false, [0, 1]], [18.35, 'А', false, [2, 3]], [18.35, 'А', true, [3, 4, 5]], [18.35, 'Б', true, [0, 1, 2]]],
  coop: [[0.09, 'А', true, [0, 2, 4]], [0.1, 'Б', true, [1, 3, 5]], [9.23, 'А', false, [0]], [9.23, 'Б', false, [1]], [12.28, 'В', true, [0, 1]], [18.04, 'В', false, [0, 1]], [18.37, 'А', true, [1]], [18.38, 'Б', true, [0]]],
  consumer: [[0.11, 'А', true, [0, 1, 2, 3, 4, 5]], [5.12, 'А', false, [3, 4, 5]], [9.09, 'В', true, [5]], [10.08, 'Б', true, [3, 4]], [10.14, 'А', false, [2]], [14.1, 'В', true, [2]], [18.03, 'В', false, [2, 5]], [20.1, 'Б', true, [2]], [20.15, 'А', true, [5]]],
};
export const FROM = 8, TO = 22, JOIN = 9;
export interface Piece { who?: string; from: number; to: number }
export function lanes(p: Proto): Piece[][] {
  return Array.from({ length: 6 }, (_, n) => {
    const out: Piece[] = [{ from: 0, to: TO }];
    for (const [t, who, got, parts] of TAPE[p]) if (parts.includes(n)) { out.at(-1)!.to = t; out.push({ who: got ? who : undefined, from: t, to: TO }); }
    return out.filter((x) => x.to > Math.max(x.from, FROM)).map((x) => ({ ...x, from: Math.max(FROM, x.from) }));
  });
}
/** Сколько партиций остановилось из-за прихода и ухода В и самая долгая остановка. */
export function pause(p: Proto) {
  const all = lanes(p).map((l) => l.filter((x) => !x.who && x.from >= JOIN).reduce((s, x) => Math.max(s, x.to - x.from), 0));
  const touched = Array.from({ length: 6 }, (_, n) => TAPE[p].some(([t, , got, parts]) => !got && t >= JOIN && parts.includes(n)));
  return { touched: touched.filter(Boolean).length, worst: Math.max(...all) };
}
