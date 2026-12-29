// Сценарии двух одновременных транзакций. Ответы базы не выдуманы: tools/record-tx.mjs прогоняет каждый порядок шагов
// на настоящем Postgres и пишет, что она ответила, в content/tx/<имя>.json.
// Шаг: [запрос, имя переменной для первого значения]. «:x» подставляется из прочитанного раньше.
const level = { rc: 'read committed', rr: 'repeatable read', ser: 'serializable' };
const same = (steps) => ({ a: steps('А'), b: steps('Б') });

export default {
  lost: {
    setup: 'create table concerts (id int primary key, seats int); insert into concerts values (1, 10)', show: 'select id, seats from concerts',
    variants: [
      { id: 'rc', title: 'прочитал, посчитал в коде, записал', level: level.rc, ...same(() => [['select seats from concerts where id = 1', 'x'], ['update concerts set seats = :x - 1 where id = 1'], ['commit']]) },
      { id: 'rr', title: 'то же, repeatable read', level: level.rr, ...same(() => [['select seats from concerts where id = 1', 'x'], ['update concerts set seats = :x - 1 where id = 1'], ['commit']]) },
      { id: 'lock', title: 'select … for update', level: level.rc, ...same(() => [['select seats from concerts where id = 1 for update', 'x'], ['update concerts set seats = :x - 1 where id = 1'], ['commit']]) },
      { id: 'one', title: 'одной командой', level: level.rc, ...same(() => [['update concerts set seats = seats - 1 where id = 1'], ['commit']]) },
    ],
    verdict: ({ rows, done }) => { const sold = done.length, gone = 10 - rows[0][1]; return sold !== gone ? ['lost', `Продано ${sold}, а убыло ${gone}: продажа потерялась`] : sold === 1 ? ['retry', 'Прошла одна покупка, вторую база отклонила: её надо повторить'] : ['ok', 'Продано 2, убыло 2']; },
  },
  report: {
    setup: "create table wallets (id int primary key, owner text, money int); insert into wallets values (1, 'Алия', 500), (2, 'Берик', 500)", show: 'select id, owner, money from wallets order by id',
    names: ['Отчёт', 'Перевод'],
    variants: ['rc', 'rr'].map((id) => ({ id, title: level[id], level: level[id], a: [['select money from wallets where id = 1', 'p'], ['select money from wallets where id = 2', 'q'], ['commit']], b: [['update wallets set money = money - 100 where id = 1'], ['update wallets set money = money + 100 where id = 2'], ['commit']] })),
    verdict: ({ vars }) => { const sum = +vars.A.p + +vars.A.q; return sum === 1000 ? ['ok', 'В отчёте 1 000: сошлось'] : ['wrong', `В отчёте ${sum === 1100 ? '1 100' : sum}, хотя денег всегда было 1 000`]; },
  },
  skew: {
    setup: "create table staff (name text primary key, on_duty bool); insert into staff values ('Айгуль', true), ('Бекзат', true)", show: 'select name, on_duty from staff order by name',
    names: ['Айгуль', 'Бекзат'],
    variants: [...['rc', 'rr', 'ser'].map((id) => ({ id, title: level[id], level: level[id], ...Object.fromEntries([['a', 'Айгуль'], ['b', 'Бекзат']].map(([k, who]) => [k, [['select count(*) from staff where on_duty', 'n'], [`update staff set on_duty = false where name = '${who}' and :n > 1`], ['commit']]])) })),
      { id: 'lock', title: 'read committed и for update', level: level.rc, ...Object.fromEntries([['a', 'Айгуль'], ['b', 'Бекзат']].map(([k, who]) => [k, [['with duty as (select name from staff where on_duty for update) select count(*) from duty', 'n'], [`update staff set on_duty = false where name = '${who}' and :n > 1`], ['commit']]])) }],
    verdict: ({ rows, done }) => { const left = rows.filter((r) => r[1]).length; return left === 0 ? ['broken', 'Дежурных не осталось, хотя каждый проверил'] : done.length < 2 ? ['retry', 'Одну транзакцию база отклонила, один дежурный остался'] : ['ok', 'Один дежурный остался']; },
  },
  limit: {
    setup: "create table users (id int primary key); insert into users values (7); create table orders (id serial primary key, user_id int, tickets int); insert into orders (user_id, tickets) values (7, 2)", show: 'select user_id, tickets from orders order by id',
    variants: [
      ...['rc', 'rr', 'ser'].map((id) => ({ id, title: level[id], level: level[id], ...same(() => [['select sum(tickets) from orders where user_id = 7', 'n'], ['insert into orders (user_id, tickets) select 7, 2 where :n + 2 <= 4'], ['commit']]) })),
      { id: 'parent', title: 'замок на покупателя', level: level.rc, ...same(() => [['select id from users where id = 7 for update'], ['select sum(tickets) from orders where user_id = 7', 'n'], ['insert into orders (user_id, tickets) select 7, 2 where :n + 2 <= 4'], ['commit']]) },
    ],
    verdict: ({ rows, done }) => { const n = rows.reduce((s, r) => s + r[1], 0); return n > 4 ? ['broken', `У покупателя ${n} билетов при пределе 4`] : done.length < 2 ? ['retry', 'Билетов 4, одну транзакцию база отклонила'] : ['ok', 'Билетов 4, предел соблюдён']; },
  },
  deadlock: {
    setup: "create table wallets (id int primary key, money int); insert into wallets values (1, 500), (2, 500)", show: 'select id, money from wallets order by id',
    variants: [
      { id: 'any', title: 'каждый в своём порядке', level: level.rc, a: [['update wallets set money = money - 10 where id = 1'], ['update wallets set money = money + 10 where id = 2'], ['commit']], b: [['update wallets set money = money - 20 where id = 2'], ['update wallets set money = money + 20 where id = 1'], ['commit']] },
      { id: 'sorted', title: 'всегда с меньшего id', level: level.rc, a: [['update wallets set money = money - 10 where id = 1'], ['update wallets set money = money + 10 where id = 2'], ['commit']], b: [['update wallets set money = money + 20 where id = 1'], ['update wallets set money = money - 20 where id = 2'], ['commit']] },
    ],
    verdict: ({ done }) => (done.length === 2 ? ['ok', 'Оба перевода прошли'] : ['dead', 'Взаимная блокировка: один перевод база отменила']),
  },
  queue: {
    setup: "create table jobs (id int primary key, status text, worker text); insert into jobs values (1, 'new', null), (2, 'new', null), (3, 'new', null)", show: 'select id, status, worker from jobs order by id',
    names: ['Обработчик А', 'Обработчик Б'],
    variants: [['plain', 'просто select', ''], ['lock', 'for update', ' for update'], ['skip', 'for update skip locked', ' for update skip locked']].map(([id, title, tail]) => ({ id, title, level: level.rc, ...same((who) => [[`select id from jobs where status = 'new' order by id limit 1${tail}`, 'x'], [`update jobs set status = 'done', worker = '${who}' where id = :x`], ['commit']]) })),
    verdict: ({ vars }) => { const a = vars.A.x, b = vars.B.x; return a !== null && a === b ? ['twice', `Задачу ${a} выполнили дважды`] : ['ok', `Взяли разные задачи: ${a} и ${b}`]; },
  },
  unique: {
    setup: 'create table tickets (seat int primary key, buyer text)', show: 'select seat, buyer from tickets',
    variants: [
      { id: 'check', title: 'проверил и вставил', level: level.rc, before: 'alter table tickets drop constraint tickets_pkey', ...same((who) => [['select count(*) from tickets where seat = 7', 'n'], [`insert into tickets select 7, '${who}' where :n = 0`], ['commit']]) },
      { id: 'unique', title: 'primary key', level: level.rc, ...same((who) => [[`insert into tickets values (7, '${who}')`], ['commit']]) },
      { id: 'conflict', title: 'on conflict do nothing', level: level.rc, ...same((who) => [[`insert into tickets values (7, '${who}') on conflict do nothing`], ['commit']]) },
    ],
    verdict: ({ rows, done }) => (rows.length > 1 ? ['twice', 'Место 7 продано двоим'] : done.length < 2 ? ['error', 'Место продано одному, второй получил ошибку уникальности'] : ['ok', 'Место продано одному, второй узнал об этом без ошибки']),
  },
};
