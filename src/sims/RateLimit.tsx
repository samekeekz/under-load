import { useEffect, useState } from 'react';
import type { SimProps } from './Interleave';
import { Dial } from './Pool';
import { ALGOS, LIMIT, SPAN, WINDOW, decide, densest, traffic, type Algo } from './ratelimit.model';

const W = 640, ROW = 40, x = (t: number) => (t / SPAN) * W;
export function RateLimitSim({ onGoal }: SimProps) {
  const [first, setFirst] = useState(10), [second, setSecond] = useState(100), [size, setSize] = useState(8), times = traffic(first, second, size);
  const rows = (Object.keys(ALGOS) as Algo[]).map((a) => { const ok = decide(a, times); return { a, ok, pass: ok.filter(Boolean).length, dense: densest(times, ok) }; });
  const won = rows[0].dense >= LIMIT * 2; useEffect(() => { if (won) onGoal(); }, [won]);
  return (
    <div className="sim">
      <p>Предел: <strong>{LIMIT} запросов в минуту</strong>. Клиент присылает две пачки, каждую за пять секунд. Подвигай их и посмотри, кто что пропустит.</p>
      <div className="dials"><Dial label="Первая пачка, секунда:" value={first} min={0} max={170} onChange={setFirst} /><Dial label="Вторая пачка, секунда:" value={second} min={0} max={170} onChange={setSecond} /><Dial label="Запросов в пачке:" value={size} min={1} max={20} onChange={setSize} /></div>
      <ul className="limits">
        {rows.map((r) => (
          <li key={r.a}>
            <p><b>{ALGOS[r.a]}</b> <span className={r.dense > LIMIT ? 'bad-text' : 'muted'}>пропустил {r.pass} из {times.length}, за минуту до {r.dense}</span></p>
            <svg className="plot" viewBox={`0 0 ${W} ${ROW}`} role="img" aria-label={`${ALGOS[r.a]}: пропущено ${r.pass} из ${times.length}`}>
              {[1, 2].map((m) => <line key={m} x1={x(m * WINDOW)} x2={x(m * WINDOW)} y1={0} y2={ROW} className="edge" />)}
              <line x1={0} x2={W} y1={ROW - 8} y2={ROW - 8} className="base" />
              {times.map((t, i) => <rect key={i} x={x(t) - 1} y={r.ok[i] ? 4 : ROW - 16} width={2} height={r.ok[i] ? ROW - 12 : 8} className={r.ok[i] ? 'pass' : 'stop'}><title>{`${t.toFixed(1).replace('.', ',')} с: ${r.ok[i] ? 'пропущен' : 'отказ'}`}</title></rect>)}
            </svg>
          </li>
        ))}
      </ul>
      <p className="small muted">Высокая чёрточка: запрос прошёл. Короткая: отказ. Вертикальные линии: границы минут.</p>
      <ul className="goals"><li className={won ? 'ok' : ''}>Протащить через «окно по минутам» 20 запросов меньше чем за минуту</li></ul>
    </div>
  );
}
