import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial, Facts, Tabs } from './Pool';
import { cost, type Way } from './orm.model';

const WAYS: [Way, string, string][] = [
  ['loop', 'Запрос в цикле', 'foreach (var c in concerts)\n{\n    c.Orders  = await db.Orders.Where(o => o.ConcertId == c.Id).ToListAsync();\n    c.Reviews = await db.Reviews.Where(r => r.ConcertId == c.Id).ToListAsync();\n}'],
  ['include', 'Два Include', 'await db.Concerts.Take(n)\n    .Include(c => c.Orders)\n    .Include(c => c.Reviews)\n    .ToListAsync();'],
  ['split', 'AsSplitQuery', 'await db.Concerts.Take(n)\n    .Include(c => c.Orders)\n    .Include(c => c.Reviews)\n    .AsSplitQuery()\n    .ToListAsync();'],
  ['project', 'Только нужное', 'await db.Concerts.Take(n)\n    .Select(c => new { c.Title, Sold = c.Orders.Count(), Reviews = c.Reviews.Count() })\n    .ToListAsync();'],
];
const time = (ms: number) => (ms < 1000 ? `${num(Math.round(ms))} мс` : `${(ms / 1000).toFixed(1).replace('.', ',')} с`);
export function OrmSim({ onGoal }: SimProps) {
  const [way, setWay] = useState<Way>('loop'), [parents, setParents] = useState(50), [orders, setOrders] = useState(100), [reviews, setReviews] = useState(50), [ping, setPing] = useState(1), [won, setWon] = useState<string[]>([]);
  const c = cost(way, { parents, orders, reviews, ping }), win = (id: string, ok: boolean) => ok && !won.includes(id) && setWon((w) => [...w, id]);
  useEffect(() => { win('boom', way === 'include' && c.rows >= 1_000_000); win('far', way === 'loop' && c.ms >= 2000); }, [way, parents, orders, reviews, ping]);
  useEffect(() => { if (won.length === 2) onGoal(); }, [won]);
  return (
    <div className="sim">
      <Tabs label="Как загрузить концерты с заказами и отзывами" list={WAYS.map(([id, t]) => [id, t])} value={way} onChange={(x) => setWay(x as Way)} />
      <pre className="code small"><code>{WAYS.find(([id]) => id === way)![2]}</code></pre>
      <div className="dials">
        <Dial label="Концертов на странице" value={parents} min={1} max={200} onChange={setParents} /><Dial label="Заказов у каждого" value={orders} min={0} max={500} step={10} onChange={setOrders} />
        <Dial label="Отзывов у каждого" value={reviews} min={0} max={200} step={10} onChange={setReviews} /><Dial label="Дорога до базы, мс" value={ping} min={0} max={20} onChange={setPing} />
      </div>
      <Facts list={[['Запросов', num(c.queries), c.queries > 20 ? 'bad' : ''], ['Строк по сети', num(c.rows), c.rows > 200_000 ? 'bad' : ''], ['Объём', c.kb > 2048 ? `${num(Math.round(c.kb / 1024))} МБ` : `${num(c.kb)} КБ`], ['Время, примерно', time(c.ms), c.ms > 1000 ? 'bad' : '']]} />
      <ul className="goals"><li className={won.includes('boom') ? 'ok' : ''}>Получи миллион строк одним запросом</li><li className={won.includes('far') ? 'ok' : ''}>Доведи цикл до двух секунд, не меняя базу</li></ul>
      <p className="small muted">Запросы и строки посчитаны точно, время прикинуто: 0,3 мс на запрос плюс дорога и 3 мкс на строку.</p>
    </div>
  );
}
