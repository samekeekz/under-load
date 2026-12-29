import { useEffect, useRef, useState } from 'react';
import { Question } from '../blocks/Question';
import { chapterById, chapters, course, labs, loadLab, loadLesson, terms, type Question as Q } from '../content';
import { dayKey, due, fixed, initial, parseState } from '../progress';
import { forget, getState, mark, unmark, replaceState, reviewed, useStore } from '../store';
import { Html, plural } from '../ui/Html';

// Очередь фиксируется при входе: вопрос не исчезает из-под рук после ответа.
export function Review() {
  const [queue] = useState(() => due(getState(), dayKey())), [at, setAt] = useState(0), [item, setItem] = useState<{ q: Q; lesson: string; step: string; title: string }>(), [seen, setSeen] = useState(false), [right, setRight] = useState(0), [lost, setLost] = useState(false);
  const key = queue[at], state = useStore((s) => s);
  useEffect(() => {
    if (!key) return; let live = true; setItem(undefined); setSeen(false); setLost(false);
    const [lesson, step, hash] = key.split('/');
    void loadLesson(lesson).then((l) => {
      if (!live) return;
      const q = l?.steps.flatMap((s) => s.blocks).flatMap((b) => (b.kind === 'q' ? [b.q] : b.kind === 'quiz' ? b.list : [])).find((x) => x.key === hash);
      if (q) setItem({ q, lesson, step, title: chapterById.get(lesson)!.title }); else { forget(key); setAt((n) => n + 1); } // вопрос убрали из урока
    }, () => live && setLost(true));
    return () => { live = false; };
  }, [key]);
  const coming = Object.values(state.review).filter((r) => r.due).map((r) => r.due).sort()[0], learned = Object.values(state.review).filter((r) => r.box === 3).length;
  if (!key) return (
    <main className="page"><h1>Повторение</h1>
      {queue.length > 0 ? <p className="lead">На сегодня всё. С первого раза вспомнил {right} из {queue.length}.</p> : <p className="lead">{coming ? 'Сегодня повторять нечего.' : 'Здесь пока пусто.'}</p>}
      <p>{coming ? <>Следующие вопросы придут {coming.split('-').reverse().join('.')}.</> : <>Сдай любой квиз, и его вопросы вернутся сюда через день, неделю и месяц: так знание остаётся надолго.</>}{learned > 0 && ` Закреплено навсегда: ${learned}.`}</p><p><a className="btn" href="#/">К карте курса</a></p></main>
  );
  return (
    <main className="page"><h1>Повторение</h1>
      <p className="muted">Вопрос {at + 1} из {queue.length}{item && <>, глава «<a href={`#/lesson/${item.lesson}/${item.step}`}>{item.title}</a>»</>}</p>
      {lost && <p className="bad-text">Вопрос не загрузился. Проверь интернет и <button className="link" onClick={() => location.reload()}>обнови страницу</button>.</p>}
      {item && <Question key={key} q={item.q} done={false} onDone={() => setSeen(true)} onFirst={(ok) => { reviewed(key, ok); if (ok) setRight(right + 1); setSeen(true); }} />}
      {seen && <p className="row"><button className="btn primary" onClick={() => setAt(at + 1)}>{at + 1 < queue.length ? 'Следующий вопрос' : 'Закончить'}</button></p>}
    </main>
  );
}

// Лаборатория: проект на своём компьютере. Отметку ставит сам ученик, когда тесты зелёные.
export function Lab({ id }: { id: string }) {
  const lab = labs.find((l) => l.id === id), [html, setHtml] = useState<string>(), [lost, setLost] = useState(false), done = useStore((s) => !!s.done[`lab/${id}`]);
  useEffect(() => { setHtml(undefined); setLost(false); if (lab) { document.title = lab.title; loadLab(id).then((x) => setHtml(x?.html), () => setLost(true)); } }, [id]);
  if (!lab) return <main className="page"><h1>Такой лаборатории нет</h1><p><a href="#/">К карте курса</a></p></main>;
  return (
    <main className="page"><p className="small muted">Лаборатория по теме «{course.find((t) => t.id === lab.track)!.title}», около {lab.min} минут{lab.docker && ', нужен Docker'}</p><h1>{lab.title}</h1>
      <p>Код лежит в репозитории, в папке <code>labs/{lab.id}</code>. <a href={`https://github.com/samekeekz/under-load/tree/main/labs/${lab.id}`} target="_blank" rel="noopener">Открыть на GitHub</a></p>
      {lost && <p className="bad-text">Условие не загрузилось. Проверь интернет и обнови страницу.</p>}
      {html && <Html html={html} className="prose" />}
      <p className="row">{done ? <><strong className="ok-text">Сделана.</strong><button className="link" onClick={() => unmark(`lab/${id}`)}>Снять отметку</button></> : <button className="btn primary" onClick={() => mark(`lab/${id}`)}>Тесты зелёные, отметить</button>}<a className="link" href="#/">К карте курса</a></p>
    </main>
  );
}

export function Terms({ id }: { id?: string }) {
  const [find, setFind] = useState(''), list = Object.values(terms).filter((t) => (t.title + ' ' + t.en).toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  useEffect(() => { if (id) document.getElementById('term-' + id)?.scrollIntoView({ block: 'center' }); }, [id]);
  return (
    <main className="page"><h1>Термины</h1><input className="field" type="search" placeholder="Найти термин" aria-label="Найти термин" value={find} onChange={(e) => setFind(e.target.value)} />
      <dl className="terms">{list.map((t) => <div key={t.id} id={'term-' + t.id} className={t.id === id ? 'on' : ''}><dt>{t.title} <span className="muted">{t.en}</span></dt><dd><Html html={t.html} /></dd></div>)}</dl>{!list.length && <p className="muted">Такого термина нет.</p>}</main>
  );
}

export function Progress() {
  const s = useStore((x) => x), file = useRef<HTMLInputElement>(null), [note, setNote] = useState(''), [sure, setSure] = useState(false);
  const solved = chapters.filter((c) => s.lessons[c.id]).length, solid = chapters.filter((c) => fixed(s, c.id)).length, ready = chapters.filter((c) => c.ready).length;
  const download = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(getState(), null, 1)], { type: 'application/json' })); a.download = `pod-nagruzkoy-${dayKey()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const load = async (f?: File) => { if (!f) return; try { replaceState(parseState(JSON.parse(await f.text()))); setNote('Прогресс загружен.'); } catch { setNote('Это не файл прогресса с этого сайта. Текущий прогресс не изменился.'); } file.current!.value = ''; };
  return (
    <main className="page"><h1>Прогресс</h1>
      <p className="lead">Решено глав: {solved}, закреплено: {solid}. Сейчас готово {ready} {plural(ready, 'глава', 'главы', 'глав')} из {chapters.length}.</p>
      <h2>Перенести на другое устройство</h2><p>Прогресс и твой код хранятся только в этом браузере. Сохрани файл и загрузи его на другом устройстве: он заменит прогресс там.</p>
      <p className="row"><button className="btn primary" onClick={download}>Сохранить в файл</button><button className="btn" onClick={() => file.current!.click()}>Загрузить из файла</button><input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => load(e.target.files?.[0])} aria-label="Файл прогресса" /></p>
      <p aria-live="polite">{note}</p>
      <h2>Начать заново</h2><p>Удаляет решения, черновики и повторение в этом браузере.</p>
      {sure ? <><p>Решённые главы, черновики и повторение пропадут, вернуть их нельзя. Если жалко, сначала сохрани файл.</p><p className="row"><button key="keep" className="btn primary" autoFocus onClick={() => setSure(false)}>Оставить</button><button key="save" className="btn" onClick={download}>Сохранить в файл</button><button key="drop" className="btn danger" onClick={() => { replaceState({ ...initial(), theme: s.theme }); setSure(false); setNote('Прогресс удалён.'); }}>Да, удалить прогресс</button></p></>
        : <p className="row"><button key="ask" className="btn" onClick={() => { setSure(true); setNote(''); }}>Удалить прогресс</button></p>}
    </main>
  );
}
