import { useMemo, useState } from 'react';
import type { Block, Source } from '../content';
import { setDraft, useStore } from '../store';
import { Html, Inline } from '../ui/Html';

type P<K> = { block: Extract<Block, { kind: K }>; done: boolean; onDone: () => void };

// Собери порядок: нажимаешь строки в том порядке, в каком они происходят.
export function OrderView({ block, done, onDone }: P<'order'>) {
  const mixed = useMemo(() => { const xs = block.items.map((_, i) => i); let h = block.text.length * 31 + 7; do { for (let i = xs.length - 1; i > 0; i--) { h = Math.imul(h ^ (h >>> 13), 1540483477) + 11; const j = (h >>> 0) % (i + 1); [xs[i], xs[j]] = [xs[j], xs[i]]; } } while (xs.every((x, i) => x === i)); return xs; }, [block]);
  const [picked, setPicked] = useState<number[]>([]), [shown, setShown] = useState(false);
  const ok = shown && picked.every((x, i) => x === i);
  const press = (i: number) => { setShown(false); setPicked(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i]); };
  return (
    <section className="question" aria-label="Собери порядок">
      <p className="ask"><Inline html={block.text} /> <span className="small muted">Нажимай строки по порядку. Повторное нажатие убирает строку.</span></p>
      <div className="options">{mixed.map((i) => { const at = picked.indexOf(i); return <button type="button" key={i} disabled={ok} aria-pressed={at >= 0} className={`option pick ${at >= 0 ? 'on' : ''} ${shown && at >= 0 ? (at === i ? 'right' : 'wrong') : ''}`} onClick={() => press(i)}><b>{at >= 0 ? at + 1 : ''}</b><Inline html={block.items[i]} /></button>; })}</div>
      <div className="answer" aria-live="polite">{shown && (ok ? <p><strong className="ok-text">Верно.</strong> <Inline html={block.why} /></p> : <p><strong className="bad-text">Порядок другой.</strong> Строки с красной полосой стоят не на своём месте.</p>)}</div>
      {!ok && <p className="row"><button type="button" className="btn primary" disabled={picked.length < block.items.length} onClick={() => { setShown(true); if (picked.every((x, i) => x === i)) onDone(); }}>Проверить</button>{done && !shown && <span className="small muted">Уже решено.</span>}</p>}
    </section>
  );
}

export function BugView({ block, done, onDone }: P<'bug'>) {
  const [at, setAt] = useState<number>(), [miss, setMiss] = useState(0);
  const ok = at !== undefined && block.rows.includes(at);
  const press = (n: number) => { if (ok) return; setAt(n); if (block.rows.includes(n)) onDone(); else setMiss(miss + 1); };
  return (
    <section className="question" aria-label="Найди строку с ошибкой">
      <p className="ask"><Inline html={block.text} /> <span className="small muted">Нажми на строку.</span></p>
      <div className="code lines">{block.code.map((html, i) => <button type="button" key={i} className={at === i + 1 ? (ok ? 'right' : 'wrong') : ''} onClick={() => press(i + 1)}><i>{i + 1}</i><code dangerouslySetInnerHTML={{ __html: html || ' ' }} /></button>)}</div>
      <div className="answer" aria-live="polite">{at !== undefined && (ok ? <p><strong className="ok-text">Она.</strong> <Inline html={block.why} /></p> : <p><strong className="bad-text">Не строка {at}.</strong> {miss > 2 ? <button type="button" className="link" onClick={() => { setAt(block.rows[0]); onDone(); }}>Показать</button> : block.hint ? <Inline html={block.hint} /> : 'Перечитай вопрос и пройди код строка за строкой.'}</p>)}{at === undefined && done && <p className="small muted">Уже найдена.</p>}</div>
    </section>
  );
}

// Объясни сам: сначала свой текст, потом сверка по пунктам.
export function ExplainView({ block, path, done, onDone }: P<'explain'> & { path: string }) {
  const text = useStore((s) => s.drafts[path]) ?? '', [open, setOpen] = useState(done && !!text), [said, setSaid] = useState<number[]>([]);
  return (
    <section className="question" aria-label="Объясни своими словами">
      <h3 className="work-title">Объясни сам</h3>
      <p className="ask"><Inline html={block.text} /></p>
      <textarea className="field" rows={5} value={text} placeholder="Две-четыре фразы, как коллеге у доски" aria-label="Твоё объяснение" onChange={(e) => setDraft(path, e.target.value || undefined)} />
      {open ? (
        <div className="answer">
          <p><strong>Отметь, что прозвучало:</strong></p>
          {block.points.map((p, i) => <label key={i} className={`option ${said.includes(i) ? 'on' : ''}`}><input type="checkbox" checked={said.includes(i)} onChange={() => setSaid(said.includes(i) ? said.filter((x) => x !== i) : [...said, i])} /><span><Inline html={p} /></span></label>)}
          <details><summary>Пример ответа</summary><p><Inline html={block.sample} /></p></details>
          {said.length < block.points.length && <p className="small muted">Чего не хватило, допиши в своё объяснение: так запоминается лучше.</p>}
        </div>
      ) : <p className="row"><button type="button" className="btn primary" disabled={text.trim().length < 40} onClick={() => { setOpen(true); onDone(); }}>Сверить</button>{text.trim().length < 40 && <span className="small muted">Напиши хотя бы пару фраз, тогда сверка откроется.</span>}</p>}
    </section>
  );
}

const ORDER = ['документация', 'статья', 'книга', 'видео', 'курс', 'инструмент'];
export function Sources({ list }: { list: Source[] }) {
  return <ul className="sources">{[...list].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)).map((s) => <li key={s.url}><span className="kind">{s.type}, {s.lang}</span><div><a href={s.url} target="_blank" rel="noopener">{s.title}</a><p>{s.why}</p></div></li>)}</ul>;
}
export const Note = ({ title, text }: { title: string; text: string }) => <aside className="note"><h3><Inline html={title} /></h3><Html html={text} className="prose" /></aside>;
