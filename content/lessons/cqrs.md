title: CQRS, event sourcing, спор о Repository
about: Чтение и запись хотят разного. Когда их стоит развести, сколько это стоит и нужен ли репозиторий поверх EF Core.
min: 50
# case | Одна модель на всех
Страница «Мои заказы» грузит агрегаты `Order` с билетами, концертами и скидками, чтобы показать четыре поля. Чтобы ускорить её, в `Order` добавили `ConcertTitleCached`. Теперь правила продажи и нужды экрана живут в одном классе и мешают друг другу.

::: predict
? Чем чтение отличается от записи в типичном сервисе?
+ Читают намного чаще
+ Чтению нужны поля из разных мест, записи нужен один объект и его правила
- Чтению важнее правильность
> Запись охраняет правила. Чтение собирает картинку. Одной модели трудно быть хорошей в обоих делах.
:::

# levels | Четыре ступени CQRS
CQRS это всего лишь «команды и запросы идут разными путями». Насколько разными, решаешь ты:

| Ступень | Что разделили | Чем платишь |
|---|---|---|
| 1 | Код: запись через агрегаты, чтение проекцией или SQL | ничем |
| 2 | Таблицы: рядом лежит готовая таблица для экрана | её надо обновлять |
| 3 | Базы: чтение с реплики или из Elasticsearch | чтение отстаёт |
| 4 | Источник правды: события вместо состояния | всё сложнее |

Первая ступень подходит почти всем. Четвёртая почти никому.

::: q
? Нужен ли для CQRS посредник вроде MediatR, вторая база или события?
+ Нет, ничего из этого
- Да, посредник обязателен
- Да, нужны две базы
> Метод, который читает через `Select`, рядом с методом, который пишет через агрегат, это уже CQRS.
:::

::: task sql
Ступень вторая. Таблица `concert_stats` хранит готовые числа для страницы. Пришёл оплаченный заказ: обнови строку концерта 7 одной командой. Строки может ещё **не быть**. Добавь к `sold` единицу, к `revenue` 15 000. Я выполню команду дважды: для первого заказа и для второго.
--- before
create table concert_stats (concert_id int primary key, sold int not null, revenue numeric not null);
insert into concert_stats values (3, 10, 100000);
--- start
update concert_stats set sold = sold + 1, revenue = revenue + 15000 where concert_id = 7;
--- solution
insert into concert_stats (concert_id, sold, revenue) values (7, 1, 15000)
on conflict (concert_id) do update
set sold = concert_stats.sold + excluded.sold, revenue = concert_stats.revenue + excluded.revenue;
--- check
{"try":[{"name":"Первый заказ: строка концерта 7 появилась","sql":"select sold || ' ' || revenue from concert_stats where concert_id = 7","rows":"^1 15000$"},{"name":"Команда проходит и второй раз","sql":"@"},{"name":"Второй заказ прибавился, а не затёр первый","sql":"select sold || ' ' || revenue from concert_stats where concert_id = 7","rows":"^2 30000$"},{"name":"Чужие не тронуты","sql":"select sold || ' ' || revenue from concert_stats where concert_id = 3","rows":"^10 100000$"}],"code":[["yes","on\\s+conflict|merge\\s+into","Одна команда на оба случая: строка есть и строки нет"]]}
--- bad
insert into concert_stats (concert_id, sold, revenue) values (7, 1, 15000)
on conflict (concert_id) do update set sold = concert_stats.sold + 1, revenue = excluded.revenue;
--- bad
insert into concert_stats (concert_id, sold, revenue) values (7, 1, 15000)
on conflict (concert_id) do update set sold = concert_stats.sold + excluded.sold;
--- hint
`insert … on conflict (concert_id) do update set …`. Старое значение: `concert_stats.sold`, новое: `excluded.sold`.
:::

::: bug
? Статистику обновляют по событию «заказ оплачен». Раз в неделю она врёт на несколько билетов. Почему?
```cs
public async Task HandleAsync(OrderPaid e)
{
    await db.ExecuteAsync(
        "update concert_stats set sold = sold + 1 where concert_id = @ConcertId", e);
}
```
= 4
* Что будет, если событие доставят дважды?
> Очереди доставляют **хотя бы раз**. Повтор прибавит ещё единицу. Либо запоминай номера обработанных событий в той же транзакции, либо пересчитывай: `sold = (select count(*) …)`. Пересчёт повторять безопасно.
:::

# lag | Чтение отстаёт
Алия купила билет, открыла «Мои заказы», а там пусто: реплика отстала на секунду. Алия покупает ещё раз.

::: q
? Как этого избежать? Отметь рабочие способы.
+ Первые секунды после записи читать этого человека с главной базы
+ Вернуть созданный заказ прямо в ответе на покупку и показать его
- Добавить `Thread.Sleep(1000)`
  > Однажды реплика отстанет на две секунды.
+ Подождать, пока реплика дойдёт до нужной позиции журнала
> Важно, чтобы **сам** человек видел свои изменения. Остальные секунды не заметят.
:::

# events | Event sourcing
Обычно хранят итог: `баланс = 700`. Event sourcing хранит, **как к нему пришли**, а итог считает.

::: task cs
Напиши `Apply` и `Replay`. Баллы начисляются, тратятся и сгорают. `Replay` складывает события с начала или продолжает со снимка: снимок помнит баланс и номер последнего учтённого события. Событие с уже учтённым номером пропусти.
--- start
public abstract record Event(int No);
public record Earned(int No, int Points) : Event(No);
public record Spent(int No, int Points) : Event(No);
public record Burned(int No) : Event(No);
public record Balance(int Points, int LastNo);

public static class Bonus
{
    public static Balance Apply(Balance b, Event e) => b;

    public static Balance Replay(IEnumerable<Event> events, Balance? snapshot = null) => new(0, 0);
}
--- solution
public abstract record Event(int No);
public record Earned(int No, int Points) : Event(No);
public record Spent(int No, int Points) : Event(No);
public record Burned(int No) : Event(No);
public record Balance(int Points, int LastNo);

public static class Bonus
{
    public static Balance Apply(Balance b, Event e) => e.No <= b.LastNo ? b : e switch
    {
        Earned x => new(b.Points + x.Points, x.No),
        Spent x => new(b.Points - x.Points, x.No),
        Burned x => new(0, x.No),
        _ => throw new NotSupportedException($"Неизвестное событие {e.GetType().Name}"),
    };

    public static Balance Replay(IEnumerable<Event> events, Balance? snapshot = null) =>
        events.Aggregate(snapshot ?? new(0, 0), Apply);
}
--- tests
Event[] log = [new Earned(1, 500), new Spent(2, 200), new Earned(3, 100), new Burned(4), new Earned(5, 50)];
T.Equal("баланс по всей истории", new Balance(50, 5), Bonus.Replay(log));
T.Equal("баланс на третье событие", new Balance(400, 3), Bonus.Replay(log.Take(3)));
T.Equal("баллы сгорели, событие учтено", new Balance(0, 4), Bonus.Replay(log.Take(4)));
T.Equal("со снимка получается то же", new Balance(50, 5), Bonus.Replay(log.Skip(3), new Balance(400, 3)));
T.Equal("событие доставлено дважды", new Balance(300, 2), Bonus.Replay([log[0], log[1], log[1]]));
T.Equal("снимок и вся история вместе", new Balance(50, 5), Bonus.Replay(log, new Balance(400, 3)));
--- hint
`Apply` это `switch` по типу события, который возвращает **новый** баланс. `Replay` это `Aggregate`.
--- hint
Защита от повтора: `if (e.No <= b.LastNo) return b;`
:::

Ты только что получил три вещи бесплатно: полную историю, баланс на любую дату и возможность построить новый отчёт по старым данным.

Теперь счёт за них:

- **События нельзя исправить.** Ошибся, пиши новое событие «поправка».
- **События живут вечно**, а код меняется. Через три года `Replay` обязан понять событие первой версии.
- **Искать по событиям нельзя.** «Все с балансом больше 1000» требует готовой таблицы, а она отстаёт.
- **Закон требует удалить данные человека**, а история неизменна. Личное хранят отдельно или шифруют ключом, который можно уничтожить.

::: q
? Где event sourcing оправдан?
+ Счёт, где каждую копейку надо объяснить проверяющему
- Каталог концертов: его читают чаще всего, и нужна скорость
- Профиль пользователя
> Бухгалтерия так живёт пятьсот лет: проводки не стирают. А если нужна только история изменений, хватит таблицы аудита.
:::

# repository | Нужен ли Repository поверх EF Core
Спор вечный, потому что спорят о разных вещах. `DbSet` это уже репозиторий, `DbContext` уже единица работы.

| Обёртка | Стоит ли |
|---|---|
| `IRepository<T>` с `GetById`, `GetAll`, `Add` | нет: прячет `Select`, `Include` и `AsNoTracking`, взамен ничего |
| `IOrders` с `FindForPaymentAsync(id)` | да, если загрузка агрегата непроста и нужна в нескольких местах |
| Метод чтения с проекцией прямо в обработчике | да, для экранов |

::: explain
? Коллега: «Репозиторий нужен, чтобы потом легко сменить базу и писать тесты без неё». Возрази по существу.
* базу меняют раз в жизни, и сменится не только репозиторий: SQL, блокировки, типы
* общий интерфейс оставляет от базы то, что умеют все, то есть почти ничего
* тест с подменённым репозиторием не проверяет запрос, где и живёт ошибка
* настоящая база в контейнере поднимается за секунды
* репозиторий хорош для другого: дать имя загрузке агрегата
> Базу за всю карьеру меняют раз или два, и каждый раз переписывают запросы, индексы и всё про параллельность. Интерфейс от этого не спасёт. Зато каждый день он будет мешать пользоваться тем, за что мы выбрали Postgres. И тесты с подменой проверят мою веру в базу, а не базу. Репозиторий я возьму, когда загрузка заказа для оплаты сложная и нужна в трёх местах: тогда у неё должно быть имя.
:::

# quiz | Квиз
::: quiz
? Что такое CQRS в самом простом виде?
+ Читаем одним путём, пишем другим
- Две базы данных: одна для записи, другая для чтения
- Событийная архитектура
> Остальные ступени берут по нужде.

? Готовая таблица для экрана обновляется по событиям. Чего ждать?
+ Она отстаёт, и событие может прийти дважды
- Она всегда точна
- Она медленнее соединения таблиц
> Поэтому обновление делают безопасным для повтора.

? Человек не видит свой новый заказ. Что сделать?
+ Читать его данные с главной базы сразу после записи
- Увеличить число реплик, чтобы каждая меньше отставала
- Отключить кэш браузера
> Это называется «читай свои записи».

? Главная скрытая цена event sourcing?
+ Старые события придётся понимать всегда
- Много места на диске: события никогда не удаляют
- Медленная запись
> Формат события это контракт с самим собой из прошлого.

? Чем плох `IRepository<T>` поверх EF Core?
+ Прячет сильные стороны EF и ничего не даёт взамен
- Он медленный
- Он не поддерживает `async`, и каждый запрос держит поток
> Для чтения нужны проекции, а их через `GetAll` не получить.
:::

# more | Куда копать дальше
::: sources
статья | англ | Martin Fowler, CQRS | https://martinfowler.com/bliki/CQRS.html | Две страницы и важное предупреждение: большинству систем это не нужно.
видео | рус | Ануар Нурмаканов на Joker, «Event Sourcing и CQRS на конкретном примере» | https://www.youtube.com/watch?v=AKGT7wkVd34 | Час про настоящую систему. Код на Java, идеи те же.
видео | рус | Listen IT, «Event sourcing за 14 минут» | https://www.youtube.com/watch?v=fYkBqXQKvtw | Быстрое введение с картинками.
документация | англ | Microsoft: Event Sourcing pattern | https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing | Честный список проблем, которые придут вместе с событиями.
инструмент | англ | Marten | https://martendb.io/ | События и проекции поверх Postgres для .NET. Посмотри, прежде чем писать своё.
:::
