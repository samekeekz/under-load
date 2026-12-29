import { useEffect, useMemo, useRef, useState } from 'react';
import { chapters, course, labs, terms } from '../content';

interface Hit { href: string; title: string; where: string; soon?: boolean }
const ALL: Hit[] = [
  ...chapters.map((c) => ({ href: `#/lesson/${c.id}`, title: c.title, where: c.track.title + (c.ready ? '' : ', пишется'), soon: !c.ready })),
  ...chapters.flatMap((c) => c.ready?.steps.map((s) => ({ href: `#/lesson/${c.id}/${s.id}`, title: s.title, where: c.title })) ?? []),
  ...labs.map((l) => ({ href: `#/lab/${l.id}`, title: l.title, where: `лаборатория, ${course.find((t) => t.id === l.track)!.title}` })),
  ...Object.values(terms).map((t) => ({ href: `#/terms/${t.id}`, title: t.title, where: `термин, ${t.en}` })),
];
export function Search({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [q, setQ] = useState(''), [at, setAt] = useState(0);
  const hits = useMemo(() => { const words = q.toLowerCase().split(/\s+/).filter(Boolean); return ALL.filter((h) => words.every((w) => (h.title + ' ' + h.where).toLowerCase().includes(w))).sort((a, b) => +!!a.soon - +!!b.soon).slice(0, 12); }, [q]);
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
