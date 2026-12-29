title: Миграции без остановки
about: Во время выкладки старый и новый код работают одновременно, а таблица открыта для покупателей. Меняем схему так, чтобы никто не заметил.
min: 55
# case | Две версии сразу
Колонку `name` переименовали в `title`. Миграция прошла за миллисекунду, но следующие четыре минуты половина запросов падала.

::: predict
? Почему, если миграция мгновенная?
- Таблица была заперта четыре минуты
- Не обновилась статистика
+ Четыре минуты работала старая версия кода, которая спрашивает `name`
> Выкладка идёт по одному экземпляру. Всё это время живы обе версии: одной нужна `name`, другой `title`. А ещё новую версию могут откатить.
:::

Отсюда главное правило: **схема в каждый момент должна подходить и старому коду, и новому**. Опасные изменения режут на шаги, где каждый безопасен сам по себе. Приём называется «расширить, перенести, сузить» (expand and contract).

::: order
? Переименуй колонку `name` в `title` без падений. Каждый шаг это отдельная выкладка или миграция.
1. Добавить колонку `title`, пустую
2. Выкатить код, который пишет в обе колонки, а читает `name`
3. Порциями скопировать старые значения из `name` в `title`
4. Выкатить код, который читает `title`, но пишет всё ещё в обе
5. Снять с `name` ограничение `not null`: новый код не будет её заполнять
6. Выкатить код, который про `name` не знает
7. Удалить `name`
> Шаг 4 пишет в обе, чтобы можно было откатиться на шаг 2 без потерь. Без шага 5 первая же вставка нового кода упадёт. Да, это семь шагов вместо одного. Поэтому сначала спроси себя, так ли нужно переименование. Имя можно поменять в коде: `HasColumnName("name")`.
:::

# rewrite | Что база переписывает целиком
Одни изменения правят только описание таблицы. Другие создают файл заново, и всё это время таблицу нельзя даже читать. Отличить их просто: у таблицы меняется номер файла.

::: run sql
create table files (step text, file oid);
insert into files select 'было', pg_relation_filenode('orders');

alter table orders add column note text not null default 'нет';
insert into files select 'колонка с постоянным значением', pg_relation_filenode('orders');

alter table orders add column seen timestamptz default clock_timestamp();
insert into files select 'значение своё у каждой строки', pg_relation_filenode('orders');

alter table orders alter column user_id type bigint;
insert into files select 'int в bigint', pg_relation_filenode('orders');

select step, case when file = lag(file) over () then 'на месте' else 'переписана' end as orders
from files offset 1;
--- rows
колонка с постоянным значением \| на месте\nзначение своё у каждой строки \| переписана\nint в bigint \| переписана$
:::

::: q
? Что из этого можно выполнить днём на большой таблице?
+ `varchar(50)` в `varchar(100)`
- `varchar(100)` в `varchar(50)`
  > Надо проверить каждую строку, а Postgres ещё и перепишет таблицу.
+ Добавить колонку с `default 'нет'`
- `int` в `bigint`
> Безопасно всё, где старые байты остаются верными. Длина `varchar` это просто проверка: сделать её мягче можно, не глядя на данные.
:::

Как тогда поменять `int` на `bigint`, когда счётчик подходит к двум миллиардам? Так же, шестью шагами: новая колонка, запись в обе, перенос порциями, переключение.

# lock | Короткий замок тоже опасен
Даже мгновенный `alter` просит самый сильный замок и встаёт в очередь. За ним встают все.

::: sim lockqueue {"goals":["stop"]}
Сначала `select`, потом `alter table`, потом ещё два `select`.
:::

Поэтому миграция начинается с `set lock_timeout = '500ms'` и умеет повторяться. А проверку данных отделяют от добавления правила:

::: run sql
alter table orders add constraint total_positive check (total > 0) not valid;

begin;
alter table orders validate constraint total_positive;
select mode from pg_locks where relation = 'orders'::regclass;
commit;
--- rows
ShareUpdateExclusiveLock
:::

`not valid` означает «новые строки проверяй, старые я проверю потом». Замок сильный, но на миг. `validate` читает всю таблицу, зато берёт слабый замок: писать и читать можно.

::: task sql
Обязательное поле без остановки. В `users` добавили колонку `phone`, старые строки заполнены. Сделай её `not null` в два шага: правило без проверки старых строк, потом проверка. Одной командой `alter column … set not null` нельзя: она держит сильный замок, пока читает всю таблицу.
--- before
alter table users add column phone text;
update users set phone = '+7700' || lpad(id::text, 7, '0');
--- start
alter table users alter column phone set not null;
--- solution
alter table users add constraint phone_required check (phone is not null) not valid;
alter table users validate constraint phone_required;
alter table users alter column phone set not null;
--- check
{"code":[["yes","not\\s+valid","Правило добавлено без проверки старых строк"],["yes","validate\\s+constraint","Старые строки проверены отдельной командой"]],"try":[{"name":"Пустой телефон отклонён","sql":"insert into users (id, email, created_at) values (100001, 'a@b.kz', now())","fails":true},{"name":"Правило проверено до конца","sql":"select count(*) from pg_constraint where conrelid = 'users'::regclass and not convalidated","rows":"^0$"}]}
--- bad
alter table users add constraint phone_required check (phone is not null) not valid;
--- hint
Шаг первый: `add constraint phone_required check (phone is not null) not valid`.
--- hint
Шаг второй: `validate constraint phone_required`. После него `set not null` уже не читает таблицу: база видит доказанное правило. В Postgres 18 и новее можно короче: `add constraint … not null phone not valid`.
:::

# index | Индекс, пока люди покупают
::: sim lockqueue {"goals":["index"]}
:::

`create index concurrently` проходит по таблице дважды и ждёт старые транзакции. Дольше вдвое, зато запись не стоит. Два подвоха:

- его нельзя внутри транзакции. В EF Core с Npgsql напиши в модели `HasIndex(…).IsCreatedConcurrently()`, и миграция сама выйдет из транзакции. Для других таких команд есть `migrationBuilder.Sql("…", suppressTransaction: true)`;
- если он упал, остаётся **сломанный** индекс: запросам не помогает, а запись тормозит. Найди и удали: `select indexrelid::regclass from pg_index where not indisvalid`.

# fill | Переносить порциями
::: bug
? Перенос на 80 миллионов строк. Какая строка не даст ему спокойно работать ночью?
```sql
begin;
update orders set currency = 'KZT' where currency is null;
commit;
```
= 2
* Сколько старых версий строк останется и как долго будут держаться замки?
> Одна команда это одна транзакция на часы. Она держит замки на все изменённые строки, не даёт `VACUUM` убирать мусор и удваивает таблицу. Упадёт на последнем проценте, и всё начнётся заново.
:::

::: run cs
// Порциями по ключу. Базу здесь заменяет словарь: важна форма цикла.
var rows = Enumerable.Range(1, 10_500).ToDictionary(id => (long)id, _ => (string?)null);
int UpdateBatch(long from, long to)   // update … where id > from and id <= to and currency is null
{
    int changed = 0;
    foreach (var id in rows.Keys.Where(k => k > from && k <= to && rows[k] is null).ToList()) { rows[id] = "KZT"; changed++; }
    return changed;
}

long max = rows.Keys.Max(), done = 0;
int batches = 0;
while (done < max)
{
    UpdateBatch(done, done + 1000);    // каждая порция это своя короткая транзакция
    done += 1000;                      // запомни в таблице, чтобы продолжить после падения
    batches++;
    await Task.Delay(1);               // дай базе отдохнуть; лучше смотреть на отставание реплик
}
Console.WriteLine($"порций {batches}, пустых осталось {rows.Values.Count(v => v is null)}");
--- output
порций 11, пустых осталось 0
:::

::: q
? 80 миллионов строк, порция 5 000, на порцию уходит 200 мс и ещё 300 мс паузы. Сколько часов займёт перенос? Округли до целого.
= 2 ±15%
> 16 000 порций по полсекунды это 8 000 секунд, два часа с небольшим. Никто ничего не заметит, и его можно остановить в любой момент.
:::

# deploy | Кто и когда запускает
::: q
? `db.Database.Migrate()` вызывается при старте приложения, экземпляров шесть. Чем это плохо?
+ Приложению нужны права менять схему, а длинная миграция не даст ему подняться
- Все шесть выполнят миграцию по шесть раз
  > Раньше такое бывало. С EF Core 9 миграция берёт замок, и выполнит её один. Остальные будут стоять и ждать.
+ Если миграция упадёт, не поднимется ни один экземпляр
> Миграция это отдельный шаг выкладки: до нового кода, под отдельной ролью, с журналом. `dotnet ef migrations bundle` собирает её в один файл.
:::

::: explain
? Нужно удалить колонку `legacy_code`. Код её больше не использует. Почему нельзя просто добавить `drop column` в эту же выкладку?
* во время выкладки ещё живёт старая версия, которая читает колонку
* EF Core перечисляет все колонки модели, старый код упадёт на любом запросе
* если новую версию откатят, колонки уже нет
* сначала выкладка без колонки в модели, потом удаление отдельной миграцией
* перед удалением убедиться, что её не читают отчёты и соседние сервисы
> «Код не использует» верно только для новой версии. Старая живёт рядом всю выкладку, а при откате вернётся целиком, и EF Core в ней спрашивает каждую колонку модели по имени. Поэтому сначала убираю поле из модели и выкладываю, жду, пока откат станет невозможен, проверяю, что никто не читает колонку, и только потом удаляю.
:::

# quiz | Квиз
::: quiz
? Почему нельзя переименовать колонку одной миграцией?
+ Старая версия кода ещё работает и спрашивает прежнее имя
- Это долго
- Пропадут индексы
> Само переименование мгновенное. Ломается совместимость.

? Какой `alter` перепишет всю таблицу?
+ `alter column id type bigint` из `int`
- `add column flag bool not null default false`
- `drop column note`
  > Колонка просто помечается удалённой.
> Байты на диске другие, их нужно записать заново.

? Зачем делить правило на `not valid` и `validate`?
+ Долгая проверка идёт под слабым замком
- Так проверка быстрее
- Чтобы не проверять старые строки никогда
> Сильный замок нужен только на миг добавления.

? `create index concurrently` упал на середине. Что осталось?
+ Нерабочий индекс, его надо удалить и построить заново
- Ничего, всё откатилось
- Половина индекса, она работает
> Он идёт вне транзакции, поэтому сам за собой не убирает.

? Перенос данных лучше делать...
+ Порциями по ключу, каждая в своей транзакции
- Одной командой ночью
- Триггером на `select`
> Короткие транзакции не держат замки, не мешают VACUUM и переживают падение.

? Что поставить первой строкой миграции?
+ `set lock_timeout = '500ms'`
- `set enable_seqscan = off`
- `lock table orders`
> Лучше упасть и повторить, чем собрать за собой очередь из всего сайта.
:::

# more | Куда копать дальше
::: sources
инструмент | англ | Squawk | https://squawkhq.com/ | Проверяет миграции на опасные команды. Поставь в CI, и половина этой главы будет проверяться сама.
документация | рус | PostgreSQL: ALTER TABLE | https://postgrespro.ru/docs/postgresql/17/sql-altertable | Раздел «Замечания»: что переписывает таблицу, а что нет.
инструмент | англ | strong_migrations | https://github.com/ankane/strong_migrations | Сделан для Ruby, но описание это лучший справочник опасных миграций и безопасных замен.
статья | англ | Martin Fowler, Evolutionary Database Design | https://martinfowler.com/articles/evodb.html | Откуда пошла идея менять схему маленькими шагами.
видео | англ | Expand and Contract Pattern Explained | https://www.youtube.com/watch?v=oT_bLgDz8ao | Те же шаги за девять минут на примере.
документация | рус | EF Core: применение миграций | https://learn.microsoft.com/ru-ru/ef/core/managing-schemas/migrations/applying | Скрипты, пакеты и почему не `Migrate()` при старте.
:::
