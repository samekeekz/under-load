// Цепочка middleware. Каждый видит запрос по дороге туда и ответ по дороге обратно; порядок решает, кто что успеет.
export type Part = 'log' | 'errors' | 'static' | 'limit' | 'auth' | 'rights';
export const PARTS: Record<Part, [string, string]> = {
  log: ['Журнал запросов', 'Пишет адрес, код ответа и время'], errors: ['UseExceptionHandler', 'Превращает исключение в аккуратный ответ 500'], static: ['UseStaticFiles', 'Отдаёт картинки и стили, дальше не пускает'],
  limit: ['UseRateLimiter', 'Не больше ста запросов в минуту на человека'], auth: ['UseAuthentication', 'Узнаёт, кто пришёл'], rights: ['UseAuthorization', 'Решает, можно ли ему сюда'],
};
export type Ask = 'page' | 'crash' | 'keys' | 'anon' | 'image' | 'flood';
export const ASKS: Record<Ask, string> = { page: 'Алия открывает свои билеты', crash: 'То же, но в обработчике исключение', keys: 'То же, но проверка входа упала: нет связи с сервером ключей', anon: 'Незнакомец открывает чужие билеты', image: 'Браузер просит logo.png', flood: 'Алия шлёт сто первый запрос за минуту' };
export interface Answer { status: number | 'обрыв'; path: Part[]; logged: number | 'исключение' | undefined; good: boolean; why: string }
export function send(order: Part[], ask: Ask): Answer {
  const path: Part[] = []; let known = false, status: number | 'обрыв' | undefined, thrown = false, why = '', byUser = false;
  for (const p of order) {
    path.push(p);
    if (p === 'static' && ask === 'image') { status = 200; break; }
    if (p === 'limit') { byUser = known; if (ask === 'flood' && known) { status = 429; break; } }
    if (p === 'auth' && ask === 'keys') { thrown = true; break; }
    if (p === 'auth') known = ask !== 'anon' && ask !== 'image';
    if (p === 'rights' && !known) { status = 401; break; }
  }
  if (status === undefined && !thrown) { if (ask === 'crash') thrown = true; else status = ask === 'image' ? 404 : 200; }
  let logged: Answer['logged'];
  for (const p of [...path].reverse()) { if (p === 'errors' && thrown) { thrown = false; status = 500; } if (p === 'log') logged = thrown ? 'исключение' : (status as number); }
  if (thrown) status = 500;
  const fails = ask === 'crash' || ask === 'keys', handled = !(fails && !path.includes('errors'));
  const good = ask === 'page' ? status === 200 && logged === 200 : fails ? handled && status === 500 && logged === 500 : ask === 'anon' ? status === 401 && logged === 401 : ask === 'image' ? status === 200 && !path.includes('limit') && !path.includes('auth') : status === 429 && logged === 429;
  if (fails && !good) why = status === 401 ? 'Алию не узнали: право проверяют раньше входа' : !handled ? 'Пустой ответ 500: исключение никто не поймал' : logged === 'исключение' ? 'Журнал увидел исключение, а не код 500: он стоит внутри обработчика ошибок' : 'Запроса нет в журнале';
  else if (ask === 'anon' && !good) why = status === 200 ? 'Чужие билеты открылись!' : 'Отказ есть, а в журнале его нет';
  else if (ask === 'image' && !good) why = status === 401 ? 'Картинка требует входа: страница входа останется без логотипа' : 'Картинка дошла, но по дороге прошла проверки, которые ей не нужны';
  else if (ask === 'flood' && !good) why = status === 429 ? 'Отказ есть, а в журнале его нет' : status === 401 ? 'До ограничителя запрос не дошёл: право проверяли раньше, чем узнали, кто это' : byUser ? '' : 'Ограничитель не знает, кто это: вход проверяют позже';
  else if (ask === 'page' && !good) why = status === 401 ? 'Алию не узнали: право проверяют раньше входа' : 'Ответ верный, но в журнале его нет';
  return { status: status!, path, logged, good, why };
}
