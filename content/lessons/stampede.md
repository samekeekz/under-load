title: Шторм кэша и горячий ключ
about: Ключ истёк, и тысяча запросов разом пошла считать одно и то же. Как сделать, чтобы считал один, а остальные не заметили.
min: 40
# case | Ключ истёк, и база упала
Страница концерта держится на одном ключе `hall:1`, срок жизни пять минут. Всё летает. Каждые пять минут график базы вздрагивает, а в день продаж вздрогнул и лёг.

::: predict
? Страницу открывают 800 раз в секунду. Схема считается в базе 250 мс. Сколько одинаковых запросов уйдёт в базу, когда ключ истечёт?
- 1
- 4, по одному с сервера
+ Около 200
> 800 × 0,25 = 200: столько успеет прийти, пока первый считает. И это лучший случай. Двести тяжёлых запросов мешают друг другу, каждый идёт дольше, промахов становится ещё больше. Это называется [[stampede|шторм кэша]], cache stampede.
:::

::: sim stampede
Сначала уложи базу. Потом переключай защиту и смотри на число запросов.
:::

Главное на графике: ключ давно записан, а очередь стоит ещё секунды. Кто промахнулся, тот уже попросил базу посчитать и ждёт до конца.

# flight | Пусть считает один
Первый промахнувшийся идёт в базу, остальные ждут **его** результат. Приём называется [[single-flight|single-flight]].

::: q
? Экземпляров сервиса четыре. Single-flight работает внутри процесса. Сколько запросов получит база при одном истёкшем ключе?
= 4
> По одному с каждого процесса. Четыре вместо двухсот, и почти всегда этого достаточно. Так работает `HybridCache` из .NET: ничего включать не надо.
:::

А можно сделать, чтобы не ждал вообще никто. У записи два срока. **Мягкий**: пора обновить, но старое ещё показываем. **Жёсткий**: старому больше не верим.

::: task cs
Допиши `GetAsync`.

- Записи нет или прошёл жёсткий срок: ждём `load`, и сколько бы запросов ни пришло разом, `load` зовём **один раз**.
- Прошёл только мягкий срок: сразу отдаём старое, а в фоне запускаем **одно** обновление.
- Обновление упало: продолжаем отдавать старое, следующий запрос попробует снова.
--- start
public class SoftCache<T>(Func<Task<T>> load, TimeSpan soft, TimeSpan hard, TimeProvider time)
{
    record Entry(T Value, DateTimeOffset At);
    Entry? entry;

    public async Task<T> GetAsync()
    {
        var now = time.GetUtcNow();
        if (entry is { } e && now - e.At < soft) return e.Value;
        var value = await load();
        entry = new(value, time.GetUtcNow());
        return value;
    }
}
--- solution
public class SoftCache<T>(Func<Task<T>> load, TimeSpan soft, TimeSpan hard, TimeProvider time)
{
    record Entry(T Value, DateTimeOffset At);
    readonly Lock gate = new();
    Entry? entry;
    Task<T>? flight;      // обновление, которое уже идёт

    public Task<T> GetAsync()
    {
        lock (gate)
        {
            var age = entry is null ? TimeSpan.MaxValue : time.GetUtcNow() - entry.At;
            if (age < soft) return Task.FromResult(entry!.Value);
            flight ??= Task.Run(RefreshAsync);
            return age < hard ? Task.FromResult(entry!.Value) : flight;
        }
    }

    async Task<T> RefreshAsync()
    {
        try
        {
            var value = await load();
            lock (gate) entry = new(value, time.GetUtcNow());
            return value;
        }
        finally { lock (gate) flight = null; }
    }
}
--- tests
int calls = 0; bool broken = false; var clock = new Clock();
var cache = new SoftCache<string>(async () => { int n = Interlocked.Increment(ref calls); await Task.Delay(40); return broken ? throw new TimeoutException() : $"схема {n}"; }, TimeSpan.FromSeconds(60), TimeSpan.FromSeconds(300), clock);
async Task<string> Ask() { try { return await cache.GetAsync(); } catch (TimeoutException) { return "ошибка базы"; } }
async Task Settle(Func<bool> ready) { for (int i = 0; i < 100 && !ready(); i++) await Task.Delay(5); await Task.Delay(60); }
var first = await Task.WhenAll(Enumerable.Range(0, 50).Select(_ => Task.Run(cache.GetAsync)));
T.Equal("пятьдесят первых запросов, база посчитала один раз", 1, calls);
T.Check("все получили её ответ", first.All(x => x == "схема 1"), string.Join(", ", first.Distinct()));
clock.Now += TimeSpan.FromSeconds(30);
T.Equal("ключ свежий", "схема 1", await Ask());
T.Equal("в базу не ходили", 1, calls);
clock.Now += TimeSpan.FromSeconds(60);
var soft = await Task.WhenAll(Enumerable.Range(0, 50).Select(_ => Task.Run(cache.GetAsync)));
T.Check("мягкий срок вышел: никто не ждёт, все видят старое", soft.All(x => x == "схема 1"), string.Join(", ", soft.Distinct()));
await Settle(() => calls >= 2);
T.Equal("в фоне одно обновление", 2, calls);
T.Equal("оно попало в кэш", "схема 2", await Ask());
clock.Now += TimeSpan.FromSeconds(90); broken = true;
T.Equal("база упала, показываем старое", "схема 2", await Ask());
await Settle(() => calls >= 3); broken = false;
T.Equal("следующий запрос пробует снова", "схема 2", await Ask());
await Settle(() => calls >= 4);
T.Equal("и обновляет", "схема 4", await Ask());
clock.Now += TimeSpan.FromSeconds(301);
T.Equal("жёсткий срок вышел: старое не отдаём", "схема 5", await Ask());
clock.Now += TimeSpan.FromSeconds(301); int was = calls;
var hard = await Task.WhenAll(Enumerable.Range(0, 50).Select(_ => Task.Run(Ask)));
T.Equal("жёсткий срок вышел, пришли пятьдесят: база посчитала один раз", 1, calls - was); T.Check("и все получили новое", hard.All(x => x == "схема 6"), string.Join(", ", hard.Distinct()));
clock.Now += TimeSpan.FromSeconds(301); broken = true;
T.Equal("жёсткий срок вышел, а база лежит: честная ошибка, а не старое", "ошибка базы", await Ask());
class Clock : TimeProvider { public DateTimeOffset Now = new(2026, 5, 1, 12, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => Now; public override long TimestampFrequency => TimeSpan.TicksPerSecond; public override long GetTimestamp() => Now.UtcTicks; }
--- bad
public class SoftCache<T>(Func<Task<T>> load, TimeSpan soft, TimeSpan hard, TimeProvider time)
{
    record Entry(T Value, DateTimeOffset At);
    readonly SemaphoreSlim gate = new(1);
    Entry? entry;
    public async Task<T> GetAsync()
    {
        await gate.WaitAsync();   // один считает, но ждут все
        try { if (entry is { } e && time.GetUtcNow() - e.At < soft) return e.Value; var v = await load(); entry = new(v, time.GetUtcNow()); return v; }
        finally { gate.Release(); }
    }
}
--- bad
public class SoftCache<T>(Func<Task<T>> load, TimeSpan soft, TimeSpan hard, TimeProvider time)
{
    record Entry(T Value, DateTimeOffset At);
    readonly Lock gate = new();
    Entry? entry; Task<T>? flight;
    public Task<T> GetAsync()
    {
        lock (gate)
        {
            var age = entry is null ? TimeSpan.MaxValue : time.GetUtcNow() - entry.At;
            if (age < soft) return Task.FromResult(entry!.Value);
            flight ??= Task.Run(async () => { var v = await load(); lock (gate) { entry = new(v, time.GetUtcNow()); flight = null; } return v; });   // упало: flight навсегда
            return age < hard ? Task.FromResult(entry!.Value) : flight;
        }
    }
}
--- hint
Храни в поле саму задачу обновления. Есть задача: новую не запускай.
--- hint
`flight ??= Task.Run(RefreshAsync)` под замком. Вернуть старое или `flight`, решает возраст записи.
--- hint
Задачу надо убрать в `finally`, иначе после первой ошибки кэш больше никогда не обновится.
:::

::: note Замок на всех серверах
Если один расчёт стоит минуту и даже четыре это много, берут замок в Redis: `SET lock:hall:1 app-2 NX PX 5000`. Кто взял, тот считает, остальные отдают старое или коротко ждут. Здесь ошибка замка не страшна: в худшем случае посчитают дважды. Когда страшна, разберём в следующем уроке.
:::

# many | Истекли все сразу
Вечером скрипт прогрел кэш: одним запросом достал 12 000 концертов и записал пачкой, каждому срок десять минут. Всё красиво ровно десять минут.

::: bug
? Какая строка готовит следующий шторм?
```cs
var halls = await db.LoadAllHallsAsync();
var batch = redis.CreateBatch();
foreach (var hall in halls)
    _ = batch.StringSetAsync($"hall:{hall.Id}", ToJson(hall), TimeSpan.FromMinutes(10));
batch.Execute();
```
= 4
* Когда истекут эти ключи?
> Записали за секунду, истекут за секунду. А пересчитывать их будут уже не одним запросом, а двенадцатью тысячами. Добавь разброс: `TimeSpan.FromSeconds(600 + Random.Shared.Next(120))`. Ключи истекут в разное время, и база пересчитает их понемногу.
:::

::: q
? 12 000 ключей, разброс срока две минуты. Сколько пересчётов в секунду получит база в среднем, если все ключи нужны?
= 100
> 12 000 / 120 секунд. Без разброса все двенадцать тысяч попали бы в одну-две секунды.
:::

# hot | Горячий ключ
Концерт года. Один ключ просят 300 000 раз в секунду. Он не истекает, база спокойна, но Redis не справляется.

::: q
? Поможет ли добавить узлов в кластер Redis?
- Да: ключ разделится между узлами, и на каждый придётся меньше
+ Нет: ключ живёт на одном узле, и все запросы идут туда
> Кластер делит **ключи**, а не запросы к одному ключу. Узел отвечает в один поток, и потолок у него свой.
:::

Что помогает, по порядку:

1. **Память процесса** на пару секунд. Двадцать серверов спросят Redis десять раз в секунду вместо трёхсот тысяч.
2. **Чтение с реплик**, если отставание на миг не страшно.
3. **Копии ключа**: `hall:1:a`, `hall:1:b`, `hall:1:c` на разных узлах, клиент берёт случайную. Плата: обновлять надо все.

::: q
? Двадцать серверов держат ключ в своей памяти по две секунды. Сколько запросов в секунду дойдёт до Redis?
= 10
> Каждый сервер спрашивает раз в две секунды: 20 / 2. Если внутри процесса работает single-flight.
:::

Как найти горячий ключ: `redis-cli --hotkeys` (нужна политика вытеснения LFU) или счётчик в самом приложении. `MONITOR` на боевом сервере не включай: он сам съедает половину скорости.

# down | А если Redis упал
Кэш давал 95 % ответов. Он пропал, и к базе пришло в двадцать раз больше запросов, чем она видела когда-либо.

::: order
? Redis не отвечает. В каком порядке должен рассуждать код?
1. Подождать ответа недолго: 50 мс, а не 5 секунд
2. Не ответил: отдать то, что есть в памяти процесса, пусть и старое
3. Нет и там: пойти в базу, но не больше двадцати запросов разом с процесса
4. Очередь к базе полна: честно ответить 503 и упрощённой страницей
> Каждый шаг защищает следующий. Без предела на третьем шаге база ляжет вслед за Redis, и поднимать придётся обоих.
:::

::: explain
? «Мы поставили кэш, теперь база выдержит любую нагрузку». Что ты ответишь?
* база держит только промахи, и к ней привыкают как к слабой
* истёк горячий ключ: сотни одинаковых запросов разом
* массовый прогрев: истекают все сразу, нужен разброс
* Redis упал: вся нагрузка идёт в базу
* защита: один расчёт на ключ, старое пока обновляем, предел запросов к базе
> Кэш прячет нагрузку, а не убирает. База видит пять процентов запросов, её под это и подобрали. Стоит истечь горячему ключу, упасть Redis или разом устареть прогретым данным, и приходят все сто. Поэтому к кэшу сразу прилагаются: один расчёт на ключ, показ старого во время обновления, разброс сроков и жёсткий предел на число запросов к базе. И учения: выключаем Redis в тихий час и смотрим, что будет.
:::

# quiz | Квиз
::: quiz
? 1 200 запросов в секунду, расчёт 150 мс, защиты нет. Сколько запросов уйдёт в базу, пока считает первый?
= 180
> 1 200 × 0,15. Дальше станет хуже: база замедлится.

? Что делает single-flight?
+ Пускает в базу одного, остальные ждут его ответ
- Ставит запросы в очередь и выполняет все по одному
- Хранит ответ вечно
> Если выполнить всех по очереди, база всё равно посчитает двести раз.

? Зачем два срока, мягкий и жёсткий?
+ Во время обновления люди видят чуть старое и не ждут
- Чтобы Redis занимал меньше памяти
- Чтобы ключ не удалился, пока его читает последний человек
> Между сроками работает фоновое обновление.

? Прогрели десять тысяч ключей с одинаковым сроком. Что исправит дело?
+ Случайная добавка к сроку
- Увеличить срок в десять раз
  > Шторм придёт позже, но придёт.
- Замок на каждый ключ
  > Ключи разные, каждый считают один раз. Беда в том, что все сразу.
> Разброс размазывает пересчёт по времени.

? Один ключ просят так часто, что узел Redis упёрся в процессор. Что сработает быстрее всего?
+ Короткий кэш в памяти приложения
- Ещё один узел в кластер: часть запросов уйдёт туда
- Увеличить срок жизни ключа
> Ключ лежит на одном узле. Спасает только то, что до него не доходит.
:::

# more | Куда копать дальше
::: sources
видео | англ | Milan Jovanović, «Cache-Aside Pattern + Stampede Protection» | https://www.youtube.com/watch?v=CVQz0E33ft4 | Тот же путь на C#: от простого кэша до защиты замком.
видео | англ | Nick Chapsas, «The New .NET 9 HybridCache» | https://www.youtube.com/watch?v=D-2icc7XkZc | Как защита от шторма выглядит, когда она уже встроена.
документация | англ | HybridCache в ASP.NET Core | https://learn.microsoft.com/en-us/aspnet/core/performance/caching/hybrid | Раздел про stampede protection и про то, чего библиотека не обещает.
инструмент | англ | FusionCache: Cache Stampede | https://github.com/ZiggyCreatures/FusionCache/blob/main/docs/CacheStampede.md | Мягкий и жёсткий срок готовыми настройками, с картинками.
статья | англ | Optimal Probabilistic Cache Stampede Prevention | https://cseweb.ucsd.edu/~avattani/papers/cache_stampede.pdf | Как обновлять заранее без замков: каждый запрос бросает монетку. Короткая и красивая.
:::
