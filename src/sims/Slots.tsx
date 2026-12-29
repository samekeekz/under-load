import { useEffect, useState } from 'react';
import { num } from '../ui/Html';
import type { SimProps } from './Interleave';
import { Dial } from './Pool';
import { hashed, node, slot } from './slots.model';

const START = ['cart:42', 'cart:42:promo', 'user:42'];
export function SlotsSim({ onGoal }: SimProps) {
  const [keys, setKeys] = useState(START), [nodes, setNodes] = useState(3), list = keys.map((k) => ({ k, part: hashed(k), s: slot(k) }));
  const one = new Set(list.map((x) => x.s)).size === 1, kept = keys.every((k, i) => k.replace(/[{}]/g, '') === START[i]), won = one && kept;
  useEffect(() => { if (won) onGoal(); }, [won]);
  return (
    <div className="sim">
      <Dial label="Узлов в кластере:" value={nodes} min={1} max={6} onChange={setNodes} />
      <ul className="slots">
        {list.map((x, i) => (
          <li key={i}>
            <input value={x.k} maxLength={40} spellCheck={false} autoCapitalize="off" aria-label={`Ключ ${i + 1}`} onChange={(e) => setKeys(keys.map((k, j) => (j === i ? e.target.value : k)))} />
            <span className="muted">хешируем <code>{x.part || 'пусто'}</code></span><span>слот <b>{num(x.s)}</b></span><span>узел <b>{node(x.s, nodes) + 1}</b></span>
          </li>
        ))}
      </ul>
      <p className="verdict" aria-live="polite">{one ? 'Один слот на всех: MGET, MULTI и скрипт Lua с этими ключами сработают.' : <><code>MGET</code> по этим ключам ответит <code>CROSSSLOT Keys in request don't hash to the same slot</code>{nodes === 1 ? ', даже когда узел один' : ''}.</>}</p>
      <ul className="goals"><li className={won ? 'ok' : ''}>Собери корзину, промокод и пользователя в один слот. Добавлять можно только фигурные скобки</li></ul>
    </div>
  );
}
