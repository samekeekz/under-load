import { useEffect, useRef, useState } from 'react';
import type { SimProps } from './Interleave';
import { ask, because, empty, leave, type Desk, type Mode } from './lockqueue.model';

const DO: [string, Mode, string][] = [
  ['select', 'AccessShare', 'Чтение, в том числе отчёт на полчаса'], ['update', 'RowExclusive', 'insert, update, delete'], ['alter table', 'AccessExclusive', 'Почти любой alter, а ещё drop, truncate, vacuum full'],
  ['create index', 'Share', 'Обычное построение индекса'], ['create index concurrently', 'ShareUpdateExclusive', 'А ещё vacuum и validate constraint'],
];
const GOALS: [string, string, (d: Desk) => boolean][] = [
  ['stop', 'Останови сайт: пусть два select ждут, хотя замок на таблице держит только чтение', (d) => d.held.length > 0 && d.held.every((r) => r.mode === 'AccessShare') && d.queue.filter((r) => r.mode === 'AccessShare').length > 1],
  ['index', 'Построй индекс так, чтобы update не ждал', (d) => d.held.some((r) => r.what === 'create index concurrently') && d.held.some((r) => r.mode === 'RowExclusive') && !d.queue.length],
];
export function LockQueueSim({ params, onGoal }: SimProps) {
  const [d, setD] = useState<Desk>(empty), [won, setWon] = useState<string[]>([]), id = useRef(0), goals = GOALS.filter(([g]) => !params.goals || (params.goals as string[]).includes(g));
  useEffect(() => { const hit = goals.filter(([, , ok]) => ok(d)).map(([g]) => g); if (hit.some((g) => !won.includes(g))) setWon([...new Set([...won, ...hit])]); }, [d]);
  useEffect(() => { if (won.length === goals.length) onGoal(); }, [won]);
  return (
    <div className="sim">
      <p className="small muted">Каждая кнопка открывает новое соединение, которое выполняет команду над таблицей orders и держит замок, пока ты его не закончишь.</p>
      <div className="row">{DO.map(([what, mode, hint]) => <button key={what} type="button" className="btn" title={hint} disabled={d.held.length + d.queue.length > 9} onClick={() => setD(ask(d, { id: ++id.current, mode, what }))}><code>{what}</code></button>)}
        <button type="button" className="btn ghost" onClick={() => setD(empty)}>Очистить</button></div>
      <div className="desk">
        <section><h4>Работают</h4>{d.held.length ? <ul>{d.held.map((r) => <li key={r.id} className="ok"><code>{r.what}</code><button type="button" className="btn ghost" onClick={() => setD(leave(d, r.id))}>Закончить</button></li>)}</ul> : <p className="small muted">Таблица свободна</p>}</section>
        <section><h4>Ждут</h4>{d.queue.length ? <ol>{d.queue.map((r) => <li key={r.id} className="wait"><span><code>{r.what}</code> <span className="small">ждёт {because(d, r)?.what}</span></span><button type="button" className="btn ghost" onClick={() => setD(leave(d, r.id))}>Отменить</button></li>)}</ol> : <p className="small muted">Очереди нет</p>}</section>
      </div>
      <ul className="goals">{goals.map(([g, t]) => <li key={g} className={won.includes(g) ? 'ok' : ''}>{t}</li>)}</ul>
    </div>
  );
}
