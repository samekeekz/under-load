import { useId, useMemo, useState } from 'react';
import type { Block } from '../content';
import { Inline, plural } from '../ui/Html';
import { order } from './Question';
import { TALL, WIDE, box, judge, match, open, span, type Node, type Picks, type Wire } from './design.model';

type P = { block: Extract<Block, { kind: 'design' }>; done: boolean; onDone: () => void };

export function Scheme({ all, nodes, ghosts, wires, tall, label }: { all: Node[]; nodes: Node[]; ghosts: Node[]; wires: Wire[]; tall: boolean; label: string }) {
  const g = tall ? TALL : WIDE, across = Math.max(...all.map((n) => (tall ? n.row : n.col))), down = Math.max(...all.map((n) => (tall ? n.col : n.row))), by = new Map(nodes.map((n) => [n.id, n]));
  const w = across * g.dx + g.w + 8, h = down * g.dy + g.h + 12;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={`scheme ${tall ? 'tall' : 'wide'}`} style={{ maxWidth: w }} role="img" aria-label={label}>
      {wires.map((x) => {
        const [x1, y1, x2, y2] = span(box(by.get(x.from)!, tall), box(by.get(x.to)!, tall)), len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len, ex = x2 - ux * 9, ey = y2 - uy * 9, flat = Math.abs(uy) < 0.2;
        return <g key={x.from + x.to} className={x.event ? 'wire event' : 'wire'}><path d={`M${x1} ${y1}L${ex} ${ey}`} /><polygon points={`${x2},${y2} ${ex - uy * 4.5},${ey + ux * 4.5} ${ex + uy * 4.5},${ey - ux * 4.5}`} />{x.text && !(tall && flat) && <text x={(x1 + ex) / 2} y={(y1 + ey) / 2 + (flat ? -7 : 4)}>{x.text}</text>}</g>;
      })}
      {ghosts.map((n) => { const b = box(n, tall); return <g key={n.id} className="node ghost"><rect x={b.x} y={b.y} width={b.w} height={b.h} rx="7" /><text x={b.x + b.w / 2} y={b.y + b.h / 2 + 5}>?</text></g>; })}
      {nodes.map((n) => { const b = box(n, tall); return <g key={n.id} className="node"><rect x={b.x} y={b.y} width={b.w} height={b.h} rx="7" /><text x={b.x + b.w / 2} y={b.y + b.h / 2 + (n.sub ? -3 : 5)}>{n.name}</text>{n.sub && <text className="sub" x={b.x + b.w / 2} y={b.y + b.h / 2 + 14}>{n.sub}</text>}</g>; })}
    </svg>
  );
}

// Собери систему: решения меняют схему, испытания проверяют её на прочность.
export function DesignView({ block, done, onDone }: P) {
  const [picks, setPicks] = useState<Picks>({}), [shown, setShown] = useState(false), [tries, setTries] = useState(0), name = useId();
  const choices = useMemo(() => block.choices.map((c) => ({ ...c, options: order(c.options.length, [...c.text].reduce((h, x) => (h * 31 + x.codePointAt(0)!) | 0, 7) >>> 0).map((i) => c.options[i]) })), [block]);
  const left = block.choices.filter((c) => !picks[c.id]).length, res = shown ? judge(block.cases, picks) : [], broke = res.filter((r) => !r.ok).length;
  const nodes = block.nodes.filter((n) => match(n.when, picks)), has = new Set(nodes.map((n) => n.id)), wires = block.wires.filter((x) => match(x.when, picks) && has.has(x.from) && has.has(x.to));
  const taken = new Set(nodes.map((n) => `${n.col},${n.row}`)), ghosts = block.nodes.filter((n) => { const at = `${n.col},${n.row}`; return !has.has(n.id) && open(n.when, picks) && !taken.has(at) && taken.add(at); });
  const title = new Map(nodes.map((n) => [n.id, n.name])), label = 'Схема. ' + wires.map((x) => `${title.get(x.from)}, ${x.event ? 'событие в' : 'запрос в'} ${title.get(x.to)}${x.text ? ': ' + x.text : ''}`).join('. ');
  const test = () => { setShown(true); setTries(tries + 1); if (judge(block.cases, picks).every((r) => r.ok)) onDone(); };
  return (
    <section className="question design" aria-label="Собери схему">
      <h3 className="work-title"><Inline html={block.title} />{done && <span className="badge">Собрано</span>}</h3>
      <div className="sim">
        <Scheme all={block.nodes} nodes={nodes} ghosts={ghosts} wires={wires} tall={false} label={label} /><Scheme all={block.nodes} nodes={nodes} ghosts={ghosts} wires={wires} tall label={label} />
        {wires.some((x) => x.event) && <p className="small muted">Пунктир это событие: отправил и не ждёшь ответа.</p>}
      </div>
      <div className="choices">{choices.map((c) => (
        <fieldset key={c.id}><legend><Inline html={c.text} /></legend><div className="options">{c.options.map((o) => <label key={o.id} className={`option ${picks[c.id] === o.id ? 'on' : ''}`}><input type="radio" name={name + c.id} checked={picks[c.id] === o.id} onChange={() => { setPicks({ ...picks, [c.id]: o.id }); setShown(false); }} /><span><Inline html={o.text} /></span></label>)}</div></fieldset>
      ))}</div>
      <p className="row"><button type="button" className="btn primary" disabled={left > 0 || shown} onClick={test}>Испытать схему</button><span className="small muted">{left > 0 ? `Осталось решить: ${left}` : shown ? `Попытка ${tries}` : 'Всё выбрано, можно ломать.'}</span></p>
      <div className="answer" aria-live="polite">{shown && <>
        <p>{broke ? <><strong className="bad-text">Сломалось {broke} из {res.length}.</strong> Поменяй решение и испытай снова.</> : <><strong className="ok-text">Выдержала все {res.length} {plural(res.length, 'испытание', 'испытания', 'испытаний')}.</strong> <Inline html={block.why} /></>}</p>
        <ul className="trials">{res.map((r, i) => <li key={i} className={r.ok ? 'ok' : 'bad'}><strong><Inline html={block.cases[i].text} /></strong><p><span className={r.ok ? 'ok-text' : 'bad-text'}>{r.ok ? 'Держит.' : 'Ломается.'}</span> <Inline html={r.say} /></p></li>)}</ul>
      </>}</div>
    </section>
  );
}
