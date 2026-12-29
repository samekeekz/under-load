import { chapterById, chapters, course, labs, probes, type Chapter } from '../content';
import { advice, dayKey, due, fixed } from '../progress';
import { LoadSim } from '../sims/Load';
import { lessonPart, useStore } from '../store';
import { Inline, plural } from '../ui/Html';

export function Home() {
  const s = useStore((x) => x), today = due(s, dayKey()).length;
  const [lastId, lastStep] = (s.last ?? '').split('/'), last = chapterById.get(lastId)?.ready && !s.lessons[lastId] ? chapterById.get(lastId) : undefined;
  const plan = advice(s.check, probes), begun = probes.filter((p) => p.chapter in s.check).length, gaps = plan?.flatMap((t) => t.missed).find((c) => !s.lessons[c]);
  const next = last ?? (gaps ? chapterById.get(gaps) : undefined) ?? chapters.find((c) => c.ready && !s.lessons[c.id]);
  const status = (c: Chapter) => { if (!c.ready) return { t: 'пишется', c: 'soon' }; if (fixed(s, c.id)) return { t: 'закреплён', c: 'fixed' }; if (s.lessons[c.id]) return { t: 'решён', c: 'done' }; const p = lessonPart(s, c.id); return p > 0 ? { t: `${Math.round(p * 100)} %`, c: 'going' } : { t: `${c.ready.min} мин`, c: 'open' }; };
  return (
    <main className="home">
      <section className="hero">
        <div className="hero-text">
          <h1>Билеты на концерт поступили в продажу</h1>
          <p className="lead">Добавь нагрузку и посмотри, что сломается первым. Потом почини. Весь курс про эту систему: от потерянного билета в двух потоках до разбора архитектуры на миллион покупателей.</p>
          {(next || today > 0) && <p className="row">{next && <a className="btn primary" href={`#/lesson/${next.id}${last && lastStep ? '/' + lastStep : ''}`}>{last ? `Продолжить: ${next.title}` : `Начать: ${next.title}`}</a>}{today > 0 && <a className="btn" href="#/review">Повторить {today} {plural(today, 'вопрос', 'вопроса', 'вопросов')}</a>}{!plan && (begun > 0 || !last) && <a className="btn" href="#/check">{begun ? `Диагностика: ${begun} из ${probes.length}` : 'Узнать, где пробелы'}</a>}</p>}
        </div>
        <LoadSim />
      </section>
      <section aria-labelledby="map">
        <h2 id="map">Карта курса</h2>
        <p className="muted">Проходить можно в любом порядке. Глава «решена», когда сделаны задания и сдан квиз, и «закреплена», когда ты вспомнил её через день, неделю и месяц.{plan ? <> Что пройти первым, сказала <a href="#/check">диагностика</a>.</> : <> Не знаешь, с чего начать? <a href="#/check">Сорок вопросов</a> покажут пробелы.</>}</p>
        <div className="tracks">{course.map((t) => (
          <section key={t.id} className="course-track" aria-labelledby={`t-${t.id}`}>
            <header><h3 id={`t-${t.id}`}>{t.title}</h3><p>{t.about}</p></header>
            <ul>{t.chapters.map((c) => { const st = status(c); return <li key={c.id} className={st.c}>{c.ready ? <a href={`#/lesson/${c.id}`}>{c.title}</a> : <span>{c.title}</span>}<span className="hook"><Inline html={c.hook} /></span><span className="state">{st.t}</span></li>; })}
              {labs.filter((l) => l.track === t.id).map((l) => <li key={l.id} className={s.done[`lab/${l.id}`] ? 'done' : 'open'}><a href={`#/lab/${l.id}`}>Лаборатория: {l.title}</a><span className="hook">{l.hook}</span><span className="state">{s.done[`lab/${l.id}`] ? 'сделана' : `${l.min} мин`}</span></li>)}</ul>
          </section>
        ))}</div>
      </section>
    </main>
  );
}
