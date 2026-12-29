// Чистая логика прогресса и повторения: без браузера, проверяется тестами.
export interface Review { due: string; box: number } // box: сколько раз подряд вспомнил; 3 — закреплено, due пустой
export interface State {
  theme: 'auto' | 'light' | 'dark';
  done: Record<string, number>;    // «урок/шаг» и «урок/шаг/блок» -> когда
  quiz: Record<string, number>;    // лучший процент
  lessons: Record<string, number>; // когда урок решён
  drafts: Record<string, string>;  // код и объяснения ученика
  review: Record<string, Review>;  // «урок/шаг/ключ вопроса»
  check: Record<string, number>;   // диагностика: глава -> 1 знал, 0 нет
  last?: string;                   // «урок/шаг»
}
export const initial = (): State => ({ theme: 'auto', done: {}, quiz: {}, lessons: {}, drafts: {}, review: {}, check: {} });
export const QUIZ_PASS = 80;
export const GAPS = [1, 7, 30];

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const pickEntries = <T>(x: unknown, ok: (k: string, v: any) => boolean): Record<string, T> => (isObj(x) ? Object.fromEntries(Object.entries(x).filter(([k, v]) => ok(k, v))) : {}) as Record<string, T>;
const PATH = /^[\w-]+(\/[\w-]+){0,2}$/;
const isDay = (x: unknown) => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x);

// Файл прогресса может быть любым: берём только поля правильного вида.
export function parseState(data: unknown): State {
  if (!isObj(data) || !('done' in data) || !('review' in data)) throw new Error('это не файл прогресса');
  const s = initial(), num = (k: string, v: unknown) => PATH.test(k) && Number.isFinite(v);
  if (['auto', 'light', 'dark'].includes(data.theme)) s.theme = data.theme;
  s.done = pickEntries(data.done, num); s.lessons = pickEntries(data.lessons, num);
  s.quiz = pickEntries(data.quiz, (k, v) => num(k, v) && v >= 0 && v <= 100);
  s.drafts = pickEntries(data.drafts, (k, v) => PATH.test(k) && typeof v === 'string');
  s.check = pickEntries(data.check, (k, v) => PATH.test(k) && (v === 0 || v === 1));
  for (const [k, v] of Object.entries(isObj(data.review) ? data.review : {})) if (PATH.test(k) && isObj(v) && ((v.box === 3 && v.due === '') || ([0, 1, 2].includes(v.box) && isDay(v.due)))) s.review[k] = { due: v.due, box: v.box };
  if (typeof data.last === 'string' && /^[\w-]+\/[\w-]+$/.test(data.last)) s.last = data.last;
  return s;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function addDays(day: string, n: number) { const [y, m, d] = day.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n)); }

// Новый вопрос приходит завтра. Уже идущее повторение не сбивается, если ответ верный.
export function enroll(review: State['review'], keys: string[], wrong: string[], today: string): State['review'] {
  const next = { ...review };
  for (const k of keys) if (!next[k] || wrong.includes(k)) next[k] = { due: addDays(today, GAPS[0]), box: 0 };
  return next;
}
export function answer(was: Review, right: boolean, today: string): Review {
  if (!right) return { due: addDays(today, GAPS[0]), box: 0 };
  const box = was.box + 1;
  return box >= GAPS.length ? { due: '', box: 3 } : { due: addDays(today, GAPS[box]), box };
}
export const due = (s: Pick<State, 'review'>, today: string) => Object.keys(s.review).filter((k) => s.review[k].due && s.review[k].due <= today).sort((a, b) => s.review[a].due.localeCompare(s.review[b].due) || a.localeCompare(b));
export const fixed = (s: Pick<State, 'review' | 'lessons'>, lesson: string) => {
  const mine = Object.keys(s.review).filter((k) => k.startsWith(lesson + '/'));
  return !!s.lessons[lesson] && mine.length > 0 && mine.every((k) => s.review[k].box === 3);
};

// Диагностика: четыре вопроса на трек. Урок она не закрывает, только подсказывает, с чего начать.
export type Level = 'сильно' | 'средне' | 'слабо';
export const level = (right: number): Level => (right >= 4 ? 'сильно' : right >= 2 ? 'средне' : 'слабо');
export interface Probe { track: string; chapter: string }
/** Треки от слабых к сильным, при равенстве как в курсе. undefined, пока ответили не на всё. */
export function advice(check: State['check'], probes: Probe[]) {
  if (!probes.length || probes.some((p) => !(p.chapter in check))) return;
  const tracks = [...new Set(probes.map((p) => p.track))];
  return tracks.map((track, at) => { const mine = probes.filter((p) => p.track === track), right = mine.filter((p) => check[p.chapter]).length; return { track, at, right, level: level(right), missed: mine.filter((p) => !check[p.chapter]).map((p) => p.chapter) }; }).sort((a, b) => a.right - b.right || a.at - b.at);
}
