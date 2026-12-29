import { useEffect, useMemo, useRef, useState } from 'react';
import { num, plural } from '../ui/Html';
import { PROGRAMS, apply, canStep, explore, finished, isOver, isStuck, outcome, start, type Move, type Op } from './interleave.model';

const NAMES = ['Поток А', 'Поток Б'];
export interface SimProps { params: Record<string, any>; onGoal: () => void }

export function Interleave({ params, onGoal }: SimProps) {
  const options = (params.programs ?? [params.program]) as string[];
  const [name, setName] = useState(options[0]), [path, setPath] = useState<Move[]>([]), [all, setAll] = useState(false), [auto, setAuto] = useState<Move[]>();
  const p = PROGRAMS[name];
  const w = useMemo(() => path.reduce((x, m) => apply(p, x, m), start(p)), [p, path]);
  const map = useMemo(() => explore(p), [p]);
  const over = isOver(p, w), value = over ? outcome(p, w) : '', good = p.good.includes(value);
  const hand = useRef(true);
  const step = (m: Move) => { hand.current = true; setPath([...path, m]); };
  const reset = (next = name) => { setName(next); setPath([]); setAuto(undefined); if (next !== name) setAll(false); };

  // params.in: цель засчитывается только в этом варианте программы
  useEffect(() => { if (over && hand.current && value === params.goal && (!params.in || params.in === name)) onGoal(); }, [over, value]);
  useEffect(() => { // показ готового порядка по шагам
    if (!auto) return;
    if (path.length >= auto.length) { setAuto(undefined); return; }
    const t = setTimeout(() => { hand.current = false; setPath(auto.slice(0, path.length + 1)); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550);
    return () => clearTimeout(t);
  }, [auto, path]);

  const thread = (t: number) => {
    const here = w.at[t], end = finished(p, w, t), can = canStep(p, w, t), op: Op | undefined = p.threads[t][here];
    const regs = Object.entries(w.reg[t]).filter(([k]) => k !== 'ok' && k !== 'miss');
    return (
      <div className={`thread t${t}`} key={t}>
        <h4>{(p.names ?? NAMES)[t]}</h4>
        <ol>{p.threads[t].map((o, i) => <li key={i} className={i < here ? 'past' : i === here ? 'now' : ''} aria-current={i === here ? 'step' : undefined}><code>{o.code}</code></li>)}</ol>
        <p className="regs">{regs.length ? regs.map(([k, v]) => <span key={k}>{k} = <b>{p.show?.[k]?.(v) ?? v}</b></span>) : <span className="muted">пока ничего не прочитал</span>}</p>
        {p.buffers && <p className="regs buf">Буфер записи: {w.buf[t].length ? w.buf[t].map(([k, v], i) => <span key={i}>{k} = <b>{v}</b></span>) : <span className="muted">пуст</span>}</p>}
        <div className="row">
          <button className="btn step" disabled={!can || !!auto} onClick={() => step({ t })}>{end ? 'Закончил' : can ? 'Сделать шаг' : op?.wait ?? 'Ждёт'}</button>
          {w.buf[t].length > 0 && <button className="btn step" disabled={!!auto} onClick={() => step({ t, flush: true })}>Буфер в память</button>}
        </div>
      </div>
    );
  };
  return (
    <div className="sim">
      {options.length > 1 && <div className="tabs" role="group" aria-label="Вариант программы">{options.map((o) => <button key={o} aria-pressed={o === name} onClick={() => reset(o)}>{PROGRAMS[o].title}</button>)}</div>}
      <div className="threads">
        {thread(0)}
        <div className="memory"><h4>{p.place ?? 'Общая память'}</h4>{Object.entries(w.mem).filter(([k]) => p.labels[k]).map(([k, v]) => <p key={k} className={p.show?.[k] ? 'word' : ''}><span>{p.labels[k]}</span><b key={v}>{p.show?.[k]?.(v) ?? v}</b></p>)}</div>
        {thread(1)}
      </div>
      <div className="tape" aria-label="Порядок шагов">{path.map((m, i) => <button key={i} className={`t${m.t}`} title="Вернуться к этому шагу" disabled={!!auto} onClick={() => setPath(path.slice(0, i + 1))}>{m.t ? 'Б' : 'А'}{m.flush ? ' ⇣' : ''}</button>)}{!path.length && <span className="small muted">Здесь появится выбранный порядок. На любой шаг можно вернуться.</span>}</div>
      <div className="row">
        <p className={`verdict ${over ? (good ? 'ok-text' : 'bad-text') : ''}`} aria-live="polite">{over ? <><strong>{value}.</strong> {isStuck(p, w) ? 'Никто не может сделать шаг.' : good ? 'Так и должно быть.' : p.wrong ?? 'Такого результата в однопоточной программе не бывает.'}</> : p.names ? 'Выбирай, кто делает следующий шаг.' : 'Выбирай, какой поток делает следующий шаг.'}</p>
        <span className="push" />
        <button className="link" disabled={!path.length || !!auto} onClick={() => setPath(path.slice(0, -1))}>Шаг назад</button>
        <button className="link" disabled={!path.length} onClick={() => reset()}>Сначала</button>
        <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Скрыть все порядки' : 'Перебрать все порядки'}</button>
      </div>
      {all && (
        <div className="outcomes">
          <p>Всего {num(map.total)} {plural(map.total, 'порядок', 'порядка', 'порядков')}. Нажми на итог, чтобы посмотреть, как к нему прийти.</p>
          {map.outcomes.map((o) => { const ok = p.good.includes(o.value); return <button key={o.value} onClick={() => { hand.current = false; setPath([]); setAuto(o.example); }}><span>{o.value}</span><span className="track"><i className={ok ? 'good' : 'bad'} style={{ width: `${(o.count / map.total) * 100}%` }} /></span><span>{num(o.count)} {plural(o.count, 'порядок', 'порядка', 'порядков')}, {ok ? 'верно' : 'ошибка'}</span></button>; })}
        </div>
      )}
    </div>
  );
}
