import type { Block } from '../content';
import { Html, Inline } from '../ui/Html';
import { Scheme } from './Design';

type P<K> = { block: Extract<Block, { kind: K }> };
const plain = (html: string) => html.replace(/<[^>]+>/g, '');

// Схема в тексте теории: те же узлы и стрелки, что в «собери схему», только без выбора.
export function SchemeView({ block }: P<'scheme'>) {
  const name = new Map(block.nodes.map((n) => [n.id, n.name])), label = `${plain(block.title)}. ` + block.wires.map((x) => `${name.get(x.from)} → ${name.get(x.to)}${x.text ? ': ' + x.text : ''}`).join('. '), all = { all: block.nodes, nodes: block.nodes, ghosts: [], wires: block.wires, label };
  return <figure className="fig"><h3><Inline html={block.title} /></h3><div className="fig-body"><Scheme {...all} tall={false} /><Scheme {...all} tall /></div><figcaption><Inline html={block.why} /></figcaption></figure>;
}

// Лента времени: кто что делал и когда ждал.
export function LanesView({ block }: P<'lanes'>) {
  const all = block.to - block.from, at = (x: number) => `${((x - block.from) / all) * 100}%`, key = new Map(block.keys.map((k) => [k.kind, k.text])), num = (x: number) => String(x).replace('.', ',');
  const fits = (p: { from: number; to: number; text: string }, wide: number) => ((p.to - p.from) / all) * wide > p.text.length * 7.4 + 10;
  return (
    <figure className="fig"><h3><Inline html={block.title} /></h3>
      <div className="fig-body">
        <ul className="fig-key">{block.keys.map((k) => <li key={k.kind}><i className={k.kind} />{k.text}</li>)}</ul>
        <div className="fig-time">
          {block.lanes.map((l) => <div className="fig-row" key={l.name}><span>{l.name}</span><div role="img" aria-label={`${l.name}: ` + l.parts.map((p) => `${num(p.from)}–${num(p.to)} ${block.unit} ${p.text || key.get(p.kind)}`).join(', ')}>{l.parts.map((p) => <i key={p.from} className={`${p.kind} ${fits(p, 270) ? '' : 'tight'}`} style={{ left: at(p.from), width: `${((p.to - p.from) / all) * 100}%` }}>{fits(p, 600) && p.text}</i>)}</div></div>)}
          <div className="fig-row fig-ticks" aria-hidden="true"><span /><div><b>{num(block.from)}</b><b>{num(block.from + all / 2)}</b><b>{num(block.to)} {block.unit}</b></div></div>
        </div>
      </div>
      <figcaption><Inline html={block.why} /></figcaption></figure>
  );
}

export const AskedView = ({ block }: P<'asked'>) => <section className="asked" aria-label="Спросят на собеседовании"><h3>Спросят на собеседовании</h3><p className="small muted">Сначала ответь вслух, потом раскрой.</p>{block.list.map((x) => <details key={x.q}><summary><Inline html={x.q} /></summary><Html html={x.a} className="prose" /></details>)}</section>;
