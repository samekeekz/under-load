import { useEffect, useRef, useState } from 'react';
import { terms, type Term } from '../content';
import { Html } from './Html';

// Подсказка к термину: нажатие на подчёркнутое слово в любом тексте урока.
export function TermCard() {
  const [term, setTerm] = useState<Term>(), box = useRef<HTMLDivElement>(null), from = useRef<HTMLElement>(null);
  useEffect(() => {
    const f = (e: MouseEvent) => { const b = (e.target as Element).closest<HTMLElement>('.term'); if (!b) return; e.preventDefault(); from.current = b; setTerm({ ...terms[b.dataset.term!] }); };
    document.addEventListener('click', f); return () => document.removeEventListener('click', f);
  }, []);
  useEffect(() => {
    const el = box.current, at = from.current?.getBoundingClientRect();
    if (!term || !el || !at) return;
    if (!el.matches(':popover-open')) el.showPopover();
    const w = el.offsetWidth, h = el.offsetHeight, below = at.bottom + 8 + h < innerHeight;
    el.style.left = `${Math.max(12, Math.min(at.left, innerWidth - w - 12))}px`; el.style.top = `${Math.max(12, below ? at.bottom + 8 : at.top - h - 8)}px`;
    const hide = () => el.hidePopover(); addEventListener('scroll', hide, { once: true, passive: true }); addEventListener('hashchange', hide, { once: true });
    return () => { removeEventListener('scroll', hide); removeEventListener('hashchange', hide); };
  }, [term]);
  return <div ref={box} popover="auto" className="term-card" role="note">{term && <><p><strong>{term.title}</strong> <span className="muted">{term.en}</span></p><Html html={term.html} /></>}</div>;
}
