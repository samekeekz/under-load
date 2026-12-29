import type { Plan, PlanNode } from '../engines/plan';
import { num, plural } from '../ui/Html';

const MEANING: Record<string, string> = {
  'Seq Scan': 'читал таблицу подряд', 'Index Scan': 'нашёл в индексе и сходил за строками в таблицу', 'Index Only Scan': 'ответил из индекса, таблица почти не нужна',
  'Bitmap Index Scan': 'собрал из индекса список страниц', 'Bitmap Heap Scan': 'прочитал эти страницы таблицы', Sort: 'отсортировал', 'Incremental Sort': 'досортировал частично готовое', Limit: 'взял первые и остановился',
  Aggregate: 'посчитал итог', 'Hash Join': 'соединил через хеш-таблицу', 'Nested Loop': 'для каждой строки слева искал справа', 'Merge Join': 'слил два отсортированных списка', Hash: 'построил хеш-таблицу', Result: 'вернул готовое', ModifyTable: 'изменил строки',
};
export function PlanView({ plan }: { plan: Plan }) {
  const all = Math.max(1, plan.pages);
  const row = (n: PlanNode, depth: number, key: string): React.ReactNode => {
    const off = Math.max(n.rows, 1) / Math.max(n.planned, 1), wrong = off >= 10 || off <= 0.1;
    return (
      <li key={key}>
        <div className="plan-row" style={{ '--d': depth } as React.CSSProperties}>
          <div className="plan-name"><strong>{n.name}</strong>{n.on && <> <code>{n.on}</code></>} <span className="muted">{MEANING[n.name]}</span></div>
          <div className="plan-bar" title={`Свои страницы узла: ${n.selfPages}`}><i style={{ width: `${(n.selfPages / all) * 100}%` }} className={n.selfPages > 100 ? 'heavy' : ''} /><span>{num(n.selfPages)} стр.</span></div>
          <div className={`plan-rows ${wrong ? 'off' : ''}`}>{num(n.rows)} {plural(n.rows, 'строка', 'строки', 'строк')}{wrong && `, ждал ${num(n.planned)}`}</div>
          {n.detail.length > 0 && <div className="plan-detail">{n.detail.join('; ')}</div>}
        </div>
        {n.children.length > 0 && <ul>{n.children.map((c, i) => row(c, depth + 1, `${key}.${i}`))}</ul>}
      </li>
    );
  };
  return (
    <div className="plan">
      <p className="plan-total"><strong>{num(plan.pages)} {plural(plan.pages, 'страница', 'страницы', 'страниц')}</strong> по 8 КБ, <strong>{plan.ms.toLocaleString('ru-RU', { maximumFractionDigits: plan.ms < 1 ? 2 : 1 })} мс</strong></p>
      <ul>{row(plan.root, 0, '0')}</ul>
    </div>
  );
}
