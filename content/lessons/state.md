title: Observer, State, Command
about: Заказ, который нельзя отменить дважды. Таблица состояний вместо россыпи if и события без сюрпризов.
min: 55
# case | Билет вернули после концерта
Человек сходил на концерт, вечером нажал «Вернуть билет» и получил деньги. Кнопку в приложении давно спрятали. Но метод-то остался: `order.Status = "refunded"`.

Проверок «если» в коде двадцать, и каждая появилась после происшествия. Что ещё забыли?

::: sim fsm
Здесь правила и двенадцать историй из жизни. Нажми на историю и посмотри, где она свернула не туда.
:::

Двадцать клеток: пять состояний на четыре события. Россыпь `if` прячет незаполненные клетки, а таблица их показывает.

::: q
? Деньги пришли, когда бронь уже сгорела. Почему нельзя просто отказать?
+ Деньги уже списаны, и отказ их не вернёт
- Банк не примет отказ: подтверждать надо любое уведомление
- Можно, это нормально
> Событие описывает то, что **уже случилось**. Его нельзя запретить, можно только решить, что делать дальше: вернуть деньги. А вот «отменить» это просьба, ей отказать можно.
:::

# state | Состояние в коде
::: task cs
Опиши переходы одной таблицей. `Apply` возвращает `true`, если событие принято. Повтор того, что уже сделано (`Pay` на оплаченном, использованном и возвращённом, `Cancel` на отменённом и возвращённом), принимается, но ничего не меняет и **не шлёт эффектов**. Деньги пришли на отменённый заказ: прими и верни их. Остальное недопустимо и возвращает `false`. Эффекты: `ticket` при оплате, `refund` при возврате денег.
--- start
public enum State { New, Paid, Used, Cancelled, Refunded }
public enum Event { Pay, Cancel, Enter }

public class Order
{
    public State State { get; private set; } = State.New;
    public List<string> Effects { get; } = [];

    public bool Apply(Event e)
    {
        if (e == Event.Pay) { State = State.Paid; Effects.Add("ticket"); }
        if (e == Event.Cancel) { State = State.Refunded; Effects.Add("refund"); }
        if (e == Event.Enter) State = State.Used;
        return true;
    }
}
--- solution
public enum State { New, Paid, Used, Cancelled, Refunded }
public enum Event { Pay, Cancel, Enter }

public class Order
{
    static readonly Dictionary<(State, Event), (State To, string? Effect)> Moves = new()
    {
        [(State.New, Event.Pay)] = (State.Paid, "ticket"),
        [(State.New, Event.Cancel)] = (State.Cancelled, null),
        [(State.Paid, Event.Cancel)] = (State.Refunded, "refund"),
        [(State.Paid, Event.Enter)] = (State.Used, null),
        [(State.Cancelled, Event.Pay)] = (State.Refunded, "refund"),    // деньги пришли поздно
        // повторы: приняли и ничего не сделали
        [(State.Paid, Event.Pay)] = (State.Paid, null),
        [(State.Used, Event.Pay)] = (State.Used, null),
        [(State.Refunded, Event.Pay)] = (State.Refunded, null),
        [(State.Cancelled, Event.Cancel)] = (State.Cancelled, null),
        [(State.Refunded, Event.Cancel)] = (State.Refunded, null),
    };

    public State State { get; private set; } = State.New;
    public List<string> Effects { get; } = [];

    public bool Apply(Event e)
    {
        if (!Moves.TryGetValue((State, e), out var move)) return false;
        State = move.To;
        if (move.Effect is not null) Effects.Add(move.Effect);
        return true;
    }
}
--- tests
string Play(params Event[] events) { var o = new Order(); var answers = events.Select(e => o.Apply(e) ? "да" : "нет").ToArray(); return $"{o.State} [{string.Join(",", o.Effects)}] {string.Join(" ", answers)}"; }
T.Equal("купил и прошёл", "Used [ticket] да да", Play(Event.Pay, Event.Enter));
T.Equal("отмена до оплаты денег не возвращает", "Cancelled [] да", Play(Event.Cancel));
T.Equal("отмена после оплаты", "Refunded [ticket,refund] да да", Play(Event.Pay, Event.Cancel));
T.Equal("двойная отмена", "Refunded [ticket,refund] да да да", Play(Event.Pay, Event.Cancel, Event.Cancel));
T.Equal("банк прислал уведомление дважды", "Paid [ticket] да да", Play(Event.Pay, Event.Pay));
T.Equal("отмена после концерта", "Used [ticket] да да нет", Play(Event.Pay, Event.Enter, Event.Cancel));
T.Equal("вход по возвращённому", "Refunded [ticket,refund] да да нет", Play(Event.Pay, Event.Cancel, Event.Enter));
T.Equal("второй по тому же билету", "Used [ticket] да да нет", Play(Event.Pay, Event.Enter, Event.Enter));
T.Equal("вход без оплаты", "New [] нет", Play(Event.Enter));
T.Equal("деньги пришли после отмены", "Refunded [refund] да да", Play(Event.Cancel, Event.Pay));
T.Equal("банк повторил уведомление после входа", "Used [ticket] да да да", Play(Event.Pay, Event.Enter, Event.Pay));
T.Equal("банк повторил уведомление после возврата", "Refunded [ticket,refund] да да да", Play(Event.Pay, Event.Cancel, Event.Pay));
T.Equal("двойная отмена до оплаты", "Cancelled [] да да", Play(Event.Cancel, Event.Cancel));
T.Equal("вход по отменённому", "Cancelled [] да нет", Play(Event.Cancel, Event.Enter));
--- hint
Ключ таблицы это пара `(State, Event)`, значение: куда перейти и какой эффект.
--- hint
Повтор это тоже строка таблицы: тот же переход в себя, но без эффекта.
:::

Классический паттерн State заводит класс на каждое состояние. Он окупается, когда у состояния много **своего поведения**. Когда различаются только переходы, таблицы достаточно.

# db | Двое нажали одновременно
Таблица верна, но два сервера прочитали `paid` одновременно, и оба решили вернуть деньги. Последнее слово должно быть за базой.

::: task sql
Верни деньги по заказу 5 так, чтобы из двух одновременных команд сработала только одна. Верни `id` через `returning`: пустой ответ скажет коду, что он опоздал.
--- before
create table tickets (id int primary key, status text not null check (status in ('new', 'paid', 'used', 'cancelled', 'refunded')));
insert into tickets values (4, 'used'), (5, 'paid'), (6, 'paid');
--- start
update tickets set status = 'refunded' where id = 5 returning id;
--- solution
update tickets set status = 'refunded' where id = 5 and status = 'paid' returning id;
--- check
{"code":[["yes","where[\\s\\S]*status\\s*(=\\s*'paid'|in\\s*\\(\\s*'paid'\\s*\\))|where[\\s\\S]*'paid'\\s*=\\s*status","Команда проверяет, из какого состояния уходим"],["no","\\(\\s*select","Условие стоит в самой команде, а не в подзапросе"],["yes","returning","Команда возвращает id"]],"try":[{"name":"Заказ 5 возвращён","sql":"select status from tickets where id = 5","rows":"^refunded$"},{"name":"Остальные не тронуты","sql":"select string_agg(status, ',' order by id) from tickets where id <> 5","rows":"^used,paid$"}]}
--- bad
update tickets set status = 'refunded' where id = (select id from tickets where id = 5 and status = 'paid') returning id;
--- bad
update tickets set status = 'refunded' where id = 5 and status = 'paid';
--- hint
Добавь в `where` состояние, из которого разрешён переход.
:::

Второй дождётся первого, перечитает строку, увидит `refunded` и изменит ноль строк. Ты уже знаешь почему из урока про изоляцию.

А вот `where id = (select id … and status = 'paid')` не спасает. После ожидания Postgres перепроверит только условие самой команды, `id = 5`, а подзапрос заново не выполнит. На настоящей базе обе команды вернули `5`, то есть деньги ушли дважды.

# observer | Подписчики
Заказ оплачен: письмо, баллы, статистика. **Observer** позволяет заказу не знать о них. В C# это `event`, и у него есть сюрприз.

::: predict
? Три подписчика. Второй бросает исключение. Что с третьим?
```cs
order.Paid += () => Console.WriteLine("письмо");
order.Paid += () => throw new Exception("баллы упали");
order.Paid += () => Console.WriteLine("статистика");
```
- Выполнится: подписчики независимы, а исключение вернётся в конце
+ Не выполнится, а исключение прилетит тому, кто оплачивал
- Исключение потеряется
> `event` это просто список методов, их зовут по очереди. Поэтому в сервисах события внутри процесса годятся только для мгновенных и надёжных дел.
:::

::: q
? Какой подписчик опаснее всего для `event`?
+ `order.Paid += async () => await mail.SendAsync();`
- `order.Paid += () => count++;`
- `order.Paid += Recalculate;`
> `event` не ждёт `Task`: такая лямбда станет `async void`. Вызвавший не узнает, что письмо не ушло, а исключение уронит процесс.
:::

Ещё одна цена: пока жив издатель, живы и подписчики. Это та самая утечка из урока про память.

# command | Действие как объект
**Command** превращает вызов в данные: `new Refund(OrderId: 5, By: "admin")`. Метод можно только вызвать. А данные можно положить в очередь, записать в журнал, повторить, отложить до утра и показать на подтверждение.

::: order
? Массовый возврат: отменили концерт на 5 000 человек. Как это сделать командами?
1. Записать 5 000 команд `Refund` в таблицу, каждую со своим ключом
2. Фоновые обработчики берут их пачками через `skip locked`
3. Перед возвратом проверить состояние заказа
4. Вызвать банк с ключом идемпотентности из команды
5. Отметить команду выполненной
> Упал посередине, и ничего не потеряно: невыполненные команды лежат в таблице. Повторил, и дважды деньги не уйдут. Цикл по пяти тысячам в памяти такого не умеет.
:::

::: explain
? Продукт просит статус «Частично возвращён». Как ты это сделаешь, чтобы ничего не сломать?
* дописать строку и столбцы в таблицу переходов и пройти каждую клетку
* какие события возможны из нового состояния: ещё возврат, вход, отмена остатка
* может, это не статус, а сумма возврата в заказе
* где статус читают: отчёты, интерфейс, соседние сервисы
* сначала научить всех читать новое значение, потом начать писать
> Сначала спрошу, статус ли это. Возможно, у билета внутри заказа своё состояние, а «частично» просто вывод из них. Если всё же статус, иду по таблице: что делать с каждым событием в новом состоянии и какие события в него ведут. Пустых клеток не оставляю. Потом ищу всех, кто читает статус: отчёт с `where status = 'paid'` молча потеряет деньги. Выкатываю чтение раньше записи.
:::

# quiz | Квиз
::: quiz
? Чем таблица переходов лучше проверок в методах?
+ Видны все клетки, в том числе те, о которых не подумали
- Работает быстрее: один поиск вместо цепочки условий
- Не нужны тесты
> Ошибки живут в незаполненных клетках.

? Банк прислал уведомление об оплате второй раз. Что ответить?
+ Принять и ничего не делать
- Отказать с кодом 409, чтобы банк перестал слать
  > Банк решит, что ты не получил, и пришлёт ещё раз. И ещё.
- Выдать второй билет
> Повтор это норма любой доставки. Он должен быть безвредным.

? Как не дать двум серверам выполнить один переход дважды?
+ `update … where id = … and status = 'старое'` и проверить число строк
- Проверить статус в коде прямо перед записью, внутри той же транзакции
- Использовать `lock`
  > Он действует внутри одного процесса.
> Проверка и запись в одной команде.

? Исключение в одном подписчике `event`...
+ Останавливает остальных и летит к вызвавшему
- Не влияет ни на что
> Нужна независимость, нужна и очередь.

? Что умеет команда-объект, чего не умеет вызов метода?
+ Лежать в очереди, повторяться, ждать подтверждения
- Возвращать значение
- Работать асинхронно и отменяться по токену
> Вызов живёт мгновение, данные живут, сколько нужно.
:::

# more | Куда копать дальше
::: sources
статья | рус | Refactoring.Guru: Состояние | https://refactoring.guru/ru/design-patterns/state | Классический вариант с классами. Сравни со своей таблицей.
инструмент | англ | Stateless | https://github.com/dotnet-state-machine/stateless | Машина состояний для .NET. Умеет нарисовать схему из кода.
видео | рус | «Рисуем-описываем конечные автоматы» | https://www.youtube.com/watch?v=5-TwZpA9JBw | Сорок минут о том, как перейти от рассказа заказчика к схеме.
статья | рус | Refactoring.Guru: Команда | https://refactoring.guru/ru/design-patterns/command | Отмена, повтор и очередь действий.
:::
