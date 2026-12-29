import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial, Facts } from './Pool';
import { rollout } from './rollout.model';

const RPS = 50, SPREAD = 4, LONGEST = 8;
export function RolloutSim({ onGoal }: SimProps) {
  const [pause, setPause] = useState(0), [wait, setWait] = useState(5), [grace, setGrace] = useState(30);
  const r = rollout({ spread: SPREAD, pause, longest: LONGEST, wait, grace, rps: RPS }), lost = r.refused + r.cut, ok = !lost && pause <= 8 && grace <= 30;
  useEffect(() => { if (ok) onGoal(); }, [ok]);
  const span = 40, bar = (from: number, to: number, cls: string, text: string) => to > from && <i className={cls} style={{ left: `${(from / span) * 100}%`, width: `${((Math.min(to, span) - from) / span) * 100}%` }}>{text}</i>;
  return (
    <div className="sim">
      <div className="dials"><Dial label="Пауза перед остановкой:" value={pause} min={0} max={20} show={`${pause} с`} onChange={setPause} /><Dial label="Приложение ждёт начатые запросы:" value={wait} min={0} max={40} show={`${wait} с`} onChange={setWait} /><Dial label="Предел на всю остановку:" value={grace} min={5} max={40} show={`${grace} с`} onChange={setGrace} /></div>
      <div className="lanes" role="img" aria-label={`Запросы приходят на старый под ещё ${SPREAD} секунды. Он принимает их ${r.stop} секунд, потом доделывает начатое до ${r.end} секунды. Принудительное завершение на ${grace} секунде.`}>
        <div><span>Балансировщик</span><div>{bar(0, SPREAD, 'b', 'шлёт')}{bar(SPREAD, span, 'off', 'шлёт только на новые поды')}</div></div>
        <div><span>Старый под</span><div>{bar(0, r.stop, 'a', 'принимает')}{bar(r.stop, r.end, 'soft', 'доделывает')}{bar(r.end, span, 'off', '')}</div></div>
        <div><span>Предел</span><div>{bar(0, grace, 'off', '')}{bar(grace, span, 'bad', 'принудительно')}</div></div>
      </div>
      <Facts list={[['Отказ в соединении', num(r.refused), r.refused ? 'bad' : 'ok'], ['Оборвано на середине', num(r.cut), r.cut ? 'bad' : 'ok'], ['Под исчез через', `${num(r.end)} с`]]} />
      <p className="verdict" aria-live="polite">{r.refused ? 'Под уже не слушает, а балансировщик об этом ещё не знает. Эти покупатели видят ошибку соединения.' : r.cut ? (r.killed ? 'Предел на остановку наступил раньше, чем закончились начатые запросы.' : 'Приложению не хватило терпения: самые долгие запросы оборваны.') : 'Никто ничего не заметил.'}</p>
      <p className="small muted">50 запросов в секунду, самый долгий идёт 8 секунд. Балансировщики узнают об остановке за 4 секунды, в твоём кластере число будет другим.</p>
    </div>
  );
}
