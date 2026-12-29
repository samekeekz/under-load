import { useEffect, useRef, useState } from 'react';
import type { Block } from '../content';
import { Stopped, cancelRun, runCs, solved, type CsResult } from '../engines/cs';
import { runRedis, type RedisResult } from '../engines/redis';
import { Sql, type SqlResult, type Table } from '../engines/sql';
import { setDraft, useStore } from '../store';
import { Editor, type Mark } from '../ui/Editor';
import { explain } from '../ui/errors';
import { Html, num } from '../ui/Html';
import { PlanView } from './Plan';

type CodeBlock = Extract<Block, { kind: 'run' | 'task' }>;
const LABEL = { cs: 'Код C#', sql: 'Запрос SQL', redis: 'Команды Redis', lua: 'Скрипт Lua' };
interface Shared { block: CodeBlock; path: string; done: boolean; onDone: () => void }
const cell = (v: unknown) => (v === null ? <i className="muted">null</i> : typeof v === 'object' ? JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x)) : String(v));

function Rows({ t }: { t: Table }) {
  if (!t.columns.length) return <p className="small muted">{t.affected ? `Изменено строк: ${num(t.affected)}.` : 'Выполнено.'}</p>;
  return (
    <>
      <div className="table result" tabIndex={0} role="region" aria-label="Результат запроса"><table><thead><tr>{t.columns.map((c, i) => <th scope="col" key={i}>{c}</th>)}</tr></thead><tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((v, k) => <td key={k}>{cell(v)}</td>)}</tr>)}</tbody></table></div>
      <p className="small muted">Строк: {num(t.total)}{t.total > t.rows.length && `, показаны первые ${t.rows.length}`}</p>
    </>
  );
}
function Checks({ list }: { list: { name: string; ok: boolean; detail: string }[] }) {
  return <ul className="checks">{list.map((c, i) => <li key={i} className={c.ok ? 'ok' : 'no'}><b>{c.ok ? 'Да' : 'Нет'}</b> <span>{c.name}{!c.ok && c.detail && <span className="muted">: {c.detail}</span>}</span></li>)}</ul>;
}

export function CodeBlockView({ block, path, done, onDone }: Shared) {
  const first = block.kind === 'task' ? block.start : block.code;
  const code = useStore((s) => s.drafts[path]) ?? first;
  const [state, setState] = useState<'idle' | 'load' | 'run'>('idle');
  const [part, setPart] = useState(0);
  const [cs, setCs] = useState<CsResult>();
  const [sql, setSql] = useState<SqlResult>();
  const [redis, setRedis] = useState<RedisResult>();
  const [fail, setFail] = useState('');
  const [marks, setMarks] = useState<Mark[]>();
  const [tries, setTries] = useState(0);
  const [hints, setHints] = useState(0);
  const [answer, setAnswer] = useState(false);
  const base = useRef<Sql>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; base.current?.close(); base.current = null; }; }, []);
  const task = block.kind === 'task' ? block : undefined;

  const run = async (check: boolean) => {
    if (state !== 'idle') return;
    setState('load'); setFail(''); setPart(0);
    const running = setTimeout(() => alive.current && setState('run'), 400);
    try {
      let good = false;
      if (block.lang === 'cs') {
        const r = await runCs(code, check ? task!.tests : undefined, (p) => { if (alive.current) { clearTimeout(running); setState(p < 1 ? 'load' : 'run'); setPart(p); } }, check ? task!.rules : undefined);
        if (!alive.current) return;
        setCs(r); good = solved(r);
        setMarks(r.diagnostics.filter((d) => d.file === 'main.cs').map((d) => ({ ...d, message: explain(d.id, d.message) })));
      } else if (block.lang !== 'sql') {
        const r = await runRedis(code, { lang: block.lang, before: block.before, call: block.call }, check ? task!.check : undefined);
        if (!alive.current) return;
        setRedis(r); good = r.solved;
      } else {
        base.current ??= new Sql('tickets', block.before);
        const r = check ? await base.current.check(code, task!.check!) : await base.current.run(code);
        if (!alive.current) return;
        setSql(r); good = !!r.checks?.length && r.checks.every((c) => c.ok);
        const at = r.error?.position;
        if (at) { const before = code.slice(0, at - 1).split('\n'), line = before.length, col = before.at(-1)!.length + 1; setMarks([{ line, col, endLine: line, endCol: col + 1, error: true, message: r.error!.message }]); } else setMarks([]);
      }
      if (check) { if (good) onDone(); else setTries((n) => n + 1); }
    } catch (e) { if (alive.current && !(e instanceof Stopped)) { setFail(e instanceof Error ? e.message : String(e)); setCs(undefined); setSql(undefined); setRedis(undefined); } }
    finally { clearTimeout(running); if (alive.current) setState('idle'); }
  };
  const back = () => { setDraft(path); setCs(undefined); setSql(undefined); setRedis(undefined); setMarks([]); setFail(''); if (block.lang === 'sql') { base.current?.close(); base.current = null; } };
  const halt = () => { if (block.lang === 'cs') cancelRun(); else { base.current?.close(); base.current = null; } };
  const text = cs?.output.replace(/\n+$/, ''), errors = cs?.diagnostics.filter((d) => d.error) ?? [];
  const won = task && ((cs && solved(cs)) || (sql?.checks?.length && sql.checks.every((c) => c.ok)) || redis?.solved);
  const busy = state === 'idle' ? '' : block.lang === 'cs' ? (part > 0 && part < 1 ? `Загружаю компилятор C#: ${Math.round(part * 100)} %. Это один раз.`  : 'Компилирую и запускаю') : block.lang !== 'sql' ? 'Выполняю' : 'База выполняет запрос. В первый раз она загружается несколько секунд.';

  return (
    <section className={`work ${task ? 'task' : ''}`} aria-label={task ? 'Задание с кодом' : 'Код, который можно запустить'} data-block={block.id}>
      {task && <><h3 className="work-title">Задание{done && <span className="badge ok">решено</span>}</h3><Html html={task.text} className="prose" /></>}
      <div className="pane">
        <Editor lang={block.lang} value={code} onChange={(v) => setDraft(path, v === first ? undefined : v)} onRun={() => run(!!task)} marks={marks} label={LABEL[block.lang]} />
        <div className="bar">
          {task && <button className="btn primary" onClick={() => run(true)} aria-disabled={state !== 'idle'}>Проверить</button>}
          {(!task || block.lang !== 'cs') && <button className={`btn ${task ? '' : 'primary'}`} onClick={() => run(false)} aria-disabled={state !== 'idle'}>Запустить</button>}
          {state !== 'idle' && <button className="link" onClick={halt}>Остановить</button>}
          <kbd>{/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl'} Enter</kbd>
          {state === 'idle' && (code !== first || block.lang === 'sql') && <button className="link push" onClick={back}>{block.lang === 'sql' ? 'Вернуть запрос и базу' : 'Вернуть как было'}</button>}
        </div>
        {block.call && <div className="call"><p className="small muted">Кнопка «Запустить» вызывает скрипт так: сначала ключи, после запятой аргументы.</p><pre className="console">{block.call.trim()}</pre></div>}
        <div className="output" aria-live="polite">
          {busy && <p className="muted">{busy}{part > 0 && part < 1 && <progress value={part} />}</p>}
          {fail && <p className="bad-text">{fail}</p>}
          {!busy && cs && (
            <>
              {errors.length > 0 && <ul className="errors">{errors.map((d, i) => <li key={i}><b>{d.file === 'main.cs' ? `Строка ${d.line}` : 'Проверка не собралась'}</b> {explain(d.id, d.message)}</li>)}</ul>}
              {text && <pre className="console">{text}</pre>}
              {cs.cut && <p className="small muted">Программа напечатала больше 40 000 знаков, остальное не показано.</p>}
              {cs.tests.length > 0 && <Checks list={cs.tests} />}
              {cs.error && <p className="bad-text">Программа упала. {cs.error}</p>}
              {cs.hung && <p className={block.kind === 'run' && block.hang ? 'warn-text' : 'bad-text'}><strong>Программа не закончилась за 10 секунд, я её остановил.</strong> {block.kind === 'run' && block.hang ? '' : 'Ищи бесконечный цикл или потоки, которые ждут друг друга.'}</p>}
              {!errors.length && !text && !cs.tests.length && !cs.error && !cs.hung && <p className="muted">Программа ничего не напечатала.</p>}
              {cs.left && !cs.error && !cs.hung && <p className="small muted">Программа закончилась, а её потоки ещё работали. Их вывод мог пропасть: дождись их через <code>Join</code> или <code>await</code>.</p>}
              {!errors.length && !cs.hung && <p className="small muted">Выполнение {num(cs.runMs)} мс</p>}
            </>
          )}
          {!busy && sql && (
            <>
              {sql.error && <p className="bad-text">{sql.error.message}{sql.error.hint && ` ${sql.error.hint}`}</p>}
              {sql.checks && <Checks list={sql.checks} />}
              {(sql.tables.some((t) => t.columns.length) ? sql.tables.filter((t) => t.columns.length && t.columns[0] !== 'pg_stat_force_next_flush') : sql.tables.slice(-1)).slice(-6).map((t, i) => <Rows key={i} t={t} />)}
              {sql.plan && <PlanView plan={sql.plan} />}
            </>
          )}
          {!busy && redis && <>{redis.checks && <Checks list={redis.checks} />}{redis.text && <pre className="console">{redis.text}</pre>}</>}
          {!busy && won && <p className="ok-text"><strong>Решено.</strong></p>}
        </div>
      </div>
      {task && (
        <div className="help">
          {task.hints.slice(0, hints).map((h, i) => <div key={i} className="hint"><b>Подсказка {i + 1}</b><Html html={h} /></div>)}
          <p className="row">
            {hints < task.hints.length && <button className="link" onClick={() => setHints(hints + 1)}>{hints ? 'Ещё подсказка' : 'Подсказка'}</button>}
            {!answer && (done || tries > 1 || hints === task.hints.length) && <button className="link" onClick={() => setAnswer(true)}>Показать решение</button>}
          </p>
          {answer && <div className="pane"><p className="pane-title">Решение</p><Editor lang={block.lang} value={task.solution} readOnly label="Решение" /></div>}
        </div>
      )}
    </section>
  );
}
