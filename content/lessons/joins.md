title: Соединения, агрегаты, окна
about: Почему выручка в отчёте вдруг удвоилась, как база соединяет таблицы тремя способами и чем окно удобнее группировки.
min: 60
# double | Отчёт показал двойную выручку
В заказы добавили оплату частями: теперь у заказа может быть несколько платежей. Отчёт дополнили одной строкой `join payments`. Наутро выручка выросла вдвое, и директор уже успел всех поздравить.

::: predict
? 1 000 заказов на 25,5 млн, у каждого по два платежа. Что вернёт `sum(o.total)` после соединения с платежами?
- 25,5 млн: сумма заказа не изменилась
+ 51 млн
- Ошибку: у суммы неоднозначный источник
> Соединение повторяет строку заказа для **каждого** его платежа. Строк стало 2 000, и каждый заказ посчитан дважды.
:::

::: run sql
select count(*) as rows, sum(o.total) as revenue
from orders o
join payments p on p.order_id = o.id;
--- before
create table payments as select o.id as order_id, o.total / 2 as amount from orders o cross join generate_series(1, 2) where o.id <= 1000;
--- rows
^2000 \| 51046131\.94$
:::

Правило: **сначала сверни, потом соединяй**. Каждую таблицу, где на один ключ много строк, сначала приведи к одной строке на ключ.

::: task sql
Для первых 1 000 заказов верни одну строку: сумму заказов и сумму платежей. Обе должны получиться по 25 523 065.97.
--- before
create table payments as select o.id as order_id, o.total / 2 as amount from orders o cross join generate_series(1, 2) where o.id <= 1000;
--- start
select sum(o.total) as ordered, round(sum(p.amount), 2) as paid
from orders o
join payments p on p.order_id = o.id
where o.id <= 1000;
--- solution
select sum(o.total) as ordered, round(sum(p.amount), 2) as paid
from orders o
join (select order_id, sum(amount) as amount from payments group by order_id) p on p.order_id = o.id
where o.id <= 1000;
--- check
{"same":"select (select sum(total) from orders where id <= 1000), (select round(sum(amount), 2) from payments)"}
--- bad
select sum(distinct o.total) as ordered, round(sum(p.amount) / 2, 2) as paid
from orders o join payments p on p.order_id = o.id where o.id <= 1000;
--- hint
Вместо `payments` подставь подзапрос, в котором на каждый `order_id` одна строка: `select order_id, sum(amount) as amount from payments group by order_id`.
:::

::: note sum(distinct …) не лечит
Кажется, что `sum(distinct o.total)` уберёт повторы. Уберёт, но вместе с честными заказами на одинаковую сумму. Ошибка станет меньше, и заметить её будет труднее.
:::

# left | LEFT JOIN, который не LEFT
Нужны концерты, на которые нет ни одного неоплаченного заказа.

::: bug
? Запрос всегда возвращает пустоту. Какая строка превратила `left join` в обычный?
```sql
select c.id, c.title
from concerts c
left join orders o on o.concert_id = c.id
where o.status = 'pending'
  and o.id is null;
```
= 4
* Чему равен `o.status` у концерта, для которого заказа не нашлось?
> Если заказа нет, вместо его колонок стоят `null`. Условие `null = 'pending'` не выполняется, и `where` выбрасывает именно те строки, ради которых писали `left`. Условие на правую таблицу должно стоять в `on`.
:::

::: task sql
Посчитай, на сколько концертов нет ни одного заказа со статусом `pending`.
--- start
select count(*)
from concerts c
left join orders o on o.concert_id = c.id
where o.status = 'pending'
  and o.id is null;
--- solution
select count(*)
from concerts c
left join orders o on o.concert_id = c.id and o.status = 'pending'
where o.id is null;
--- check
{"same":"select count(*) from concerts c where not exists (select 1 from orders o where o.concert_id = c.id and o.status = 'pending')"}
--- hint
Перенеси условие про статус из `where` в `on`. В `where` останется только `o.id is null`.
:::

То же самое яснее читается через `not exists`. План у него называется `Anti Join`: для каждого концерта база ищет хотя бы один подходящий заказ и отбрасывает тех, у кого нашёлся. Здесь работает Postgres 19, он и `left join` превратит в такой же план. Старые версии сначала соединяли всё и только потом отбрасывали, так что привычка писать `not exists` окупается.

::: predict
? Ищем покупателей без заказов: `where id not in (select user_id from …)`. В подзапросе среди двухсот тысяч строк попался один `null`. Что вернёт запрос?
- Всех, кого нет в списке
+ Ничего
- Ошибку
> `5 not in (1, 2, null)` означает «5 не равно 1, не равно 2 и не равно неизвестно чему». На последнее ответ «неизвестно», и вся строка не проходит. Одного `null` хватает, чтобы обнулить отчёт.
:::

::: run sql
select count(*) as not_in
from users
where id not in (select nullif(user_id, 5) from orders where id <= 50000);

select count(*) as not_exists
from users u
where not exists (select 1 from orders o where o.id <= 50000 and nullif(o.user_id, 5) = u.id);
--- rows
^0\n\n\d+$
:::

Поэтому для «нет в другой таблице» пиши `not exists`: с `null` он ведёт себя так, как ты ожидаешь.

# three | Три способа соединить
| Способ | Как работает | Хорош, когда |
|---|---|---|
| `Nested Loop` | на каждую строку слева идёт искать справа | слева мало строк, справа индекс |
| `Hash Join` | меньшую таблицу кладёт в хеш-таблицу, большую читает один раз | обе стороны большие, условие на равенство |
| `Merge Join` | идёт по двум отсортированным спискам, как молния на куртке | обе стороны уже отсортированы, например индексом |

Способ выбирает база по оценке числа строк. Проверь сам: сначала запусти для двадцати покупателей, потом поменяй 20 на 20000.

::: run sql
select count(*), sum(o.total)
from users u
join orders o on o.user_id = u.id
where u.id <= 20;
--- before
create index orders_user on orders (user_id, created_at desc);
vacuum analyze;
--- match
^Aggregate Nested Loop Index Only Scan Index Scan \| 2\d\d$
:::

::: q
? Для 20 покупателей вложенный цикл прочитал около 260 страниц. Для всех 20 000 хеш-соединение прочитало 1 859. Сколько примерно страниц ушло бы у вложенного цикла на 20 000?
= 260000 ±15%
> В тысячу раз больше покупателей, в тысячу раз больше заходов: 260 × 1 000. Хеш-соединение читает каждую таблицу один раз, поэтому его цена почти не зависит от числа совпадений.
:::

::: order
? Хеш-таблица не поместилась в `work_mem`. Что делает база?
1. Делит обе таблицы на пачки по хешу ключа
2. Первую пачку соединяет в памяти
3. Остальные пишет во временные файлы
4. Читает их с диска по одной паре и соединяет
> В плане это видно как `Batches: 8` и `temp read`. Запрос не упадёт, но станет в разы медленнее. Лечится памятью для этого запроса: `set local work_mem = '64MB'`. Поднимать её для всех опасно: каждое соединение может взять столько не один раз.
:::

# window | Окно: посчитать, не сворачивая
`group by` превращает группу в одну строку. Окно оставляет строки на месте и дописывает к каждой число, посчитанное по её соседям.

::: run sql
select created_at::date as day, total,
       sum(total) over (order by created_at) as so_far,
       round(100 * total / sum(total) over (), 1) as share,
       row_number() over (order by total desc) as place
from orders
where user_id = 777
order by created_at;
--- rows
^2026-[^|]+\| 40915\.85 \| 40915\.85 \| 16\.6 \| 2
:::

`over ()` это вся выборка, `over (order by …)` от начала до текущей строки, `over (partition by …)` своя группа.

::: task sql
Два самых прибыльных концерта в каждом городе. Верни `city`, `title`, `revenue` по оплаченным заказам (`paid`), по городам в алфавитном порядке, внутри города от большей выручки к меньшей.
--- start
select c.city, c.title, sum(o.total) as revenue
from concerts c
join orders o on o.concert_id = c.id
where o.status = 'paid'
group by c.city, c.title
order by c.city, revenue desc
limit 2;
--- solution
select city, title, revenue
from (
  select c.city, c.title, sum(o.total) as revenue,
         row_number() over (partition by c.city order by sum(o.total) desc) as place
  from concerts c
  join orders o on o.concert_id = c.id
  where o.status = 'paid'
  group by c.id, c.city, c.title
) ranked
where place <= 2
order by city, revenue desc;
--- check
{"same":"select city, title, revenue from (select c.city, c.title, sum(o.total) as revenue, row_number() over (partition by c.city order by sum(o.total) desc) as n from concerts c join orders o on o.concert_id = c.id where o.status = 'paid' group by c.id, c.city, c.title) t where n <= 2 order by city, revenue desc"}
--- hint
`limit` режет весь ответ, а нужно по две строки в каждом городе. Пронумеруй строки внутри города: `row_number() over (partition by c.city order by sum(o.total) desc)`.
--- hint
В `where` окно использовать нельзя: оно считается позже. Заверни запрос в подзапрос и отфильтруй снаружи.
:::

::: q
? Два концерта с одинаковой выручкой делят второе место. Нужны **оба**. Какая функция подойдёт?
+ `rank()`
- `row_number()`
  > Она даст им номера 2 и 3 в случайном порядке, один пропадёт.
- `ntile(2)`
  > Делит строки на две равные части.
> `rank()` даёт одинаковым значениям одинаковое место. `dense_rank()` тоже, но без пропусков после них.
:::

# lateral | По три последних на каждого
Для ста покупателей нужны три последних заказа каждого. Окно решает задачу, но сначала читает **все** заказы этих людей. `lateral` позволяет подзапросу видеть строку слева и останавливаться вовремя.

::: task sql
Три последних заказа для покупателей с `id` от 1 до 100: `user_id`, `order_id`, `created_at`, по покупателям, от новых к старым. Не больше 700 страниц: с окном выходит вдвое больше.
--- before
create index orders_user on orders (user_id, created_at desc);
vacuum analyze;
--- start
select user_id, order_id, created_at
from (
  select u.id as user_id, o.id as order_id, o.created_at,
         row_number() over (partition by u.id order by o.created_at desc) as n
  from users u join orders o on o.user_id = u.id
  where u.id <= 100
) t
where n <= 3
order by user_id, created_at desc;
--- solution
select u.id as user_id, o.order_id, o.created_at
from users u
cross join lateral (
  select id as order_id, created_at
  from orders
  where user_id = u.id
  order by created_at desc
  limit 3
) o
where u.id <= 100
order by user_id, created_at desc;
--- check
{"same":"select user_id, order_id, created_at from (select u.id as user_id, o.id as order_id, o.created_at, row_number() over (partition by u.id order by o.created_at desc) as n from users u join orders o on o.user_id = u.id where u.id <= 100) t where n <= 3 order by user_id, created_at desc","maxPages":700,"maxNewIndexes":1}
--- hint
`from users u cross join lateral (select … from orders where user_id = u.id order by created_at desc limit 3) o`
:::

Индекс `(user_id, created_at desc)` хранит заказы покупателя уже в нужном порядке. `lateral` с `limit 3` берёт первые три записи и уходит.

::: explain
? Объясни коллеге, почему отчёт по выручке нельзя чинить через `distinct`, а надо через подзапрос.
* соединение один ко многим размножает строки левой таблицы
* сумма считает каждую копию
* distinct по сумме уберёт и настоящие заказы с одинаковой суммой
* сначала сворачиваем платежи до одной строки на заказ, потом соединяем
* проверка: число строк после соединения должно совпасть с числом заказов
> Когда у заказа два платежа, соединение отдаёт две строки, и сумма заказа считается дважды. `distinct` не различает «та же строка ещё раз» и «другой заказ на ту же сумму», поэтому он заменяет одну ошибку другой. Верно привести платежи к одной строке на заказ до соединения. И привычка: после каждого `join` сравнивать `count(*)` с ожидаемым числом строк.
:::

# quiz | Квиз
::: quiz
? После `join` с таблицей позиций сумма заказов выросла в три раза. Причина?
+ На один заказ приходится несколько позиций, и его сумма посчитана несколько раз
- Позиции задвоились в базе
- `sum` складывает и сумму заказа, и цены позиций, они ведь теперь в одной строке
> Считай строки: их число после соединения должно сойтись с ожидаемым.

? Где поставить условие на правую таблицу в `left join`, чтобы не потерять строки слева?
+ В `on`
- В `where`
- В `having`
> `where` работает после соединения и отбрасывает строки, где справа `null`.

? Чем опасен `not in (подзапрос)`?
+ Один `null` в подзапросе обнуляет весь результат
- Он всегда медленнее `not exists`: подзапрос выполняется на каждую строку
- Он не работает с числами
> Сравнение с `null` даёт «неизвестно», и ни одна строка не проходит.

? Слева 5 строк, справа миллион и индекс по ключу. Какое соединение лучше?
+ `Nested Loop`
- `Hash Join`
  > Придётся прочитать весь миллион.
- `Merge Join`
> Пять коротких заходов в индекс дешевле любого полного чтения.

? Почему нельзя написать `where row_number() over (…) <= 3`?
+ Окна считаются после `where`
- Окно нельзя сравнивать с числом без приведения типа
- Можно, это сработает
> Порядок: `from`, `where`, `group by`, `having`, окна, `order by`, `limit`. Поэтому нужен подзапрос.

? `sum(x) over (order by day)`: что считает?
+ Нарастающий итог с начала до текущего дня
- Сумму за текущий день
- Сумму по всей таблице, одинаковую в каждой строке ответа
> Если за один день несколько строк, все они получат одно число: по умолчанию окно включает строки с тем же `day`.
:::

# more | Куда копать дальше
::: sources
видео | рус | Как работают вложенные циклы, хеш и слияние, The Magic of SQL | https://www.youtube.com/watch?v=pJWCwfv983Q | Все три соединения на колоде карт. Лучше любого текста.
документация | рус | PostgreSQL: оконные функции | https://postgrespro.ru/docs/postgresql/17/tutorial-window | Короткий учебник с примерами.
книга | англ | Markus Winand, Use The Index, Luke: Join | https://use-the-index-luke.com/sql/join | Какие индексы нужны каждому виду соединения.
видео | рус | Listen IT, «Оконные функции SQL за 13 минут» | https://www.youtube.com/watch?v=phIR9W0yIaE | Быстро повторить весь набор функций.
:::
