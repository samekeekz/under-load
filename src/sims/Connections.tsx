import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial, Facts } from './Pool';
import { LIMIT, connections } from './connections.model';

const NEED = 10_000;
export function ConnectionsSim({ onGoal }: SimProps) {
  const [apps, setApps] = useState(6), [pool, setPool] = useState(100), [hold, setHold] = useState(20), [bouncer, setBouncer] = useState(false);
  const r = connections({ apps, pool, hold, bouncer }), enough = !r.refused && r.tps >= NEED, done = enough && !bouncer && r.ms < 10;
  useEffect(() => { if (done) onGoal(); }, [done]);
  const say = r.refused ? `База принимает ${LIMIT} соединений, а экземпляры просят ${num(r.asked)}. Лишние получат «too many clients already», и упадёт тот, кому не повезло.`
    : done ? 'Хватает с запасом, и база не захлёбывается.'
      : hold && r.idle > 40 ? `Соединения простаивают ${r.idle} % времени: их держит код, пока ждёт чужой сервис.${bouncer ? ' PgBouncer тут не помогает: транзакция открыта, соединение занято.' : ''}`
        : r.asked > 100 && !bouncer ? 'Соединений больше, чем база может обслуживать разом. Они мешают друг другу, и быстрее не становится никому.'
          : enough ? 'Пропускной способности хватает.' : `Мало: база могла бы сделать больше, но в неё почти никого не пускают.`;
  return (
    <div className="sim">
      <p>Час пик: запросов больше, чем соединений, поэтому заняты все. Нужно <strong>{num(NEED)}</strong> операций в секунду. Настройки достались от прошлой команды.</p>
      <div className="dials"><Dial label="Экземпляров сервиса" value={apps} min={1} max={20} onChange={setApps} /><Dial label="Пул в каждом" value={pool} min={1} max={100} onChange={setPool} /><Dial label="Держим соединение впустую, мс" value={hold} min={0} max={100} step={5} onChange={setHold} /></div>
      <label className="switch"><input type="checkbox" checked={bouncer} onChange={(e) => setBouncer(e.target.checked)} /> PgBouncer в режиме транзакций, 40 соединений к базе</label>
      <Facts list={[['Соединений всего', num(r.asked), r.asked > LIMIT && !bouncer ? 'bad' : ''], ['Операций в секунду', r.refused ? 'ошибки' : num(r.tps), enough ? 'ok' : 'bad'], ['Операция занимает, мс', r.refused ? 'ошибки' : num(Math.round(r.ms * 10) / 10), enough && r.ms < 10 ? 'ok' : 'bad']]} />
      <p className="verdict" aria-live="polite">{say}</p>
      <ul className="goals"><li className={done ? 'ok' : ''}>10 000 операций в секунду быстрее 10 мс, без PgBouncer</li></ul>
      <p className="small muted">Скорость базы при 1, 4, 16, 32, 64, 128 и 256 соединениях замерена pgbench на ноутбуке, между точками и дальше расчёт. На твоём железе числа будут другими, а форма кривой такой же.</p>
    </div>
  );
}
