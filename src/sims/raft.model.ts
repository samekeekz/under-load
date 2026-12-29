// Пять узлов и один лидер по правилам Raft: срок, голосование большинством, запись подтверждена, когда она у большинства.
// Упрощено одно: выборы и рассылка происходят сразу. Пустую запись, которой новый лидер подтверждает журнал, не рисуем, но срок её помним (tail):
// без неё на выборах победил бы узел с длинным старым журналом, и подтверждённое потерялось бы. Это проверено перебором в тестах.
export type Side = 'left' | 'right' | 'off';
export interface Entry { v: string; term: number }
export interface Node { id: number; side: Side; term: number; lead: boolean; log: Entry[]; tail: number; commit: number }
export interface Cluster { nodes: Node[]; next: number; lost: string[]; acked: string[]; note: string }
export const SIZE = 5, MOST = 3;
const NAMES = 'АБВГДЕЖЗИКЛМНОПРСТУФ';
export const start = (): Cluster => settle({ nodes: Array.from({ length: SIZE }, (_, id) => ({ id, side: 'left' as Side, term: 0, lead: false, log: [], tail: 0, commit: 0 })), next: 0, lost: [], acked: [], note: '' });
const last = (n: Node) => n.tail * 1000 + n.log.length;
export const group = (c: Cluster, side: Side) => c.nodes.filter((n) => n.side === side);
export const leader = (c: Cluster, side: Side) => side === 'off' ? undefined : group(c, side).find((n) => n.lead);

function settle(old: Cluster): Cluster {
  const c: Cluster = { ...old, nodes: old.nodes.map((n) => ({ ...n, log: [...n.log], lead: n.lead && n.side !== 'off' })) }, had = new Set(c.nodes.flatMap((n) => n.log.map((e) => e.v)));
  for (const side of ['left', 'right'] as const) {
    const here = group(c, side); if (!here.length) continue; const top = Math.max(...here.map((n) => n.term));
    for (const n of here) if (n.lead && n.term < top) n.lead = false;                       // услышал больший срок: больше не лидер
    if (!here.some((n) => n.lead) && here.length >= MOST) { const best = here.reduce((a, b) => (last(b) > last(a) ? b : a)); best.lead = true; best.term = best.tail = top + 1; }   // голос отдают тому, чей журнал не короче своего
    const boss = here.find((n) => n.lead); if (!boss) continue;
    for (const n of here) { n.term = boss.term; if (n !== boss) { n.log = [...boss.log]; n.tail = boss.tail; } }
    if (here.length >= MOST) { for (const e of boss.log) if (!c.acked.includes(e.v)) c.acked = [...c.acked, e.v]; for (const n of here) n.commit = boss.log.length; }
    else for (const n of here) n.commit = Math.max(n.commit, boss.commit);
  }
  const have = new Set(c.nodes.flatMap((n) => n.log.map((e) => e.v))); for (const v of had) if (!have.has(v)) c.lost = [...c.lost, v]; return c;
}
export const put = (c: Cluster, id: number, side: Side): Cluster => settle({ ...c, note: '', nodes: c.nodes.map((n) => (n.id === id ? { ...n, side } : n)) });
export function write(c: Cluster, side: 'left' | 'right'): Cluster {
  const boss = leader(c, side); if (!boss) return { ...c, note: 'Лидера здесь нет, писать некому: клиент получил ошибку.' };
  const v = NAMES[c.next % NAMES.length], n = settle({ ...c, next: c.next + 1, nodes: c.nodes.map((x) => (x === boss ? { ...x, log: [...x.log, { v, term: x.term }] } : x)) });
  return { ...n, note: n.acked.includes(v) ? `Запись ${v} лежит у большинства. Клиенту ответили «сохранено».` : `Запись ${v} лежит только у ${group(c, side).length} из ${SIZE}. Подтвердить её нельзя, клиент ждёт.` };
}
