// Прогресс хранится только в этом браузере (localStorage). Экспорт и импорт — на странице «Прогресс».
import { useSyncExternalStore } from 'react';
import { chapterById, type Ready } from './content';
import { overlay, track, type Dirty } from './merge';
import { QUIZ_PASS, answer, dayKey, enroll, initial, parseState, type State } from './progress';

const KEY = 'under-load.v1';
const read = (): State | undefined => {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { return; }
  if (raw === null) return;
  try { return parseState(JSON.parse(raw)); } catch { try { localStorage.setItem(KEY + '.broken', raw); } catch { /* места нет */ } } // непонятную запись не затираем молча
};
let state = read() ?? initial(), failed = false, timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>(), dirty: Dirty = new Set(), tell = () => subs.forEach((f) => f());
function write(next: State) {
  try { localStorage.setItem(KEY, JSON.stringify(next)); failed = false; dirty.clear(); } catch { failed = true; }
  state = next; tell();
}
function save() { clearTimeout(timer); timer = undefined; const theirs = read(); write(theirs ? overlay(theirs, state, dirty) : state); }
addEventListener('pagehide', () => { if (dirty.size) save(); });
// Вторая вкладка с сайтом: берём её запись и кладём сверху то, что ещё не успели сохранить сами.
addEventListener('storage', (e) => { if (e.key !== KEY || !e.newValue) return; const theirs = read(); if (theirs) { state = overlay(theirs, state, dirty); tell(); } });
export const getState = () => state;
export function update(change: (s: State) => Partial<State>) {
  const was = state; state = { ...state, ...change(state) }; track(was, state, dirty); tell();
  if (dirty.size) { clearTimeout(timer); timer = setTimeout(save, 300); }
}
export function replaceState(next: State) { clearTimeout(timer); timer = undefined; dirty.clear(); write(next); }
const watch = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useSaveFailed = () => useSyncExternalStore(watch, () => failed);
export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore(watch, () => pick(state));

export const stepDone = (s: State, lesson: string, st: Ready['steps'][number]) => (st.quiz ? (s.quiz[lesson] ?? 0) >= QUIZ_PASS : st.need.length ? st.need.every((b) => s.done[`${lesson}/${st.id}/${b}`]) : !!s.done[`${lesson}/${st.id}`]);
export function lessonPart(s: State, lesson: string) { const r = chapterById.get(lesson)?.ready; return r ? r.steps.filter((x) => stepDone(s, lesson, x)).length / r.steps.length : 0; }
// Урок решён, когда сделаны все задания и сдан квиз.
function settle(s: State, lesson: string): Partial<State> {
  const steps = chapterById.get(lesson)?.ready?.steps;
  if (s.lessons[lesson] || !steps) return {};
  return steps.every((x) => stepDone(s, lesson, x) || (!x.need.length && !x.quiz)) ? { lessons: { ...s.lessons, [lesson]: Date.now() } } : {};
}
export const mark = (path: string) => update((s) => { if (s.done[path]) return {}; const next = { ...s, done: { ...s.done, [path]: Date.now() } }; return { done: next.done, ...settle(next, path.split('/')[0]) }; });
export const unmark = (path: string) => update((s) => { const { [path]: _, ...done } = s.done; return { done }; });
export const setDraft = (key: string, text?: string) => update((s) => { const { [key]: _, ...rest } = s.drafts; return { drafts: text === undefined ? rest : { ...rest, [key]: text } }; });
export const remember = (keys: string[], wrong: string[]) => update((s) => ({ review: enroll(s.review, keys, wrong, dayKey()) }));
export const reviewed = (key: string, right: boolean) => update((s) => (s.review[key]?.due && s.review[key].due <= dayKey() ? { review: { ...s.review, [key]: answer(s.review[key], right, dayKey()) } } : {}));
export const forget = (key: string) => update((s) => { const { [key]: _, ...review } = s.review; return { review }; });
export const quizScore = (lesson: string, percent: number) => update((s) => { const next = { ...s, quiz: { ...s.quiz, [lesson]: Math.max(percent, s.quiz[lesson] ?? 0) } }; return { quiz: next.quiz, ...settle(next, lesson) }; });
export const probed = (chapter: string, ok: boolean) => update((s) => ({ check: { ...s.check, [chapter]: ok ? 1 : 0 } }));
export const unprobe = () => update(() => ({ check: {} }));
