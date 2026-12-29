import { useEffect, useMemo, useRef, useState } from 'react';
import { chapters, course, labs, terms } from '../content';

interface Hit { href: string; title: string; where: string; more?: string; soon?: boolean }
const plain = (s: string) => s.replace(/<[^>]+>/g, '').toLowerCase().replace(/ё/g, 'е');
// Как говорят и как написано в курсе.
const SAME: [string, string][] = [['дедлок', 'взаимн'], ['deadlock', 'взаимн'], ['шардинг', 'шардир'], ['шард', 'шард'], ['кеш', 'кэш'], ['кубер', 'kubernetes'], ['k8s', 'kubernetes'], ['постгре', 'postgres'], ['редис', 'redis'], ['кафк', 'kafka'], ['графк', 'graphql'], ['докер', 'docker'], ['лимитер', 'ограничител'], ['репликац', 'реплик'], ['вебсокет', 'чат'], ['ретра', 'повтор']];
const ENDING = /(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|иях|ах|ях|ов|ев|ей|ой|ий|ый|ая|яя|ое|ее|ые|ие|ую|юю|ия|ию|ии|ам|ям|ом|ем|а|я|ы|и|о|е|у|ю|ь)$/;
const stem = (w: string) => { const same = SAME.find(([a]) => w.startsWith(a)); if (same) return same[1]; const cut = w.replace(ENDING, ''); return cut.length >= 3 ? cut : w; };
const ALL: Hit[] = [
  ...chapters.map((c) => ({ href: `#/lesson/${c.id}`, title: c.title, where: c.track.title + (c.ready ? '' : ', пишется'), more: `${c.hook} ${c.ready?.about ?? ''}`, soon: !c.ready })),
  ...chapters.flatMap((c) => c.ready?.steps.map((s) => ({ href: `#/lesson/${c.id}/${s.id}`, title: s.title, where: c.title })) ?? []),
  ...labs.map((l) => ({ href: `#/lab/${l.id}`, title: l.title, where: `лаборатория, ${course.find((t) => t.id === l.track)!.title}` })),
  ...Object.values(terms).map((t) => ({ href: `#/terms/${t.id}`, title: t.title, where: `термин, ${t.en}`, more: t.html })),
];
export function Search({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [q, setQ] = useState(''), [at, setAt] = useState(0);
  const hits = useMemo(() => { const words = plain(q).split(/\s+/).filter(Boolean).map(stem), has = (s: string) => words.every((w) => plain(s).includes(w)), rank = (h: Hit) => (h.soon ? 3 : has(h.title) ? 0 : has(`${h.title} ${h.where}`) ? 1 : 2);
    return ALL.filter((h) => has(`${h.title} ${h.where} ${h.more ?? ''}`)).sort((a, b) => rank(a) - rank(b)).slice(0, 12); }, [q]);
  useEffect(() => { box.current!.showModal(); }, []);
  useEffect(() => { document.getElementById(`hit-${at}`)?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const open = (h?: Hit) => { if (h) { location.hash = h.href; onClose(); } };
  return (
    <dialog ref={box} className="search" aria-label="Поиск" onClose={onClose} onClick={(e) => e.target === box.current && onClose()}>
      <input className="field" autoFocus placeholder="Глава, шаг или термин" aria-label="Поиск" role="combobox" aria-expanded="true" aria-controls="hits" aria-activedescendant={hits[at] && `hit-${at}`} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); } if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); } if (e.key === 'Enter') { e.preventDefault(); open(hits[at]); } }} />
      <ul id="hits" role="listbox">{hits.map((h, i) => <li key={h.href} id={`hit-${i}`} role="option" aria-selected={i === at} onClick={() => open(h)} onMouseMove={() => setAt(i)}><span>{h.title}</span><span className="small muted">{h.where}</span></li>)}</ul>
      {!hits.length && <p className="muted">Ничего не нашлось.</p>}
    </dialog>
  );
}
