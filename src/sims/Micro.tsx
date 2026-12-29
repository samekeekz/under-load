import { useEffect, useState } from 'react';
import { plural } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial, Facts, Plot, Tabs } from './Pool';
import { DB, END, LINKS, MODULES, STUCK, WAIT, chain, health, split, type Check, type Link, type Module, type Place, type Wire } from './micro.model';
import { BASE, FROM, POWER, SPAN, TO, retryStorm, type Guard, type Pause } from './storm.model';

const pct = (v: number) => `${(v * 100).toFixed(2).replace('.', ',')} %`, sec = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1).replace('.', ',')} с` : `${ms} мс`);
/** Цели, которые остаются взятыми, даже если дальше крутить ручки. */
export function useGoals(now: boolean[], onGoal: () => void) {
  const [met, setMet] = useState<boolean[]>(now.map(() => false)); const next = met.map((m, i) => m || now[i]);
  useEffect(() => { if (next.some((v, i) => v !== met[i])) setMet(next); if (next.every(Boolean)) onGoal(); }, [next.join()]);
  return next;
}
export const Goals = ({ met, list }: { met: boolean[]; list: string[] }) => <ul className="goals">{list.map((g, i) => <li key={g} className={met[i] ? 'ok' : ''}>{g}</li>)}</ul>;

const NAMES = ['А', 'Б', 'В', 'Г', 'Д', 'Е'];
export function ModulesSim({ onGoal }: SimProps) {
  const [place, setPlace] = useState<Place>({ catalog: 0, seats: 0, orders: 0, pay: 0, mail: 0, reports: 0 }), r = split(place);
  const met = useGoals([r.calls === 3, r.calls === 0 && r.oneTx && !r.heavy && !r.mail], onGoal);
  const say = r.services === 1 ? 'Монолит. Покупка быстрая и цельная, но тяжёлый отчёт отнимает у неё базу и процессор, а зависшая почта держит её потоки.'
    : r.calls === 3 ? 'Распределённый монолит: сервисы порознь, а жить друг без друга не могут. Покупка ждёт троих по сети, и выкатывать их всё равно приходится вместе.'
      : !r.oneTx ? 'Место занимает один сервис, заказ пишет другой. Одной транзакцией это уже не сделать, нужна сага.'
        : r.heavy || r.mail ? 'Покупка цела, но рядом с ней живёт то, что ей не нужно: оно падает и тормозит вместе с ней.' : 'Вместе живёт то, что меняется вместе и нужно покупке сразу. Остальное ушло и слушает события.';
  return (
    <div className="sim">
      <div className="table modules"><table><thead><tr><th scope="col">Модуль</th>{NAMES.map((n) => <th scope="col" key={n}>{n}</th>)}</tr></thead><tbody>{MODULES.map(([id, name]) => <tr key={id}><th scope="row">{name}</th>{NAMES.map((n, i) => <td key={n}><button type="button" aria-pressed={place[id] === i} aria-label={`${name}: сервис ${n}`} onClick={() => setPlace({ ...place, [id as Module]: i })} /></td>)}</tr>)}</tbody></table></div>
      <Facts list={[['Сервисов', String(r.services), ''], ['Вызовов по сети на покупку', String(r.calls), r.calls > 1 ? 'bad' : 'ok'], ['Место и заказ', r.oneTx ? 'одна транзакция' : 'сага', r.oneTx ? 'ok' : 'bad'], ['Покупка доступна', pct(r.up), r.up < 0.998 ? 'bad' : 'ok']]} />
      <p className="small">Сколько сервисов выкатить ради правки: {r.changes.map((c, i) => <span key={c.name}>{i > 0 && ', '}{c.name} <b>{c.n}</b></span>)}.</p>
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Собрать распределённый монолит: покупка трижды ходит по сети', 'Отчёты и письма не мешают покупке, а она остаётся одной транзакцией и без сети']} />
      <p className="small muted">Каждый сервис доступен 99,9 % времени. Письма и отчёты в отдельном сервисе узнают о покупке из события.</p>
    </div>
  );
}

const FATE: Record<string, [string, string]> = { done: ['готово', 'ok-text'], later: ['сделает чуть позже', ''], queued: ['лежит, событие ждёт его', ''], failed: ['не ответил', 'bad-text'], never: ['не дошло', 'muted'] };
export function ChainSim({ onGoal }: SimProps) {
  const [w, setW] = useState<Record<Link, Wire>>({ seats: { event: false, down: false }, pay: { event: false, down: false }, mail: { event: false, down: false }, bonus: { event: false, down: false } }), r = chain(w), set = (id: Link, v: Partial<Wire>) => setW({ ...w, [id]: { ...w[id], ...v } });
  const met = useGoals([r.broke === 'mail' || r.broke === 'bonus', !r.broke && w.mail.down && w.bonus.down && r.ms < 400 && !w.seats.event && !w.pay.event], onGoal);
  const say = r.broke ? `Покупка не прошла: «${LINKS.find(([id]) => id === r.broke)![1]}» не ${r.broke === 'mail' || r.broke === 'bonus' || r.broke === 'seats' ? 'ответили' : 'ответила'} за ${sec(WAIT)}.${r.fate.seats === 'done' ? ' А место уже занято, и его надо как-то отпустить.' : ''}`
    : w.seats.event ? 'Ответили «куплено», ещё не зная, свободно ли место. Двум людям продадут одно и то же, и кому-то придётся писать «извините».'
      : w.pay.event ? 'Человек получил «заказ принят», а не «оплачен». Так тоже можно, но это другой экран: он ждёт итог, и ему надо его показать.' : Object.values(w).some((x) => x.down) ? 'Покупка прошла. Кто лежит, прочитает событие, когда поднимется.' : 'Покупка прошла.';
  return (
    <div className="sim">
      <div className="links">{LINKS.map(([id, name, ms]) => <div key={id} className={w[id].down ? 'down' : ''}><h4>{name} <span className="small muted">{ms} мс</span></h4>
        <Tabs label={`Как заказ зовёт: ${name}`} list={[['call', 'запрос'], ['event', 'событие']]} value={w[id].event ? 'event' : 'call'} onChange={(v) => set(id, { event: v === 'event' })} bare />
        <button type="button" className="link" onClick={() => set(id, { down: !w[id].down })}>{w[id].down ? 'Поднять' : 'Уронить'}</button>
        <p className={FATE[r.fate[id]][1]}>{FATE[r.fate[id]][0]}</p></div>)}</div>
      <Facts list={[['Человек ждёт', sec(r.ms), r.ms > 1000 ? 'bad' : r.ms < 400 ? 'ok' : ''], ['Покупка', r.broke ? 'ошибка' : 'прошла', r.broke ? 'bad' : 'ok'], ['Доступна в среднем', pct(r.up), r.up < 0.997 ? 'bad' : 'ok']]} />
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Сорвать покупку из-за того, что покупателю не важно', 'Письма и бонусы лежат, а покупка проходит быстрее 400 мс, место и деньги проверены сразу']} />
    </div>
  );
}

export function RetryStormSim({ onGoal }: SimProps) {
  const [timeout, setT] = useState(10), [retries, setR] = useState(0), [pause, setPause] = useState<Pause>('now'), [guard, setGuard] = useState<Guard>('none'), r = retryStorm(timeout / 10, retries, pause, guard), top = Math.max(1000, ...r.load);
  const quick = r.back !== undefined && r.back <= TO + 5, met = useGoals([r.back === undefined, quick && retries > 0], onGoal);
  const say = r.back === undefined ? `Сервер здоров с ${TO}-й секунды, а ответов нет до самого конца. Приходит ${Math.round(r.load[SPAN - 1])} запросов в секунду при силе ${POWER}, и каждый успевает устареть в очереди.`
    : quick ? `Через ${r.back - TO || 'неполную'} ${r.back - TO ? plural(r.back - TO, 'секунду', 'секунды', 'секунд') : 'секунду'} после починки всё как раньше.` : `Чинили 5 секунд, а люди ждали ещё ${r.back - TO}: сервер доделывал запросы, от которых все уже ушли.`;
  return (
    <div className="sim">
      <div className="dials"><Dial label="Повторов:" value={retries} min={0} max={5} onChange={setR} /><Dial label="Таймаут, десятых секунды:" value={timeout} min={2} max={30} onChange={setT} /></div>
      <Tabs label="Пауза перед повтором" list={[['now', 'сразу'], ['jitter', 'растёт, со случайной добавкой']]} value={pause} onChange={setPause} />
      <Tabs label="Защита" list={[['none', 'нет'], ['budget', 'бюджет: повторов до 10 %'], ['breaker', 'предохранитель'], ['bound', 'короткая очередь у сервера']]} value={guard} onChange={setGuard} />
      <Plot points={r.good} max={1000} unit="ответов в секунду вовремя" label={`Ответы вовремя по секундам, в конце ${r.good[SPAN - 1]}`} xs={['0 с', `${SPAN} с`]} />
      <Plot points={r.load} max={top} unit="запросов пришло на сервер" label={`Приходит запросов по секундам, больше всего ${top}`} xs={['0 с', `${SPAN} с`]} />
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Сервер починили, а сервис так и не поднялся', 'Вернуть сервис не позже чем через 5 секунд, оставив хотя бы один повтор']} />
      <p className="small muted">Новых запросов {BASE} в секунду, сервер берёт {POWER}. С {FROM}-й по {TO}-ю секунду он в десять раз медленнее. Расчёт сверен с программой на .NET и Polly: она лежит в папке tools/storm.</p>
    </div>
  );
}

const CHECKS: [Check, string][] = [['none', 'нет'], ['self', 'сам жив'], ['db', 'сам и база']];
export function ProbesSim({ onGoal }: SimProps) {
  const [live, setLive] = useState<Check>('none'), [ready, setReady] = useState<Check>('none'), r = health(live, ready);
  const met = useGoals([r.restarts > 1, live === 'self' && ready === 'self'], onGoal);
  const say = live === 'db' ? `База прилегла на ${DB[1] - DB[0]} секунд, и Kubernetes перезапустил здоровые поды: ${r.restarts} ${plural(r.restarts, 'раз', 'раза', 'раз')}. Афиша, которой база не нужна, лежала ${r.cachedDown} с.`
    : ready === 'db' ? `Без базы не готов никто, и убрали всех сразу. Афиша могла работать, а лежала ${r.cachedDown} с.` : live === 'none' ? 'Зависший под никто не перезапустит: он так и останется мёртвым.' : ready === 'none' ? 'Перезапуск есть, но пока под висит и пока стартует, запросы всё равно идут в него.' : 'База лежала, а афиша нет. Зависший под убрали из очереди, перезапустили и вернули.';
  return (
    <div className="sim">
      <Tabs label="livenessProbe: не прошла, перезапустить" list={CHECKS} value={live} onChange={setLive} />
      <Tabs label="readinessProbe: не прошла, не слать запросы" list={CHECKS} value={ready} onChange={setReady} />
      <Facts list={[['Перезапусков', String(r.restarts), r.restarts > 1 ? 'bad' : ''], ['Афиша лежала', `${r.cachedDown} с`, r.cachedDown ? 'bad' : 'ok'], ['Зависший под', r.stuck ? 'висит до сих пор' : 'перезапущен', r.stuck ? 'bad' : 'ok']]} />
      <Plot points={r.ok} max={100} unit="% удачных ответов" label="Доля удачных ответов по секундам" xs={['0 с', `${END} с`]} />
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Перезапустить здоровые поды из-за чужой беды', 'Афиша работает всё время, зависший под перезапущен и запросов при этом не получает']} />
      <p className="small muted">Четыре пода стартуют по 25 секунд. База лежит с {DB[0]}-й по {DB[1]}-ю секунду, на {STUCK}-й один под зависает. Шесть запросов из десяти за афишей, она в памяти. Проверка раз в 10 секунд, срабатывает после трёх неудач подряд: так Kubernetes настроен по умолчанию.</p>
    </div>
  );
}
