// «Где упасть»: программа из шагов, падение между любыми двумя и то, что случится после запуска.
export type World = Record<string, number>;
/** run меняет то, что переживёт падение. tx копит изменения до commit. Число в ответе: сколько следующих шагов пропустить. */
export interface Step { code: string; run?: (w: World) => number | void; tx?: (w: World) => number | void; commit?: boolean; note?: (w: World) => string | undefined }
export interface Variant { id: string; title: string; steps: Step[]; /** с какого шага продолжит работу после запуска */ resume: (w: World) => number | undefined; start?: string }
export interface Story { start: World; labels: Record<string, string>; show?: Record<string, (v: number) => string>; variants: Variant[]; verdict: (w: World) => [ok: boolean, short: string, text: string]; idle: string }
export interface Line { code: string; note?: string }
export interface Result { before: Line[]; after: Line[]; world: World; ok: boolean; short: string; text: string }

function go(steps: Step[], from: number, to: number, w: World): Line[] {
  const lines: Line[] = []; let held: World | undefined;
  for (let i = from; i < to; i++) {
    const s = steps[i], note = s.note?.(held ?? w); let skip = s.run?.(w) ?? 0;
    if (s.tx) { held ??= { ...w }; skip = s.tx(held) ?? 0; }
    if (s.commit && held) { Object.assign(w, held); held = undefined; }
    lines.push({ code: s.code, note }); i += skip;
  }
  return lines;
}
/** at: после какого шага упали. at = steps.length значит «не падали». */
export function crash(story: Story, v: Variant, at: number): Result {
  const world = { ...story.start }, before = go(v.steps, 0, at, world), after: Line[] = [];
  for (let k = 0; k < 3; k++) { const from = v.resume(world); if (from === undefined || (at === v.steps.length && k === 0)) break; after.push(...go(v.steps, from, v.steps.length, world)); }
  const [ok, short, text] = story.verdict(world); return { before, after, world, ok, short, text };
}

const add = (k: string, n: number) => (w: World) => { w[k] += n; };
const consume: Story = {
  start: { bonus: 0, inbox: 0, offset: 0 }, labels: { bonus: 'бонусов у Алии', offset: 'смещение группы' }, show: { offset: (v) => (v ? '8' : '7') }, idle: 'Смещение уже 8, событие №7 группа больше не увидит.',
  verdict: (w) => (w.bonus === 50 ? [true, 'верно', '50 бонусов, как и должно быть.'] : w.bonus ? [false, 'дважды', `Начислено ${w.bonus}: событие обработали два раза.`] : [false, 'потеряно', 'Бонусов нет: событие считается прочитанным, но его никто не обработал.']),
  variants: [
    { id: 'commit-first', title: 'сначала смещение', resume: (w) => (w.offset ? undefined : 0), steps: [{ code: 'взять событие №7' }, { code: 'зафиксировать смещение 8', run: add('offset', 1) }, { code: 'начислить 50 бонусов', run: add('bonus', 50) }] },
    { id: 'work-first', title: 'сначала работа', resume: (w) => (w.offset ? undefined : 0), steps: [{ code: 'взять событие №7' }, { code: 'начислить 50 бонусов', run: add('bonus', 50) }, { code: 'зафиксировать смещение 8', run: add('offset', 1) }] },
    { id: 'inbox', title: 'с таблицей inbox', resume: (w) => (w.offset ? undefined : 0), steps: [
      { code: 'взять событие №7' }, { code: 'begin' },
      { code: 'insert into inbox values (7) on conflict do nothing', note: (w) => (w.inbox ? 'уже есть, работу пропускаем' : undefined), tx: (w) => { if (w.inbox) return 1; w.inbox = 1; } },
      { code: 'начислить 50 бонусов', tx: add('bonus', 50) }, { code: 'commit', commit: true }, { code: 'зафиксировать смещение 8', run: add('offset', 1) }] },
  ],
};
const publish: Story = {
  start: { order: 0, row: 0, sent: 0, marked: 0 }, labels: { order: 'заказов в базе', sent: 'событий в Kafka' }, idle: 'Запрос покупателя умер вместе с процессом. Доделывать его некому.',
  verdict: (w) => (w.order && w.sent === 1 ? [true, 'верно', 'Заказ есть, событие ушло один раз.'] : w.order && w.sent > 1 ? [true, 'верно, с повтором', 'Заказ есть, событие ушло дважды с одним номером. Потребитель с inbox пропустит второе.'] : w.order ? [false, 'событие потеряно', 'Заказ оплачен, а склад и почта о нём не узнают никогда.'] : w.sent ? [false, 'ложное событие', 'Все узнали о заказе, которого нет.'] : [true, 'верно', 'Нет ни заказа, ни события. Покупатель видит ошибку и повторит.']),
  variants: [
    { id: 'save-first', title: 'база, потом Kafka', resume: () => undefined, steps: [{ code: 'insert into orders …', run: add('order', 1) }, { code: 'отправить событие в Kafka', run: add('sent', 1) }, { code: 'ответить покупателю 201' }] },
    { id: 'send-first', title: 'Kafka, потом база', resume: () => undefined, steps: [{ code: 'отправить событие в Kafka', run: add('sent', 1) }, { code: 'insert into orders …', run: add('order', 1) }, { code: 'ответить покупателю 201' }] },
    { id: 'outbox', title: 'outbox', resume: (w) => (w.row && !w.marked ? 5 : undefined), steps: [
      { code: 'begin' }, { code: 'insert into orders …', tx: add('order', 1) }, { code: 'insert into outbox …', tx: add('row', 1) }, { code: 'commit', commit: true }, { code: 'ответить покупателю 201' },
      { code: 'отправитель: взять неотправленные строки' }, { code: 'отправитель: послать событие в Kafka', run: add('sent', 1) }, { code: 'отправитель: пометить строку отправленной', run: add('marked', 1) }] },
  ],
};
export const STORIES: Record<string, Story> = { consume, publish };
