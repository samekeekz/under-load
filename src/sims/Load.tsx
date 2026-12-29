import { useState } from 'react';
import { num } from '../ui/Html';
import { capacity, limit, stations, total, visit, type Fixes } from './load.model';

const FIXES: { id: keyof Fixes; name: string; what: string; chapter: string; link: string }[] = [
  { id: 'index', name: 'Индекс на заказы', what: 'запрос к базе: 4 мс вместо 40', chapter: 'indexes', link: 'Индексы' },
  { id: 'queue', name: 'Оплата через Kafka', what: 'покупатель не ждёт банк', chapter: 'sync-async', link: 'Запрос или событие' },
  { id: 'copies', name: '16 копий приложения', what: '128 ядер вместо 8', chapter: 'balancing', link: 'Балансировка' },
  { id: 'cache', name: 'Кэш в Redis', what: 'до базы доходит 1 запрос из 10', chapter: 'cache', link: 'Кэш и инвалидация' },
];
const MIN = 1.3, MAX = 4.3, W = 640, H = 210, TOP = 1000;
const x = (e: number) => ((e - MIN) / (MAX - MIN)) * W, y = (ms: number) => H - (Math.min(ms, TOP) / TOP) * (H - 14);
const fmt = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} с` : `${Math.round(ms)} мс`);

export function LoadSim() {
  const [e, setE] = useState(2), [f, setF] = useState<Fixes>({ index: false, queue: false, copies: false, cache: false });
  const rps = Math.round(10 ** e / 10) * 10 || 20, list = stations(f), max = limit(list), wall = Math.log10(max), mean = total(f, rps), broken = !Number.isFinite(mean);
  const worst = list.reduce((a, b) => (capacity(a) <= capacity(b) ? a : b));
  let d = ''; for (let i = 0; i <= 160; i++) { const at = MIN + (Math.min(wall - 0.0005, MAX) - MIN) * (1 - (1 - i / 160) ** 3); d += `${i ? 'L' : 'M'}${x(at).toFixed(1)} ${y(total(f, 10 ** at)).toFixed(1)}`; }
  const lost = Math.max(0, rps - max);
  return (
    <div className={`load ${broken ? 'broken' : ''}`}>
      <div className="load-top">
        <label className="slider">Запросов в секунду: <strong>{num(rps)}</strong><input type="range" min={MIN} max={MAX} step={0.01} value={e} onChange={(v) => setE(+v.target.value)} aria-valuetext={`${num(rps)} запросов в секунду`} /></label>
        <p className="load-now" aria-live="polite">{broken ? <><strong>Продажа встала.</strong> Каждую секунду в очереди остаётся ещё {num(lost)}. Не выдержал узел «{worst.name}».</> : <>В среднем покупатель ждёт ответа <strong>{fmt(mean)}</strong>. Система держит до {num(max)} запросов в секунду.</>}</p>
      </div>
      <svg viewBox={`0 0 ${W} ${H + 22}`} role="img" aria-label={`Время ответа растёт с нагрузкой и уходит в бесконечность у ${num(max)} запросов в секунду`}>
        {[2, 3, 4].map((v) => <g key={v}><line x1={x(v)} x2={x(v)} y1={0} y2={H} className="grid" /><text x={x(v)} y={H + 16} textAnchor="middle">{num(10 ** v)}</text></g>)}
        {[250, 500, 1000].map((v) => <g key={v}><line x1={0} x2={W} y1={y(v)} y2={y(v)} className="grid" /><text x={2} y={y(v) - 4}>{fmt(v)}</text></g>)}
        <rect x={x(Math.min(wall, MAX))} y={0} width={Math.max(0, W - x(Math.min(wall, MAX)))} height={H} className="over" />
        <path d={d} className="curve" />
        <line x1={x(e)} x2={x(e)} y1={0} y2={H} className="cursor" />
        <circle cx={x(e)} cy={broken ? 14 : y(mean)} r={7} className="dot" />
      </svg>
      <ul className="stations">{list.map((s) => { const v = visit(s, rps), pct = Math.round(v.use * 100), level = v.use >= 1 ? 'bad' : v.use > 0.8 ? 'warn' : 'ok'; return <li key={s.id} className={level}><span>{s.name}</span><span className="track"><i style={{ width: `${Math.min(100, pct)}%` }} /></span><span>{s.share ? `${pct} %${level === 'bad' ? ', не успевает' : level === 'warn' ? ', на пределе' : ''}` : 'вне запроса'}</span></li>; })}</ul>
      <fieldset className="fixes"><legend>Чем укрепить</legend>{FIXES.map((x) => <div key={x.id}><label><input type="checkbox" checked={f[x.id]} onChange={() => setF({ ...f, [x.id]: !f[x.id] })} /><span><b>{x.name}</b> <span className="muted">{x.what}</span></span></label><a href={`#/lesson/${x.chapter}`}>{x.link}</a></div>)}</fieldset>
      <p className="small muted">Учебная модель: три очереди подряд, среднее по формуле Эрланга C. Кому-то всегда достаётся хуже среднего, а в жизни всплески неровные, и ломается раньше.</p>
    </div>
  );
}
