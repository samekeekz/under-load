import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Facts } from './Pool';
import { GEN0, cache, collect, evict, fresh, request, type Heap } from './heap.model';

const ABOUT = ['поколение 0: всё новое', 'поколение 1: пережило одну сборку', 'поколение 2: живёт долго'];
export function HeapSim({ onGoal }: SimProps) {
  const [h, setH] = useState<Heap>(fresh), [said, setSaid] = useState('Обработай несколько запросов и посмотри, что остаётся.'), [won, setWon] = useState<string[]>([]);
  const act = (n: Heap, text: string) => { setH(n); setSaid(n.gcs.join() !== h.gcs.join() && !text.startsWith('Собрали') ? `Поколение 0 заполнилось, сборка прошла сама. ${text}` : text); }, win = (id: string) => setWon((x) => (x.includes(id) ? x : [...x, id]));
  const old = h.objs.filter((o) => o.gen === 2), rot = old.filter((o) => !o.alive).length;
  useEffect(() => { if (h.gcs[0] >= 2 && h.moved === 0) win('cheap'); if (rot >= 3) win('rot'); if (won.includes('rot') && !rot && h.gcs[2]) win('full'); }, [h]);
  useEffect(() => { if (won.length === 3) onGoal(); }, [won]);
  const gc = (g: 0 | 1 | 2) => { const n = collect(h, g); act(n, `Собрали поколения 0${g ? `…${g}` : ''}: убрано ${n.freed - h.freed}, перенесено живых ${n.pause}.${g < 2 && rot ? ` В поколении 2 лежит мёртвых ${rot}, туда не заглядывали.` : ''}`); };
  return (
    <div className="sim">
      <div className="row">
        <button type="button" className="btn" onClick={() => act(request(h), 'Запрос создал пять объектов, ответил, и они больше никому не нужны.')}>Обработать запрос</button>
        <button type="button" className="btn" onClick={() => act(cache(h), 'Объект лежит в кэше, на него есть ссылка.')}>Положить в кэш</button>
        <button type="button" className="btn" disabled={!h.objs.some((o) => o.cached && o.alive)} onClick={() => act(evict(h), 'Самая старая запись выброшена из кэша. Память она всё ещё занимает.')}>Вытеснить из кэша</button>
      </div>
      <div className="row"><button type="button" className="btn" onClick={() => gc(0)}>Сборка поколения 0</button><button type="button" className="btn" onClick={() => gc(2)}>Полная сборка</button><span className="push" /><button type="button" className="link" onClick={() => { setH(fresh()); setSaid('Чистая куча.'); }}>Сначала</button></div>
      <div className="gens">{[0, 1, 2].map((g) => { const list = h.objs.filter((o) => o.gen === g); return <section key={g}><h4 className="small">{ABOUT[g]}</h4><div role="img" aria-label={`живых ${list.filter((o) => o.alive).length}, мёртвых ${list.filter((o) => !o.alive).length}`}>{list.map((o) => <i key={o.id} className={o.alive ? 'live' : 'dead'} />)}{g === 0 && Array.from({ length: Math.max(0, GEN0 - list.length) }, (_, i) => <i key={'f' + i} className="free" />)}</div></section>; })}</div>
      <p className="legend small"><i className="live" />нужен<i className="dead" />мусор<i className="free" />свободно</p>
      <Facts list={[['Сборок 0 / 1 / 2', h.gcs.join(' / ')], ['Перенесено объектов', num(h.moved)], ['Мусора в поколении 2', num(rot), rot > 2 ? 'bad' : '']]} />
      <p className="verdict" aria-live="polite">{said}</p>
      <ul className="goals">{[['cheap', 'Две сборки поколения 0, которые не перенесли ни одного объекта'], ['rot', 'Три мёртвых объекта в поколении 2'], ['full', 'Убери их']].map(([id, t]) => <li key={id} className={won.includes(id) ? 'ok' : ''}>{t}</li>)}</ul>
    </div>
  );
}
