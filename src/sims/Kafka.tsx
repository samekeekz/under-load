import { useEffect, useState } from 'react';
import { num, plural } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial, Tabs } from './Pool';
import { fail, fresh, replicate, rise, send, type Acks, type Cluster } from './acks.model';
import { BACKLOG, group } from './lag.model';
import { STEPS, route, type Hash, type Key } from './partitions.model';
import { COUNT, RULES, TWINS, run, type Rule, type Trouble } from './retry.model';

const KEYS: [Key, string][] = [['none', 'без ключа'], ['concert', 'номер концерта'], ['order', 'номер заказа']];
export function PartitionsSim({ onGoal }: SimProps) {
  const [key, setKey] = useState<Key>('none'), [parts, setParts] = useState(3), [hash, setHash] = useState<Hash>('net'), [grow, setGrow] = useState(false), [met, setMet] = useState<number[]>([]);
  const r = route(key, parts, hash, grow), hurt = [...new Set(r.events.filter((e) => e.broken).map((e) => e.order))].sort(), used = new Set(r.events.map((e) => e.part)).size;
  const now = [!hurt.length && used >= 3, key === 'order' && !!hurt.length]; useEffect(() => { setMet((m) => [...new Set([...m, ...now.flatMap((x, i) => (x ? [i] : []))])]); }, [now[0], now[1]]);
  useEffect(() => { if (met.length === 2) onGoal(); }, [met]);
  const first = r.events.find((e) => e.broken), early = first && r.events.find((e) => e.order === first.order && e.step < first.step && e.done > first.done);
  return (
    <div className="sim">
      <Tabs label="Ключ сообщения" list={KEYS} value={key} onChange={setKey} />
      <div className="dials"><Dial label="Партиций:" value={parts} min={1} max={5} onChange={setParts} />
        <div className="picks"><label><input type="checkbox" checked={grow} onChange={(e) => setGrow(e.target.checked)} /> Добавить ещё одну посреди продажи</label><label><input type="checkbox" checked={hash === 'java'} onChange={(e) => setHash(e.target.checked ? 'java' : 'net')} /> Пишет сервис на Java</label></div></div>
      <ol className="parts">
        {Array.from({ length: r.parts }, (_, p) => { const list = r.events.filter((e) => e.part === p).sort((a, b) => a.done - b.done); return (
          <li key={p}><b>{p}</b><span className="lane">{list.map((e, i) => <i key={i} className={`o${e.order % 5} ${e.broken ? 'broken' : ''}`} title={`обработано ${e.done}-м по времени`}><b>{e.order}</b> {STEPS[e.step]}</i>)}{!list.length && <span className="muted small">пусто</span>}</span></li>
        ); })}
      </ol>
      <p className="verdict" aria-live="polite">{first && early ? <><strong className="bad-text">Порядок сломан у {hurt.length} {plural(hurt.length, 'заказа', 'заказов', 'заказов')}.</strong> Заказ {first.order}: «{STEPS[first.step]}» обработали раньше, чем «{STEPS[early.step]}». Эти события в разных партициях, а партиции читают независимо.</> : <><strong className="ok-text">Порядок у каждого заказа цел.</strong> Занято партиций: {used}{key !== 'none' && used < 3 ? ', остальные простаивают' : ''}.</>}</p>
      <ul className="goals"><li className={met.includes(0) ? 'ok' : ''}>Сохрани порядок и займи хотя бы три партиции</li><li className={met.includes(1) ? 'ok' : ''}>Сломай порядок, хотя ключ выбран по заказу</li></ul>
      <p className="small muted">Номера партиций считает тот же хеш, что в библиотеках: CRC32 у .NET, murmur2 у Java. Сверено с Kafka 4.3. Чем ниже партиция, тем меньше у неё накоплено, поэтому она обгоняет.</p>
    </div>
  );
}

const span = (s: number) => (s === Infinity ? 'никогда' : s < 90 ? `${Math.round(s)} с` : `${(s / 60).toFixed(1).replace('.', ',').replace(',0', '')} мин`);
export function LagSim({ onGoal }: SimProps) {
  const [parts, setParts] = useState(6), [readers, setReaders] = useState(3), [rate, setRate] = useState(200), [ms, setMs] = useState(20), [met, setMet] = useState<number[]>([]);
  const g = group(parts, readers, rate, ms), now = [g.idle > 0, g.drain < 600 && rate >= 200 && ms >= 20]; useEffect(() => { setMet((m) => [...new Set([...m, ...now.flatMap((x, i) => (x ? [i] : []))])]); }, [now[0], now[1]]);
  useEffect(() => { if (met.length === 2) onGoal(); }, [met]);
  return (
    <div className="sim">
      <div className="dials"><Dial label="Партиций:" value={parts} min={1} max={16} onChange={setParts} /><Dial label="Обработчиков:" value={readers} min={1} max={16} onChange={setReaders} /><Dial label="Событий в секунду:" value={rate} min={50} max={1000} step={50} onChange={setRate} /><Dial label="Мс на событие:" value={ms} min={5} max={100} step={5} onChange={setMs} /></div>
      <ul className="readers">{g.list.map((r) => { const load = r.parts.length ? r.inflow / r.capacity : 0; return <li key={r.id} className={!r.parts.length ? 'idle' : load >= 1 ? 'over' : ''}><b>{r.id + 1}</b><span className="track"><i className={load >= 1 ? 'bad' : ''} style={{ width: `${Math.min(100, load * 100)}%` }} /></span><span>{r.parts.length ? `партиции ${r.parts.join(', ')}` : 'сидит без дела'}</span><span className="muted">{r.parts.length ? `приходит ${num(Math.round(r.inflow))}, успевает ${num(Math.round(r.capacity))}` : ''}</span></li>; })}</ul>
      <p className="verdict" aria-live="polite">{g.grows ? <><strong className="bad-text">Отставание растёт.</strong> Через 10 минут будет {num(Math.round(g.after))} событий вместо {num(BACKLOG)}.</> : <><strong className="ok-text">Группа догоняет.</strong> Накопленные {num(BACKLOG)} событий разберёт за {span(g.drain)}.</>}{g.idle > 0 && ` Лишних обработчиков: ${g.idle}, партиций на них не хватило.`}</p>
      <ul className="goals"><li className={met.includes(0) ? 'ok' : ''}>Добавь обработчика, от которого нет никакой пользы</li><li className={met.includes(1) ? 'ok' : ''}>Разбери накопленное быстрее чем за 10 минут, не уменьшая поток и не ускоряя обработку</li></ul>
      <p className="small muted">Расчёт: события разложены по партициям поровну, обработчик делает по одному за раз.</p>
    </div>
  );
}

export function AcksSim({ onGoal }: SimProps) {
  const [acks, setAcks] = useState<Acks>('one'), [min, setMin] = useState(2), [c, setC] = useState<Cluster>(fresh), [met, setMet] = useState<number[]>([]);
  const now = [acks === 'one' && c.lost.length > 0, acks === 'all' && c.say.startsWith('Отказ')]; useEffect(() => { setMet((m) => [...new Set([...m, ...now.flatMap((x, i) => (x ? [i] : []))])]); }, [now[0], now[1]]);
  useEffect(() => { if (met.length === 2) onGoal(); }, [met]);
  const top = Math.max(0, c.next - 9);
  return (
    <div className="sim">
      <Tabs label="Когда считать записанным" list={[['one', 'acks=1'], ['all', 'acks=all']]} value={acks} onChange={(v) => { setAcks(v); setC(fresh()); }} />
      {acks === 'all' && <Dial label="min.insync.replicas:" value={min} min={1} max={3} onChange={(v) => { setMin(v); setC(fresh()); }} />}
      <div className="brokers">{c.nodes.map((n, i) => (
        <div key={i} className={`${n.up ? '' : 'down'} ${c.lead === i ? 'lead' : ''}`}>
          <h4>Узел {i + 1}</h4><p className="small muted">{!n.up ? 'лежит' : c.lead === i ? 'ведущий' : c.isr.includes(i) ? 'копия, синхронная' : 'копия, отстала'}</p>
          <p className="cells">{n.log.filter((m) => m > top).map((m) => <i key={m} className={c.acked.includes(m) ? 'ok' : c.lost.includes(m) ? 'bad' : ''}>{m}</i>)}{!n.log.length && <span className="muted small">пусто</span>}</p>
          <button type="button" className={`btn step ${n.up ? 'danger' : ''}`} onClick={() => setC(n.up ? fail(c, i) : rise(c, i))}>{n.up ? 'Уронить' : 'Поднять'}</button>
        </div>
      ))}</div>
      <div className="row"><button type="button" className="btn primary" onClick={() => setC(send(c, acks, min))}>Отправить сообщение</button><button type="button" className="btn" onClick={() => setC(replicate(c))}>Дать копиям догнать</button><span className="push" /><button type="button" className="link" onClick={() => setC(fresh())}>Сначала</button></div>
      <p className="verdict" aria-live="polite">{c.say}</p>
      <p className="small">Подтверждено продюсеру: <b>{c.acked.length + c.lost.length}</b>. Ждут ответа: <b>{c.waiting.length}</b>. Отказов: <b>{c.refused}</b>. <span className={c.lost.length ? 'bad-text' : ''}>Подтверждено и пропало: <b>{c.lost.length}</b>.</span></p>
      <ul className="goals"><li className={met.includes(0) ? 'ok' : ''}>При acks=1 потеряй сообщение, которое продюсер считает записанным</li><li className={met.includes(1) ? 'ok' : ''}>При acks=all получи честный отказ вместо потери</li></ul>
    </div>
  );
}

const STATE = { done: 'готово', dlq: 'в DLQ', lost: 'потеряно', stuck: 'повторяется без конца', behind: 'ждёт за ним' };
export function RetrySim({ onGoal }: SimProps) {
  const [rule, setRule] = useState<Rule>('skip'), [trouble, setTrouble] = useState<Trouble>('poison'), [met, setMet] = useState<string[]>([]), r = run(rule, trouble), buried = r.fates.filter((f) => f.state === 'dlq').length;
  const tag = r.fates.some((f) => f.state === 'stuck') ? 'stop' : trouble === 'outage' && buried ? 'bury' : ''; useEffect(() => { if (tag) setMet((m) => [...new Set([...m, tag])]); }, [tag]);
  useEffect(() => { if (met.length === 2) onGoal(); }, [met]);
  return (
    <div className="sim">
      <Tabs label="Что случилось" list={[['poison', 'сообщение №3 не разобрать'], ['outage', 'банк лежит 30 секунд']]} value={trouble} onChange={setTrouble} />
      <Tabs label="Правило обработчика" list={Object.entries(RULES) as [Rule, string][]} value={rule} onChange={setRule} />
      <ol className="fates">{r.fates.map((f) => <li key={f.id} className={f.state}><b>№{f.id}</b><span>{STATE[f.state]}</span><span className="muted">{f.state === 'stuck' || f.state === 'behind' ? '' : `${f.at}-я секунда`}</span></li>)}</ol>
      <p className="verdict" aria-live="polite">Здоровых обработано <b>{r.healthy} из {trouble === 'poison' ? COUNT - 1 : COUNT}</b>, последнее на {r.last}-й секунде.{!r.order && ` Событие №${TWINS[1]} того же заказа прошло без №${TWINS[0]}: порядок нарушен.`}</p>
      <ul className="goals"><li className={met.includes('stop') ? 'ok' : ''}>Останови всю партицию навсегда</li><li className={met.includes('bury') ? 'ok' : ''}>Отправь в DLQ сообщения, с которыми всё в порядке</li></ul>
      <p className="small muted">Расчёт: попытка длится секунду, паузы 1, 2, 4, 8 секунд, топик повторов ждёт 30. №{TWINS[0]} и №{TWINS[1]} про один заказ.</p>
    </div>
  );
}
