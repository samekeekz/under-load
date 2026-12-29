title: Платежи
about: Во всех остальных системах ошибка стоит времени. Здесь она стоит чужих денег, и её найдут.
min: 60
# ask | Требования
Мы принимаем оплату для интернет-магазинов. Магазин зовёт наш API, мы зовём банк, потом раз в день переводим магазину его деньги.

- списать дважды нельзя никогда;
- на вопрос «где мои три тысячи» отвечаем строчками, а не догадками;
- банк отвечает до тридцати секунд, иногда не отвечает вовсе;
- номера карт у себя не храним: их знает банк, а у нас только его условный ключ.

Числа: десять миллионов платежей в день.

::: q
? Сколько платежей в секунду в среднем?
= 116 ±10
> 10 000 000 : 86 400 ≈ 116, в пик пусть тысяча. Небольшая нагрузка. Сложность здесь не в скорости, а в том, что нельзя ошибиться.
:::

::: q
? Каждый платёж оставляет четыре строки в журнале движения денег, стирать их нельзя. Сколько миллиардов строк наберётся за год?
= 14,6 ±0.5
> 10 млн × 4 × 365 = 14,6 млрд. Скорость даёт одна база, а вот место заставит резать журнал по месяцам и старое увозить в архив.
:::

# unknown | «Не знаю» это тоже ответ
::: predict
? Банк не ответил за тридцать секунд. Что показать человеку?
- «Платёж не прошёл, попробуйте ещё раз»: ответа ведь нет
- «Оплачено», а если окажется, что нет, разберёмся вечером
+ «Платёж обрабатывается», и самим выяснить, чем кончилось
> Таймаут говорит только о том, что ответа нет. Деньги могли уйти. Скажешь «не прошёл», человек заплатит второй раз. Скажешь «оплачено», отдашь товар бесплатно.
:::

Поэтому у платежа не два исхода, а три, и третий надо довести до одного из первых двух.

::: trace Ответ банка потерялся
| Наша таблица | Банк | Человек видит |
@ - | created | ничего не знает | крутится
Сначала запись со своим номером, потом вызов. Если упадём, останется след.
@ - | sent | списал 3 000 | крутится
Запрос дошёл, деньги списаны, а ответ потерялся по дороге.
? Что сделать первым делом?
+ Спросить у банка, что с платежом 7a1
- Повторить списание с новым номером
- Ждать: если деньги ушли, банк сообщит сам
> У хорошего банка есть справка по твоему номеру. Уведомление он тоже пришлёт, но только на него полагаться нельзя: оно теряется так же, как потерялся ответ.
@ - | unknown | списал 3 000 | «обрабатывается»
Справка тоже не отвечает. Спрашиваем снова: через 5 секунд, через 30, через пять минут.
@ - | paid | списал 3 000 | «Оплачено»
Банк ответил «да, списал». Платёж нашёл свой исход, вторая попытка не понадобилась.
:::

::: bug
? Банк шлёт уведомления: «принят», «оплачен». Иногда приходят не по порядку, иногда дважды. У магазина оплаченный платёж вдруг снова стал «принят». Какая строка виновата?
```cs
app.MapPost("/bank/hook", async (HttpRequest http, NpgsqlDataSource db) =>
{
    var hook = await Signed.ReadAsync<Hook>(http, secret);
    if (hook is null) return Results.Unauthorized();
    await using var cmd = db.CreateCommand("update payments set status = $2 where id = $1");
    cmd.Parameters.Add(new() { Value = hook.PaymentId });
    cmd.Parameters.Add(new() { Value = hook.Status });
    await cmd.ExecuteNonQueryAsync();
    return Results.Ok();
});
```
= 5
* Что запрещает статусу шагнуть назад?
> Команда ставит любой статус поверх любого. Нужен разрешённый переход прямо в условии: `where id = $1 and status in ('created', 'sent', 'unknown')`. Из `paid` в `принят` дороги нет. Ноль изменённых строк это не ошибка, а старая новость: отвечаем 200, иначе банк будет слать её вечно.
:::

# ledger | Каждый тенге записан дважды
Можно хранить у магазина одно число, баланс, и менять его. Через месяц оно не сойдётся с банком на 300 тенге, и спросить будет не у кого.

Бухгалтеры решили это пятьсот лет назад: деньги не появляются и не исчезают, они **переходят**. Каждый переход это две строки, минус в одном месте и плюс в другом. Сумма всех строк всегда ноль. По-английски такой журнал зовут [[ledger|ledger]].

::: task sql
Напиши функцию `transfer(ключ, откуда, куда, сколько)`.

- Денег хватает: меняются оба счёта, в `posting` две строки, вернуть `'ok'`.
- Тот же ключ второй раз: ничего не меняем, возвращаем `'repeat'`. Ту ли сумму прислали, проверяет API до нас.
- Денег не хватает, счёта нет, сумма не больше нуля или мельче тиына (0.005): ошибка, и никаких следов, в том числе ключа.
- Встречные переводы не должны запереть друг друга.
--- before
create table acct (id int primary key, name text not null, balance numeric(14, 2) not null check (balance >= 0));
create table transfers (key text primary key, at timestamptz not null default now());
create table posting (id bigint generated always as identity primary key, key text not null references transfers, acct int not null references acct, amount numeric(14, 2) not null);
insert into acct values (1, 'Покупатели', 10000), (2, 'Магазин', 0), (3, 'Наша комиссия', 0);
--- start
create function transfer(p_key text, p_from int, p_to int, p_sum numeric) returns text language plpgsql as $$
begin
  update acct set balance = balance - p_sum where id = p_from;
  update acct set balance = balance + p_sum where id = p_to;
  return 'ok';
end $$;
--- solution
create function transfer(p_key text, p_from int, p_to int, p_sum numeric) returns text language plpgsql as $$
begin
  if p_sum <= 0 or p_sum <> round(p_sum, 2) then raise exception 'сумма должна быть больше нуля и целой в тиынах'; end if;

  insert into transfers (key) values (p_key) on conflict do nothing;
  if not found then return 'repeat'; end if;

  perform 1 from acct where id in (p_from, p_to) order by id for update;   -- замки в одном порядке

  update acct set balance = balance - p_sum where id = p_from and balance >= p_sum;
  if not found then raise exception 'не хватает денег или нет счёта'; end if;   -- откатит и ключ
  update acct set balance = balance + p_sum where id = p_to;
  if not found then raise exception 'нет счёта получателя'; end if;

  insert into posting (key, acct, amount) values (p_key, p_from, -p_sum), (p_key, p_to, p_sum);
  return 'ok';
end $$;
--- check
{"code":[["yes","order\\s+by\\s+(\\w+\\.)?id\\s+for\\s+(no\\s+key\\s+)?update","Счета запираются в одном порядке"]],"try":[{"name":"Перевод прошёл","sql":"select transfer('a1', 1, 2, 3000)","rows":"^ok$"},{"name":"Балансы изменились","sql":"select string_agg(balance::text, ' ' order by id) from acct","rows":"^7000.00 3000.00 0.00$"},{"name":"В журнале две строки, сумма ноль","sql":"select count(*), sum(amount) from posting where key = 'a1'","rows":"^2 \\| 0.00$"},{"name":"Тот же ключ это повтор","sql":"select transfer('a1', 1, 2, 3000)","rows":"^repeat$"},{"name":"И деньги не сдвинулись","sql":"select balance from acct where id = 1","rows":"^7000.00$"},{"name":"Не хватает денег: ошибка","sql":"select transfer('a2', 1, 2, 7000.01)","fails":true},{"name":"Отрицательная сумма: ошибка, а не кража","sql":"select transfer('a3', 1, 2, -500)","fails":true},{"name":"Нет получателя: ошибка","sql":"select transfer('a4', 1, 99, 100)","fails":true},{"name":"Полтиына: ошибка, иначе каждая сторона округлится сама","sql":"select transfer('a5', 1, 2, 0.005)","fails":true},{"name":"Неудачи не оставили следов","sql":"select (select count(*) from transfers), (select count(*) from posting), (select sum(balance) from acct)","rows":"^1 \\| 2 \\| 10000.00$"},{"name":"Ключ неудачи можно использовать снова","sql":"select transfer('a2', 1, 3, 7000)","rows":"^ok$"},{"name":"Баланс каждого счёта сходится с журналом","sql":"select bool_and(a.balance = coalesce(p.s, 0) + case when a.id = 1 then 10000 else 0 end) from acct a left join (select acct, sum(amount) s from posting group by acct) p on p.acct = a.id","rows":"^t(rue)?$"}]}
--- bad
create function transfer(p_key text, p_from int, p_to int, p_sum numeric) returns text language plpgsql as $$
begin
  if p_sum <= 0 then raise exception 'сумма должна быть больше нуля и целой в тиынах'; end if;

  insert into transfers (key) values (p_key) on conflict do nothing;
  if not found then return 'repeat'; end if;

  perform 1 from acct where id in (p_from, p_to) order by id for update;   -- замки в одном порядке

  update acct set balance = balance - p_sum where id = p_from and balance >= p_sum;
  if not found then raise exception 'не хватает денег или нет счёта'; end if;   -- откатит и ключ
  update acct set balance = balance + p_sum where id = p_to;
  if not found then raise exception 'нет счёта получателя'; end if;

  insert into posting (key, acct, amount) values (p_key, p_from, -p_sum), (p_key, p_to, p_sum);
  return 'ok';
end $$;
--- bad
create function transfer(p_key text, p_from int, p_to int, p_sum numeric) returns text language plpgsql as $$
begin
  insert into transfers (key) values (p_key) on conflict do nothing;
  if not found then return 'repeat'; end if;
  perform 1 from acct where id in (p_from, p_to) order by id for update;
  update acct set balance = balance - p_sum where id = p_from and balance >= p_sum;
  if not found then raise exception 'не хватает денег'; end if;
  update acct set balance = balance + p_sum where id = p_to;
  insert into posting (key, acct, amount) values (p_key, p_from, -p_sum), (p_key, p_to, p_sum);
  return 'ok';
end $$;
--- bad
create function transfer(p_key text, p_from int, p_to int, p_sum numeric) returns text language plpgsql as $$
begin
  if p_sum <= 0 then raise exception 'сумма'; end if;
  perform 1 from acct where id in (p_from, p_to) order by id for update;
  if (select count(*) from acct where id in (p_from, p_to)) < 2 or (select balance from acct where id = p_from) < p_sum then raise exception 'нельзя'; end if;
  update acct set balance = balance - p_sum where id = p_from;
  update acct set balance = balance + p_sum where id = p_to;
  insert into transfers (key) values (p_key) on conflict do nothing;
  insert into posting (key, acct, amount) values (p_key, p_from, -p_sum), (p_key, p_to, p_sum);
  return 'ok';
end $$;
--- hint
Ключ вставляй первым: `insert … on conflict do nothing`, а затем проверь `if not found`.
--- hint
`raise exception` откатывает всё, что функция успела сделать, вместе с ключом.
--- hint
Перед изменениями запри оба счёта: `perform 1 from acct where id in (…) order by id for update`.
:::

Ошибся с суммой? Строки журнала **не правят и не стирают**. Добавляют обратный перевод. Тогда видно и ошибку, и исправление, и кто их сделал.

# scheme | Собери и сломай
::: design Приём платежей
node shop 0,1 | Магазин
node api 1,1 | Наш API
node db 2,0 | Postgres | платежи
node book 3,0 | Журнал | проводки | money=ledger
node work 2,2 | Обработчик | сага | call=after
node bank 3,1 | Банк
wire shop > api | с ключом | key=client
wire shop > api | | key=none/hash
wire api > db
wire db > book | | money=ledger
wire db ~> work | | call=after
wire work > bank | | call=after
wire api > bank | в транзакции | call=inside
wire bank ~> api | | call=after
choice key | Как узнаём повтор
- none | Никак: каждый запрос это новый платёж
- hash | По карте, сумме и магазину за последнюю минуту
- client | Магазин присылает свой ключ, один на одну покупку
choice call | Когда зовём банк
- inside | Внутри транзакции: ошибся банк, откатим и нашу запись
- after | Записали намерение, закоммитили, потом зовём
choice wait | Банк не ответил
- fail | Считаем отказом, просим заплатить ещё раз
- again | Повторяем с новым номером, пока не ответит
- ask | Состояние «неизвестно», спрашиваем справку по тому же номеру
choice money | Как храним деньги магазина
- number | Одно число, баланс
- ledger | Проводки, а баланс рядом для скорости
case Связь моргнула, и магазин отправил запрос ещё раз
no | key=none | Два платежа, два списания. Человек пишет в поддержку, магазин теряет доверие.
yes | * | Второй запрос узнали и вернули ответ первого.
case Человек купил кофе и через полминуты такой же другу
no | key=hash | Та же карта, та же сумма, тот же магазин. Решили, что повтор, и второй кофе достался бесплатно.
yes | * | Для нас это два разных платежа, как и для человека.
case Банк отвечает по тридцать секунд, в работе двести платежей
no | call=inside | Двести открытых транзакций держат двести соединений. База жива, но никто больше не может к ней попасть.
yes | call=after | Соединение занято миллисекунды: записать намерение и записать исход.
case Банк списал деньги, а ответ потерялся
no | wait=fail | «Попробуйте ещё раз». Человек попробовал, и списали второй раз.
no | wait=again | Для банка новый номер это новый платёж. Каждая попытка списывала снова.
yes | wait=ask | «Платёж 7a1 проведён». Показали «Оплачено», ничего не повторяя.
case Магазин: «На счету на 300 тенге меньше, чем должно быть»
no | money=number | В таблице одно число. Кто его изменил и когда, не знает никто.
yes | money=ledger | Нашли строку: возврат по заказу 88, вчера в 18:04. Вопрос закрыт за минуту.
> Каждое решение отвечает на один вопрос: что будет, если мы не узнаем, чем кончилось? Система платежей это система, которая умеет не знать и всё равно прийти к верному ответу.
:::

# match | Сверка
Как бы хорошо ни был написан код, раз в день его проверяют чужими данными. Банк присылает список: что он провёл на самом деле.

::: run sql
select coalesce(o.id, b.id) as "платёж", o.status as "у нас", o.amount as "наша сумма", b.amount as "сумма банка",
       case when b.id is null then 'банк о нём не знает'
            when o.id is null then 'мы о нём не знаем'
            when o.amount <> b.amount then 'суммы разные'
            else 'списано, а у нас ' || o.status end as "что случилось"
from ours o
full join bank_file b on b.id = o.id
where b.id is null and o.status = 'paid'
   or o.id is null
   or o.amount <> b.amount
   or o.status <> 'paid'  and b.id is not null
order by 1;
--- before
create table ours (id text primary key, status text not null, amount numeric(12, 2) not null);
create table bank_file (id text primary key, amount numeric(12, 2) not null);
insert into ours select 'p' || lpad(i::text, 4, '0'), 'paid', 1000 + i from generate_series(1, 500) i;
insert into bank_file select id, amount from ours;
update ours set status = 'unknown' where id = 'p0042';
delete from bank_file where id = 'p0137'; delete from ours where id = 'p0300'; update bank_file set amount = amount - 100 where id = 'p0415';
--- rows
p0042 \| unknown[^\n]*списано, а у нас unknown\np0137[^\n]*банк о нём не знает\np0300[^\n]*мы о нём не знаем\np0415[^\n]*суммы разные
:::

`full join` держит строки обеих сторон, даже если пары нет. Четыре расхождения из пятисот, и у каждого своя история.

::: q
? Какое из них самое тревожное?
+ Банк провёл платёж, о котором у нас нет ни строчки
- Платёж в состоянии «неизвестно», а банк его провёл
- Сумма у банка меньше на сто тенге
> «Неизвестно» мы ждали, сверка его и закроет. Сумма меньше обычно значит комиссию. А платёж без следа говорит, что деньги можно списать в обход нашей записи. Это ошибка в порядке действий, и её ищут сразу.
:::

::: explain
? Почему сначала записываем намерение, коммитим и только потом зовём банк? Можно ведь проще: позвали, получили ответ, записали.
* между вызовом и записью можно упасть
* тогда деньги списаны, а у нас нет даже номера
* с намерением останется строка «отправлен», по ней спросим банк
* почему не внутри одной транзакции: банк в ней не участвует, откат его не отменит
* и соединение держать тридцать секунд нельзя
> Если позвать банк до записи и упасть, деньги ушли, а у нас пусто: не знаем, кого спрашивать и о чём. С намерением в базе есть номер платежа. После перезапуска обработчик видит «отправлен, ответа нет» и спрашивает банк по этому номеру. Одна транзакция вокруг вызова не помогает: откат сотрёт нашу запись, но не вернёт деньги в банке. Получится ровно та беда, от которой мы бежали.
:::

# quiz | Квиз
::: quiz
? Кто должен придумать ключ идемпотентности?
- Наш API: он проверит, что ключ новый, и вернёт его в ответе
+ Тот, кто повторяет, то есть магазин, до первой отправки
- Банк: он ведёт главный учёт, и его номер самый надёжный
> Если ответ потерялся, ключ из ответа потерялся вместе с ним.

? С тем же ключом пришла другая сумма. Что делать?
+ Ответить ошибкой: ключ занят другим платежом
- Провести новый платёж: сумма другая, значит, покупка другая
- Вернуть ответ первого платежа, не обращая внимания на сумму
> Это ошибка в коде магазина. Промолчишь, и он будет думать, что новая сумма списана.

? Почему деньги не хранят в `double`?
- Он занимает больше места, чем `numeric`
- В `double` не помещаются суммы больше миллиарда
+ 0,1 в нём хранится неточно, и ошибка копится
> `0.1 + 0.2` даёт 0,30000000000000004. Берут `numeric` или целое число тиынов.

? Проводку записали с ошибкой в сумме. Как исправить?
- `update` с верной суммой и запись в журнал изменений
+ Обратная проводка и новая, верная
- Удалить обе строки и провести заново
> Журнал только растёт. Вчерашний отчёт обязан сойтись и завтра.

? Зачем сверка, если всё идемпотентно и покрыто тестами?
+ Она проверяет не код, а договорённость двух систем
- Её требует закон, технического смысла в ней нет
- Она ускоряет поиск платежей за прошлые месяцы
> Ошибиться может и банк, и сеть, и человек, который правил базу руками.
:::

# more | Куда копать дальше
::: sources
статья | англ | Implementing Stripe-like Idempotency Keys in Postgres, Brandur Leach | https://brandur.org/idempotency-keys | Лучшая статья про ключи: с таблицами, транзакциями и точками восстановления.
статья | англ | Books, an immutable double-entry accounting database service, Square | https://developer.squareup.com/blog/books-an-immutable-double-entry-accounting-database-service/ | Как двойная запись выглядит в настоящем сервисе.
документация | англ | Idempotent requests, Stripe API | https://docs.stripe.com/api/idempotent_requests | Сколько живёт ключ и что будет, если параметры другие.
видео | рус | Архитектура платёжной системы: почти enterprise, Филипп Дельгядо | https://www.youtube.com/watch?v=wMcWo2cT7Ck | Доклад с HighLoad от человека, который такие системы строил.
видео | рус | Как не списать деньги дважды, Тимофей Герасимов | https://www.youtube.com/watch?v=_Tv4w5EHtRw | Тринадцать минут ровно про эту главу.
:::
