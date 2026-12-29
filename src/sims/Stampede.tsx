import { useEffect, useMemo, useState } from 'react';
import { num, plural } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial, Facts, Plot, Tabs } from './Pool';
import { APPS, CORES, POOL, storm, type Guard } from './stampede.model';

const time = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} с` : `${num(Math.round(ms))} мс`);
export function StampedeSim({ onGoal }: SimProps) {
  const [rps, setRps] = useState(500), [work, setWork] = useState(100), [guard, setGuard] = useState<Guard>('none'), r = useMemo(() => storm(rps, work, guard), [rps, work, guard]);
  const [seen, setSeen] = useState({ down: false, calm: false }), down = guard === 'none' && r.calm > 5000, calm = guard !== 'none' && rps >= 2000 && r.queries <= 4;
  useEffect(() => { if (down || calm) setSeen((s) => ({ down: s.down || down, calm: s.calm || calm })); }, [down, calm]);
  useEffect(() => { if (seen.down && seen.calm) onGoal(); }, [seen]);
  const q = `${num(r.queries)} ${plural(r.queries, 'запрос', 'запроса', 'запросов')}`;
  const say = guard === 'none' ? (r.calm > 5000 ? `База приходила в себя ${time(r.calm)}. Ключ давно в кэше, а она всё считает для тех, кто успел промахнуться.` : `За один промах база получила ${q}. Хватило бы одного.`)
    : guard === 'process' ? `Каждый из ${APPS} экземпляров посчитал сам: ${q}. Остальные ждали внутри процесса.`
      : guard === 'lock' ? `${q} на всех. Остальные ждали, пока ответ появится в кэше.` : `${q} в фоне, пока старое значение ещё живо. Не ждал никто.`;
  return (
    <div className="sim">
      <Tabs label="Защита" list={[['none', 'без защиты'], ['process', 'один на процесс'], ['lock', 'один на всех'], ['early', 'обновить заранее']]} value={guard} onChange={setGuard} />
      <div className="dials"><Dial label="Запросов ключа в секунду:" value={rps} min={100} max={5000} step={100} onChange={setRps} /><Dial label="Посчитать в базе, мс:" value={work} min={10} max={500} step={10} onChange={setWork} /></div>
      <Facts list={[['Запросов к базе', num(r.queries), r.queries > APPS ? 'bad' : 'ok'], ['Разом в базе', num(r.peak), r.peak > POOL ? 'bad' : ''], ['Худший ответ', time(r.worst), r.worst > 1000 ? 'bad' : 'ok']]} />
      <Plot points={r.points} max={Math.max(20, ...r.points)} unit="запросов в базе" label={`Сколько запросов в базе за 12 секунд, больше всего ${num(r.peak)}`} xs={['ключ ещё жив', 'через 12 секунд']} />
      <p className="verdict" aria-live="polite">{say}</p>
      <ul className="goals"><li className={seen.down ? 'ok' : ''}>Уложить базу больше чем на 5 секунд одним истёкшим ключом</li><li className={seen.calm ? 'ok' : ''}>Пережить то же при 2 000 запросов в секунду и четырёх запросах к базе</li></ul>
      <p className="small muted">Расчёт: {CORES} ядер у базы, {POOL} соединений на все {APPS} экземпляра, ключ истекает на второй секунде. Промахнувшийся запрос назад не возвращается и свой расчёт делает до конца.</p>
    </div>
  );
}
