import { useEffect, useRef, useState } from 'react';
import { CodeBlockView } from '../blocks/Code';
import { BugView, ExplainView, Note, OrderView, Sources } from '../blocks/Others';
import { Predict, Question, Quiz } from '../blocks/Question';
import { chapterById, chapters, loadLesson, type Block, type Lesson as Data, type Question as Q } from '../content';
import { fixed } from '../progress';
import { DesignView } from '../blocks/Design';
import { AskedView, LanesView, SchemeView } from '../blocks/Theory';
import { TraceView } from '../blocks/Trace';
import { SIMS } from '../sims';
import { mark, quizScore, remember, stepDone, update, useStore } from '../store';
import { Html } from '../ui/Html';

function BlockView({ block, lesson, step }: { block: Block; lesson: string; step: string }) {
  const path = `${lesson}/${step}/${block.id}`, done = useStore((s) => !!s.done[path]), best = useStore((s) => s.quiz[lesson]);
  const onDone = () => mark(path), key = (q: Q) => `${lesson}/${step}/${q.key}`;
  switch (block.kind) {
    case 'text': return <Html html={block.html} className="prose" />;
    case 'predict': return <Predict q={block.q} done={done} onDone={onDone} />;
    case 'q': return <Question q={block.q} done={done} onDone={onDone} onFirst={(ok) => remember([key(block.q)], ok ? [] : [key(block.q)])} />;
    case 'quiz': return <Quiz list={block.list} best={best} onResult={(percent, wrong) => { remember(block.list.map(key), wrong.map(key)); quizScore(lesson, percent); }} />;
    case 'run': case 'task': return <CodeBlockView block={block} path={path} done={done} onDone={onDone} />;
    case 'order': return <OrderView block={block} done={done} onDone={onDone} />;
    case 'bug': return <BugView block={block} done={done} onDone={onDone} />;
    case 'explain': return <ExplainView block={block} path={path} done={done} onDone={onDone} />;
    case 'trace': return <TraceView block={block} done={done} onDone={onDone} />;
    case 'design': return <DesignView block={block} done={done} onDone={onDone} />;
    case 'scheme': return <SchemeView block={block} />;
    case 'lanes': return <LanesView block={block} />;
    case 'asked': return <AskedView block={block} />;
    case 'note': return <Note title={block.title} text={block.text} />;
    case 'sources': return <Sources list={block.list} />;
    case 'sim': { const Sim = SIMS[block.name]; return <section className="sim-wrap" aria-label="Симулятор">{block.goal && <div className="goal"><h3 className="work-title">{block.name === 'interleave' ? 'Сломай сам' : 'Попробуй сам'}{done && <span className="badge ok">получилось</span>}</h3><Html html={block.goal} className="prose" /></div>}<Sim params={block.params} onGoal={onDone} /></section>; }
  }
}

export function Lesson({ id, step: at }: { id: string; step?: string }) {
  const chapter = chapterById.get(id), [data, setData] = useState<Data>(), [failed, setFailed] = useState(false);
  const state = useStore((s) => s), title = useRef<HTMLHeadingElement>(null), moved = useRef(false);
  useEffect(() => { setData(undefined); setFailed(false); loadLesson(id).then((l) => (l ? setData(l) : setFailed(!!chapter?.ready)), () => setFailed(true)); }, [id]);
  const index = Math.max(0, data?.steps.findIndex((s) => s.id === at) ?? 0), step = data?.steps[index];
  useEffect(() => { if (!step) return; update(() => ({ last: `${id}/${step.id}` })); document.title = `${step.title}. ${data!.title}`; scrollTo(0, 0); if (moved.current) title.current?.focus({ preventScroll: true }); moved.current = true;
    const strip = document.querySelector<HTMLElement>('.steps ol'), here = strip?.querySelector<HTMLElement>('[aria-current]'); // на узком экране шаги идут лентой
    if (strip && here) strip.scrollLeft = here.parentElement!.offsetLeft - 16; }, [step]);
  const go = (n: number) => { const to = data?.steps[n]; if (to) location.hash = `#/lesson/${id}/${to.id}`; };
  const forward = () => { mark(`${id}/${step!.id}`); if (index + 1 < data!.steps.length) go(index + 1); else location.hash = '#/'; };
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.target as Element).closest('input, textarea, select, [contenteditable="true"], [role="region"], pre, .cm-editor, .table, dialog') || document.querySelector('[data-unsent]')) return; /* в начатом квизе стрелка со страницы не уводит */ if (e.key === 'ArrowRight') go(index + 1); if (e.key === 'ArrowLeft') go(index - 1); };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  });
  if (!chapter) return <main className="page"><h1>Такой главы нет</h1><p><a href="#/">К карте курса</a></p></main>;
  if (!chapter.ready) {
    const next = chapters.filter((c) => c.ready);
    return <main className="page"><h1>{chapter.title}</h1><p className="lead">Глава ещё пишется.</p><p>Уже готовы: {next.map((c, i) => <span key={c.id}>{i > 0 && ', '}<a href={`#/lesson/${c.id}`}>{c.title}</a></span>)}.</p></main>;
  }
  if (failed) return <main className="page"><h1>{chapter.title}</h1><p className="bad-text">Урок не загрузился. Проверь интернет и обнови страницу.</p></main>;
  if (!data || !step) return <main className="page"><p className="muted">Открываю урок</p></main>;
  const info = chapter.ready.steps, passed = info.filter((s) => stepDone(state, id, s)).length, last = index === data.steps.length - 1, left = info[index].need.filter((b) => !state.done[`${id}/${step.id}/${b}`]).length;
  const status = fixed(state, id) ? 'Закреплён' : state.lessons[id] ? 'Решён' : `${passed} из ${info.length} шагов`;
  return (
    <div className="lesson">
      <nav className="steps" aria-label="Шаги урока">
        <a href="#/" className="small">{chapter.track.title}</a>
        <p className="steps-title">{data.title}</p>
        <p className="small muted">{status}, около {data.min} минут</p>
        <ol>{data.steps.map((s, i) => <li key={s.id} className={stepDone(state, id, info[i]) ? 'done' : ''}><a href={`#/lesson/${id}/${s.id}`} aria-current={i === index ? 'step' : undefined}>{s.title}</a></li>)}</ol>
      </nav>
      <main>
        <p className="step-of small muted">Шаг {index + 1} из {data.steps.length}</p>
        <h1 tabIndex={-1} ref={title}>{step.title}</h1>
        {step.blocks.map((b, i) => <BlockView key={`${step.id}-${i}`} block={b} lesson={id} step={step.id} />)}
        <div className="next"><button className="link" disabled={!index} onClick={() => go(index - 1)}>Назад</button>{left > 0 && <span className="small muted">Осталось сделать на этом шаге: {left}</span>}<button className={`btn ${left ? '' : 'primary'}`} onClick={forward}>{last ? 'К карте курса' : `Дальше: ${data.steps[index + 1].title}`}</button></div>
      </main>
    </div>
  );
}
