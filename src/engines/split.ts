// Делит скрипт на команды, как это делает psql: каждая уходит в базу отдельно. Иначе VACUUM и CREATE INDEX CONCURRENTLY
// оказались бы внутри общей транзакции. Точка с запятой внутри строк, имён, комментариев и $$…$$ не считается.
export interface Piece { text: string; from: number }
export function split(sql: string): Piece[] {
  const out: Piece[] = []; let from = 0, i = 0, solid = false;
  const cut = (to: number) => { if (solid) { const raw = sql.slice(from, to), lead = raw.length - raw.trimStart().length; out.push({ text: raw.trim(), from: from + lead }); } from = to + 1; solid = false; };
  const skip = (end: string) => { const at = sql.indexOf(end, i); i = at < 0 ? sql.length : at + end.length; };
  while (i < sql.length) {
    const c = sql[i], two = sql.slice(i, i + 2);
    if (two === '--') { skip('\n'); continue; }
    if (two === '/*') { i += 2; skip('*/'); continue; }
    if (c === ';') { cut(i); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    solid = true;
    if (c === "'" || c === '"') { i++; for (;;) { skip(c); if (sql[i] === c) i++; else break; } continue; }
    const dollar = c === '$' && sql.slice(i).match(/^\$[a-z_]*\$/i)?.[0];
    if (dollar) { i += dollar.length; skip(dollar); continue; }
    i++;
  }
  cut(sql.length);
  return out;
}
