// Партиция на трёх узлах: кто ведущий, у кого копия, что подтверждено продюсеру. Правила Kafka с unclean.leader.election.enable=false.
export interface Broker { log: number[]; up: boolean }
export interface Cluster { nodes: Broker[]; lead: number; isr: number[]; next: number; acked: number[]; waiting: number[]; refused: number; lost: number[]; min: number; few?: number[]; say: string }
export type Acks = 'one' | 'all';
const NAME = ['первый', 'второй', 'третий'], list = (a: number[]) => a.map((x) => '№' + x).join(', ');
export const fresh = (): Cluster => ({ nodes: [0, 1, 2].map(() => ({ log: [], up: true })), lead: 0, isr: [0, 1, 2], next: 1, acked: [], waiting: [], refused: 0, lost: [], min: 1, say: 'Три узла, ведущий первый. Отправь сообщение.' });
const copy = (c: Cluster): Cluster => ({ ...c, nodes: c.nodes.map((n) => ({ log: [...n.log], up: n.up })), isr: [...c.isr], acked: [...c.acked], waiting: [...c.waiting], lost: [...c.lost] });
/** Подтверждаем то, что уже лежит у всех, кто числится синхронным. Синхронных стало меньше min: Kafka отвечает отказом, хотя запись и лежит в журнале. */
const confirm = (c: Cluster) => { const done = c.waiting.filter((m) => c.isr.every((i) => c.nodes[i].log.includes(m))); c.waiting = c.waiting.filter((m) => !done.includes(m)); if (c.isr.length >= c.min) { c.acked.push(...done); return done; } c.few = done; c.refused += done.length; return []; };
const few = (c: Cluster) => { const f = c.few ?? []; delete c.few; return f.length ? ` На ${list(f)} ответ NotEnoughReplicasAfterAppend: запись есть, но копий осталось меньше ${c.min}. Продюсер отправит её снова.` : ''; };

export function send(was: Cluster, acks: Acks, min: number): Cluster {
  const c = copy(was); if (c.lead < 0) { c.refused++; c.say = 'Ведущего нет, партиция недоступна. Продюсер ждёт и повторяет.'; return c; }
  if (acks === 'all' && c.isr.length < min) { c.refused++; c.say = `Отказ NotEnoughReplicas: синхронных копий ${c.isr.length}, а нужно ${min}. Продюсер знает, что не записано.`; return c; }
  c.min = min; const m = c.next++; c.nodes[c.lead].log.push(m);
  if (acks === 'one') { c.acked.push(m); c.say = `№${m} записал ведущий и сразу подтвердил. Копий пока нет.`; }
  else { c.waiting.push(m); c.say = confirm(c).length ? `№${m} подтверждено: синхронный узел остался один, он и есть «все».` : `№${m} записал ведущий, но ответа ещё нет: ждём копии.`; }
  return c;
}
export function replicate(was: Cluster): Cluster {
  const c = copy(was); if (c.lead < 0) { c.say = 'Копировать не с кого.'; return c; } const from = c.nodes[c.lead].log;
  c.nodes.forEach((n, i) => { if (n.up) { n.log = [...from]; if (!c.isr.includes(i)) c.isr.push(i); } }); c.isr.sort(); const done = confirm(c);
  c.say = `Живые узлы догнали ведущего.${done.length ? ` Продюсер получил подтверждение: ${list(done)}.` : ''}${few(c)}`; return c;
}
export function fail(was: Cluster, i: number): Cluster {
  const c = copy(was); c.nodes[i].up = false; if (c.isr.length > 1) c.isr = c.isr.filter((x) => x !== i);
  if (i !== c.lead) { const done = confirm(c); c.say = `Узел ${i + 1} упал. Он не ведущий, запись идёт дальше.${done.length ? ` Подтверждено: ${list(done)}.` : ''}${few(c)}`; return c; }
  const heir = c.isr.find((x) => c.nodes[x].up); if (heir === undefined) { c.lead = -1; c.say = 'Упал последний узел со свежей копией. Партиция ждёт именно его: другие отстали, и Kafka не даст им стать ведущими.'; return c; }
  c.lead = heir; const have = c.nodes[heir].log, lost = c.acked.filter((m) => !have.includes(m)), retry = c.waiting.filter((m) => !have.includes(m)); c.acked = c.acked.filter((m) => have.includes(m)); c.waiting = c.waiting.filter((m) => have.includes(m)); c.lost.push(...lost); const done = confirm(c);
  c.say = `Ведущим стал ${NAME[heir]} узел.${lost.length ? ` Подтверждённые ${list(lost)} пропали, ошибки никто не увидел.` : retry.length ? ` ${list(retry)} у него нет, но продюсеру их и не подтверждали: он отправит снова.` : done.length ? ` Подтверждено: ${list(done)}.` : ' Всё подтверждённое на месте.'}${few(c)}`; return c;
}
export function rise(was: Cluster, i: number): Cluster {
  const c = copy(was), n = c.nodes[i]; n.up = true; if (c.lead < 0) { if (!c.isr.includes(i)) { c.say = `Узел ${i + 1} вернулся, но его копия отстала. Ждём узел ${c.isr[0] + 1}.`; return c; } c.lead = i; const done = confirm(c); c.say = `Узел ${i + 1} вернулся и снова ведущий. Его данные были на диске.${done.length ? ` Подтверждено: ${list(done)}.` : ''}${few(c)}`; return c; }
  const from = c.nodes[c.lead].log, extra = n.log.filter((m) => !from.includes(m)); n.log = n.log.filter((m) => from.includes(m));
  c.say = `Узел ${i + 1} вернулся.${extra.length ? ` Стёр у себя ${list(extra)}: у нового ведущего их нет.` : ''} Синхронным он станет, когда догонит.`; return c;
}
