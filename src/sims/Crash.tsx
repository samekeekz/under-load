import { useEffect, useState } from 'react';
import type { SimProps } from './Interleave';
import { Tabs } from './Pool';
import { STORIES, crash } from './crash.model';

/** params: story, goals: [вариант, 'bad' | 'all', текст][]. bad: найти падение с плохим итогом, all: проверить все места. */
export function CrashSim({ params, onGoal }: SimProps) {
  const story = STORIES[params.story], goals = params.goals as [string, 'bad' | 'all', string][], [id, setId] = useState(story.variants[0].id), [at, setAt] = useState<number>(), [seen, setSeen] = useState<Record<string, number[]>>({});
  const v = story.variants.find((x) => x.id === id)!, last = v.steps.length, r = at === undefined ? undefined : crash(story, v, at), mine = seen[id] ?? [];
  const pick = (n: number) => { setAt(n); setSeen({ ...seen, [id]: [...new Set([...mine, n])] }); };
  const met = goals.map(([g, kind]) => { const x = story.variants.find((y) => y.id === g)!, been = seen[g] ?? []; return kind === 'bad' ? been.some((n) => n < x.steps.length && !crash(story, x, n).ok) : x.steps.every((_, n) => !n || been.includes(n)); }), all = met.every(Boolean);
  useEffect(() => { if (all) onGoal(); }, [all]);
  return (
    <div className="sim">
      <Tabs label="Как написан код" list={story.variants.map((x) => [x.id, x.title])} value={id} onChange={(x) => { setId(x); setAt(undefined); }} />
      <div className="crash">
        <ol className="code-steps">{v.steps.map((s, i) => { const n = i + 1, res = mine.includes(n) ? crash(story, v, n) : undefined; return (
          <li key={i} className={at !== undefined && i < at ? 'past' : ''}><code>{s.code}</code>
            {n < last && <button type="button" aria-pressed={at === n} className={res ? (res.ok ? 'fine' : 'sad') : ''} onClick={() => pick(n)}>{res ? res.short : 'упасть здесь'}</button>}</li>
        ); })}</ol>
        <div className="aftermath" aria-live="polite">
          {!r ? <p className="muted">Выбери место, где процесс убили. Всё, что было в памяти, пропадёт. Останется то, что успели записать.</p> : <>
            <h4>{at === last ? 'Без падений' : 'После запуска'}</h4>
            {at !== last && (r.after.length ? <ol>{r.after.map((l, i) => <li key={i}><code>{l.code}</code>{l.note && <span className="small muted">{l.note}</span>}</li>)}</ol> : <p className="muted">{story.idle}</p>)}
            <p className="world">{Object.entries(story.labels).map(([k, name]) => <span key={k}>{name}: <b>{story.show?.[k]?.(r.world[k]) ?? r.world[k]}</b></span>)}</p>
            <p className={r.ok ? 'ok-text' : 'bad-text'}><strong>{r.text}</strong></p></>}
        </div>
      </div>
      <div className="row"><button type="button" className="link" onClick={() => setAt(last)}>Прогнать без падений</button></div>
      <ul className="goals">{goals.map(([, , text], i) => <li key={i} className={met[i] ? 'ok' : ''}>{text}</li>)}</ul>
    </div>
  );
}
