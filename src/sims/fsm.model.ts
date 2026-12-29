// Жизнь заказа как таблица «состояние × событие». Каждая клетка: куда перейти, ничего не менять или отказать.
export type State = 'new' | 'paid' | 'used' | 'cancelled' | 'refunded';
export type Event = 'pay' | 'cancel' | 'expire' | 'enter';
export type Cell = State | 'same' | 'deny';
export type Table = Record<State, Record<Event, Cell>>;
export const STATES: Record<State, string> = { new: 'Ждёт оплаты', paid: 'Оплачен', used: 'Использован', cancelled: 'Отменён', refunded: 'Деньги возвращены' };
export const EVENTS: Record<Event, string> = { pay: 'Пришли деньги', cancel: 'Нажали «Отменить»', expire: 'Вышло время брони', enter: 'Сканер на входе' };
/** Так получается, когда пишут «status = …» без проверки, откуда пришли. */
export const naive: Table = {
  new: { pay: 'paid', cancel: 'cancelled', expire: 'cancelled', enter: 'deny' },
  paid: { pay: 'paid', cancel: 'refunded', expire: 'cancelled', enter: 'used' },
  used: { pay: 'paid', cancel: 'refunded', expire: 'cancelled', enter: 'used' },
  cancelled: { pay: 'paid', cancel: 'cancelled', expire: 'cancelled', enter: 'deny' },
  refunded: { pay: 'paid', cancel: 'refunded', expire: 'cancelled', enter: 'used' },
};
export interface Step { event: Event; from: State; cell: Cell; to: State }
export interface Run { steps: Step[]; end: State; tickets: number; refunds: number; entries: number; money: number; denied: Event[] }
/** Вход в «Оплачен» выдаёт билет, вход в «Деньги возвращены» отправляет деньги, вход в «Использован» открывает турникет. */
export function play(table: Table, events: Event[]): Run {
  const r: Run = { steps: [], end: 'new', tickets: 0, refunds: 0, entries: 0, money: 0, denied: [] };
  events.forEach((event, i) => {
    const from = r.end, cell = table[from][event];
    if (event === 'pay' && events.indexOf('pay') === i) r.money++; // повторное уведомление о тех же деньгах денег не прибавляет
    if (cell === 'deny') r.denied.push(event);
    else if (cell !== 'same') { r.end = cell; if (cell === 'paid') r.tickets++; if (cell === 'refunded') r.refunds++; if (cell === 'used') r.entries++; }
    r.steps.push({ event, from, cell, to: r.end });
  });
  return r;
}
export interface Story { name: string; events: Event[]; check: (r: Run) => string | undefined }
const ends = (r: Run, s: State, why: string) => (r.end === s ? undefined : why);
export const STORIES: Story[] = [
  { name: 'Купил и прошёл', events: ['pay', 'enter'], check: (r) => ends(r, 'used', 'Обычная покупка сломана') },
  { name: 'Передумал до оплаты', events: ['cancel'], check: (r) => ends(r, 'cancelled', 'Заказ не отменился') },
  { name: 'Передумал после оплаты', events: ['pay', 'cancel'], check: (r) => ends(r, 'refunded', 'Деньги не вернулись') },
  { name: 'Нажал «Отменить» дважды', events: ['pay', 'cancel', 'cancel'], check: (r) => (r.refunds !== 1 ? `Деньги вернули ${r.refunds} раза` : ends(r, 'refunded', 'Заказ ушёл из возврата')) },
  { name: 'Банк прислал уведомление дважды', events: ['pay', 'pay'], check: (r) => (r.tickets !== 1 ? `Выдано билетов: ${r.tickets}` : r.denied.includes('pay') ? 'Банк получил отказ и будет слать уведомление снова и снова' : ends(r, 'paid', 'Оплаченный заказ сломан')) },
  { name: 'Таймер брони сработал уже после оплаты', events: ['pay', 'expire', 'enter'], check: (r) => ends(r, 'used', r.steps[1].to === 'cancelled' ? 'Оплаченный билет отменён таймером, деньги у нас' : 'Человек с билетом не прошёл') },
  { name: 'Деньги пришли, когда бронь уже сгорела', events: ['expire', 'pay'], check: (r) => (r.end === 'paid' ? 'Билет выдан, а место уже продано другому' : r.end === 'refunded' ? undefined : 'Деньги у нас, билета нет') },
  { name: 'Опоздали таймер и повтор от банка: человек уже прошёл', events: ['pay', 'enter', 'pay', 'expire', 'enter'], check: (r) => (r.tickets !== 1 ? `Выдано билетов: ${r.tickets}` : r.entries > 1 ? 'По одной оплате прошли двое' : r.denied.includes('pay') ? 'Банк получил отказ и будет слать уведомление снова и снова' : ends(r, 'used', 'Использованный билет изменил состояние')) },
  { name: 'Опоздали таймер и повтор от банка: деньги уже вернули', events: ['pay', 'cancel', 'pay', 'expire'], check: (r) => (r.tickets !== 1 ? `Выдано билетов: ${r.tickets}` : r.refunds !== 1 ? `Деньги вернули ${r.refunds} раза` : r.denied.includes('pay') ? 'Банк получил отказ и будет слать уведомление снова и снова' : ends(r, 'refunded', 'Возвращённый заказ изменил состояние')) },
  { name: 'Сходил на концерт и отменил', events: ['pay', 'enter', 'cancel'], check: (r) => (r.refunds ? 'Концерт бесплатно: деньги вернулись после прохода' : ends(r, 'used', 'Использованный билет изменил состояние')) },
  { name: 'Вернул деньги и пришёл с билетом', events: ['pay', 'cancel', 'enter'], check: (r) => (r.entries ? 'Прошёл по возвращённому билету' : r.denied.includes('enter') ? undefined : 'Сканер промолчал: охранник не знает, пускать ли') },
  { name: 'Двое с одним билетом', events: ['pay', 'enter', 'enter'], check: (r) => (r.entries > 1 ? 'По одному билету прошли двое' : r.denied.includes('enter') ? undefined : 'Сканер промолчал на втором') },
];
