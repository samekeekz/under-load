import { useEffect, useState } from 'react';
import { Probe } from '../blocks/Question';
import { chapterById, course, loadProbes, probes, type Question } from '../content';
import { advice } from '../progress';
import { getState, probed, unprobe, useStore } from '../store';
import { plural } from '../ui/Html';

const TOTAL = probes.length, title = (id: string) => course.find((t) => t.id === id)!.title;
const firstOpen = () => { const c = getState().check, i = probes.findIndex((p) => !(p.chapter in c)); return i < 0 ? TOTAL : i; };

/** Диагностика: сорок вопросов, по четыре на трек. Уроков не закрывает, только подсказывает порядок. */
export function Check() {
  const [list, setList] = useState<{ track: string; chapter: string; q: Question }[]>(), [lost, setLost] = useState(false), [at, setAt] = useState(firstOpen), [seen, setSeen] = useState(false), check = useStore((s) => s.check), [sure, setSure] = useState(false);
  useEffect(() => { loadProbes().then(setList, () => setLost(true)); }, []);
  const next = () => { setSeen(false); setAt(at + 1); scrollTo(0, 0); }, again = () => { unprobe(); setAt(0); setSeen(false); setSure(false); scrollTo(0, 0); };
  const plan = at >= TOTAL ? advice(check, probes) : undefined, item = list?.[at];
  if (plan) {
    const right = plan.reduce((n, t) => n + t.right, 0), start = plan.flatMap((t) => t.missed)[0];
    return (
      <main className="page"><h1>Диагностика</h1>
        <p className="lead">Верно {right} из {TOTAL}. {start ? 'Ниже разделы в том порядке, в каком их стоит проходить: сначала пробелы.' : 'Пробелов не нашлось. Бери лаборатории и system design: там сложнее всего.'}</p>
        <ol className="advice">{plan.map((t) => (
          <li key={t.track} className={{ слабо: 'weak', средне: 'fair', сильно: 'strong' }[t.level]}>
            <h2>{title(t.track)}</h2><p className="level">{t.level}, {t.right} из 4</p>
            {t.missed.length > 0 ? <p>Начни с {plural(t.missed.length, 'главы', 'глав', 'глав')}: {t.missed.map((c, i) => <span key={c}>{i > 0 && ', '}<a href={`#/lesson/${c}`}>{chapterById.get(c)!.title}</a></span>)}.</p> : <p className="muted">Можно оставить на потом: пробеги квизы и задания.</p>}
          </li>))}</ol>
        <p className="muted">Четыре вопроса показывают, где искать, но темы целиком не проверяют. Поэтому главы остались непройденными.</p>
        <p className="row">{start && <a className="btn primary" href={`#/lesson/${start}`}>Начать: {chapterById.get(start)!.title}</a>}<a className="btn" href="#/">К карте курса</a>{!sure && <button key="ask" className="link" onClick={() => setSure(true)}>Пройти ещё раз</button>}</p>
        {sure && <p className="row">Прежние ответы сотрутся.<button key="keep" className="btn" autoFocus onClick={() => setSure(false)}>Оставить</button><button key="drop" className="btn" onClick={again}>Стереть и начать</button></p>}
      </main>
    );
  }
  return (
    <main className="page"><h1>Диагностика</h1>
      {at === 0 && !seen && <p className="lead">Сорок вопросов, по четыре на раздел, около двадцати минут. В конце увидишь, где пробелы и с чего начать. Можно прерваться: ответы сохранятся.</p>}
      <p className="muted">Вопрос {at + 1} из {TOTAL}{item && `, ${title(item.track)}`}</p><progress className="done-bar" value={at + (seen ? 1 : 0)} max={TOTAL} aria-label="Сколько пройдено" />
      {lost && <p className="bad-text">Вопросы не загрузились. Проверь интернет и <button className="link" onClick={() => location.reload()}>обнови страницу</button>.</p>}
      {item && <Probe key={item.chapter} q={item.q} onAnswer={(ok) => { probed(item.chapter, ok); setSeen(true); }} />}
      {seen && item && <p className="row"><button className="btn primary" onClick={next} autoFocus>{at + 1 < TOTAL ? 'Дальше' : 'Показать, где пробелы'}</button><a className="link" href={`#/lesson/${item.chapter}`}>Глава «{chapterById.get(item.chapter)!.title}»</a></p>}
    </main>
  );
}
