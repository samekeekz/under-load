title: Данные между сервисами
about: Отчёту нужны пять баз, а join между ними не напишешь. Кто хранит правду, кто копию и как копия не врёт.
min: 50
# case | Отчёт из пяти баз
«Покажи заказы за вчера: кто купил, что за концерт, оплачено ли, отправлен ли билет». В монолите это один `join`. Теперь покупатели, концерты, заказы, платежи и письма лежат в пяти базах у пяти команд.

::: q
? Коллега предлагает дать отчёту доступ на чтение ко всем пяти базам. Что в этом плохого?
+ Ни одна команда больше не сможет менять свои таблицы, не сломав отчёт
- Ничего: права только на чтение, испортить чужие данные отчёт всё равно не сможет
- Будет слишком медленно
> Таблицы это внутренность сервиса. Как только их читает чужой, они становятся публичным API, только без версий и без предупреждения.
:::

Честных способов три.

| | Как | Когда |
|---|---|---|
| **Собрать на лету** | спросить пять сервисов и склеить | одна карточка, немного строк |
| **Держать копию** | слушать события и вести свою таблицу | списки, поиск, фильтры |
| **Хранилище для отчётов** | всё сливают в отдельную базу | аналитика за год |

::: q
? Нужен список: «заказы за вчера, где письмо не дошло», с сортировкой по сумме и страницами. Почему не собрать на лету?
+ Фильтр по письмам и сортировка по сумме живут в разных сервисах: пришлось бы вытащить всё и перебрать у себя
- Сервисы не умеют отдавать списки
- HTTP не выдержит такого ответа: у тела есть предел, и миллион заказов в него не влезет
> Карточку одного заказа склеить легко. Отфильтровать миллион заказов по чужому полю нельзя.
:::

# copy | Своя копия
Сервис отчётов слушает события и ведёт таблицу, удобную именно ему. Её называют [[read-model|моделью для чтения]]. Правда остаётся у хозяина, здесь копия.

::: trace Строка растёт от события к событию
| Событие | Строка отчёта |
```sql
create table order_view (
  order_id bigint primary key,
  customer text, concert text, total numeric,
  status text, ticket_sent boolean default false,
  version bigint not null
);
```
@ 2,3 | `OrderCreated 41, v1` | `41, Алия, Полночный джаз, 18 000, new, false`
Имя и название приехали внутри события. Отчёту не нужно никого спрашивать.
@ 4 | `OrderPaid 41, v2` | `… paid, false`
В событии лежит заказ целиком, а не «поменялся статус». Строку заменяем всю, если версия новее.
@ 4 | `TicketSent 41, v3` | `… paid, true`
Пять баз сошлись в одной строке. Теперь фильтр и сортировка это обычный индекс.
? Событие `OrderPaid 41, v2` пришло ещё раз. Что должно случиться со строкой?
+ Ничего
- Билет снова станет неотправленным
> Повторы неизбежны. Для этого и нужна колонка `version`: пришла не новее, пропускаем. Но правило верно только для **полных** событий. Если `TicketSent v3` несёт одно поле и обогнал `OrderPaid v2`, пропуск второго потеряет оплату.
:::

::: task sql
События лежат в таблице `incoming` как пришли: с повторами и вперемешку. Примени их к `order_view` одной командой. Правила:

- нового заказа нет в таблице: добавь;
- у заказа есть строка постарше: замени;
- событие старее того, что уже есть, или то же самое: не трогай;
- на один заказ в пачке может прийти несколько событий, нужно последнее.

В каждом событии лежит полное состояние заказа.
--- before
create table order_view (order_id bigint primary key, status text not null, total numeric not null, version bigint not null);
insert into order_view values (41, 'paid', 18000, 5), (42, 'new', 7000, 1), (43, 'cancelled', 5000, 9);
create table incoming (n serial, order_id bigint not null, status text not null, total numeric not null, version bigint not null);
insert into incoming (order_id, status, total, version) values (41, 'new', 18000, 1), (42, 'refunded', 7000, 3), (42, 'paid', 7000, 2), (44, 'new', 9000, 1), (43, 'cancelled', 5000, 9), (44, 'new', 9000, 1), (45, 'paid', 3000, 2), (45, 'new', 3000, 1);
--- start
insert into order_view (order_id, status, total, version)
select order_id, status, total, version
from incoming
on conflict (order_id) do update
  set status = excluded.status, total = excluded.total, version = excluded.version
--- solution
insert into order_view (order_id, status, total, version)
select distinct on (order_id) order_id, status, total, version
from incoming
order by order_id, version desc
on conflict (order_id) do update
  set status = excluded.status, total = excluded.total, version = excluded.version
  where order_view.version < excluded.version
--- check
{"code":[["no","delete|truncate","Без удаления старых строк"]],"try":[{"name":"Все заказы в верном состоянии","sql":"select string_agg(order_id || ' ' || status || ' v' || version, ', ' order by order_id) from order_view","rows":"^41 paid v5, 42 refunded v3, 43 cancelled v9, 44 new v1, 45 paid v2$"},{"name":"Вторая доставка той же пачки ничего не меняет","sql":"@"},{"name":"Состояние то же","sql":"select string_agg(order_id || ' ' || status || ' v' || version, ', ' order by order_id) from order_view","rows":"^41 paid v5, 42 refunded v3, 43 cancelled v9, 44 new v1, 45 paid v2$"}]}
--- bad
insert into order_view (order_id, status, total, version)
select distinct on (order_id) order_id, status, total, version from incoming order by order_id, n desc
on conflict (order_id) do update set status = excluded.status, total = excluded.total, version = excluded.version where order_view.version < excluded.version
--- bad
insert into order_view (order_id, status, total, version)
select distinct on (order_id) order_id, status, total, version from incoming order by order_id, version desc
on conflict (order_id) do update set status = excluded.status, total = excluded.total, version = excluded.version
--- hint
Postgres не даст одной командой обновить строку дважды. Сначала оставь от каждого заказа одно событие: `distinct on (order_id)`.
--- hint
У `on conflict do update` есть свой `where`. В нём доступны и старая строка по имени таблицы, и новая через `excluded`.
:::

::: q
? Откуда взять `version`?
+ Счётчик в строке заказа, который растёт в той же транзакции
- Время сервера из колонки `updated_at`, оно и так есть у каждой строки
  > Часы у серверов расходятся, а два изменения могут попасть в одну миллисекунду.
- Номер записи в Kafka
  > Годится, пока тему не пересоздали и не поменяли число партиций.
> Хозяин данных знает порядок своих изменений лучше всех.
:::

# lag | Копия отстаёт
Между оплатой и строкой в отчёте проходит время. Обычно доли секунды, в плохой день минуты.

::: predict
? Алия изменила имя в профиле и вернулась к списку заказов. Список читает копию. Что она может увидеть?
+ Старое имя
- Ошибку
- Пустой список
> Система не соврала, она не успела. Но выглядит это как поломка.
:::

Человек терпит чужие задержки, но не терпит, когда пропадает **его собственное** изменение. Лекарства:

1. Показать своё изменение сразу из ответа сервера, не перечитывая.
2. Свои свежие данные читать у хозяина, чужие из копии.
3. Передать с запросом номер версии и подождать, пока копия до него дойдёт.

::: task cs
Напиши третий способ. `GetAsync(id, atLeast)` читает копию, пока её версия не станет `atLeast` или пока не кончится терпение.

- Версия уже подходит: верни сразу.
- Не подходит или строки нет: подожди `step` и прочитай снова.
- Прошло `patience`: спроси хозяина (`owner`) и верни его ответ.
- `atLeast` не задан (0): верни что есть, даже `null`, без ожидания.
--- start
public record View(long Id, string Status, long Version);

public class Reader(
    Func<long, Task<View?>> copy, Func<long, Task<View?>> owner,
    Func<TimeSpan, CancellationToken, Task> wait, TimeSpan step, TimeSpan patience)
{
    public async Task<View?> GetAsync(long id, long atLeast, CancellationToken ct)
    {
        return await copy(id);
    }
}
--- solution
public record View(long Id, string Status, long Version);

public class Reader(
    Func<long, Task<View?>> copy, Func<long, Task<View?>> owner,
    Func<TimeSpan, CancellationToken, Task> wait, TimeSpan step, TimeSpan patience)
{
    public async Task<View?> GetAsync(long id, long atLeast, CancellationToken ct)
    {
        for (var waited = TimeSpan.Zero; ; waited += step)
        {
            var view = await copy(id);
            if (atLeast == 0 || view?.Version >= atLeast) return view;
            if (waited >= patience) return await owner(id);
            await wait(step, ct);
        }
    }
}
--- tests
int reads = 0, asked = 0; double slept = 0;
Reader New(Func<int, View?> copy) { reads = asked = 0; slept = 0; return new(_ => Task.FromResult(copy(++reads)), id => { asked++; return Task.FromResult<View?>(new(id, "у хозяина", 99)); }, (t, ct) => { ct.ThrowIfCancellationRequested(); slept += t.TotalMilliseconds; if (slept > 60000) throw new OperationCanceledException("слишком долго"); return Task.CompletedTask; }, TimeSpan.FromMilliseconds(50), TimeSpan.FromMilliseconds(300)); }
async Task<string> Get(Reader r, long v, CancellationToken ct = default) { try { var x = await r.GetAsync(41, v, ct); return x is null ? "нет строки" : $"{x.Status} v{x.Version}"; } catch (OperationCanceledException) { return "отмена"; } }
T.Equal("копия уже свежая", "paid v5", await Get(New(_ => new(41, "paid", 5)), 5)); T.Check("без ожидания", reads == 1 && slept == 0, $"чтений {reads}, ждали {slept} мс");
T.Equal("копия догнала на третий раз", "paid v5", await Get(New(n => new(41, n < 3 ? "new" : "paid", n < 3 ? 4 : 5)), 5)); T.Equal("ждали два шага", 100.0, slept);
T.Equal("строки ещё нет, потом появилась", "new v1", await Get(New(n => n < 4 ? null : new(41, "new", 1)), 1));
T.Equal("терпение кончилось: спросили хозяина", "у хозяина v99", await Get(New(_ => new(41, "new", 4)), 5)); T.Check("один раз и не раньше срока", asked == 1 && slept == 300, $"спросили {asked}, ждали {slept} мс");
T.Equal("версия не важна", "new v4", await Get(New(_ => new(41, "new", 4)), 0)); T.Equal("версия не важна, строки нет", "нет строки", await Get(New(_ => null), 0)); T.Check("хозяина не трогали", asked == 0 && slept == 0, $"спросили {asked}, ждали {slept} мс");
using var gone = new CancellationTokenSource(); gone.Cancel(); T.Equal("клиент ушёл", "отмена", await Get(New(_ => null), 5, gone.Token));
--- bad
public record View(long Id, string Status, long Version);
public class Reader(Func<long, Task<View?>> copy, Func<long, Task<View?>> owner, Func<TimeSpan, CancellationToken, Task> wait, TimeSpan step, TimeSpan patience)
{
    public async Task<View?> GetAsync(long id, long atLeast, CancellationToken ct)
    {
        for (var waited = TimeSpan.Zero; waited < patience; waited += step) { var v = await copy(id); if (v is null || v.Version >= atLeast) return v; await wait(step, ct); }
        return await owner(id);
    }
}
--- hint
`view?.Version >= atLeast` при пустой строке даёт `false`. Отдельная проверка на `null` не нужна.
:::

# whole | Копию надо уметь построить заново
Рано или поздно в обработчике найдут ошибку, и половина строк окажется неверной. Или понадобится новая колонка.

::: order
? В копии нужна колонка «город концерта» за всю историю. Как сделать без простоя?
1. Создать рядом новую таблицу `order_view_v2`
2. Запустить второй обработчик новой группой с начала темы
3. Дождаться, пока он догонит, и сравнить счётчики со старой таблицей
4. Переключить чтение на новую таблицу
5. Остановить старый обработчик и удалить старую таблицу
> Работает, если история есть. Тема Kafka с обычным сроком хранит её неделю. Поэтому нужна тема со сжатием (и полные события: она хранит только последнее на ключ) либо выгрузка у хозяина: «отдай все заказы порциями».
:::

::: q
? Раз в сутки сравниваем число заказов и сумму у хозяина и в копии. Не сошлось на 12 заказов. Что это значит?
+ Где-то потеряно или не применено событие, копию надо дочинить и найти причину
- Такое бывает: копия всегда немного отстаёт, завтра числа сойдутся сами
- База сломалась
> **Сверка** это единственный способ узнать, что копия врёт. Без неё об этом расскажет бухгалтер через квартал.
:::

::: note События базы вместо событий кода
Debezium читает журнал Postgres и сам шлёт в Kafka каждое изменение строки. Код трогать не надо. Но наружу уезжают твои таблицы, со всеми колонками. Хорошо для выгрузки в хранилище и для таблицы outbox. Плохо как публичный контракт.
:::

::: explain
? Новый сервис «Рекомендации» просит: «Дайте нам таблицу заказов, хотя бы на чтение». Что предложишь?
* доступ к базе не дадим: таблицы станут чужим контрактом
* есть события о заказах, пусть ведут свою копию с нужными полями
* историю отдадим выгрузкой или с начала темы
* копия отстаёт и бывает с повторами: нужна версия
* раз в сутки сверка
> Доступ к таблице свяжет нам руки: мы не сможем переименовать колонку, не сломав вас. Вместо этого подпишитесь на события заказов и ведите свою таблицу, только с тем, что вам нужно. Историю за прошлые годы отдадим выгрузкой. Учтите, что событие может прийти дважды и не по порядку, поэтому в каждом есть версия. И поставьте ночную сверку с нами по количеству и сумме.
:::

# quiz | Квиз
::: quiz
? Когда собирать данные на лету, а не держать копию?
+ Нужна одна карточка по номеру
- Нужен поиск с фильтрами по чужим полям
- Нужен отчёт за год
> Два-три параллельных запроса по ключу это дёшево и всегда свежо.

? В событиях заказ целиком. Последним пришло событие со старой версией. Что делать?
+ Не применять
- Применить: оно пришло позже
- Удалить строку
> Порядок доставки это не порядок событий.

? Кто может менять имя покупателя?
+ Только сервис-хозяин, остальные держат копию
- Любой сервис, у которого есть копия, если пошлёт событие
- Тот, кто раньше успел
> Два хозяина у одного поля это вечный спор, чьё значение верное.

? Как показать человеку его свежее изменение, если список читает копию?
+ Из ответа на само изменение
+ Прочитать у хозяина
+ Подождать нужной версии
- Обновлять страницу, пока не появится
> Любой из трёх. Первый самый дешёвый.

? Чем опасен Debezium на таблице `orders`, если его слушают чужие команды?
+ Структура таблицы становится публичным контрактом
- Он читает ту же таблицу и тормозит базу вдвое в часы пик
- Он теряет события
> Поэтому его направляют на таблицу outbox: там форма события выбрана нарочно.
:::

# more | Куда копать дальше
::: sources
книга | англ | Martin Kleppmann, «Designing Data-Intensive Applications» | https://dataintensive.net/ | Главы 11 и 12: производные данные, потоки, перестройка копий.
статья | англ | Chris Richardson, «API Composition» | https://microservices.io/patterns/data/api-composition.html | Когда хватает склейки на лету.
статья | англ | Chris Richardson, «CQRS» | https://microservices.io/patterns/data/cqrs.html | То же про отдельную модель для чтения.
инструмент | англ | Debezium | https://debezium.io/documentation/ | Изменения базы потоком событий.
видео | англ | Martin Fowler, «The Many Meanings of Event-Driven Architecture» | https://www.youtube.com/watch?v=STKCRSUsyP0 | Часть про перенос состояния через события как раз об этом.
:::
