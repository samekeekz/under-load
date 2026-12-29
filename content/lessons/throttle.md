title: SemaphoreSlim, Channel, Parallel
about: Код без ошибок положил чужой сервис за секунду. Как держать ровно столько запросов, сколько сосед выдержит, и куда девать остальные.
min: 55
# case | Рассылка, которая всех победила
Концерт перенесли. Надо отправить 10 000 писем через почтовый сервис. Код проходит ревью с первого раза:

```cs
await Task.WhenAll(buyers.Select(b => mail.SendAsync(b)));
```

Почтовый сервис обрабатывает 20 писем одновременно, каждое по 50 мс. Остальные стоят у него в очереди. Наш `HttpClient` ждёт ответа не дольше секунды.

::: predict
? Сколько писем из 10 000 уйдёт?
- Все: `WhenAll` дождётся каждого
  > Дождётся ответа или ошибки. А у запроса есть предел в секунду.
- Почти все: сервис просто поработает подольше
+ Около 400
- Ни одного
> За секунду сервис успевает 20 × (1000 / 50) = 400 писем. Остальные 9 600 запросов сдаются по таймауту. Хуже того, сервис о нашем таймауте может не узнать и продолжит слать письма, которые мы уже считаем неотправленными.
:::

Проверь на модели поменьше: 1 000 писем и предел в полсекунды.

::: run cs
var service = new SemaphoreSlim(20);          // почтовый сервис: 20 писем сразу
int sent = 0, failed = 0;

async Task Send(int id)
{
    if (!await service.WaitAsync(500)) { Interlocked.Increment(ref failed); return; }
    try { await Task.Delay(50); Interlocked.Increment(ref sent); }
    finally { service.Release(); }
}

await Task.WhenAll(Enumerable.Range(0, 1000).Select(Send));
Console.WriteLine($"Ушло {sent}, отказов {failed}");
--- match
Ушло (1[4-9]\d|2[0-4]\d), отказов [78]\d\d
:::

`WhenAll` не распределяет работу. Он ждёт задачи, которые **уже запущены**. Все десять тысяч стартовали в ту же миллисекунду.

# gate | Турникет на входе
`SemaphoreSlim` это счётчик пропусков. `WaitAsync` берёт пропуск, а если их нет, ждёт, не занимая поток. `Release` возвращает.

::: trace Три письма, два пропуска
| Свободно пропусков | Письмо 1 | Письмо 2 | Письмо 3 |
```cs
await gate.WaitAsync();
try
{
    await mail.SendAsync(b);
}
finally { gate.Release(); }
```
@ 1 | 2 | берёт пропуск | подошло | подошло
Пропусков два, писем три.
@ 1 | 0 | в работе | в работе | ждёт
Второй пропуск забрало письмо 2. Письму 3 не досталось.
? Сколько потоков сейчас занимает письмо 3?
+ Ни одного
- Один: он спит на `WaitAsync`
- Один, но только пока пропусков нет
> `WaitAsync` возвращает незавершённую задачу. Продолжение метода просто записано в списке ожидающих у семафора.
@ 4 | 0 | ждёт почту | ждёт почту | ждёт пропуск
Письма 1 и 2 ушли в сеть. Потоков они тоже не держат.
@ 6 | 1 | вернуло пропуск | ждёт почту | ждёт пропуск
Письмо 1 закончилось. `finally` сработал бы и при ошибке.
@ 1 | 0 | готово | ждёт почту | берёт пропуск
Пропуск сразу достался письму 3. В работе снова ровно два.
:::

Замени в примере выше последнюю строку так, чтобы не отправлять больше двадцати писем сразу, и отказы исчезнут. А теперь то же самое по-взрослому.

::: task cs
Напиши обёртку `Gate`: она пропускает не больше `limit` действий одновременно. Если действие упало с ошибкой, пропуск всё равно должен вернуться, а ошибка дойти до вызвавшего.
--- start
public class Gate(int limit)
{
    public async Task<T> Run<T>(Func<Task<T>> action)
    {
        return await action();
    }
}
--- solution
public class Gate(int limit)
{
    private readonly SemaphoreSlim passes = new(limit, limit);

    public async Task<T> Run<T>(Func<Task<T>> action)
    {
        await passes.WaitAsync();
        try { return await action(); }
        finally { passes.Release(); }
    }
}
--- tests
var gate = new Gate(4); int now = 0, peak = 0;
async Task<int> Work(int i)
{
    int n = Interlocked.Increment(ref now), was;
    while ((was = Volatile.Read(ref peak)) < n) Interlocked.CompareExchange(ref peak, n, was);
    await Task.Delay(20); Interlocked.Decrement(ref now);
    return i * 2;
}
var clock = Stopwatch.StartNew();
var answers = await Task.WhenAll(Enumerable.Range(0, 40).Select(i => gate.Run(() => Work(i))));
T.Check("Одновременно не больше четырёх", peak <= 4, $"было {peak}");
T.Check("Но и не по одному", peak >= 3 && clock.ElapsedMilliseconds < 700, $"пик {peak}, ушло {clock.ElapsedMilliseconds} мс");
now = peak = 0; var narrow = new Gate(2);
await Task.WhenAll(Enumerable.Range(0, 12).Select(i => narrow.Run(() => Work(i))));
T.Equal("Другой предел тоже соблюдается: два", 2, peak);
T.Check("Ответы на местах", answers.Select((x, i) => x == i * 2).All(x => x));
int errors = 0;
for (int i = 0; i < 6; i++)
{
    var one = gate.Run<int>(() => throw new InvalidOperationException("почта упала"));
    if (await Task.WhenAny(one, Task.Delay(700)) != one) break;
    try { await one; } catch (InvalidOperationException) { errors++; }
}
T.Check("Ошибка доходит до вызвавшего, пропуск возвращается", errors == 6, $"после {errors} ошибок следующее действие не дождалось пропуска");
--- rules
no | \.Wait\(\s*\)|\.Result\b | Пропуск ждём через await
--- bad
public class Gate(int limit)
{
    private readonly SemaphoreSlim passes = new(limit, limit);

    public async Task<T> Run<T>(Func<Task<T>> action)
    {
        await passes.WaitAsync();
        var result = await action();
        passes.Release();
        return result;
    }
}
--- bad
public class Gate(int limit)
{
    private readonly SemaphoreSlim passes = new(4);

    public async Task<T> Run<T>(Func<Task<T>> action)
    {
        await passes.WaitAsync();
        try { return await action(); }
        finally { passes.Release(); }
    }
}
--- hint
Нужно одно поле `SemaphoreSlim` на весь объект: `new(limit, limit)`. Второе число не даст вернуть лишний пропуск.
--- hint
Сначала `await passes.WaitAsync();`, потом `try { return await action(); } finally { passes.Release(); }`.
:::

::: bug
? Семафор на 5 пропусков. Раз в сутки сервис вдруг пропускает шесть, потом семь запросов сразу. Где ошибка?
```cs
public async Task Send(Letter letter, CancellationToken stop)
{
    try
    {
        await gate.WaitAsync(stop);
        await mail.SendAsync(letter, stop);
    }
    finally
    {
        gate.Release();
    }
}
```
= 5
* Что будет, если отмена придёт, пока письмо ещё ждёт пропуск?
> `WaitAsync(stop)` при отмене кидает исключение. Пропуск не взят, а `finally` его «возвращает», и пропусков становится шесть. Брать пропуск надо **до** `try`.
:::

::: note Замок для async
`SemaphoreSlim(1, 1)` заменяет `lock` там, где внутри есть `await`: сам `lock` этого не разрешает. Разница: семафор не знает, кто взял пропуск. Войти дважды из одного метода нельзя, будет вечное ожидание. И вернуть пропуск может кто угодно.
:::

# number | Сколько пропусков нужно
Цифру обычно берут с потолка: 10, 50, 100. А её можно посчитать. Закон Литтла: **сколько запросов в работе = сколько приходит в секунду × сколько секунд длится один**.

::: q
? Почтовый сервис разрешает 200 писем в секунду и отвечает за 150 мс. Сколько пропусков поставить?
= 30
> 200 × 0,15 = 30. Меньше: не доберёшь разрешённую скорость. Больше: сервис начнёт отказывать.
:::

::: q
? Пропусков 30. Почтовый сервис замедлился, теперь отвечает за 600 мс. Сколько писем в секунду уйдёт?
= 50 ±1
> 30 / 0,6 = 50. Семафор сам сбавил скорость, хотя о проблеме соседа ничего не знал. Поэтому предел одновременных запросов полезен, даже когда известен предел в секунду.
:::

::: q
? У тебя 6 копий сервиса, в каждой `SemaphoreSlim(30)`. Сколько писем одновременно увидит почтовый сервис?
= 180
> Семафор живёт в памяти одного процесса. Делить надо заранее: по 5 на копию. Или держать общий счёт в Redis, об этом глава про ограничение частоты.
:::

# parallel | Когда список длинный
С семафором и `WhenAll` есть ещё одна беда. Для миллиона писем сначала создаётся миллион задач, и все они лежат в памяти, пока ждут пропуск. `Parallel.ForEachAsync` берёт следующий элемент, только когда освободилось место.

::: run cs
int now = 0, peak = 0;
var clock = Stopwatch.StartNew();

await Parallel.ForEachAsync(
    Enumerable.Range(0, 60),
    new ParallelOptions { MaxDegreeOfParallelism = 6 },
    async (id, stop) =>
    {
        int n = Interlocked.Increment(ref now);
        lock (clock) peak = Math.Max(peak, n);
        await Task.Delay(50, stop);
        Interlocked.Decrement(ref now);
    });

Console.WriteLine($"В работе было не больше {peak}, ушло {clock.ElapsedMilliseconds} мс");
--- match
В работе было не больше [456], ушло [4-9]\d\d мс
:::

Источник может быть и `IAsyncEnumerable`: читать миллион строк из базы и отправлять, не загружая их все в память.

::: predict
? У `Parallel` есть старый метод без `Async` в имени. Что напечатает эта программа?
```cs
int sent = 0;
Parallel.ForEach(Enumerable.Range(0, 100), async id =>
{
    await Task.Delay(100);
    Interlocked.Increment(ref sent);
});
Console.WriteLine(sent);
```
+ 0
- 100
- Число от 0 до 100, каждый раз разное
> `Parallel.ForEach` ждёт обычные методы. Асинхронная лямбда для него превращается в `async void`: он запустил все сто, никого не дождался и пошёл дальше. Предела нет, а первая же ошибка внутри уронит весь процесс. Для `await` внутри нужен только `ForEachAsync`.
:::

| Что нужно | Чем делать |
|---|---|
| Разобрать готовый список с пределом | `Parallel.ForEachAsync` |
| Ограничить доступ из разных мест программы | `SemaphoreSlim` |
| Посчитать что-то тяжёлое на всех ядрах | `Parallel.For`, `Parallel.ForEach` без `await` |
| Принимать работу сейчас, а делать потом | `Channel` |

# queue | Очередь между двумя скоростями
Покупатель нажал «Купить». Письмо можно отправить и через секунду, но ответить надо сейчас. Значит, письмо кладём в очередь, а отправляют его другие. Для этого в .NET есть `Channel`.

Вопрос, который решает всё: **что делать, когда очередь полна**.

::: sim channel
Сначала посмотри, что станет с очередью без предела. Потом найди настройки, при которых 200 писем в секунду проходят без потерь и никто не ждёт в очереди дольше двух секунд.
:::

Очередь без предела не решает нехватку мощности. Она её **прячет**: сначала растёт задержка, потом кончается память, и процесс падает вместе со всем, что в нём лежало.

::: q
? Письма приходят по 100 в секунду, уходят по 80. Предел 1 000, продюсер ждёт. Что случится через минуту?
+ Очередь полна, и запись в неё теперь ждёт: медленнее стал сам приём заказов
- Лишние письма начнут пропадать: `Channel` выбрасывает то, что не поместилось
  > Это режим `DropWrite`. В режиме `Wait` не пропадает ничего.
- Обработчики ускорятся
> Очередь заполнилась за 50 секунд. Дальше её вместимость не помогает, а продюсер едет со скоростью обработчиков. Это называется [[backpressure|обратное давление]]. Очередь спасает от всплеска, а от постоянной нехватки спасают только новые обработчики.
:::

::: order
? Очередь растёт каждый вечер. Что делать, от первого к последнему?
1. Поставить предел, чтобы процесс не падал от памяти
2. Измерить, сколько приходит и сколько уходит в секунду
3. Понять, это всплеск или постоянная нехватка
4. Ускорить обработчик или добавить их
5. Если сосед быстрее не может, решить, какие задачи можно выбросить
> Предел ставится первым, потому что он защищает процесс, пока ты разбираешься. Выбрасывать данные решают последним, и решает это бизнес, а не код.
:::

# build | Собери очередь писем
::: task cs
`Outbox` принимает письма и отправляет их тремя обработчиками. Нужно: в очереди не больше 50 писем, `Put` ждёт, если места нет, `Work` заканчивается, когда после `Finish` всё отправлено.
--- start
public class Outbox(Func<int, Task> send)
{
    private readonly Channel<int> queue = Channel.CreateUnbounded<int>();

    public async Task Put(int letter) => await queue.Writer.WriteAsync(letter);

    public void Finish() { }

    public async Task Work()
    {
        await foreach (var letter in queue.Reader.ReadAllAsync())
            await send(letter);
    }
}
--- solution
public class Outbox(Func<int, Task> send)
{
    private readonly Channel<int> queue = Channel.CreateBounded<int>(50);

    public async Task Put(int letter) => await queue.Writer.WriteAsync(letter);

    public void Finish() => queue.Writer.Complete();

    public Task Work() => Task.WhenAll(One(), One(), One());

    private async Task One()
    {
        await foreach (var letter in queue.Reader.ReadAllAsync())
            await send(letter);
    }
}
--- tests
int now = 0, peak = 0, put = 0, most = 0; var sent = new ConcurrentBag<int>();
void Max(ref int box, int n) { int was; while ((was = Volatile.Read(ref box)) < n) Interlocked.CompareExchange(ref box, n, was); }
var outbox = new Outbox(async id => { Max(ref peak, Interlocked.Increment(ref now)); await Task.Delay(id == 299 ? 80 : 8); sent.Add(id); Interlocked.Decrement(ref now); });
int atEnd = 0;
var work = outbox.Work().ContinueWith(_ => atEnd = sent.Count, TaskContinuationOptions.ExecuteSynchronously);
var filling = Task.Run(async () => { for (int i = 0; i < 300; i++) { await outbox.Put(i); Interlocked.Increment(ref put); Max(ref most, put - sent.Count); } outbox.Finish(); });
var both = Task.WhenAll(work, filling);
bool ended = await Task.WhenAny(both, Task.Delay(5000)) == both;
T.Check("Work закончился после Finish", ended, "прошло 5 секунд, а он всё ждёт");
T.Check("Work не закончился раньше последнего письма", !ended || atEnd == 300, $"Work закончился, когда ушло {atEnd} из 300");
T.Check("Все 300 писем ушли по одному разу", sent.Count == 300 && sent.Distinct().Count() == 300, $"ушло {sent.Count}, разных {sent.Distinct().Count()}");
T.Equal("Отправляют трое", 3, peak);
T.Check("Очередь не длиннее пятидесяти", most <= 55, $"накопилось {most}");
--- bad
public class Outbox(Func<int, Task> send)
{
    private readonly Channel<int> queue = Channel.CreateBounded<int>(50);

    public async Task Put(int letter) => await queue.Writer.WriteAsync(letter);

    public void Finish() => queue.Writer.Complete();

    public Task Work() => Task.WhenAny(One(), One(), One());

    private async Task One()
    {
        await foreach (var letter in queue.Reader.ReadAllAsync())
            await send(letter);
    }
}
--- hint
Предел задаёт `Channel.CreateBounded<int>(50)`. По умолчанию запись в полный канал ждёт, так что `Put` менять не нужно.
--- hint
`Finish` вызывает `queue.Writer.Complete()`: тогда `ReadAllAsync` дочитает остаток и закончится. Троих запусти через `Task.WhenAll` из трёх одинаковых методов с `await foreach`.
:::

::: note Канал живёт в памяти
Процесс перезапустили, и всё, что лежало в канале, пропало. Для писем о переносе концерта это недопустимо. Канал хорош для того, что не жалко или можно восстановить: метрики, прогрев кэша, уведомления в интерфейсе. Для важного нужна очередь снаружи: таблица в Postgres или Kafka. Обе главы впереди.
:::

::: explain
? Коллега предлагает: «Сделаем канал без предела, памяти на сервере 32 ГБ, всё влезет». Что ответишь?
* если приходит быстрее, чем уходит, очередь растёт без конца, памяти не хватит никакой
* ещё раньше вырастет задержка: письмо уйдёт через час
* при перезапуске пропадёт всё накопленное
* предел сразу показывает проблему там, где её можно решить
* выбор: ждать, отказать или выбросить, это решение надо принять явно
> Предел не ограничение, а сигнал. Без него нехватка мощности видна только в день, когда процесс упал и унёс с собой сотни тысяч писем. С пределом приём замедлится сразу, это будет видно на графике, и решать придётся, пока ничего не потеряно.
:::

# quiz | Квиз
::: quiz
? Что ограничивает `Task.WhenAll`?
+ Ничего: задачи уже запущены, он только ждёт
- Число одновременных задач числом ядер
- Число одновременных задач размером пула
> Запуск происходит при вызове метода, а не в `WhenAll`.

? Где брать пропуск у семафора?
+ До `try`, чтобы `finally` не вернул то, чего не брали
- Внутри `try`, чтобы не потерять пропуск при ошибке
- Без разницы
> При отмене или ошибке в `WaitAsync` пропуск не взят, а `finally` всё равно выполнится.

? Сосед держит 50 запросов в секунду, отвечает за 0,4 секунды. Сколько одновременных запросов поставить?
= 20
> 50 × 0,4 = 20.

? Какой код отправит миллион писем по 20 сразу и не создаст миллион задач заранее?
+ `Parallel.ForEachAsync` с `MaxDegreeOfParallelism = 20`
- `Task.WhenAll` по списку с `SemaphoreSlim` на 20 внутри
  > Предел будет, но миллион задач появится сразу.
- `Parallel.ForEach` с асинхронной лямбдой
  > Он не дождётся ни одного письма.
> `ForEachAsync` берёт следующий элемент, когда освободилось место.

? Канал полон, режим `Wait`. Что делает `WriteAsync`?
+ Ждёт места, не занимая поток
- Кидает исключение
- Молча выбрасывает самое старое
  > Так работает `DropOldest`, его выбирают явно.
> Продюсер сам замедляется до скорости обработчиков.

? Что можно держать только в `Channel`, без внешней очереди?
+ Метрики, которые не страшно потерять при перезапуске
- Письма с билетами: их всегда можно выслать заново
- Письма с билетами
> Канал живёт в памяти процесса и исчезает вместе с ним.
:::

# more | Куда копать дальше
::: sources
статья | англ | Stephen Toub, «An Introduction to System.Threading.Channels» | https://devblogs.microsoft.com/dotnet/an-introduction-to-system-threading-channels/ | Автор каналов сначала пишет свой в десять строк, потом показывает настоящий.
документация | рус | Microsoft: каналы | https://learn.microsoft.com/ru-ru/dotnet/core/extensions/channels | Все режимы полной очереди и готовые шаблоны.
видео | англ | Raw Coding, каналы C# | https://www.youtube.com/watch?v=E0Ld7ZgE4oY | Каналы на живом коде.
видео | англ | Working with Channels in .NET | https://learn.microsoft.com/en-us/shows/on-dotnet/working-with-channels-in-net | Разговор с авторами: зачем каналы, если есть `BlockingCollection`.
документация | англ | Parallel.ForEachAsync | https://learn.microsoft.com/en-us/dotnet/api/system.threading.tasks.parallel.foreachasync | Точные правила: что при ошибке, что при отмене.
:::
