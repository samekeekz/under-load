// Дерево плана из EXPLAIN (FORMAT JSON) и правила проверки SQL-заданий.
export interface PlanNode { name: string; on?: string; detail: string[]; rows: number; planned: number; loops: number; ms: number; selfMs: number; pages: number; selfPages: number; children: PlanNode[] }
export interface Plan { root: PlanNode; ms: number; pages: number }
type Raw = Record<string, any>;
const pagesOf = (n: Raw) => (n['Shared Hit Blocks'] ?? 0) + (n['Shared Read Blocks'] ?? 0);

export function readPlan(json: Raw[]): Plan {
  const node = (n: Raw): PlanNode => {
    const children = (n.Plans ?? []).map(node) as PlanNode[], loops = n['Actual Loops'] ?? 1;
    const ms = (n['Actual Total Time'] ?? 0) * loops, pages = pagesOf(n);
    const detail = ([['Условие индекса', 'Index Cond'], ['Фильтр', 'Filter'], ['Отброшено строк', 'Rows Removed by Filter'], ['Сортировка', 'Sort Key'], ['Чтений таблицы мимо индекса', 'Heap Fetches'], ['Поисков в индексе', 'Index Searches']] as const)
      .filter(([, k]) => n[k] !== undefined && n[k] !== 0).map(([label, k]) => `${label}: ${Array.isArray(n[k]) ? n[k].join(', ') : n[k]}`);
    return { name: n['Node Type'], on: n['Index Name'] ?? n['Relation Name'], detail, rows: Math.round((n['Actual Rows'] ?? 0) * loops), planned: Math.round((n['Plan Rows'] ?? 0) * loops), loops, ms, selfMs: Math.max(0, ms - children.reduce((s, c) => s + c.ms, 0)), pages, selfPages: Math.max(0, pages - children.reduce((s, c) => s + c.pages, 0)), children };
  };
  const root = node(json[0].Plan);
  return { root, ms: json[0]['Execution Time'] ?? root.ms, pages: root.pages };
}
export const nodes = (n: PlanNode): PlanNode[] => [n, ...n.children.flatMap(nodes)];

export interface SqlCheck {
  query?: string;      // какой запрос измерять после кода ученика; без него измеряется последний SELECT ученика
  same?: string;       // эталонный запрос: строки должны совпасть
  try?: { name: string; sql: string; fails?: boolean; rows?: string }[]; // команды после кода ученика: должны пройти, упасть или вернуть такие строки; sql «@» значит «выполнить код ученика ещё раз»
  code?: [want: 'yes' | 'no', re: string, name: string][]; // правила по тексту запроса
  stale?: boolean; // не собирать статистику за ученика
  maxPages?: number; node?: string; noNode?: string[]; maxNewIndexes?: number; maxIndexKb?: number;
}
export interface CheckLine { name: string; ok: boolean; detail: string }
export function judgePlan(c: SqlCheck, plan: Plan): CheckLine[] {
  const names = nodes(plan.root).map((n) => n.name), out: CheckLine[] = [];
  if (c.maxPages !== undefined) out.push({ name: `Прочитано страниц не больше ${c.maxPages}`, ok: plan.pages <= c.maxPages, detail: `прочитано ${plan.pages}` });
  if (c.node) out.push({ name: `В плане есть ${c.node}`, ok: names.includes(c.node), detail: `сейчас: ${names.join(' ← ')}` });
  for (const bad of c.noNode ?? []) out.push({ name: `В плане нет ${bad}`, ok: !names.includes(bad), detail: `сейчас: ${names.join(' ← ')}` });
  return out;
}
