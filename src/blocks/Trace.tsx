import { useState } from 'react';
import type { Block } from '../content';
import { Html, Inline } from '../ui/Html';
import { same } from './Question';

// Пошаговый разбор: строка кода, состояние и объяснение на каждом шаге. На развилках сначала спрашивает, что будет дальше.
export function TraceView({ block, done, onDone }: { block: Extract<Block, { kind: 'trace' }>; done: boolean; onDone: () => void }) {
  const [at, setAt] = useState(0), [far, setFar] = useState(0), [tried, setTried] = useState<number[]>([]), [typed, setTyped] = useState(''), [said, setSaid] = useState<string>(), [misses, setMisses] = useState(0);
  const f = block.frames[at], was = block.frames[at - 1], last = at === block.frames.length - 1;
  const free = f.q?.answer, open = !f.q || at < far || (free !== undefined ? said !== undefined && same(said, free) : tried.some((i) => f.q!.options![i].ok));
  const wide = block.code?.some((html) => html.replace(/<[^>]+>/g, '').replace(/&\w+;/g, ' ').length > 52);
  const go = (n: number) => { setAt(n); setTried([]); setTyped(''); setSaid(undefined); setMisses(0); if (n > far) setFar(n); if (n === block.frames.length - 1 && !block.frames[n].q) onDone(); };
  const pick = (i: number) => { setTried([...tried, i]); if (last && f.q!.options![i].ok) onDone(); };
  const answer = (text: string) => { if (!text.trim()) return; setSaid(text); if (!same(text, free!)) setMisses(misses + 1); else if (last) onDone(); };
  return (
    <section className="sim-wrap trace" aria-label="Разбор по шагам">
      <h3 className="work-title"><Inline html={block.title} />{done && <span className="badge ok">пройдено</span>}</h3>
      <div className="sim">
        <div className={block.code ? `trace-body ${wide ? 'wide' : ''}` : ''}>
          {block.code && <pre className="code trace-code"><code>{block.code.map((html, i) => <span key={i} className={f.lines.includes(i + 1) ? 'now' : ''} aria-current={f.lines.includes(i + 1) ? 'step' : undefined} dangerouslySetInnerHTML={{ __html: html || ' ' }} />)}</code></pre>}
          <dl className="panes">{block.panes.map((name, i) => <div key={i} className={was && was.values[i] !== f.values[i] ? 'fresh' : ''}><dt><Inline html={name} /></dt><dd key={at}><Inline html={f.values[i]} /></dd></div>)}</dl>
        </div>
        <div aria-live="polite" className="trace-say"><Html html={f.say} className="prose" />
          {f.q && <><p className="ask"><Inline html={f.q.text} /></p>{free !== undefined
            ? open ? <p><strong className="ok-text">{free.replace(/ ±.*/, '')}</strong></p> : <form className="row" onSubmit={(e) => { e.preventDefault(); answer(typed); }}><input className={`field short ${said !== undefined ? 'wrong' : ''}`} aria-label="Ответ" placeholder="Твой ответ" value={typed} onChange={(e) => { setTyped(e.target.value); setSaid(undefined); }} spellCheck={false} autoComplete="off" /><button className="btn" disabled={!typed.trim()}>Проверить</button>{said !== undefined && <span className="bad-text">Пока неверно.</span>}{misses > 1 && <button type="button" className="link" onClick={() => { answer(free.replace(/ ±.*/, '')); }}>Показать ответ</button>}</form>
            : <div className="options">{f.q.options!.map((o, i) => { const hit = tried.includes(i) || (at < far && o.ok); return <button type="button" key={i} disabled={open || hit} className={`option ${hit ? (o.ok ? 'right' : 'wrong') : ''}`} onClick={() => pick(i)}><span><Inline html={o.text} />{hit && o.why && <span className="why"><Inline html={o.why} /></span>}</span></button>; })}</div>}{open && <p><Inline html={f.q.why} /></p>}</>}
        </div>
        <div className="row"><button type="button" className="btn primary" disabled={last || !open} onClick={() => go(at + 1)}>Дальше</button><button type="button" className="link" disabled={!at} onClick={() => go(at - 1)}>Шаг назад</button><button type="button" className="link" disabled={!at} onClick={() => go(0)}>Сначала</button><span className="small muted push">{at + 1} из {block.frames.length}</span></div>
      </div>
    </section>
  );
}
