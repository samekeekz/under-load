// Точка входа для tools/check-lessons.mjs: те же движки, что у страниц урока. На сайте не используется.
import { runCs, solved } from './engines/cs';
import { runGql } from './engines/gql';
import { nodes } from './engines/plan';
import { runRedis } from './engines/redis';
import { Sql } from './engines/sql';

const planText = (r: Awaited<ReturnType<Sql['run']>>) => (r.plan ? `${nodes(r.plan.root).map((n) => n.name).join(' ')} | ${r.plan.pages}` : '');
const redis = (lang: 'redis' | 'lua') => (code: string, { check, before, call }: { check?: any; before?: string; call?: string } = {}) => runRedis(code, { lang, before, call }, check);
const gql = (lang: 'gql' | 'sdl') => (code: string, x: any = {}) => runGql(code, { lang, with: x.with, vars: x.vars }, x.check);
Object.assign(window, { check: {
  gql: gql('gql'), sdl: gql('sdl'),
  redis: redis('redis'), lua: redis('lua'),
  async cs(code: string, task?: { tests: string; rules?: any[] }) { const r = await runCs(code, task?.tests, undefined, task?.rules); return { ...r, text: r.output.replace(/\n+$/, ''), solved: solved(r) }; },
  async sql(code: string, { check, before }: { check?: any; before?: string } = {}) {
    const db = new Sql('tickets', before);
    try { const r = check ? await db.check(code, check) : await db.run(code); return { error: r.error?.message, text: planText(r), checks: r.checks, solved: !!r.checks?.length && r.checks.every((c) => c.ok), rows: r.tables.filter((t) => t.columns.length).map((t) => t.rows.map((x) => x.join(' | ')).join('\n')).join('\n\n') }; } finally { db.close(); }
  },
} });
