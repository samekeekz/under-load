import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Facts } from './Pool';
import { ROWS, change, dead, fresh, needed, vacuum, type World } from './versions.model';

const ALL = Array.from({ length: ROWS }, (_, i) => i + 1);
export function VersionsSim({ onGoal }: SimProps) {
  const [w, setW] = useState<World>(fresh), [said, setSaid] = useState('12 строк на двух страницах. Меняй их и смотри, где окажутся новые версии.'), [won, setWon] = useState<string[]>([]);
  const act = (next: World, text: string) => { setW(next); setSaid(text); }, win = (id: string) => setWon((x) => (x.includes(id) ? x : [...x, id]));
  useEffect(() => { if (w.pages.length >= 5) win('grow'); }, [w]); useEffect(() => { if (won.length === 3) onGoal(); }, [won]);
  const clean = () => {
    const had = dead(w), next = vacuum(w), left = dead(next), gone = had - left;
    if (left && w.report) win('stuck'); if (gone && !left && won.includes('stuck')) win('clean');
    act(next, !had ? 'Мёртвых версий нет, убирать нечего.' : !gone ? 'Убрать нельзя ни одной: старый отчёт ещё может их прочитать.' : `Убрано ${gone}${left ? `, осталось ${left}: их держит отчёт` : '. Место свободно, следующие версии лягут сюда'}.`);
  };
  return (
    <div className="sim">
      <div className="row">
        <button type="button" className="btn" onClick={() => act(change(w, ALL), 'Каждая строка записана заново, старые версии остались лежать.')}>update всех строк</button>
        <button type="button" className="btn" onClick={() => { const id = 1 + ((w.xid * 5) % ROWS); act(change(w, [id]), `Строка ${id}: старая версия помечена, новая записана рядом.`); }}>update одной</button>
        <button type="button" className="btn" onClick={clean}>vacuum</button>
        <button type="button" className="btn" aria-pressed={!!w.report} onClick={() => act({ ...w, report: w.report ? 0 : w.xid }, w.report ? 'Отчёт закрыт. Его снимок больше никого не держит.' : 'Отчёт открыл транзакцию и видит базу такой, какая она сейчас.')}>{w.report ? 'Закрыть отчёт' : 'Открыть долгий отчёт'}</button>
      </div>
      <div className="slots" role="img" aria-label={`Страниц ${w.pages.length}, живых версий ${ROWS}, мёртвых ${dead(w)}`}>{w.pages.map((p, i) => <div key={i}><span className="small muted">стр. {i}</span>{p.map((s, k) => <i key={k} className={!s ? 'free' : !s.xmax ? 'live' : needed(w, s) ? 'held' : 'dead'}>{s ? `${s.id}·v${s.v}` : ''}</i>)}</div>)}</div>
      <p className="legend small"><i className="live" />живая<i className="dead" />мёртвая<i className="held" />мёртвая, но видна отчёту<i className="free" />свободно</p>
      <Facts list={[['Страниц в таблице', num(w.pages.length), w.pages.length > 3 ? 'bad' : ''], ['Живых строк', num(ROWS)], ['Мёртвых версий', num(dead(w)), dead(w) > 12 ? 'bad' : '']]} />
      <p className="verdict" aria-live="polite">{said}</p>
      <ul className="goals">{[['grow', 'Раздуть таблицу до пяти страниц'], ['stuck', 'Запустить vacuum, который не смог убрать мёртвое'], ['clean', 'После этого убрать всё']].map(([id, t]) => <li key={id} className={won.includes(id) ? 'ok' : ''}>{t}</li>)}</ul>
      <p className="small muted">На настоящей странице помещается около сотни таких строк, а не восемь. Чтение тоже умеет подчищать свою страницу, здесь этого нет.</p>
    </div>
  );
}
