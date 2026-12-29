// Проигрывает запись настоящего Postgres (tools/record-tx.mjs). Путь это строка вида «ABAB»: кто делает следующий шаг.
export type Side = 'A' | 'B';
export type Happened = [side: Side, step: number, kind: 'ok' | 'wait' | 'error', text: string];
export interface Node { events?: Happened[]; next?: Partial<Record<Side, Node>>; end?: number }
export interface End { kind: string; say: string; columns: string[]; rows: (string | null)[][] }
export interface Variant { id: string; title: string; level: string; a: string[]; b: string[]; ends: End[]; root: Node }
export interface Tape { version: string; names: [string, string]; variants: Variant[] }
export interface Line { kind: 'todo' | 'ok' | 'wait' | 'error' | 'off'; text: string }

export function play(v: Variant, path: string) {
  let node = v.root; const lines: Record<Side, Line[]> = { A: v.a.map(() => ({ kind: 'todo', text: '' })), B: v.b.map(() => ({ kind: 'todo', text: '' })) };
  for (const k of path) {
    node = node.next![k as Side]!;
    for (const [side, step, kind, text] of node.events!) { lines[side][step] = { kind, text }; if (kind === 'error') for (let i = step + 1; i < lines[side].length; i++) lines[side][i] = { kind: 'off', text: '' }; }
  }
  return { lines, can: { A: !!node.next?.A, B: !!node.next?.B }, end: node.end === undefined ? undefined : v.ends[node.end] };
}
export function outcomes(v: Variant) {
  const list = new Map<string, { say: string; kind: string; count: number; example: string }>(); let total = 0;
  (function walk(n: Node, path: string) {
    if (n.end !== undefined) { const e = v.ends[n.end], was = list.get(e.say); total++; if (was) was.count++; else list.set(e.say, { say: e.say, kind: e.kind, count: 1, example: path }); }
    for (const [k, c] of Object.entries(n.next ?? {})) walk(c!, path + k);
  })(v.root, '');
  return { total, list: [...list.values()].sort((a, b) => b.count - a.count) };
}
