import { useEffect, useId, useState } from 'react';
import type { SimProps } from './Interleave';
import { EVENTS, naive, play, STATES, STORIES, type Cell, type Event, type State, type Table } from './fsm.model';

const states = Object.keys(STATES) as State[], events = Object.keys(EVENTS) as Event[];
const name = (c: Cell) => (c === 'deny' ? 'отказать' : c === 'same' ? 'ничего не менять' : `«${STATES[c]}»`);

export function FsmSim({ onGoal }: SimProps) {
  const [table, setTable] = useState<Table>(naive), [state, setState] = useState<State>('paid'), [open, setOpen] = useState(0), id = useId();
  const runs = STORIES.map((s) => { const r = play(table, s.events); return { ...r, bad: s.check(r) }; }), left = runs.filter((r) => r.bad).length, r = runs[open];
  useEffect(() => { if (!left) onGoal(); }, [left]);
  const set = (e: Event, c: Cell) => setTable({ ...table, [state]: { ...table[state], [e]: c } });
  return (
    <div className="sim fsm">
      <div className="rules">
        <div className="tabs" role="group" aria-label="Состояние заказа">{states.map((s) => <button key={s} type="button" aria-pressed={s === state} onClick={() => setState(s)}>{STATES[s]}</button>)}</div>
        <p>Заказ в состоянии <strong>«{STATES[state]}»</strong>. Чем он станет, если…</p>
        <div className="cells">{events.map((e) => <label key={e} htmlFor={id + e}><span>{EVENTS[e]}</span>
          <select id={id + e} value={table[state][e]} onChange={(x) => set(e, x.target.value as Cell)}>{(['deny', 'same', ...states] as Cell[]).map((c) => <option key={c} value={c}>{c === state ? `снова «${STATES[c as State]}»` : name(c)}</option>)}</select></label>)}</div>
      </div>
      <div className="asks" role="group" aria-label="Истории">{STORIES.map((s, i) => <button key={s.name} type="button" aria-pressed={i === open} onClick={() => { setOpen(i); const at = runs[i].steps.at(-1)!; setState(at.from); }}><span>{s.name}</span><strong className={runs[i].bad ? 'bad-text' : 'ok-text'}>{runs[i].bad ? 'сломано' : 'верно'}</strong></button>)}</div>
      <div className="replay" aria-live="polite">
        <ol className="steps">{r.steps.map((s, i) => <li key={i}><span>{EVENTS[s.event]}</span> в состоянии «{STATES[s.from]}»: <strong>{s.cell === 'deny' ? 'отказ' : s.cell === 'same' ? 'без изменений' : `стало «${STATES[s.to]}»`}</strong></li>)}</ol>
        <p className="verdict">{r.bad ? r.bad + '.' : 'Эта история заканчивается правильно.'}</p>
      </div>
      <ul className="goals"><li className={left ? '' : 'ok'}>Почини таблицу, чтобы все двенадцать историй закончились верно{left ? `. Осталось: ${left}` : ''}</li></ul>
    </div>
  );
}
