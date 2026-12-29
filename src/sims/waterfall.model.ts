// Трасса запроса: куски работы с началом и длиной. Виноват тот, у кого много СВОЕГО времени, а не тот, кто длиннее всех.
export interface Span { id: string; parent?: string; service: string; name: string; from: number; ms: number; note?: string }
export interface Case { title: string; ask: string; guilty: string; why: string; spans: Span[] }
export function own(spans: Span[], s: Span) {
  const kids = spans.filter((x) => x.parent === s.id).map((x) => [x.from, x.from + x.ms]).sort((a, b) => a[0] - b[0]); let busy = 0, end = s.from;
  for (const [a, b] of kids) if (b > end) { busy += b - Math.max(a, end); end = b; }
  return s.ms - busy;
}
const n1 = Array.from({ length: 14 }, (_, i): Span => ({ id: 'q' + i, parent: 'list', service: 'postgres', name: 'select … where concert_id = $1', from: 70 + i * 26, ms: 9 }));
export const CASES: Record<string, Case> = {
  inner: {
    title: 'Покупка за 1,2 секунды', ask: 'Кто тормозит?', guilty: 'antifraud', why: 'Все строки выше длинные только потому, что ждут его. Свои 780 мс есть лишь у проверки на мошенничество.',
    spans: [{ id: 'gw', service: 'gateway', name: 'POST /orders', from: 0, ms: 1200 }, { id: 'ord', parent: 'gw', service: 'orders', name: 'создать заказ', from: 12, ms: 1170 }, { id: 'seat', parent: 'ord', service: 'postgres', name: 'update seats', from: 30, ms: 22 }, { id: 'pay', parent: 'ord', service: 'payments', name: 'списать', from: 70, ms: 1060 }, { id: 'antifraud', parent: 'pay', service: 'antifraud', name: 'проверить карту', from: 90, ms: 780 }, { id: 'bank', parent: 'pay', service: 'bank', name: 'POST /charge', from: 885, ms: 230 }],
  },
  loop: {
    title: 'Список концертов за 480 мс', ask: 'Каждый запрос к базе быстрый. Кого чинить?', guilty: 'list', why: 'Лесенка одинаковых запросов это N+1. Чинить надо не базу, а код, который зовёт её в цикле. По 17 мс между запросами тоже его: дорога до базы и разбор ответа.',
    spans: [{ id: 'api', service: 'catalog', name: 'GET /concerts', from: 0, ms: 480 }, { id: 'list', parent: 'api', service: 'catalog', name: 'собрать список', from: 20, ms: 440 }, { id: 'head', parent: 'list', service: 'postgres', name: 'select … from concerts', from: 30, ms: 24 }, ...n1],
  },
  gap: {
    title: 'Письмо о покупке через 3 секунды', ask: 'Каждая операция с кодом короче четверти секунды. Где время?', guilty: 'wait', why: 'Сообщение пролежало в очереди 2,6 секунды: обработчиков меньше, чем нужно, или они заняты. Ускорять отправку письма бесполезно.',
    spans: [{ id: 'all', service: 'orders', name: 'POST /orders и всё, что после', from: 0, ms: 3000 }, { id: 'save', parent: 'all', service: 'orders', name: 'сохранить заказ', from: 5, ms: 90 }, { id: 'send', parent: 'all', service: 'kafka', name: 'отправить событие', from: 96, ms: 12 }, { id: 'wait', parent: 'all', service: 'kafka', name: 'сообщение ждёт в очереди', from: 108, ms: 2640 }, { id: 'mail', parent: 'all', service: 'mailer', name: 'обработать событие', from: 2750, ms: 240 }, { id: 'smtp', parent: 'mail', service: 'mailer', name: 'отправить письмо', from: 2830, ms: 150 }],
  },
  timeout: {
    title: 'Каталог отвечает ровно 3 секунды', ask: 'С вечера у всех одинаковые три секунды. Что происходит?', guilty: 'rec2', why: 'Рекомендации не отвечают вовсе. Клиент ждёт секунду, повторяет ещё дважды, и только потом страница показывается без них. Нужен короткий таймаут и предохранитель. Нажать можно было на любую из трёх попыток.',
    spans: [{ id: 'page', service: 'web', name: 'GET /catalog', from: 0, ms: 3080 }, { id: 'cat', parent: 'page', service: 'catalog', name: 'список', from: 10, ms: 60 }, { id: 'rec1', parent: 'page', service: 'recommend', name: 'GET /for-you, таймаут', from: 15, ms: 1000 }, { id: 'rec2', parent: 'page', service: 'recommend', name: 'GET /for-you, таймаут', from: 1020, ms: 1000 }, { id: 'rec3', parent: 'page', service: 'recommend', name: 'GET /for-you, таймаут', from: 2030, ms: 1000 }],
  },
};
export const hit = (c: Case, id: string) => id === c.guilty || (c.guilty === 'rec2' && id.startsWith('rec'));
