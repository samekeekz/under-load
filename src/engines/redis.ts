// Выполняет строки команд (и скрипт Lua) в маленьком Redis и проверяет задания.
import { MiniRedis, show, words, type Reply } from './redis.core.ts';

export interface RedisCheck { try?: { name: string; run: string; want: string }[]; code?: ['yes' | 'no', string, string][]; max?: number }
export interface RedisRun { lang: 'redis' | 'lua'; before?: string; call?: string }
export interface RedisResult { text: string; checks?: { name: string; ok: boolean; detail: string }[]; solved: boolean }
const UNIT: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }, CALLS = 200_000;

/** Одна строка окна. Кроме команд Redis понимает wait (промотать часы), repeat (повторить с {i}) и script (вызвать скрипт ученика). */
function line(db: MiniRedis, text: string, budget: { left: number; used: number }, script?: string): Reply | string {
  const w = words(text); if (!w) return { t: 'err', v: 'Кавычки не закрыты' };
  const name = w[0].toLowerCase();
  if (name === 'wait') { const m = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(w[1] ?? ''); if (!m || w.length > 2) return { t: 'err', v: 'Напиши, например, wait 10s, wait 500ms или wait 2h' }; db.shift += +m[1] * UNIT[m[2]]; return `прошло ${m[1]} ${{ ms: 'мс', s: 'с', m: 'мин', h: 'ч', d: 'дн.' }[m[2]]}`; }
  if (name === 'repeat') { const n = +w[1]; if (!Number.isInteger(n) || n < 1 || w.length < 3) return { t: 'err', v: 'Напиши, например, repeat 100 incr views' }; const rest = text.replace(/^\s*repeat\s+\d+\s+/i, ''); let r: Reply | string = 'пусто'; for (let i = 1; i <= n; i++) { if (budget.left <= 0) return { t: 'err', v: `Слишком много команд: предел ${CALLS}` }; r = line(db, rest.replaceAll('{i}', String(i)), budget, script); if (typeof r !== 'string' && r.t === 'err') break; } return r; }
  budget.left--; budget.used++;
  if (name === 'script' && script !== undefined) { const at = w.indexOf(','), keys = w.slice(1, at < 0 ? undefined : at), args = at < 0 ? [] : w.slice(at + 1); return db.exec(['eval', script, String(keys.length), ...keys, ...args]); }
  return db.exec(w);
}
const print = (r: Reply | string) => (typeof r === 'string' ? r : show(r));
function play(db: MiniRedis, text: string, budget: { left: number; used: number }, script?: string) {
  return text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => ({ line: l, reply: print(line(db, l, budget, script)) }));
}
export async function runRedis(code: string, { lang, before, call }: RedisRun, check?: RedisCheck): Promise<RedisResult> {
  const db = new MiniRedis(), start = Date.now(); db.now = () => start + db.shift; // часы стоят и идут только по wait: примеры дают один и тот же ответ
  if (lang === 'lua' || /\beval\b/i.test(code)) db.lua = (await import('./redis.lua.ts')).evalLua;
  const budget = { left: CALLS, used: 0 }, script = lang === 'lua' ? code : undefined;
  if (before) play(db, before, budget);
  budget.used = 0;
  const out = play(db, lang === 'lua' ? call ?? '' : code, budget, script), text = out.map((x) => `> ${x.line}\n${x.reply}`).join('\n'), used = budget.used;
  if (!check) return { text, solved: false };
  const bare = lang === 'lua' ? code.replace(/--.*$/gm, ' ') : code.replace(/^\s*#.*$/gm, ' '), checks: NonNullable<RedisResult['checks']> = [];
  const tests = lang === 'lua' ? new MiniRedis() : db; if (lang === 'lua') { tests.now = () => start + tests.shift; tests.lua = db.lua; if (before) play(tests, before, budget); }
  for (const t of check.try ?? []) { const got = play(tests, t.run, budget, script).map((x) => x.reply).join('\n'), ok = new RegExp(t.want).test(got); checks.push({ name: t.name, ok, detail: ok ? '' : `ответ: ${got.replace(/\n/g, ', ').slice(0, 160) || 'пусто'}` }); }
  if (check.max) checks.push({ name: `Команд не больше ${check.max}`, ok: used <= check.max && used > 0, detail: `сейчас ${used}` });
  for (const [want, re, name] of check.code ?? []) checks.push({ name, ok: new RegExp(re, 'i').test(bare) === (want === 'yes'), detail: '' });
  return { text, checks, solved: checks.length > 0 && checks.every((c) => c.ok) };
}
