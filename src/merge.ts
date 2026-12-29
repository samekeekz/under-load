// Две вкладки пишут в одно хранилище. Каждая помнит, что изменила сама, и накладывает только это на запись другой.
import type { State } from './progress';

const MAPS = ['done', 'quiz', 'lessons', 'drafts', 'review', 'check'] as const, SINGLE = ['theme', 'last'] as const;
export type Dirty = Set<string>; // «поле» или «поле|ключ»
export function track(was: State, now: State, dirty: Dirty) {
  for (const f of MAPS) {
    if (was[f] === now[f]) continue;
    const a: Record<string, unknown> = was[f], b: Record<string, unknown> = now[f];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) dirty.add(`${f}|${k}`);
  }
  for (const f of SINGLE) if (was[f] !== now[f]) dirty.add(f);
}
export function overlay(base: State, mine: State, dirty: Dirty): State {
  const out: any = { ...base };
  for (const f of MAPS) out[f] = { ...base[f] };
  for (const d of dirty) {
    const [f, k] = d.split('|');
    if (k === undefined) { out[f] = (mine as any)[f]; continue; }
    const v = (mine as any)[f][k];
    if (v === undefined) delete out[f][k]; else out[f][k] = f === 'quiz' ? Math.max(v, out[f][k] ?? 0) : v;
  }
  return out;
}
