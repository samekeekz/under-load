title: Mediator и цепочка
about: Журнал, проверка и транзакция вокруг каждого действия, но не в каждом обработчике. Соберём свой MediatR за полчаса.
min: 45
# case | Одни и те же двадцать строк
Сорок обработчиков. В каждом сначала журнал, потом проверка входа, потом `BeginTransaction`, в конце замер времени. В тридцать девяти. В одном забыли транзакцию, и заказ сохранился без билетов.

::: predict
? Где это лучше держать?
- В базовом классе `BaseHandler`
  > Поможет, пока нужен один набор шагов. Потом появится обработчик без транзакции, и у базового класса вырастут флаги.
+ В цепочке, через которую проходит каждый запрос
- В статическом помощнике, который каждый вызывает сам
  > Тридцать девять вызовут, сороковой забудет.
> Middleware делает это для HTTP. Здесь то же самое, но для действий приложения: их вызывает и сайт, и фоновая задача, и обработчик Kafka.
:::

# chain | Цепочка изнутри
Каждый шаг получает запрос и функцию `next`: «всё, что дальше». Хочет, вызывает её. Не хочет, не вызывает.

::: run cs
Func<Task<string>> handler = async () => { Console.WriteLine("    обработчик"); await Task.Yield(); return "заказ 17"; };

Func<Func<Task<string>>, Task<string>> log = async next => { Console.WriteLine("журнал: начали"); var r = await next(); Console.WriteLine("журнал: закончили"); return r; };
Func<Func<Task<string>>, Task<string>> transaction = async next => { Console.WriteLine("  транзакция: открыли"); var r = await next(); Console.WriteLine("  транзакция: закоммитили"); return r; };

// собираем с конца: последний шаг оборачивает обработчик, первый оборачивает всех
var chain = handler;
foreach (var step in new[] { log, transaction }.Reverse()) { var next = chain; chain = () => step(next); }

Console.WriteLine(await chain());
--- output
журнал: начали
  транзакция: открыли
    обработчик
  транзакция: закоммитили
журнал: закончили
заказ 17
:::

Обрати внимание на строку `var next = chain`. Без неё все шаги запомнят **одну и ту же** переменную, и цепочка вызовет сама себя.

::: task cs
Собери посредника. `Send` находит обработчик по типу запроса и пропускает через шаги **в порядке списка**: первый в списке снаружи. Нет обработчика: `InvalidOperationException`. Шаг может не звать `next`, тогда обработчик не выполняется.
--- start
public delegate Task<object> Next();
public interface IStep { Task<object> Run(object request, Next next); }

public class Mediator(IEnumerable<IStep> steps)
{
    readonly Dictionary<Type, Func<object, Task<object>>> handlers = [];

    public void Register<TRequest>(Func<TRequest, Task<object>> handler) =>
        handlers[typeof(TRequest)] = r => handler((TRequest)r);

    public Task<object> Send(object request)
    {
        return handlers[request.GetType()](request);
    }
}
--- solution
public delegate Task<object> Next();
public interface IStep { Task<object> Run(object request, Next next); }

public class Mediator(IEnumerable<IStep> steps)
{
    readonly Dictionary<Type, Func<object, Task<object>>> handlers = [];

    public void Register<TRequest>(Func<TRequest, Task<object>> handler) =>
        handlers[typeof(TRequest)] = r => handler((TRequest)r);

    public Task<object> Send(object request)
    {
        if (!handlers.TryGetValue(request.GetType(), out var handler))
            throw new InvalidOperationException($"Нет обработчика для {request.GetType().Name}");

        Next chain = () => handler(request);
        foreach (var step in steps.Reverse())
        {
            var next = chain;                       // своя переменная на каждый шаг
            chain = () => step.Run(request, next);
        }
        return chain();
    }
}
--- tests
var trail = new List<string>();
var mediator = new Mediator([new Step("журнал", trail), new Step("проверка", trail), new Step("транзакция", trail)]);
mediator.Register<Buy>(b => { trail.Add("обработчик"); return Task.FromResult<object>($"место {b.Seat}"); });
var send = mediator.Send(new Buy(7));
var done = await Task.WhenAny(send, Task.Delay(2000)) == send;
T.Check("цепочка закончилась", done, "похоже, шаг вызывает сам себя");
if (done) T.Equal("ответ обработчика дошёл", "место 7", (string)await send);
T.Equal("порядок шагов", "журнал > проверка > транзакция > обработчик", string.Join(" > ", trail));
trail.Clear();
var guarded = new Mediator([new Step("журнал", trail), new Stop(), new Step("транзакция", trail)]);
guarded.Register<Buy>(_ => { trail.Add("обработчик"); return Task.FromResult<object>("купил"); });
T.Equal("проверка остановила запрос", "отказ", (string)await guarded.Send(new Buy(0)));
T.Equal("дальше неё ничего не выполнилось", "журнал", string.Join(" > ", trail));
string? error = null; try { await mediator.Send("неизвестно"); } catch (InvalidOperationException e) { error = e.Message; } catch (KeyNotFoundException) { }
T.Check("понятная ошибка, если обработчика нет", error is not null, "KeyNotFoundException ничего не объяснит дежурному");
var busy = new Mediator([new Slow(), new Slow(), new Slow()]);
busy.Register<Buy>(async b => { await Task.Delay(2); return $"место {b.Seat}"; });
string many; try { many = string.Join(", ", await Task.WhenAll(Enumerable.Range(1, 5).Select(i => busy.Send(new Buy(i)))).WaitAsync(TimeSpan.FromSeconds(2))); } catch (Exception e) { many = e.GetType().Name; }
T.Equal("пять запросов сразу не мешают друг другу", "место 1, место 2, место 3, место 4, место 5", many);
T.Equal("и каждый прошёл все три шага", 15, Slow.Runs);
record Buy(int Seat);
class Step(string name, List<string> trail) : IStep { public Task<object> Run(object r, Next next) { trail.Add(name); return next(); } }
class Slow : IStep { public static int Runs; public async Task<object> Run(object r, Next next) { Interlocked.Increment(ref Runs); await Task.Delay(2); return await next(); } }
class Stop : IStep { public Task<object> Run(object r, Next next) => Task.FromResult<object>("отказ"); }
--- bad
public delegate Task<object> Next();
public interface IStep { Task<object> Run(object request, Next next); }
public class Mediator(IEnumerable<IStep> steps)
{
    readonly Dictionary<Type, Func<object, Task<object>>> handlers = [];
    readonly IStep[] list = steps.ToArray();
    int at;   // общий на все запросы
    public void Register<TRequest>(Func<TRequest, Task<object>> handler) => handlers[typeof(TRequest)] = r => handler((TRequest)r);
    public Task<object> Send(object request)
    {
        if (!handlers.TryGetValue(request.GetType(), out var handler)) throw new InvalidOperationException("нет обработчика");
        at = 0;
        Task<object> Go() => at < list.Length ? list[at++].Run(request, Go) : handler(request);
        return Go();
    }
}
--- hint
Начни с `Next chain = () => handler(request);` и оборачивай шагами с конца: `steps.Reverse()`.
--- hint
Внутри цикла заведи `var next = chain;` и передавай в шаг её, а не `chain`.
:::

Вот и весь MediatR: словарь обработчиков и матрёшка из шагов.

# order | Порядок шагов
::: order
? Расставь шаги вокруг обработчика, снаружи внутрь.
1. Трасса и замер времени
2. Журнал ошибок
3. Права: можно ли этому человеку
4. Проверка входных данных
5. Транзакция
> Снаружи то, что должно видеть всё, даже отказы. Транзакция ближе всех к делу: незачем занимать соединение ради запроса, который не пройдёт проверку.
:::

::: bug
? Шаг повтора при взаимной блокировке. Иногда билет продаётся дважды. Какая строка?
```cs
services.AddMediatR(c => {
    c.RegisterServicesFromAssemblyContaining<Program>();
    c.AddOpenBehavior(typeof(LoggingBehavior<,>));
    c.AddOpenBehavior(typeof(TransactionBehavior<,>));
    c.AddOpenBehavior(typeof(RetryBehavior<,>));
});
```
= 5
* Что надо повторять: команду внутри транзакции или всю транзакцию?
> Повтор стоит **внутри** транзакции. После ошибки она уже испорчена, а изменения первой попытки остались в `ChangeTracker`. Повтор должен быть снаружи и каждый раз начинать с чистого контекста.
:::

# notify | Уведомления и ловушка
Кроме «один запрос, один обработчик» у посредника есть `Publish`: событие и сколько угодно слушателей. Заказ оплачен, и кто-то шлёт письмо, кто-то начисляет баллы.

::: predict
? Обработчик заказа вызвал `Publish(OrderPaid)`. Слушатель, который шлёт письма, упал: почта недоступна. Что с заказом?
- Ничего: события независимы, и ошибку слушателя запишут в журнал
+ Исключение прилетит в обработчик заказа, и транзакция откатится
- Письмо уйдёт позже
> `Publish` это обычный вызов методов по очереди, в том же потоке и в той же транзакции. Никакой очереди внутри нет. А если письмо ушло, а откатилось **потом**, человек получит билет, которого нет.
:::

Для того, что может подождать, нужна запись в базу вместе с заказом и отправка потом. Это outbox, он в треке Kafka.

# price | Чего это стоит
::: q
? Что ты теряешь, заменив `orders.BuyAsync(...)` на `mediator.Send(new Buy(...))`?
+ Переход «к определению» ведёт в запись `Buy`, а не в код
+ Компилятор не заметит, что обработчика нет
- Возможность писать тесты
> Плюс новая зависимость. И не бесплатная: новые версии MediatR требуют лицензии, для крупных компаний платной.
:::

Способы получить цепочку без посредника:

| Нужно | Чем |
|---|---|
| Шаги вокруг HTTP-методов | фильтр группы: `app.MapGroup("/api").AddEndpointFilter(…)` |
| Шаги вокруг одного сервиса | декоратор |
| Шаги вокруг всех действий, откуда бы ни звали | свой посредник на тридцать строк или библиотека |

::: explain
? Команда спорит, нужен ли MediatR в новом сервисе с двенадцатью методами. Твоё мнение и почему?
* спросить, какие общие шаги нужны и откуда зовут действия
* если всё приходит по HTTP, хватит фильтров
* посредник окупается, когда одно действие зовут из HTTP, из очереди и по расписанию
* цена: труднее ходить по коду, лицензия, магия регистрации
* разделение на обработчики можно оставить и без посредника: внедрять их прямо
> Обработчик на каждое действие мне нравится, но посредник для этого не нужен: метод может просто попросить `BuyHandler` параметром. Общие шаги для двенадцати HTTP-методов закроет фильтр группы. Посредника я взял бы, если те же действия вызывают ещё из Kafka и по расписанию и всем нужны одни и те же транзакция и журнал. Тогда начал бы со своего на тридцать строк: там нечему ломаться.
:::

# quiz | Квиз
::: quiz
? Зачем шагу функция `next`?
+ Чтобы выполнить дело до, после или вместо всего, что дальше
- Чтобы узнать имя следующего шага
- Для асинхронности
> Не позвал `next`, и запрос дальше не пошёл. Так работают проверка и кэш.

? Где стоять проверке данных относительно транзакции?
+ Снаружи: незачем открывать транзакцию ради плохого запроса
- Внутри: проверка должна видеть те же данные, что и работа
- Всё равно
> Соединение с базой дороже проверки строки.

? `Publish` в MediatR это...
+ Вызов всех слушателей по очереди в том же потоке
- Отправка в очередь, откуда слушатели заберут событие позже
- Запуск в фоне
> Упадёт один, и упадёт вызвавший.

? Повтор и транзакция. Что снаружи?
+ Повтор
- Транзакция
> Повторять надо всю транзакцию с чистого листа.

? Двенадцать HTTP-методов, общий журнал и проверка. Самое простое решение?
+ Фильтр на группу методов
- MediatR
- Базовый класс контроллера
> Инструмент уже есть в ASP.NET Core.
:::

# more | Куда копать дальше
::: sources
статья | рус | Refactoring.Guru: Посредник | https://refactoring.guru/ru/design-patterns/mediator | Исходная идея паттерна. Заметь, как далеко от неё ушёл MediatR.
документация | англ | MediatR: репозиторий и примеры | https://github.com/LuckyPennySoftware/MediatR | Прочитай сам код отправки: после своего задания он покажется знакомым. Там же условия лицензии.
видео | рус | Platinum DEV, «MediatR + CQRS» | https://www.youtube.com/watch?v=zrqCvw0uSyU | Как это выглядит в обычном проекте.
документация | рус | ASP.NET Core: фильтры минимальных API | https://learn.microsoft.com/ru-ru/aspnet/core/fundamentals/minimal-apis/min-api-filters | Та же цепочка без единой зависимости.
:::
