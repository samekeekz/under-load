title: Таймаут, повтор, предохранитель
about: Повторы придуманы, чтобы спасать. Неосторожные повторы добивают того, кто уже почти поднялся.
min: 60
# case | Починили, а он не встаёт
Сервис мест притормозил на пять секунд: база собирала мусор. База давно здорова, а сервис лежит. Десять минут. Полчаса. Ожил, только когда выключили всех, кто его зовёт.

::: sim retry-storm
Сервер берёт 1 000 запросов в секунду, приходит 800. Запас есть. Настрой клиентов так, чтобы пять секунд беды превратились в вечность, а потом найди защиту.
:::

Это не выдумка симулятора. Я написал программу на .NET с Polly, где всё ровно так же, и записал её. Три повтора с растущей паузой: сервис не поднялся до конца записи, хотя сервер был здоров с пятнадцатой секунды.

::: predict
? Почему растущая пауза не помогла?
- Пауза слишком короткая: с минутной сервис успел бы подняться
+ Она сдвигает повторы во времени, но не уменьшает их число
- Polly считает паузу неправильно
> Каждая неудача рождает до трёх повторов: вместо 800 приходит 3 200 запросов в секунду. Сервер берёт 1 000. Очередь растёт, запросы стареют, каждый новый тоже не успевает. Порочный круг кормит сам себя.
:::

Такое состояние называют [[metastable|метастабильным]]: причины уже нет, а беда держится.

# timeout | Сначала таймаут
Без срока ожидания остальное не работает. У `HttpClient` он есть, но сто секунд: за это время на тебе повиснет всё.

::: q
? Обычный ответ соседа 40 мс, один из ста 300 мс, один из тысячи 900 мс. Какой таймаут разумен?
+ Около секунды
- 100 мс
  > Каждый сотый здоровый запрос ты бы оборвал сам.
- 30 секунд
  > Когда сосед ляжет, у тебя накопится тридцать секунд висящих запросов.
> Чуть больше самого медленного здорового ответа. Среднее время для этого не годится.
:::

Таймаут бывает на **попытку** и на **всё дело**. Человек не станет ждать три попытки по десять секунд.

::: q
? Попытка до 1 с, повторов 3, паузы 0,5, 1 и 2 с. Сколько секунд самое большее ждёт человек?
= 7,5
> Четыре попытки и три паузы: 4 + 3,5. Поэтому сверху ставят общий срок.
:::

::: q
? Клиент ушёл по таймауту. Что делает сервер?
+ Продолжает работу, если не смотрит на `CancellationToken`
- Сам прекращает: соединение закрыто, отвечать некому
> Отсюда и беда в симуляторе: сервер трудится для тех, кого уже нет. Передавай `ct` в каждый запрос к базе. Запрос, отменённый в очереди, ничего не стоит.
:::

# retry | Повтор: кому можно
Повторять можно не всё.

| Что случилось | Повторять? |
|---|---|
| Обрыв связи, 503, таймаут | да, если действие безопасно повторить |
| 429 | да, через `Retry-After` |
| 400, 404, 422 | нет: ответ будет тем же |
| `POST` без ключа идемпотентности | **нет**: можно сделать дважды |

В .NET готовый набор ставится одной строкой. По умолчанию он делает три повтора с растущей и случайной паузой от двух секунд, десять секунд на попытку, тридцать на всё.

```cs
builder.Services.AddHttpClient<BankClient>(c => c.BaseAddress = new("https://bank"))
    .AddStandardResilienceHandler();
```

::: predict
? Банк отвечает 503. Мы делаем один `POST /pay` через этот клиент. Сколько раз запрос дойдёт до банка?
- Один: `POST` повторять опасно, библиотека знает
+ Четыре
- Три
> Я проверил на версии 10.0.0: четыре. Обработчик повторяет и `POST`. Если банк успевал списать деньги до ответа 503, их списали четыре раза. Запрети это строкой `options.Retry.DisableForUnsafeHttpMethods()` или передавай ключ идемпотентности.
:::

::: bug
? Цепочка: сайт → заказы → места → база. В каждом звене три повтора. База легла. Где ошибка в рассуждении «три повтора это немного»?
```text
сайт     повторяет заказы   до 4 раз
заказы   повторяют места    до 4 раз
места    повторяют базу     до 4 раз
в базу   приходит           12 запросов вместо одного
```
= 4
* Сложить или умножить?
> 4 × 4 × 4 = 64. Повторы на разных этажах перемножаются. Правило: повторяет **один** слой, обычно самый верхний, который знает, можно ли. Остальные сразу отдают ошибку.
:::

[[retry-budget|Бюджет повторов]] держит это в узде: повторять можно не больше десятой части запросов. Пока всё спокойно, ты его не замечаешь. Когда падают все, повторы сами заканчиваются.

# breaker | Предохранитель
Сосед лежит. Зачем слать ему запросы и ждать таймаут каждый раз? [[breaker|Предохранитель]] считает неудачи и, когда их слишком много, размыкается: ошибка сразу, без похода в сеть. Через паузу он пропускает одну пробу.

::: trace Три состояния
| Предохранитель | Клиент получает | Сосед |
```cs
new CircuitBreakerStrategyOptions
{
    FailureRatio = 0.5,                             // половина неудач
    MinimumThroughput = 20,                         // и запросов было не меньше двадцати
    SamplingDuration = TimeSpan.FromSeconds(10),    // за последние десять секунд
    BreakDuration = TimeSpan.FromSeconds(5),        // тогда молчим пять секунд
}
```
@ - | замкнут | обычные ответы | работает
Ток идёт. Предохранитель только считает.
@ 3,4,5 | замкнут, неудач 60 % | таймауты | тонет
Порог пройден.
? Зачем нужна строка 4?
+ Чтобы один неудачный запрос ночью не отключил соседа
- Чтобы первые запросы после запуска не считались
> Один из одного это сто процентов неудач. Судить по одному запросу нельзя.
@ 6 | разомкнут | `BrokenCircuitException` сразу | отдыхает
Никто не ждёт, и сосед не получает новых запросов. Очередь у него рассасывается.
@ 6 | полуоткрыт | один запрос прошёл, остальным отказ | отвечает на пробу
Проба удалась: замкнулись. Не удалась: ещё пять секунд тишины.
:::

В моей записи с предохранителем сервис вернулся через три секунды после починки. Без него не вернулся вообще.

::: task cs
Напиши предохранитель. Часы приходят снаружи, `TimeProvider`, чтобы не ждать в тестах.

- Замкнут: выполняем. Подряд `limit` неудач, размыкаемся. Любая удача обнуляет счёт.
- Разомкнут: сразу `BrokenException`, действие не вызываем. Держим `pause`.
- Пауза прошла: пропускаем **одну** пробу. Пока она идёт, остальным отказ.
- Проба удалась: замкнуты, счёт ноль. Не удалась: снова пауза, с начала.
- Отмена (`OperationCanceledException`) это не вина соседа: в счёт не идёт, а пробу освобождает.
- Запрос ушёл ещё до размыкания, а удачный ответ пришёл посреди паузы: это не проба, предохранитель остаётся разомкнут.
- Вызывать могут из многих потоков.
--- start
public class BrokenException() : Exception("предохранитель разомкнут");

public class Breaker(int limit, TimeSpan pause, TimeProvider clock)
{
    int failures;

    public async Task<T> RunAsync<T>(Func<Task<T>> action)
    {
        if (failures >= limit) throw new BrokenException();
        try { return await action(); }
        catch { failures++; throw; }
    }
}
--- solution
public class BrokenException() : Exception("предохранитель разомкнут");

public class Breaker(int limit, TimeSpan pause, TimeProvider clock)
{
    readonly Lock gate = new();
    int failures;
    DateTimeOffset? openUntil;   // есть значение: разомкнут
    bool probing;                // проба сейчас в пути

    public async Task<T> RunAsync<T>(Func<Task<T>> action)
    {
        bool probe = Enter();
        try
        {
            var result = await action();
            lock (gate) if (probe || openUntil is null) { failures = 0; openUntil = null; }
            return result;
        }
        catch (OperationCanceledException) { throw; }
        catch
        {
            lock (gate) if (probe || (openUntil is null && ++failures >= limit)) openUntil = clock.GetUtcNow() + pause;
            throw;
        }
        finally { if (probe) lock (gate) probing = false; }
    }

    bool Enter()
    {
        lock (gate)
        {
            if (openUntil is null) return false;
            if (probing || clock.GetUtcNow() < openUntil) throw new BrokenException();
            return probing = true;
        }
    }
}
--- tests
var clock = new Hands(); int calls = 0; Breaker New() { calls = 0; return new(3, TimeSpan.FromSeconds(5), clock); }
async Task<string> Go(Breaker b, Func<Task<int>> f) { try { return (await b.RunAsync(() => { Interlocked.Increment(ref calls); return f(); })).ToString(); } catch (Exception e) { return e.GetType().Name; } }
Task<int> Fine() => Task.FromResult(1); Task<int> Bad() => Task.FromException<int>(new TimeoutException()); Task<int> Gone() => Task.FromException<int>(new OperationCanceledException());
var b = New(); for (int i = 0; i < 2; i++) await Go(b, Bad); await Go(b, Fine); for (int i = 0; i < 2; i++) await Go(b, Bad);
T.Equal("удача между неудачами обнуляет счёт", "1", await Go(b, Fine));
b = New(); for (int i = 0; i < 3; i++) await Go(b, Bad); calls = 0;
T.Equal("после трёх подряд размыкается", "BrokenException", await Go(b, Fine)); T.Equal("соседа не трогает", 0, calls);
clock.Move(4.9); T.Equal("пауза ещё идёт", "BrokenException", await Go(b, Fine));
clock.Move(0.2); T.Equal("проба удалась", "1", await Go(b, Fine)); T.Equal("дальше как обычно", "1", await Go(b, Fine));
b = New(); for (int i = 0; i < 3; i++) await Go(b, Bad); clock.Move(5.1);
T.Equal("проба не удалась", "TimeoutException", await Go(b, Bad)); T.Equal("снова разомкнут, хватило одной неудачи", "BrokenException", await Go(b, Fine));
clock.Move(4.9); T.Equal("пауза началась заново", "BrokenException", await Go(b, Fine)); clock.Move(0.2);
var slow = new TaskCompletionSource<int>(); calls = 0; var first = Go(b, () => slow.Task); var rest = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => Task.Run(() => Go(b, Fine))));
T.Equal("пока проба в пути, остальным отказ", 20, rest.Count(x => x == "BrokenException")); T.Equal("к соседу ушёл один запрос", 1, calls); slow.SetResult(7); T.Equal("проба вернулась", "7", await first.WaitAsync(TimeSpan.FromSeconds(1)));
b = New(); var old = new TaskCompletionSource<int>(); var late = Go(b, () => old.Task); for (int i = 0; i < 3; i++) await Go(b, Bad); old.SetResult(9); T.Equal("старый запрос всё же вернул ответ", "9", await late.WaitAsync(TimeSpan.FromSeconds(1))); T.Equal("но паузу он не отменил", "BrokenException", await Go(b, Fine));
b = New(); for (int i = 0; i < 5; i++) await Go(b, Gone); T.Equal("отмена не считается неудачей", "1", await Go(b, Fine));
for (int i = 0; i < 3; i++) await Go(b, Bad); clock.Move(5.1); await Go(b, Gone); T.Equal("отменённая проба не запирает навсегда", "1", await Go(b, Fine));
b = New(); await Task.WhenAll(Enumerable.Range(0, 200).Select(_ => Task.Run(() => Go(b, Bad)))); T.Equal("двести неудач из разных потоков", "BrokenException", await Go(b, Fine));
class Hands : TimeProvider { DateTimeOffset now = new(2026, 12, 29, 12, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => now; public void Move(double seconds) => now += TimeSpan.FromSeconds(seconds); }
--- bad
public class BrokenException() : Exception("предохранитель разомкнут");
public class Breaker(int limit, TimeSpan pause, TimeProvider clock)
{
    int failures; DateTimeOffset until;
    public async Task<T> RunAsync<T>(Func<Task<T>> action)
    {
        if (failures >= limit && clock.GetUtcNow() < until) throw new BrokenException();
        try { var r = await action(); failures = 0; return r; }
        catch (OperationCanceledException) { throw; }
        catch { if (Interlocked.Increment(ref failures) >= limit) until = clock.GetUtcNow() + pause; throw; }
    }
}
--- bad
public class BrokenException() : Exception("предохранитель разомкнут");
public class Breaker(int limit, TimeSpan pause, TimeProvider clock)
{
    int failures; DateTimeOffset? until; int probing;
    public async Task<T> RunAsync<T>(Func<Task<T>> action)
    {
        bool probe = false;
        if (until is { } u) { if (clock.GetUtcNow() < u || Interlocked.Exchange(ref probing, 1) == 1) throw new BrokenException(); probe = true; }
        try { var r = await action(); failures = 0; until = null; return r; }
        catch (OperationCanceledException) { throw; }
        catch { if (probe || ++failures >= limit) until = clock.GetUtcNow() + pause; throw; }
        finally { if (probe) probing = 0; }
    }
}
--- hint
Состояний три, но хватит двух полей: до какого времени разомкнут и идёт ли проба.
--- hint
Решение «пускать или нет» принимай под замком до вызова, а сам вызов делай без замка.
--- hint
`finally` должен освободить пробу при любом исходе, в том числе при отмене.
:::

# server | Сервер тоже защищается
Клиентов ты не всегда можешь поправить. Сервер может отказать **сразу**, пока ещё есть силы.

::: q
? В симуляторе короткая очередь вернула сервис мгновенно. Почему отказ лучше ожидания?
+ В очереди не лежат запросы, которых никто уже не ждёт
- Клиенты пугаются и уходят
- Клиенты пугаются ошибок, уходят, и нагрузка падает сама собой
> Двести мест это пятая доля секунды работы. Всё, что приняли, успеваем сделать вовремя. Остальные получают `503` за миллисекунду и могут решить, что делать.
:::

```cs
builder.Services.AddRateLimiter(o => o.AddConcurrencyLimiter("seats", x =>
{
    x.PermitLimit = 50;       // столько запросов база тянет одновременно
    x.QueueLimit = 200;       // ещё столько подождут, остальным отказ
}));
```

[[bulkhead|Переборка]] (bulkhead) это та же мысль внутри клиента: на каждого соседа своё число одновременных вызовов. Зависла почта, заняла свои двадцать мест, а банку места остались.

А что отдать, когда сосед лежит? Иногда есть **запасной ответ**: вчерашние рекомендации, цена из кэша, «остаток уточняется». Для денег и мест запасного ответа нет, честная ошибка лучше выдумки.

::: explain
? Тебя просят «добавить повторы, а то иногда падает». Что спросишь и что сделаешь?
* можно ли действие повторить: метод или ключ идемпотентности
* какие ошибки случайные, а какие нет
* кто ещё в цепочке уже повторяет
* таймаут на попытку и на всё
* пауза растёт и случайна, число повторов ограничено бюджетом
* предохранитель на случай, когда сосед лёг всерьёз
> Сначала узнаю, что именно падает: обрыв связи лечится повтором, а 400 нет. Потом, безопасно ли повторить: чтение да, оплату только с ключом идемпотентности. Смотрю, не повторяет ли уже кто-то выше или ниже, иначе повторы перемножатся. Ставлю таймаут на попытку и общий, один-два повтора с растущей случайной паузой и бюджетом в десять процентов. И предохранитель, чтобы не добивать соседа, когда он лежит.
:::

# quiz | Квиз
::: quiz
? Что ограничивает вред от повторов при полном падении соседа?
+ Бюджет повторов
+ Предохранитель
- Растущая пауза
  > Она только сдвигает их.
- Больше повторов
> Нужно меньше запросов, а не те же запросы чуть позже.

? Три сервиса друг за другом, в каждом по два повтора. За ними база, и она лежит. Сколько запросов она получит на одно нажатие?
= 27
> Три попытки в каждом сервисе: 3 × 3 × 3.

? Для чего случайная добавка к паузе?
+ Чтобы тысяча клиентов не повторила в одну и ту же миллисекунду
- Чтобы атакующий не угадал, когда придёт следующий запрос
- Для точности
> Без неё все, кто упал вместе, вместе и вернутся.

? Предохранитель разомкнут. Что получает клиент?
+ Ошибку сразу, без похода в сеть
- Таймаут
- Последний удачный ответ из памяти предохранителя
> Старый ответ может отдать твой код, если он есть. Сам предохранитель лишь отказывает.

? Что стандартный обработчик .NET делает с `POST` при 503?
+ Повторяет, как и любой другой запрос
- Не повторяет никогда
- Спрашивает разрешение
> Это надо выключать самому.
:::

# more | Куда копать дальше
::: sources
статья | англ | Amazon, «Timeouts, retries, and backoff with jitter» | https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/ | Лучший текст на тему, от людей, которые на этом обожглись.
книга | англ | Google SRE, «Addressing Cascading Failures» | https://sre.google/sre-book/addressing-cascading-failures/ | Глава о том, как одна упавшая служба роняет остальные.
статья | англ | Marc Brooker, «Metastable Failures» | https://brooker.co.za/blog/2021/05/24/metastable.html | Почему система не встаёт после того, как причина ушла.
документация | англ | Polly | https://www.pollydocs.org/ | Все стратегии и их настройки.
документация | рус | Microsoft, «Устойчивые приложения HTTP» | https://learn.microsoft.com/ru-ru/dotnet/core/resilience/http-resilience | Стандартный обработчик и что в нём внутри.
видео | англ | USENIX SREcon, «We're Still Down: A Metastable Failure Tale» | https://www.youtube.com/watch?v=5ksTcC3uSUE | Живая история: сервис не поднимался, пока не выключили клиентов.
:::
