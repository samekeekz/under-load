// Правила по исходному коду: ловят то, что запуском надёжно не поймать, например редкую гонку. Комментарии и строки не считаются.
export interface Rule { want: boolean; re: string; name: string }
const bare = (code: string) => code.replace(/"""[\s\S]*?"""|[$@]{0,2}"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])+'|\/\/.*|\/\*[\s\S]*?\*\//g, ' ');
export function judgeSource(code: string, rules: Rule[]) {
  const text = bare(code);
  return rules.map((r) => { const hit = new RegExp(r.re).exec(text); return { name: r.name, ok: !!hit === r.want, detail: hit ? `строка ${line(code, hit[0])}` : '' }; });
}
const line = (code: string, hit: string) => { const first = hit.split('\n')[0].trim(), at = code.split('\n').findIndex((l) => l.includes(first)); return at + 1 || '?'; };
