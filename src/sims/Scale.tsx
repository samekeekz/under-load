import { useMemo, useState } from 'react';
import { num, plural } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Goals, useGoals } from './Micro';
import { Dial, Facts, Plot, Tabs } from './Pool';
import { BUYS, CAN, CORES, KEYS, SERVERS, WINDOW, WORK, balance, line, move, place, plan, points, reads, shed, type Queue, type Reads, type Spot, type Spread, type Times, type Trouble, type Way } from './scale.model';
import { MOST, SIZE, group, leader, put, start, write, type Side } from './raft.model';

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1).replace('.', ',')} с` : `${Math.round(v)} мс`), pct = (v: number, n = 0) => `${(v * 100).toFixed(n).replace('.', ',')} %`;

/** Гистограмма времени ответа: шкала логарифмическая, чтобы хвост было видно. */
const W = 640, H = 170, LO = 0, HI = 4;
function Spreadout({ t }: { t: Times }) {
  const bins = 56, x = (v: number) => ((Math.log10(Math.max(1, v)) - LO) / (HI - LO)) * W, count = Array(bins).fill(0); for (const v of t.sorted) count[Math.min(bins - 1, Math.max(0, Math.floor((x(v) / W) * bins)))]++;
  const top = Math.max(...count), marks = [['среднее', t.mean, 'mean'], ['p50', t.p50, ''], ['p95', t.p95, ''], ['p99', t.p99, 'tail']] as const;
  return (
    <svg className="plot spread" viewBox={`0 0 ${W} ${H + 24}`} role="img" aria-label={`Время ответа: среднее ${ms(t.mean)}, p50 ${ms(t.p50)}, p95 ${ms(t.p95)}, p99 ${ms(t.p99)}`}>
      {count.map((c, i) => c > 0 && <rect key={i} x={(i * W) / bins + 1} width={W / bins - 2} y={H - Math.max(2, (c / top) * (H - 56))} height={Math.max(2, (c / top) * (H - 56))} rx={2} className={(i * W) / bins >= x(t.p99) - W / bins ? 'far' : 'near'} />)}
      {marks.map(([n, v, c], i) => <g key={n} className={`mark ${c}`}><line x1={x(v)} x2={x(v)} y1={12 + i * 13} y2={H} /><text x={x(v) > W - 110 ? x(v) - 5 : x(v) + 5} y={12 + i * 13 + 4} textAnchor={x(v) > W - 110 ? 'end' : 'start'}>{n} {ms(v)}</text></g>)}
      <line x1={0} x2={W} y1={H} y2={H} className="edge" />{[1, 10, 100, 1000, 10_000].map((v, i) => <text key={v} x={x(v)} y={H + 18} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}>{ms(v)}</text>)}
    </svg>
  );
}

export function QueueSim({ onGoal }: SimProps) {
  const [load, setLoad] = useState(50), [workers, setW] = useState('1'), [spread, setS] = useState<Spread>('flat'), [shared, setShared] = useState<'one' | 'own'>('one'), n = +workers;
  const t = useMemo(() => line(load / 100, n, spread, shared === 'one' || n === 1), [load, n, spread, shared]);
  const met = useGoals([t.p99 >= 1000, load >= 90 && spread === 'exp' && t.p99 <= 80], onGoal);
  const say = t.p99 > 20 * t.p50 ? `Половина ответов быстрее ${ms(t.p50)}, а каждый сотый дольше ${ms(t.p99)}. По среднему ты бы этого не увидел.`
    : t.mean > 5 * WORK ? `Дело занимает ${WORK} мс, а ответа ждут ${ms(t.mean)}. Всё остальное это стояние в очереди.` : t.mean < 1.3 * WORK ? 'Очереди почти нет: ответ занимает столько, сколько само дело.' : `Дело занимает ${WORK} мс, ещё ${ms(t.mean - WORK)} в среднем уходит на очередь.`;
  return (
    <div className="sim">
      <div className="dials"><Dial label="Нагрузка, %:" value={load} min={10} max={98} onChange={setLoad} /></div>
      <Tabs label="Обработчиков (нагрузка на каждого та же)" list={[['1', '1'], ['2', '2'], ['8', '8']]} value={workers} onChange={setW} />
      <Tabs label="Дела" list={[['flat', 'все по 10 мс'], ['exp', 'разные, в среднем 10 мс'], ['rare', 'одно из ста по 200 мс']]} value={spread} onChange={setS} />
      {n > 1 && <Tabs label="Очередь" list={[['one', 'одна на всех'], ['own', 'своя у каждого, встают наугад']]} value={shared} onChange={setShared} />}
      <Spreadout t={t} />
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Довести p99 до секунды, хотя в среднем дело занимает 10 мс', 'Нагрузка от 90 %, дела разные, а p99 не больше 80 мс']} />
      <p className="small muted">Сто двадцать тысяч запросов приходят в случайные моменты. Расчёт, зерно всегда одно.</p>
    </div>
  );
}

export function BalanceSim({ onGoal }: SimProps) {
  const [way, setWay] = useState<Way>('round'), [bad, setBad] = useState<Trouble>('none'), [eject, setE] = useState<'no' | 'yes'>('no'), r = useMemo(() => balance(way, bad, eject === 'yes'), [way, bad, eject]), stuck = r.busy.filter((b) => b > 0.985).length, idle = r.busy.filter((b) => b < 0.02).length;
  const met = useGoals([r.share[0] > 0.4 && bad === 'broken', bad === 'slow' && r.times.p99 < 200, bad === 'broken' && r.errors < 0.01], onGoal);
  const say = bad === 'broken' && r.errors > 0.3 ? `Сервер 1 отвечает ошибкой за миллисекунду и потому всегда «самый свободный». Ему отдают ${pct(r.share[0])} запросов.`
    : bad === 'broken' && r.errors > 0.01 ? `Сервер 1 сломан и быстро отвечает ошибкой. Ошибок ${pct(r.errors)}.` : bad === 'broken' ? 'Пять ошибок подряд, и сервер 1 на полминуты выведен. Потом его пробуют снова.'
      : way === 'sticky' ? `Двенадцать соединений открыли раз и навсегда, и запросы идут по ним. ${idle} ${plural(idle, 'сервер', 'сервера', 'серверов')} без дела, ${stuck} ${plural(stuck, 'захлебнулся', 'захлебнулись', 'захлебнулись')}.`
        : stuck ? 'Сервер 1 впятеро медленнее, а получает столько же. Очередь к нему растёт без конца.' : bad === 'slow' ? 'Сервер 1 впятеро медленнее. Его видно по числу незаконченных запросов, и новых он получает меньше.' : 'Все серверы здоровы и заняты одинаково.';
  return (
    <div className="sim">
      <Tabs label="Кому отдать запрос" list={[['round', 'по кругу'], ['random', 'наугад'], ['least', 'самому свободному'], ['two', 'свободному из двух случайных'], ['sticky', 'по старым соединениям']]} value={way} onChange={setWay} />
      <Tabs label="Сервер 1" list={[['none', 'здоров'], ['slow', 'впятеро медленнее'], ['broken', 'мгновенно отвечает 500']]} value={bad} onChange={setBad} />
      <Tabs label="Выводить того, кто ошибается" list={[['no', 'нет'], ['yes', 'да, на 30 секунд']]} value={eject} onChange={setE} />
      <ol className="racks">{r.busy.map((b, i) => <li key={i} className={b > 0.985 ? 'bad' : i === 0 && bad === 'broken' ? 'bad' : b < 0.02 ? 'idle' : ''}><span className="tower"><i style={{ height: `${Math.max(2, b * 100)}%` }} /></span><b>{pct(b)}</b><span className="small muted">{pct(r.share[i])}</span></li>)}</ol>
      <p className="small muted">Сверху занятость сервера, под ней его доля запросов. Серверов {SERVERS}.</p>
      <Facts list={[['p50', ms(r.times.p50), ''], ['p99', stuck ? 'растёт без конца' : ms(r.times.p99), stuck || r.times.p99 > 200 ? 'bad' : 'ok'], ['Ошибок', pct(r.errors, 1), r.errors > 0.01 ? 'bad' : 'ok']]} />
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Отдать сломанному серверу больше сорока запросов из ста', 'Сервер медленный, а p99 меньше 200 мс', 'Сервер сломан, а ошибок меньше одного процента']} />
    </div>
  );
}

export function ReadsSim({ onGoal }: SimProps) {
  const [way, setWay] = useState<Reads>('any'), [lag, setLag] = useState(0), looks = reads(way, lag), main = looks.filter((l) => l.from === 'главный').length, back = looks.some((l, i) => !l.seen && looks.slice(0, i).some((x) => x.seen)), all = looks.every((l) => l.seen);
  const met = useGoals([back, all && lag >= 5 && main < 3], onGoal);
  const say = back ? 'Билет был и пропал: первую страницу собрала свежая копия, следующую отставшая. Человек звонит в поддержку.' : !all ? `Билета не видно ${looks.filter((l) => !l.seen).length} ${plural(looks.filter((l) => !l.seen).length, 'раз', 'раза', 'раз')} подряд, потом появился.${way === 'pin' ? ' Зато назад во времени он не прыгает.' : ''}`
    : way === 'main' ? 'Всё видно, но копии стоят без дела: все чтения на главном сервере.' : way === 'window' ? `Первые ${WINDOW} секунды после записи читаем с главного. Держится, пока копии отстают меньше.` : way === 'token' ? 'Запрос несёт отметку последней записи. Копия, которая до неё не дошла, не отвечает: спрашивают другую.' : 'Повезло: копия успевает раньше, чем человек откроет страницу.';
  return (
    <div className="sim">
      <Tabs label="Откуда читаем" list={[['any', 'копии по очереди'], ['pin', 'человек закреплён за копией Б'], ['window', `${WINDOW} с после записи с главного`], ['token', 'копия не старше моей записи'], ['main', 'всегда с главного']]} value={way} onChange={setWay} />
      <div className="dials"><Dial label="Копия Б отстаёт, секунд:" value={lag} min={0} max={12} onChange={setLag} /></div>
      <ol className="looks">{looks.map((l) => <li key={l.at} className={l.seen ? 'ok' : 'bad'}><span className="small muted">через {String(l.at).replace('.', ',')} с</span><b>{l.seen ? 'билет есть' : 'билета нет'}</b><span className="small">{l.from}</span></li>)}</ol>
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Билет появился и снова исчез', 'Копия Б отстаёт на 5 секунд и больше, билет виден всегда, а на главный ушло меньше трёх чтений из пяти']} />
      <p className="small muted">Билет куплен в нулевую секунду, запись на главном сервере. Копия А отстаёт на 0,1 с.</p>
    </div>
  );
}

const SHOW = 120;
export function RingSim({ onGoal }: SimProps) {
  const [way, setWay] = useState<Spot>('mod'), [servers, setN] = useState(3), [virtual, setV] = useState<'1' | '10' | '200'>('1'), v = +virtual, m = useMemo(() => move(way, servers, v), [way, servers, v]);
  const [was, now] = useMemo(() => [place(way, servers, v), place(way, servers + 1, v)], [way, servers, v]), ring = useMemo(() => (way === 'ring' ? points(servers + 1, v) : []), [way, servers, v]);
  const met = useGoals([m.moved > 0.85, m.moved < m.ideal + 0.03 && m.skew < 1.2], onGoal), arc = (a: number, b: number) => { const p = (t: number) => `${(100 + 84 * Math.sin(t * 2 * Math.PI)).toFixed(2)} ${(100 - 84 * Math.cos(t * 2 * Math.PI)).toFixed(2)}`; return `M${p(a)}A84 84 0 ${b - a > 0.5 ? 1 : 0} 1 ${p(b)}`; };
  const say = way === 'mod' ? `Остаток от деления сменился почти у всех: переезжает ${pct(m.moved)} ключей. Кэш в этот момент пуст, а база получает всё.`
    : m.skew > 1.4 ? `Переехало ${pct(m.moved)}, но дуги вышли разной длины: самый занятый сервер держит в ${m.skew.toFixed(1).replace('.', ',')} раза больше среднего.` : `Переехало ${pct(m.moved)}, меньше некуда: ${pct(m.ideal)} это доля нового сервера. Остальные ключи на месте.`;
  return (
    <div className="sim">
      <Tabs label="Как выбираем сервер для ключа" list={[['mod', 'хеш % число серверов'], ['ring', 'кольцо']]} value={way} onChange={setWay} />
      {way === 'ring' && <Tabs label="Точек на кольце у каждого сервера" list={[['1', '1'], ['10', '10'], ['200', '200']]} value={virtual} onChange={setV} />}
      <div className="dials"><Dial label="Было серверов, добавляем ещё один:" value={servers} min={3} max={9} onChange={setN} /></div>
      <div className="moving">
        <div><p className="small">{SHOW} ключей, закрашены те, что переехали</p><div className="keys" role="img" aria-label={`Переехало ${pct(m.moved)} ключей`}>{Array.from({ length: SHOW }, (_, k) => <i key={k} className={was[k] !== now[k] ? 'on' : ''}>{now[k] + 1}</i>)}</div></div>
        {way === 'ring' && <div><p className="small">Кольцо, выделен новый сервер</p><svg viewBox="0 0 200 200" className="ring" role="img" aria-label="Дуги кольца по серверам">{ring.map((p, i) => { const a = i ? ring[i - 1].at / 2 ** 32 : ring[ring.length - 1].at / 2 ** 32 - 1, b = p.at / 2 ** 32; return <path key={i} d={arc(a, b)} className={p.s === servers ? 'new' : p.s % 2 ? 'odd' : 'even'} />; })}</svg></div>}
      </div>
      <ul className="shares">{m.load.map((l, i) => <li key={i} className={i === servers ? 'new' : ''}><span>Сервер {i + 1}{i === servers && ', новый'}</span><span className="fill"><i style={{ width: `${Math.min(100, (l / KEYS) * (servers + 1) * 45)}%` }} /></span><b>{num(l)}</b></li>)}</ul>
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Добавить всего один сервер, а перевезти больше 85 % ключей', 'Перевезти почти столько, сколько достанется новому, а самый занятый сервер перегружен меньше чем на 20 %']} />
      <p className="small muted">Ключей {num(KEYS)}, хеш настоящий.</p>
    </div>
  );
}

const SIDES: [Side, string][] = [['left', 'слева'], ['right', 'справа'], ['off', 'упал']];
export function RaftSim({ onGoal }: SimProps) {
  const [c, setC] = useState(start), L = leader(c, 'left'), R = leader(c, 'right'), can = [L, R].some((x) => x && group(c, x.side).length >= MOST), one = group(c, 'left').length === 0 || group(c, 'right').length === 0;
  const met = useGoals([!!L && !!R, c.lost.length > 0, !can], onGoal);
  const say = c.note || (L && R ? `Лидеров двое: узел ${(L.term < R.term ? L : R).id + 1} ещё не знает, что его сменили. Срок у него ${Math.min(L.term, R.term)}, у нового ${Math.max(L.term, R.term)}. Подтверждать записи может только один из них.`
    : !can ? 'Большинства нет ни у кого. Записывать некому, и это правильно: лучше отказ, чем два разных прошлых.' : c.lost.length ? 'Связь вернулась, журналы сравнялись. Чего не было у большинства, то стёрто.' : one ? 'Все на связи, лидер один.' : `Лидер на стороне, где узлов ${group(c, (L ?? R)!.side).length} из ${SIZE}.`);
  return (
    <div className="sim">
      <ul className="nodes">{c.nodes.map((n) => <li key={n.id} className={`${n.side} ${n.lead ? 'lead' : ''}`}>
        <h4>Узел {n.id + 1}</h4><p className="small">{n.side === 'off' ? 'упал' : n.lead ? 'лидер' : 'слушает'}, срок {n.term}</p>
        <p className="log" aria-label={`Журнал: ${n.log.map((e, i) => `${e.v}${i < n.commit ? '' : ' не подтверждена'}`).join(', ') || 'пуст'}`}>{n.log.length ? n.log.map((e, i) => <span key={i} className={i < n.commit ? 'sure' : ''}>{e.v}</span>) : <span className="none">пусто</span>}</p>
        <Tabs label={`Где узел ${n.id + 1}`} list={SIDES} value={n.side} onChange={(s) => setC(put(c, n.id, s))} bare /></li>)}</ul>
      <p className="row"><button type="button" className="btn" onClick={() => setC(write(c, 'left'))} disabled={!group(c, 'left').length}>Записать слева</button> <button type="button" className="btn" onClick={() => setC(write(c, 'right'))} disabled={!group(c, 'right').length}>Записать справа</button> <button type="button" className="link" onClick={() => setC(start())}>Сначала</button></p>
      <p className="verdict" aria-live="polite">{say}</p>
      <Facts list={[['Подтверждено', c.acked.join(' ') || 'ничего', ''], ['Стёрто', c.lost.join(' ') || 'ничего', c.lost.length ? 'bad' : '']]} />
      <Goals met={met} list={['Два узла одновременно считают себя лидерами', 'Запись, которую принял старый лидер, исчезла', 'Записать не может никто']} />
      <p className="small muted">Левая и правая стороны не видят друг друга. Закрашенная запись подтверждена, пустая ещё нет.</p>
    </div>
  );
}

export function ShedSim({ onGoal }: SimProps) {
  const [load, setLoad] = useState(80), [way, setWay] = useState<Queue>('long'), r = useMemo(() => shed(load / 100, way), [load, way]);
  const met = useGoals([load > 100 && r.good < 50, load >= 200 && r.good > 950 && r.buys > 0.99], onGoal);
  const say = load <= 100 ? 'Сил хватает, очередь не нужна никому.' : r.good < 50 ? 'Сервер занят на все сто и не помог никому: пока очередь доходит, человек уже ушёл.' : way === 'last' ? 'Свежие успевают, старые стоят до конца и уходят. Сервер полезен, но покупки теряются наравне с остальным.'
    : way === 'paid' ? r.buys > 0.99 ? 'Покупки прошли все. Отказы достались тем, кто листал афишу: им можно показать вчерашнюю.' : 'Покупок стало больше, чем сервер успевает.' : `Лишним отказали сразу, остальные получили ответ за ${ms(r.wait * 1000)}. Но среди отказанных и ${pct(1 - r.buys)} покупок.`;
  return (
    <div className="sim">
      <div className="dials"><Dial label="Приходит, % от силы сервера:" value={load} min={50} max={400} step={10} onChange={setLoad} /></div>
      <Tabs label="Что делать с лишними" list={[['long', 'в очередь, место есть всем'], ['short', 'в очередь на 100 мс, дальше отказ'], ['last', 'сначала брать последних'], ['paid', 'короткая очередь, покупки вперёд']]} value={way} onChange={setWay} />
      <Plot points={r.line} max={CAN} unit="ответов в секунду вовремя" label={`Ответы вовремя по секундам, в конце ${r.line.at(-1)}`} xs={['0 с', '30 с']} />
      <Facts list={[['Полезных ответов', `${num(Math.round(r.good))} в секунду`, load > 100 && r.good < CAN * 0.9 ? 'bad' : 'ok'], ['Покупок прошло', pct(r.buys), r.buys < 0.99 ? 'bad' : 'ok']]} />
      <p className="verdict" aria-live="polite">{say}</p>
      <Goals met={met} list={['Сервер работает изо всех сил, а вовремя не ответил никому', 'Нагрузка вдвое больше сил, ни одна покупка не потеряна, сервер полезен целиком']} />
      <p className="small muted">Сервер успевает {num(CAN)} в секунду, человек ждёт секунду. Покупка каждый {Math.round(1 / BUYS)}-й запрос.</p>
    </div>
  );
}

const size = (b: number) => (b >= 1e12 ? `${(b / 1e12).toFixed(1).replace('.', ',')} ТБ` : b >= 1e9 ? `${Math.round(b / 1e9)} ГБ` : `${Math.round(b / 1e6)} МБ`), few = (n: number) => (n >= 1000 ? num(Math.round(n / 100) * 100) : n >= 10 ? String(Math.round(n)) : n.toFixed(1).replace('.', ','));
export function PlanSim({ onGoal }: SimProps) {
  const [people, setP] = useState(0), [acts, setA] = useState(10), [peak, setK] = useState(3), [cpu, setC] = useState(5), [kb, setB] = useState(2), P = [100_000, 300_000, 1_000_000, 3_000_000, 10_000_000, 30_000_000][people], r = plan({ people: P, acts, peak, cpu, bytes: kb * 1000 });
  const met = useGoals([r.top >= 1000 && r.mean < 200, r.top >= 5000 && r.servers <= 4], onGoal);
  return (
    <div className="sim">
      <div className="dials"><Dial label="Людей в день:" value={people} min={0} max={5} show={num(P)} onChange={setP} /><Dial label="Запросов на человека:" value={acts} min={1} max={100} onChange={setA} /><Dial label="Пик выше среднего, раз:" value={peak} min={1} max={30} onChange={setK} /><Dial label="Процессора на запрос, мс:" value={cpu} min={1} max={50} onChange={setC} /><Dial label="Пишем на запрос, КБ:" value={kb} min={0} max={50} onChange={setB} /></div>
      <Facts list={[['В среднем', `${few(r.mean)} в секунду`, ''], ['В пик', `${few(r.top)} в секунду`, ''], ['Ядер в пик', few(r.cores), ''], ['Серверов', num(r.servers), ''], ['Данных за год', size(r.year), '']]} />
      <p className="small">{num(P)} × {acts} : 86 400 = {few(r.mean)}. Умножить на {peak}: {few(r.top)}. На {cpu} мс процессора и загрузку 60 %: {few(r.cores)} {plural(Math.round(r.cores), 'ядро', 'ядра', 'ядер')}, по {CORES} на сервер, и ещё один сервер запасной.</p>
      <Goals met={met} list={['В среднем меньше 200 в секунду, а в пик больше тысячи', 'Больше пяти тысяч в секунду на четырёх серверах']} />
    </div>
  );
}
