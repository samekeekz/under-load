// Десять сообщений одной партиции и две беды: одно сообщение не обработать никогда, или соседний сервис лежит 30 секунд.
export type Trouble = 'poison' | 'outage';
export type Rule = 'forever' | 'dlq' | 'skip' | 'topic' | 'smart';
export const RULES: Record<Rule, string> = { forever: 'повторять на месте', skip: 'записать в журнал и дальше', dlq: '3 попытки и в DLQ', topic: 'топик повторов', smart: 'смотреть на ошибку' };
export const COUNT = 10, POISON = 3, DOWN: [number, number] = [2, 32], TWINS: [number, number] = [3, 6], END = 600;
export interface Fate { id: number; at: number; state: 'done' | 'dlq' | 'lost' | 'stuck' | 'behind' }
/** Каждая попытка длится секунду. Паузы между попытками: 1, 2, 4, 8, 8… секунд. */
export function run(rule: Rule, trouble: Trouble): { fates: Fate[]; healthy: number; order: boolean; last: number } {
  const fates: Fate[] = [], later: { id: number; due: number; tries: number }[] = []; let t = 0;
  const ok = (id: number, at: number) => (trouble === 'poison' ? id !== POISON : at + 1 <= DOWN[0] || at >= DOWN[1]);
  const end = (id: number, state: Fate['state'], at = t) => fates.push({ id, at, state });
  for (let id = 1; id <= COUNT; id++) {
    if (t >= END) { end(id, 'behind', END); continue; }
    for (let tries = 1; ; tries++) {
      const good = ok(id, t); t++; if (good) { end(id, 'done'); break; }
      if (rule === 'skip') { end(id, 'lost'); break; }
      if (rule === 'topic') { later.push({ id, due: t + 30, tries: 1 }); break; }
      if ((rule === 'dlq' && tries === 3) || (rule === 'smart' && trouble === 'poison')) { end(id, 'dlq'); break; }
      t += Math.min(8, 2 ** (tries - 1)); if (t >= END) { end(id, 'stuck', END); break; }
    }
  }
  // отдельный обработчик топика повторов: пауза 30 секунд, всего три попытки
  for (let free = 0, m; (m = later.shift()); ) { const at = Math.max(free, m.due); free = at + 1; if (ok(m.id, at)) end(m.id, 'done', free); else if (m.tries === 2) end(m.id, 'dlq', free); else later.push({ id: m.id, due: free + 30, tries: m.tries + 1 }); }
  fates.sort((a, b) => a.id - b.id); const f = (id: number) => fates[id - 1], sick = trouble === 'poison' ? POISON : 0;
  const order = !(f(TWINS[1]).state === 'done' && (f(TWINS[0]).state !== 'done' || f(TWINS[0]).at > f(TWINS[1]).at));
  return { fates, healthy: fates.filter((x) => x.id !== sick && x.state === 'done').length, order, last: Math.max(0, ...fates.filter((x) => x.state === 'done').map((x) => x.at)) };
}
