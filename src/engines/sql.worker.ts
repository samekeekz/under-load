// Настоящий Postgres (PGlite) в отдельном потоке. Один набор данных на один worker.
import { PGlite, type Results } from '@electric-sql/pglite';
import { judgePlan, readPlan, type CheckLine, type Plan, type SqlCheck } from './plan';
import { split } from './split';
import tickets from '../../content/db/tickets.sql?raw';

export interface Table { columns: string[]; rows: unknown[][]; total: number; affected?: number }
export interface SqlResult { tables: Table[]; plan?: Plan; error?: { message: string; hint?: string; position?: number }; ms: number; checks?: CheckLine[] }
const SETS: Record<string, string> = { tickets };
const SHOW = 100;
let db: PGlite | undefined;

// Даты, время и большие числа показываем так, как их печатает сам Postgres: разбор в Date сдвинул бы их на пояс ученика.
const asText = (v: string) => v, options = { rowMode: 'array' as const, parsers: Object.fromEntries([20, 1082, 1083, 1114, 1184, 1186, 1266, 1700].map((t) => [t, asText])) };
async function open(set: string, before?: string) { await db?.close(); db = await PGlite.create(/btree_gist/.test(before ?? '') ? { extensions: { btree_gist: (await import('@electric-sql/pglite/contrib/btree_gist')).btree_gist } } : {}); await db.exec(SETS[set]); for (const p of split(before ?? '')) await db.exec(p.text); await db.exec('vacuum analyze'); return db; }
const table = (r: Results<any>): Table => ({ columns: r.fields.map((f) => f.name), rows: r.rows.slice(0, SHOW) as unknown[][], total: r.rows.length, affected: r.affectedRows });
const isSelect = (sql: string) => /^\s*(--.*\n\s*)*(select|with)\b/i.test(sql) && !/\b(insert|update|delete)\b/i.test(sql);
const lastSelect = (sql: string) => split(sql).map((p) => p.text).filter(isSelect).at(-1);
async function explain(sql: string): Promise<Plan> {
  const q = `explain (analyze, buffers, format json) ${sql.replace(/;\s*$/, '')}`;
  await db!.query(q); // первый прогон греет кэш каталога, числа второго честнее
  return readPlan((await db!.query<any>(q)).rows[0]['QUERY PLAN']);
}
async function run(sql: string): Promise<SqlResult> {
  const t = performance.now(), res: Results<any>[] = []; let from = 0;
  try {
    for (const p of split(sql)) { from = p.from; res.push(...(await db!.exec(p.text, options))); }
    const ms = performance.now() - t, select = lastSelect(sql);
    return { tables: res.map(table), ms, plan: select && !/\bpg_/.test(select) ? await explain(select).catch(() => undefined) : undefined };
  } catch (e: any) {
    await db!.exec('rollback').catch(() => {});
    return { tables: res.map(table), ms: performance.now() - t, error: { message: e.message, hint: e.hint, position: e.position ? +e.position + from : undefined } };
  }
}
const key = (rows: any[]) => JSON.stringify(rows, (_, v) => (typeof v === 'bigint' ? String(v) : v));
async function check(set: string, sql: string, c: SqlCheck, before?: string): Promise<SqlResult> {
  await open(set, before);
  const r = await run(sql);
  if (r.error) return r;
  const plain = sql.replace(/--.*$/gm, ''), checks: CheckLine[] = (c.code ?? []).map(([want, re, name]) => ({ name, ok: new RegExp(re, 'i').test(plain) === (want === 'yes'), detail: '' }));
  for (const t of c.try ?? []) {
    try {
      let last: Results<any> | undefined; for (const p of split(t.sql === '@' ? sql : t.sql.replace('(@)', () => `(${sql.trim().replace(/;\s*$/, '')}\n)`))) last = (await db!.exec(p.text, options)).at(-1);
      const got = (last?.rows as unknown[][]).map((x) => x.join(' | ')).join('\n');
      checks.push({ name: t.name, ok: !t.fails && (t.rows === undefined || new RegExp(t.rows).test(got)), detail: t.fails ? 'база это разрешила' : `получилось: ${got || 'пусто'}` });
    } catch (e: any) { await db!.exec('rollback').catch(() => {}); checks.push({ name: t.name, ok: !!t.fails, detail: e.message }); }
  }
  const { try: _, stale: __, code: ___, ...rest } = c, target = c.query ?? lastSelect(sql);
  if (!Object.keys(rest).length) return { ...r, checks };
  if (!target) return { ...r, checks: [{ name: 'Есть запрос SELECT', ok: false, detail: 'последней командой должен быть SELECT' }] };
  if (c.same) {
    const [mine, right] = [await db!.query(target.replace(/;\s*$/, ''), [], options), await db!.query(c.same, [], options)];
    checks.push({ name: 'Строки те же, что у эталона', ok: key(mine.rows) === key(right.rows), detail: `строк ${mine.rows.length}, ожидалось ${right.rows.length}` });
  }
  const made = (await db!.query<{ n: number; kb: number }>(`select count(*)::int n, coalesce(sum(pg_relation_size(indexrelid)) / 1024, 0)::int kb from pg_index i join pg_class k on k.oid = i.indrelid join pg_namespace s on s.oid = k.relnamespace where s.nspname = 'public' and not indisprimary`)).rows[0];
  if (c.maxNewIndexes !== undefined) checks.push({ name: `Новых индексов не больше ${c.maxNewIndexes}`, ok: made.n <= c.maxNewIndexes, detail: `создано ${made.n}` });
  if (c.maxIndexKb !== undefined) checks.push({ name: `Индекс занимает не больше ${c.maxIndexKb} КБ`, ok: made.n > 0 && made.kb <= c.maxIndexKb, detail: made.n ? `занимает ${made.kb} КБ` : 'индекса нет' });
  await db!.exec(c.stale ? 'vacuum' : 'vacuum analyze');
  const plan = await explain(target);
  return { ...r, plan, checks: [...checks, ...judgePlan(c, plan)] };
}

addEventListener('message', async (e: MessageEvent<{ id: number; op: 'run' | 'check'; set: string; before?: string; sql: string; check: SqlCheck }>) => {
  const { id, op, set, sql } = e.data;
  try {
    if (!db) await open(set, e.data.before);
    postMessage({ id, ready: true });
    postMessage({ id, result: op === 'run' ? await run(sql) : await check(set, sql, e.data.check, e.data.before) });
  } catch (err: any) { postMessage({ id, fail: err?.message ?? (err?.status ? `ответ ${err.status}` : 'нет связи') }); }
});
