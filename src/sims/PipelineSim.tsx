import { useEffect, useState } from 'react';
import type { SimProps } from './Interleave';
import { ASKS, PARTS, send, type Ask, type Part } from './pipeline.model';

export function PipelineSim({ onGoal }: SimProps) {
  const [order, setOrder] = useState<Part[]>(['rights', 'limit', 'auth', 'static', 'log', 'errors']), [ask, setAsk] = useState<Ask>('page'), list = Object.keys(ASKS) as Ask[], all = list.map((a) => send(order, a)), r = send(order, ask), ok = all.every((x) => x.good);
  useEffect(() => { if (ok) onGoal(); }, [ok]);
  const move = (i: number, d: number) => { const n = [...order]; [n[i], n[i + d]] = [n[i + d], n[i]]; setOrder(n); };
  return (
    <div className="sim">
      <div className="pipe">
        <ol aria-label="Порядок middleware">{order.map((p, i) => <li key={p} className={r.path.includes(p) ? (r.path.at(-1) === p && r.path.length < order.length ? 'stop' : 'passed') : ''}><span><strong>{PARTS[p][0]}</strong><small>{PARTS[p][1]}</small></span>
          <button type="button" className="btn ghost" aria-label={`${PARTS[p][0]}: выше`} disabled={!i} onClick={() => move(i, -1)}>↑</button><button type="button" className="btn ghost" aria-label={`${PARTS[p][0]}: ниже`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>↓</button></li>)}
          <li className={r.path.length === order.length && r.status !== 401 && r.status !== 429 ? 'passed end' : 'end'}><strong>Твой обработчик</strong></li></ol>
        <div className="asks" role="group" aria-label="Запросы">{list.map((a, i) => <button key={a} type="button" aria-pressed={a === ask} onClick={() => setAsk(a)}><span>{ASKS[a]}</span><strong className={all[i].good ? 'ok-text' : 'bad-text'}>{all[i].status}{all[i].good ? ', верно' : ''}</strong></button>)}</div>
      </div>
      <p className="verdict" aria-live="polite">{ok ? 'Все пять запросов обработаны как надо.' : r.good ? `Этот запрос обработан верно. В журнале: ${r.logged ?? 'ничего'}.` : r.why + '.'}</p>
      <ul className="goals"><li className={ok ? 'ok' : ''}>Расставь так, чтобы все пять запросов обработались верно и попали в журнал (картинкам журнал не нужен)</li></ul>
    </div>
  );
}
