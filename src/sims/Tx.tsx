import { useEffect, useMemo, useRef, useState } from 'react';
import type { SimProps } from './Interleave';
import { Tabs } from './Pool';
import { outcomes, play, type Line, type Side, type Tape, type Variant } from './tx.model';

const files = import.meta.glob<{ default: Tape }>('../../content/tx/*.json');
const GOOD = new Set(['ok', 'retry', 'error']);
const NOTE: Record<Line['kind'], string> = { todo: '', ok: '', wait: 'ждёт чужой замок', error: '', off: 'не выполнится: откат' };

function Session({ side, name, sql, lines, can, busy, onStep }: { side: Side; name: string; sql: string[]; lines: Line[]; can: boolean; busy: boolean; onStep: () => void }) {
  const here = lines.findIndex((l) => l.kind === 'todo' || l.kind === 'wait'), over = here < 0;
  return (
    <div className={`thread ${side === 'A' ? 't0' : 't1'}`}>
      <h4>{name}</h4>
      <ol className="sql">{sql.map((q, i) => <li key={i} className={`${lines[i].kind} ${i === here ? 'now' : lines[i].kind === 'todo' ? '' : 'past'}`}><code>{q}</code>{(lines[i].text || NOTE[lines[i].kind]) && <span>{lines[i].text || NOTE[lines[i].kind]}</span>}</li>)}</ol>
      <button type="button" className="btn step" disabled={!can || busy} onClick={onStep}>{over ? 'Закончил' : lines[here].kind === 'wait' ? 'Ждёт' : 'Выполнить'}</button>
    </div>
  );
}

export function TxSim({ params, onGoal }: SimProps) {
  const [tape, setTape] = useState<Tape>(), [lost, setLost] = useState(false), goals = (params.goals ?? []) as [string, string, string][];
  useEffect(() => { files[`../../content/tx/${params.scenario}.json`]().then((x) => setTape(x.default), () => setLost(true)); }, []);
  const only = params.variants as string[] | undefined, list = tape?.variants.filter((v) => !only || only.includes(v.id));
  const [id, setId] = useState<string>(), [path, setPath] = useState(''), [show, setShow] = useState<string>(), [all, setAll] = useState(false), [found, setFound] = useState<string[]>([]), hand = useRef(true);
  const v: Variant | undefined = list?.find((x) => x.id === id) ?? list?.[0], state = v && play(v, path), map = useMemo(() => v && outcomes(v), [v]);
  useEffect(() => { if (show === undefined) return; if (show.length === path.length) { setShow(undefined); return; } const t = setTimeout(() => setPath(show.slice(0, path.length + 1)), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550); return () => clearTimeout(t); }, [show, path]);
  const end = state?.end;
  useEffect(() => { if (!end || !hand.current || !v) return; const hit = goals.filter(([g, kind]) => g === v.id && kind === end.kind).map((g) => g.join()); setFound((f) => [...new Set([...f, ...hit])]); }, [end, v]);
  useEffect(() => { if (goals.length && found.length === goals.length) onGoal(); }, [found]);
  if (lost) return <div className="sim"><p className="bad-text">Симулятор не загрузился. Проверь интернет и обнови страницу.</p></div>;
  if (!tape || !list || !v || !state || !map) return <div className="sim"><p className="muted">Открываю запись базы</p></div>;
  const reset = (next?: string) => { setShow(undefined); setPath(''); hand.current = true; if (next) setId(next); }, step = (k: Side) => { if (!path) hand.current = true; setPath(path + k); };
  return (
    <div className="sim">
      <Tabs label="Как устроена транзакция" list={list.map((x) => [x.id, x.title])} value={v.id} onChange={reset} />
      <div className="threads two">
        <Session side="A" name={tape.names[0]} sql={v.a} lines={state.lines.A} can={state.can.A} busy={!!show} onStep={() => step('A')} />
        <Session side="B" name={tape.names[1]} sql={v.b} lines={state.lines.B} can={state.can.B} busy={!!show} onStep={() => step('B')} />
      </div>
      {end && <div className="table result"><table><thead><tr>{end.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead><tbody>{end.rows.map((r, i) => <tr key={i}>{r.map((x, k) => <td key={k}>{x ?? <i className="muted">null</i>}</td>)}</tr>)}</tbody></table></div>}
      <div className="row">
        <p className={`verdict ${end ? (GOOD.has(end.kind) ? 'ok-text' : 'bad-text') : ''}`} aria-live="polite">{end ? <strong>{end.say}.</strong> : 'Выбирай, чей запрос выполнится следующим.'}</p><span className="push" />
        <button type="button" className="link" disabled={!path || !!show} onClick={() => setPath(path.slice(0, -1))}>Шаг назад</button><button type="button" className="link" disabled={!path} onClick={() => reset()}>Сначала</button>
        <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Скрыть все порядки' : 'Все порядки'}</button>
      </div>
      {all && <div className="outcomes">{map.list.map((o) => <button type="button" key={o.say} onClick={() => { hand.current = false; setPath(''); setShow(o.example); }}><span>{o.say}</span><span className="track"><i className={GOOD.has(o.kind) ? 'good' : 'bad'} style={{ width: `${(o.count / map.total) * 100}%` }} /></span><span>{o.count} из {map.total}, показать</span></button>)}</div>}
      {goals.length > 0 && <ul className="goals">{goals.map((g) => <li key={g.join()} className={found.includes(g.join()) ? 'ok' : ''}>{g[2]}</li>)}</ul>}
      <p className="small muted">Это запись PostgreSQL {tape.version.split('.')[0]}: каждый порядок шагов выполнен на настоящей базе, здесь её ответы.</p>
    </div>
  );
}
