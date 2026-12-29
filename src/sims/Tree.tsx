import { useMemo, useState } from 'react';
import { num, plural } from '../ui/Html';
import type { SimProps } from './Interleave';
import { depth, match, scan, sorted, tablePages, type Cond, type Order, type Row } from './btree.model';

// Спуск по дереву: 64 ключа, по четыре на страницу. Ученик сам выбирает ветку.
const KEYS = Array.from({ length: 64 }, (_, i) => 3 + i * 7 + ((i * 5) % 6));
export function Descent({ onGoal }: SimProps) {
  const [goalAt, setGoalAt] = useState(41), [path, setPath] = useState<number[]>([]), [wrong, setWrong] = useState<string>();
  const key = KEYS[goalAt], span = [16, 4, 1];
  const page = (level: number) => { const from = path.slice(0, level).reduce((s, x, i) => s + x * span[i], 0); return Array.from({ length: 4 }, (_, i) => KEYS[from + i * span[level]]); };
  const done = path.length === 3;
  const press = (level: number, i: number) => {
    const keys = page(level), right = level === 2 ? keys[i] === key : key >= keys[i] && (i === 3 || key < keys[i + 1]);
    if (!right) { setWrong(level === 2 ? `${keys[i]} не равно ${key}.` : key < keys[i] ? `${key} меньше ${keys[i]}, ветка левее.` : `Следующая ветка начинается с ${keys[i + 1]}, а это не больше ${key}.`); return; }
    setWrong(undefined); setPath([...path, i]); if (level === 2) onGoal();
  };
  return (
    <div className="sim">
      <p>Найди заказ покупателя <strong>{key}</strong>. В каждой странице числа показывают, с какого ключа начинается ветка.</p>
      <div className="tree">{['Корень', 'Внутренняя страница', 'Лист'].map((label, level) => level <= Math.min(path.length, 2) && (
        <div key={level} className="tree-level"><span className="small muted">{label}</span><div className="page">{page(level).map((k, i) => <button key={i} disabled={level !== path.length} className={path[level] === i ? 'on' : ''} onClick={() => press(level, i)}>{level < 2 ? `от ${k}` : k}</button>)}</div></div>
      ))}</div>
      <p className="verdict" aria-live="polite">{done ? <><strong className="ok-text">Нашёл за 3 страницы из 21.</strong> В листе лежит адрес строки: номер страницы таблицы и место в ней.</> : wrong ? <span className="bad-text">{wrong}</span> : `Прочитано страниц: ${path.length + 1}.`}</p>
      {done && <p className="row"><button className="btn" onClick={() => { setGoalAt((goalAt * 13 + 17) % 64); setPath([]); }}>Другой ключ</button></p>}
    </div>
  );
}

export function Height() {
  const [e, setE] = useState(5.3), rows = Math.round(10 ** e), d = depth(rows), full = tablePages(rows);
  const time = (pages: number) => { const ms = pages * 0.1; return ms < 1000 ? `${ms.toLocaleString('ru-RU', { maximumFractionDigits: 1 })} мс` : ms < 60_000 ? `${(ms / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} с` : `${num(ms / 60_000)} мин`; };
  return (
    <div className="sim">
      <label className="slider">Строк в таблице: <strong>{num(rows)}</strong><input type="range" min={3} max={9} step={0.1} value={e} onChange={(x) => setE(+x.target.value)} aria-valuetext={`${num(rows)} строк`} /></label>
      <div className="versus">
        <div><h4>По индексу</h4><p className="big">{d + 1} {plural(d + 1, 'страница', 'страницы', 'страниц')}</p><p className="small muted">{d} в дереве и 1 в таблице, около {time(d + 1)}</p></div>
        <div><h4>Подряд</h4><p className="big">{num(full)} {plural(full, 'страница', 'страницы', 'страниц')}</p><p className="small muted">около {time(full)}</p></div>
      </div>
      <p className="small muted">Расчёт: страница 8 КБ, в листе около 366 ключей bigint, 118 строк таблицы на страницу, как в нашей базе. Время взято из расчёта 0,1 мс на страницу с SSD, без кэша и без чтения наперёд.</p>
    </div>
  );
}

// Составной индекс: какой кусок отсортированного списка придётся прочитать.
const ROWS: Row[] = []; for (let user = 1; user <= 6; user++) for (let day = 1; day <= 9; day++) if ((user * 5 + day * day * 3) % 7 > 1) ROWS.push({ user, day });
const QUERIES: { sql: string; c: Cond }[] = [
  { sql: 'user_id = 3', c: { user: 3 } }, { sql: 'user_id = 3 and day >= 5', c: { user: 3, dayFrom: 5 } }, { sql: 'day >= 8', c: { dayFrom: 8 } }, { sql: 'day = 4', c: { day: 4 } }, { sql: 'user_id >= 5 and day = 2', c: { userFrom: 5, day: 2 } },
];
export function Composite({ onGoal }: SimProps) {
  const [o, setO] = useState<Order>('user-day'), [q, setQ] = useState(0), [seen, setSeen] = useState<string[]>(['user-day0']);
  const list = useMemo(() => sorted(ROWS, o), [o]), c = QUERIES[q].c, { from, to } = scan(list, o, c), hits = list.filter((r) => match(r, c)).length;
  const go = (no: Order, nq: number) => { setO(no); setQ(nq); const s = [...new Set([...seen, no + nq])]; setSeen(s); if (QUERIES.every((_, i) => s.includes('user-day' + i)) && s.some((x) => x.startsWith('day-user'))) onGoal(); };
  return (
    <div className="sim">
      <div className="tabs" role="group" aria-label="Порядок колонок в индексе"><button aria-pressed={o === 'user-day'} onClick={() => go('user-day', q)}>индекс (user_id, day)</button><button aria-pressed={o === 'day-user'} onClick={() => go('day-user', q)}>индекс (day, user_id)</button></div>
      <div className="tabs" role="group" aria-label="Условие запроса">{QUERIES.map((x, i) => <button key={i} aria-pressed={i === q} onClick={() => go(o, i)}><code>{x.sql}</code></button>)}</div>
      <div className="leaf" aria-hidden="true">{list.map((r, i) => <span key={`${r.user}-${r.day}`} className={`${i >= from && i < to ? 'read' : ''} ${match(r, c) ? 'hit' : ''}`}>{o === 'user-day' ? <><b>{r.user}</b>.{r.day}</> : <><b>{r.day}</b>.{r.user}</>}</span>)}</div>
      <p className="verdict" aria-live="polite"><strong>За один спуск прочитано записей: {to - from} из {list.length}, нужных: {hits}.</strong> {to - from === hits ? 'Нужное лежит одним куском.' : 'Нужное разбросано, лишнее приходится читать и отбрасывать.'}</p>
    </div>
  );
}
