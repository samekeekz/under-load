import { useId, useMemo, useRef, useState } from 'react';
import type { Question as Data } from '../content';
import { QUIZ_PASS } from '../progress';
import { Html, Inline, plural } from '../ui/Html';

const norm = (s: string) => s.trim().toLowerCase().replace(/[,;]/g, ' ').replace(/−/g, '-').replace(/\s+/g, ' ');
// «201 запрос», «1 000», «−5 %»: берём число, если оно в ответе одно.
const number = (s: string) => { const all = norm(s.replace(/,/g, '.')).match(/-?\d+(?: \d{3}(?!\d))*(?:\.\d+)?/g); return all?.length === 1 ? Number(all[0].replace(/ /g, '')) : NaN; };
export const same = (a: string, b: string): boolean => { const near = b.match(/^(.+) ±([\d.]+)(%?)$/); if (!near) return exact(a, b); const x = number(a), y = number(near[1]); return Math.abs(x - y) <= (near[3] ? (Math.abs(y) * +near[2]) / 100 : +near[2]) + 1e-9; };
const exact = (a: string, b: string) => norm(a) === norm(b) || (/^-?\d+([.,]\d+)?$/.test(b.replace(/\s/g, '')) && number(a) === number(b));
// Порядок вариантов зависит от вопроса и попытки, а не от записи в уроке.
export function order(n: number, seed: number) {
  const xs = Array.from({ length: n }, (_, i) => i); let h = seed;
  for (let i = n - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 15), 2246822519) + 97; const j = (h >>> 0) % (i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; }
  return xs;
}
type Given = number[] | string;
const right = (q: Data, g: Given) => (typeof g === 'string' ? same(g, q.answer!) : q.options!.every((o, i) => o.ok === g.includes(i)));
const empty = (g: Given) => (typeof g === 'string' ? !g.trim() : !g.length);
const blank = (q: Data): Given => (q.options ? [] : '');

function Fields({ q, given, onChange, shown, attempt, locked }: { q: Data; given: Given; onChange: (g: Given) => void; shown: boolean; attempt: number; locked?: boolean }) {
  const name = useId(), multi = (q.options?.filter((o) => o.ok).length ?? 0) > 1;
  const at = useMemo(() => order(q.options?.length ?? 0, parseInt(q.key, 36) + attempt * 7919), [q, attempt]);
  const freeze = locked || (shown && right(q, given));
  return (
    <fieldset disabled={freeze}>
      <legend><Inline html={q.text} />{multi && <span className="small muted"> Верных ответов несколько.</span>}</legend>
      {q.code && <Html html={q.code} />}
      {q.options ? <div className="options">{at.map((i) => {
        const o = q.options![i], on = (given as number[]).includes(i);
        return (
          <label key={i} className={`option ${on ? 'on' : ''} ${shown && on ? (o.ok ? 'right' : 'wrong') : ''} ${shown && locked && !on && o.ok ? 'missed' : ''}`}>
            <input type={multi ? 'checkbox' : 'radio'} name={name} checked={on} onChange={() => onChange(multi ? (on ? (given as number[]).filter((x) => x !== i) : [...(given as number[]), i]) : [i])} />
            <span><Inline html={o.text} />{shown && o.why && (on || (locked && o.ok)) && <span className="why"><Inline html={o.why} /></span>}</span>
          </label>
        );
      })}</div> : <input className={`field ${shown ? (right(q, given) ? 'right' : 'wrong') : ''}`} aria-label="Ответ" placeholder="Твой ответ" value={given as string} onChange={(e) => onChange(e.target.value)} spellCheck={false} autoComplete="off" />}
    </fieldset>
  );
}

// Прогноз: одна попытка и сразу разбор. Ошибиться здесь полезно, в повторение вопрос не идёт.
export function Predict({ q, done, onDone }: { q: Data; done: boolean; onDone: () => void }) {
  const [given, setGiven] = useState<Given>(blank(q)), [shown, setShown] = useState(false);
  return (
    <form className="question predict" onSubmit={(e) => { e.preventDefault(); if (!empty(given)) { setShown(true); onDone(); } }}>
      <h3 className="work-title">Твой прогноз</h3>
      <Fields q={q} given={given} onChange={setGiven} shown={shown} attempt={0} locked={shown} />
      {shown ? <div className="answer" aria-live="polite"><p><strong>{right(q, given) ? 'Так и есть.' : 'На деле иначе.'}</strong> <Inline html={q.why} /></p></div>
        : <p className="row"><button className="btn primary" disabled={empty(given)}>Узнать, что будет</button>{done && <span className="small muted">Ты уже отвечал.</span>}</p>}
    </form>
  );
}

// Вопрос диагностики: одна попытка, можно честно сказать «не знаю».
export function Probe({ q, onAnswer }: { q: Data; onAnswer: (ok: boolean) => void }) {
  const [given, setGiven] = useState<Given>(blank(q)), [shown, setShown] = useState(false), [skipped, setSkipped] = useState(false), ok = !skipped && right(q, given);
  const end = (skip: boolean) => { setSkipped(skip); setShown(true); onAnswer(!skip && right(q, given)); };
  return (
    <form className="question" onSubmit={(e) => { e.preventDefault(); if (!shown && !empty(given)) end(false); }}>
      <Fields q={q} given={given} onChange={setGiven} shown={shown} attempt={0} locked={shown} />
      <div className="answer" aria-live="polite">{shown && <p><strong className={ok ? 'ok-text' : 'bad-text'}>{ok ? 'Верно.' : skipped ? 'Разберём.' : 'Неверно.'}</strong> {!ok && q.answer && <>Ответ: {q.answer.replace(/ ±.*/, '')}. </>}<Inline html={q.why} /></p>}</div>
      {!shown && <p className="row"><button className="btn primary" disabled={empty(given)}>Ответить</button><button type="button" className="btn" onClick={() => end(true)}>Не знаю</button></p>}
    </form>
  );
}

export function Question({ q, done, onDone, onFirst }: { q: Data; done: boolean; onDone: () => void; onFirst?: (ok: boolean) => void }) {
  const [given, setGiven] = useState<Given>(blank(q)), [shown, setShown] = useState(false), [misses, setMisses] = useState(0), [tip, setTip] = useState(false);
  const first = useRef(true), ok = shown && right(q, given);
  const check = (e: React.FormEvent) => {
    e.preventDefault(); if (empty(given) || ok) return;
    const good = right(q, given); setShown(true);
    if (first.current) { first.current = false; onFirst?.(good); }
    if (good) onDone(); else setMisses(misses + 1);
  };
  const show = () => { setGiven(q.options ? q.options.flatMap((o, i) => (o.ok ? [i] : [])) : q.answer!); setShown(true); onDone(); };
  return (
    <form className="question" onSubmit={check}>
      <Fields q={q} given={given} shown={shown} attempt={0} onChange={(g) => { setGiven(g); setShown(false); }} />
      <div className="answer" aria-live="polite">{shown && (ok ? <p><strong className="ok-text">Верно.</strong> <Inline html={q.why} /></p> : <p><strong className="bad-text">Пока неверно.</strong> Попыток сколько угодно.</p>)}</div>
      {tip && !ok && <div className="hint"><b>Подсказка</b><p><Inline html={q.hint!} /></p></div>}
      {!ok && <p className="row"><button className="btn primary" disabled={empty(given)}>Проверить</button>{q.hint && !tip && <button type="button" className="link" onClick={() => setTip(true)}>Подсказка</button>}{misses > 1 && <button type="button" className="link" onClick={show}>Показать ответ</button>}{done && !shown && <span className="small muted">Этот вопрос уже решён.</span>}</p>}
    </form>
  );
}

export function Quiz({ list, best, onResult }: { list: Data[]; best?: number; onResult: (percent: number, wrong: Data[]) => void }) {
  const [attempt, setAttempt] = useState(0), [given, setGiven] = useState<Given[]>(() => list.map(blank)), [shown, setShown] = useState(false);
  const top = useRef<HTMLFormElement>(null);
  const good = list.filter((q, i) => right(q, given[i])).length, need = Math.ceil((list.length * QUIZ_PASS) / 100), left = given.filter(empty).length, passed = good >= need;
  const up = () => top.current?.scrollIntoView({ block: 'start' });
  const check = (e: React.FormEvent) => { e.preventDefault(); if (left || shown) return; setShown(true); onResult(Math.round((good / list.length) * 100), list.filter((q, i) => !right(q, given[i]))); up(); };
  const again = () => { setAttempt(attempt + 1); setGiven(list.map(blank)); setShown(false); up(); };
  return (
    <form className="quiz" onSubmit={check} ref={top} data-unsent={!shown && left < list.length ? '' : undefined}>
      <div aria-live="polite" className="quiz-head">
        {shown ? <p><strong className={passed ? 'ok-text' : 'bad-text'}>{good} из {list.length}. {passed ? 'Квиз сдан.' : `Для зачёта нужно ${need}.`}</strong> Вопросы вернутся в «Повторении» завтра, через неделю и через месяц.</p>
          : <p className="muted">{list.length} {plural(list.length, 'вопрос', 'вопроса', 'вопросов')}, для зачёта нужно {need}. Ответы откроются все сразу.{best !== undefined && ` Лучший результат: ${best} %.`}</p>}
      </div>
      <ol>{list.map((q, i) => <li key={`${attempt}-${q.key}`} className="question">
        <Fields q={q} given={given[i]} attempt={attempt} shown={shown} locked={shown} onChange={(g) => setGiven(given.map((x, k) => (k === i ? g : x)))} />
        {shown && <p className="answer"><strong className={right(q, given[i]) ? 'ok-text' : 'bad-text'}>{right(q, given[i]) ? 'Верно.' : 'Неверно.'}</strong> {!right(q, given[i]) && q.answer && <>Ответ: {q.answer}. </>}<Inline html={q.why} /></p>}
      </li>)}</ol>
      <p className="row">{shown ? <button type="button" className={`btn ${passed ? '' : 'primary'}`} onClick={again}>Пройти ещё раз</button> : <><button className="btn primary" disabled={left > 0}>Проверить квиз</button>{left > 0 && <span className="small muted">Осталось ответить: {left}</span>}</>}</p>
    </form>
  );
}
