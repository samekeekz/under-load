import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Tabs } from './Pool';
import { CASES, hit, own } from './waterfall.model';

export function WaterfallSim({ params, onGoal }: SimProps) {
  const ids = (params.cases as string[] | undefined) ?? Object.keys(CASES), [id, setId] = useState(ids[0]), [pick, setPick] = useState<string>(), [won, setWon] = useState<string[]>([]), c = CASES[id], total = c.spans[0].ms, right = !!pick && hit(c, pick), chosen = c.spans.find((s) => s.id === pick);
  useEffect(() => { if (right && !won.includes(id)) setWon([...won, id]); }, [pick]); useEffect(() => { if (won.length === ids.length) onGoal(); }, [won]);
  const depth = (s: (typeof c.spans)[number]): number => { const p = c.spans.find((x) => x.id === s.parent); return p ? 1 + depth(p) : 0; };
  return (
    <div className="sim">
      {ids.length > 1 && <Tabs label="Случай" list={ids.map((x) => [x, CASES[x].title + (won.includes(x) ? ', найдено' : '')])} value={id} onChange={(x) => { setId(x); setPick(undefined); }} />}
      <p><strong>{c.ask}</strong> Нажми на виновника.</p>
      <div className="fall" role="group" aria-label={c.title}>{c.spans.map((s) => <button type="button" key={s.id} aria-pressed={s.id === pick} onClick={() => setPick(s.id)} aria-label={`${s.service}, ${s.name}, начало ${s.from} мс, длина ${s.ms} мс`}>
        <span style={{ paddingLeft: `${depth(s) * 0.7}rem` }}><b>{s.service}</b> {s.name}</span><span className="lane"><i style={{ left: `${(s.from / total) * 100}%`, width: `max(3px, ${(s.ms / total) * 100}%)` }} /></span><span className="num">{num(s.ms)} мс</span></button>)}</div>
      <p className={`verdict ${chosen ? (right ? 'ok-text' : 'bad-text') : ''}`} aria-live="polite">{!chosen ? 'Полоса показывает, когда кусок работы начался и сколько шёл.' : right ? <strong>{c.why}</strong> : `Своего времени тут ${num(own(c.spans, chosen))} мс из ${num(chosen.ms)}. ${own(c.spans, chosen) < chosen.ms * 0.4 ? 'Остальное это ожидание тех, кто ниже.' : 'Есть кое-что заметнее.'}`}</p>
    </div>
  );
}
