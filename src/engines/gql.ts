// Запускает запрос ученика на сервере из gql.core.ts и проверяет задания. Язык sdl: ученик пишет схему, а проверка пробует на ней запросы.
import type { GqlOptions } from './gql.schema.ts';

export interface GqlCheck { try?: { name: string; run: string; want: string }[]; code?: ['yes' | 'no', string, string][]; max?: number; waves?: number; least?: number }
export interface GqlSetup { lang: 'gql' | 'sdl'; with?: GqlOptions; vars?: Record<string, unknown> }
export interface GqlResult { json: string; errors: { message: string; line?: number; col?: number }[]; log: { wave: number; sql: string }[]; stats?: { calls: number; waves: number; rows: number; cost: number }; checks?: { name: string; ok: boolean; detail: string }[]; solved: boolean; text: string }

const RU: [RegExp, (m: string[]) => string][] = [
  [/^Cannot query field "(\w+)" on type "(\w+)"\.(?: Did you mean "?(\w+)"?)?/, (m) => `В типе ${m[2]} нет поля ${m[1]}.${m[3] ? ` Может быть, ${m[3]}?` : ''}`],
  [/^Field "(\w+)" of type "(.+?)" must have a selection of subfields/, (m) => `${m[1]} это объект (${m[2]}). Напиши в фигурных скобках, какие его поля нужны.`],
  [/^Field "(\w+)" must not have a selection/, (m) => `${m[1]} это простое значение, у него нет вложенных полей.`],
  [/^Unknown argument "(\w+)" on field "(.+?)"/, (m) => `У поля ${m[2]} нет аргумента ${m[1]}.`],
  [/^Argument "(.+?)" of (?:required )?type "(.+?)" is required|^Field "(\w+)" argument "(\w+)" of type "(.+?)" is required/, (m) => `Не хватает обязательного аргумента ${m[4] ?? m[1]}: ${m[5] ?? m[2]}.`],
  [/^Syntax Error: (.+)/, (m) => `Не разобрать запрос: ${m[1].replace('Unexpected', 'лишнее').replace('Expected', 'ожидалось').replace('found', 'а здесь')}`],
  [/^Unknown type "(\w+)"/, (m) => `Типа ${m[1]} в схеме нет.`],
];
const ru = (text: string) => { for (const [re, f] of RU) { const m = re.exec(text); if (m) return f(m as string[]); } return text; };

export async function runGql(code: string, setup: GqlSetup, check?: GqlCheck): Promise<GqlResult> {
  const core = await import('./gql.core.ts'), bare = code.replace(/#.*$/gm, ' '), checks: NonNullable<GqlResult['checks']> = [], rules = () => { for (const [want, re, name] of check?.code ?? []) checks.push({ name, ok: new RegExp(re).test(bare) === (want === 'yes'), detail: '' }); };
  const end = (r: Omit<GqlResult, 'solved' | 'checks'>): GqlResult => ({ ...r, ...(check && { checks }), solved: !!check && checks.length > 0 && checks.every((c) => c.ok) });
  if (setup.lang === 'sdl') {
    const bad = core.problems(code), errors = bad ? [{ ...bad, message: ru(bad.message) }] : [];
    if (check) { checks.push({ name: 'Схема собирается', ok: !bad, detail: '' }); if (!bad) for (const t of check.try ?? []) { const wrong = core.against(code, t.run), ok = (t.want === 'да') === !wrong.length; checks.push({ name: t.name, ok, detail: ok ? '' : wrong[0] ? ru(wrong[0]) : 'такой запрос схема пропускает' }); } rules(); }
    return end({ json: bad ? '' : 'Схема собирается.', errors, log: [], text: bad ? errors[0].message : 'Схема собирается.' });
  }
  const r = await core.runGql(code, setup.with, setup.vars), errors = (r.errors ?? []).map((e) => ({ ...e, message: ru(e.message) }));
  const answer = { ...(errors.length && { errors: errors.map((e) => ({ message: e.message, ...('path' in e && { path: e.path }) })) }), ...(r.data !== undefined && { data: r.data }) }, stats = r.invalid ? undefined : { calls: r.log.length, waves: r.waves, rows: r.rows, cost: r.cost };
  if (check) {
    for (const t of check.try ?? []) { const got = JSON.stringify(t.run.trim() ? await core.runGql(code, setup.with, JSON.parse(t.run)).then((x) => ({ errors: x.errors, data: x.data })) : answer), ok = new RegExp(t.want).test(got); checks.push({ name: t.name, ok, detail: ok ? '' : r.invalid ? 'сервер не принял запрос' : `ответ: ${got.slice(0, 140)}` }); }
    if (check.max !== undefined) checks.push({ name: `Обращений к базе не больше ${check.max}`, ok: !r.invalid && r.log.length <= check.max, detail: r.invalid ? 'сервер не принял запрос' : `сейчас ${r.log.length}` });
    if (check.waves !== undefined) checks.push({ name: `Волн не больше ${check.waves}`, ok: !r.invalid && r.waves <= check.waves, detail: `сейчас ${r.waves}` });
    if (check.least !== undefined) checks.push({ name: `Сервер прочитал не меньше ${check.least.toLocaleString('ru-RU')} строк`, ok: r.rows >= check.least, detail: `сейчас ${r.rows.toLocaleString('ru-RU')}` });
    rules();
  }
  const json = JSON.stringify(answer, null, 2);
  return end({ json: json.length > 12_000 ? json.slice(0, 12_000) + '\n…' : json, errors: r.invalid ? errors : [], log: r.log, stats, text: `${JSON.stringify(answer).slice(0, 4000)}\nобращений ${r.log.length}, волн ${r.waves}, строк ${r.rows}, объектов ${r.cost}` });
}
