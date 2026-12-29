// Точка входа для tools/check-lessons.mjs: те же движки, что у страниц урока. На сайте не используется.
import { runCs, solved } from './engines/cs';
import { nodes } from './engines/plan';
import { Sql } from './engines/sql';

const planText = (r: Awaited<ReturnType<Sql['run']>>) => (r.plan ? `${nodes(r.plan.root).map((n) => n.name).join(' ')} | ${r.plan.pages}` : '');
Object.assign(window, { check: {
  async cs(code: string, task?: { tests: string; rules?: any[] }) { const r = await runCs(code, task?.tests, undefined, task?.rules); return { ...r, text: r.output.replace(/\n+$/, ''), solved: solved(r) }; },
  async sql(code: string, { check, before }: { check?: any; before?: string } = {}) {
    const db = new Sql('tickets', before);
    try { const r = check ? await db.check(code, check) : await db.run(code); return { error: r.error?.message, text: planText(r), checks: r.checks, solved: !!r.checks?.length && r.checks.every((c) => c.ok), rows: r.tables.filter((t) => t.columns.length).map((t) => t.rows.map((x) => x.join(' | ')).join('\n')).join('\n\n') }; } finally { db.close(); }
  },
} });
