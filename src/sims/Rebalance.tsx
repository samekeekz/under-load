import { useEffect, useState } from 'react';
import type { SimProps } from './Interleave';
import { Tabs } from './Pool';
import { FROM, JOIN, TITLES, TO, lanes, pause, type Proto } from './rebalance.model';

const sec = (t: number) => t.toFixed(1).replace('.', ',');
const at = (t: number) => `${((t - FROM) / (TO - FROM)) * 100}%`, OWNER: Record<string, string> = { А: 'wa', Б: 'wb', В: 'wc' };
export function RebalanceSim({ onGoal }: SimProps) {
  const [p, setP] = useState<Proto>('range'), [seen, setSeen] = useState<Proto[]>(['range']), z = pause(p); useEffect(() => { if (seen.length === 3) onGoal(); }, [seen]);
  return (
    <div className="sim">
      <Tabs label="Как делят партиции" list={Object.entries(TITLES) as [Proto, string][]} value={p} onChange={(v) => { setP(v); setSeen([...new Set([...seen, v])]); }} />
      <div className="owners">
        {lanes(p).map((l, n) => <div key={n}><b>{n}</b><span>{l.map((x, i) => <i key={i} className={x.who ? OWNER[x.who] : 'nobody'} style={{ left: at(x.from), width: `calc(${at(x.to)} - ${at(x.from)})` }} title={`${x.who ?? 'никто'}: с ${sec(x.from)} по ${sec(x.to)} с`}>{x.who}</i>)}</span></div>)}
        <div className="marks"><b /><span><em style={{ left: at(JOIN) }}>пришёл В</em><em style={{ left: at(18) }}>В ушёл</em></span></div>
      </div>
      <p className="verdict" aria-live="polite">За приход и уход В чтение прервали у <b>{z.touched} из 6</b> партиций. Самая долгая остановка: <b>{sec(z.worst)} с</b>.</p>
      <ul className="goals"><li className={seen.length === 3 ? 'ok' : ''}>Посмотри все три способа и сравни, кто останавливается и на сколько</li></ul>
      <p className="small muted">Настоящая запись: Kafka 4.3, шесть партиций, обработчики ничего не делают. Под нагрузкой первый способ ждёт, пока самый медленный закончит своё.</p>
    </div>
  );
}
