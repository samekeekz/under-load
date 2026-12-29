import { useEffect, useMemo, useState } from 'react';
import { num } from '../ui/Html';
import { channel, need, rate, simulate, type Full, type Mode } from './pool.model';
import type { SimProps } from './Interleave';

export const Dial = ({ label, value, min, max, step = 1, show, onChange }: { label: string; value: number; min: number; max: number; step?: number; show?: string; onChange: (n: number) => void }) => (
  <label className="slider">{label} <strong>{show ?? num(value)}</strong><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} aria-valuetext={show ?? num(value)} /></label>
);
export const Tabs = <T extends string>({ label, list, value, onChange, bare }: { label: string; list: [T, string][]; value: T; onChange: (v: T) => void; bare?: boolean }) => (
  <div className="choice">{!bare && <span aria-hidden="true">{label}</span>}<div className="tabs" role="group" aria-label={label}>{list.map(([id, name]) => <button type="button" key={id} aria-pressed={id === value} onClick={() => onChange(id)}>{name}</button>)}</div></div>
);
export const Facts = ({ list }: { list: [string, string, ('ok' | 'bad' | '')?][] }) => <dl className="facts" aria-live="polite">{list.map(([k, v, c]) => <div key={k} className={c ?? ''}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
// Простой график: линия по точкам, подписи только у нуля и потолка.
export function Plot({ points, max, unit, label, xs }: { points: number[]; max: number; unit: string; label: string; xs: [string, string] }) {
  const W = 600, H = 130, x = (i: number) => (i / (points.length - 1)) * W, y = (v: number) => H - (Math.min(v, max) / max) * (H - 18);
  return (
    <svg className="plot" viewBox={`0 0 ${W} ${H + 22}`} role="img" aria-label={label}>
      <line x1={0} x2={W} y1={H} y2={H} className="grid" /><line x1={0} x2={W} y1={y(max)} y2={y(max)} className="grid" />
      <text x={2} y={y(max) - 7}>{num(max)} {unit}</text><text x={0} y={H + 16}>{xs[0]}</text><text x={W} y={H + 16} textAnchor="end">{xs[1]}</text>
      <path className="line" d={points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')} />
    </svg>
  );
}
const secs = (ms: number) => (ms < 1000 ? `${num(ms)} мс` : `${(ms / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} с`);

const KINDS: [string, string, number, number][] = [['cpu', 'Сжать картинку', 20, 0], ['db', 'Запрос к базе', 2, 38], ['http', 'Чужой сервис', 1, 199]];
export function Cores({ onGoal }: SimProps) {
  const [kind, setKind] = useState('cpu'), [log, setLog] = useState(0), [found, setFound] = useState<string[]>([]);
  const [, , cpu, wait] = KINDS.find((k) => k[0] === kind)!, cores = 8, threads = Math.round(2 ** log), best = need(cores, cpu, wait), now = rate(cores, threads, cpu, wait), top = rate(cores, 1e9, cpu, wait), load = now / top;
  const hit = load >= 0.99 && threads <= best * 1.15;
  useEffect(() => { if (hit && !found.includes(kind)) setFound([...found, kind]); }, [hit, kind]);
  useEffect(() => { if (found.length === KINDS.length) onGoal(); }, [found]);
  return (
    <div className="sim">
      <Tabs label="Что делает поток" list={KINDS.map(([id, name]) => [id, name])} value={kind} onChange={(v) => { setKind(v); setLog(0); }} />
      <p>Одна задача: <strong>{cpu} мс</strong> счёта и <strong>{wait} мс</strong> ожидания. Ядер {cores}.</p>
      <Dial label="Потоков:" value={log} min={0} max={12} step={0.05} show={num(threads)} onChange={setLog} />
      <Facts list={[['Ядра заняты', `${num(load * 100)} %`, load >= 0.99 ? 'ok' : ''], ['Задач в секунду', num(now)], ['Лишних потоков', num(Math.max(0, threads - best)), threads > best * 1.15 ? 'bad' : '']]} />
      <p className="verdict" aria-live="polite">{load < 0.99 ? 'Ядра простаивают: потоков мало, все ждут.' : threads > best * 1.15 ? 'Быстрее уже не станет. Лишние потоки только занимают память и место в очереди к ядру.' : 'Попал: ядра заняты, лишних нет.'}</p>
      <ul className="goals">{KINDS.map(([id, name]) => <li key={id} className={found.includes(id) ? 'ok' : ''}>{name}</li>)}</ul>
      <p className="small muted">Модель считает, что работа делится поровну, а переключения бесплатны. На деле у предела чуть хуже.</p>
    </div>
  );
}

export function PoolSim({ onGoal }: SimProps) {
  const [mode, setMode] = useState<Mode>('result'), [rps, setRps] = useState(40), run = useMemo(() => simulate(mode, rps), [mode, rps]), end = run.at(-1)!;
  const sick = end.worst > 300, worst = Math.max(1000, ...run.map((s) => s.worst));
  const [seen, setSeen] = useState({ sick: false, well: false });
  useEffect(() => { if (sick && mode === 'result') setSeen((s) => ({ ...s, sick: true })); if (!sick && mode === 'await' && rps >= 300) setSeen((s) => ({ ...s, well: true })); }, [sick, mode, rps]);
  useEffect(() => { if (seen.sick && seen.well) onGoal(); }, [seen]);
  return (
    <div className="sim">
      <Tabs label="Как ждём базу" list={[['result', 'GetAsync().Result'], ['sync', 'синхронный Get()'], ['await', 'await GetAsync()']]} value={mode} onChange={setMode} />
      <Dial label="Запросов в секунду:" value={rps} min={20} max={400} step={10} onChange={setRps} />
      <Facts list={[['Потоков через 12 с', num(end.threads)], ['Запросов в очереди', num(end.queue), end.queue > 50 ? 'bad' : 'ok'], ['Худший ответ', secs(end.worst), sick ? 'bad' : 'ok']]} />
      <Plot points={[100, ...run.map((s) => s.worst)]} max={worst} unit="мс" label={`Худшее время ответа по секундам, в конце ${secs(end.worst)}`} xs={['начало', 'через 12 секунд, худший ответ за секунду']} />
      <ul className="goals"><li className={seen.sick ? 'ok' : ''}>Довести сервис с <code>.Result</code> до ответов дольше 300 мс</li><li className={seen.well ? 'ok' : ''}>Удержать 300 запросов в секунду</li></ul>
      <p className="small muted">10 ядер, база отвечает за 100 мс, сами запросы процессор почти не занимают. Модель сверена с замером .NET 10: при 300 запросах в секунду и <code>.Result</code> через 12 секунд было 111 потоков и 2 575 запросов в очереди.</p>
    </div>
  );
}

export function ChannelSim({ onGoal }: SimProps) {
  const [rps, setRps] = useState(200), [workers, setWorkers] = useState(4), [cap, setCap] = useState(500), [full, setFull] = useState<Full>('none');
  const r = channel(rps, workers, cap, full), last = r.points.at(-1)!.queue, ok = full !== 'none' && !r.dropped && r.delay <= 2 && rps >= 200;
  useEffect(() => { if (ok) onGoal(); }, [ok]);
  return (
    <div className="sim">
      <Tabs label="Когда очередь полна" list={[['none', 'без предела'], ['wait', 'продюсер ждёт'], ['drop', 'выбросить лишнее']]} value={full} onChange={setFull} />
      <div className="dials"><Dial label="Приходит в секунду:" value={rps} min={20} max={400} step={20} onChange={setRps} /><Dial label="Обработчиков:" value={workers} min={1} max={24} onChange={setWorkers} />{full !== 'none' && <Dial label="Вместимость очереди:" value={cap} min={10} max={2000} step={10} onChange={setCap} />}</div>
      <Facts list={[['Успеваем в секунду', num(r.drain), r.drain < rps ? 'bad' : 'ok'], ['В очереди через минуту', num(last), full === 'none' && last ? 'bad' : ''], ['Ждать в очереди', secs(r.delay * 1000), r.delay > 2 ? 'bad' : 'ok'], full === 'drop' ? ['Выброшено', num(r.dropped), r.dropped ? 'bad' : 'ok'] : ['Придержано у входа', num(r.held)]]} />
      <Plot points={r.points.map((p) => p.queue)} max={Math.max(200, ...r.points.map((p) => p.queue))} unit="в очереди" label={`Длина очереди за минуту, в конце ${num(last)}`} xs={['начало', 'через минуту']} />
      <p className="small muted">Одна задача занимает обработчик на 50 мс, задачи приходят ровно.</p>
    </div>
  );
}
