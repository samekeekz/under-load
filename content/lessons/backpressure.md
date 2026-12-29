title: Обратное давление и деградация
about: Сервер, который берётся за всё, в час пик не делает ничего. Учимся отказывать вовремя и нужным.
min: 55
# case | Занят на сто процентов, полезен на ноль
Старт продаж. Магазин успевает 1 000 запросов в секунду, а приходит 1 200. «Перебор всего 20 %, поставим в очередь, людей не обидим». Через полминуты процессор занят целиком, ошибок в журнале нет, а билетов не купил никто.

::: q
? Лишние 200 в секунду встают в очередь. Человек ждёт секунду и уходит. Начиная с какой секунды опоздает **каждый**, кто пришёл?
= 5 ±0.5
* Сколько запросов должно стоять впереди, чтобы ждать пришлось секунду?
> Секунда ожидания это тысяча запросов впереди. По двести в секунду набегает за пять секунд. Секунду сервер ещё доделывает тех, кто успел, а дальше честно работает для тех, кто уже ушёл.
:::

Это место, где интуиция подводит: сервер не стал медленнее. Он по-прежнему делает тысячу дел в секунду. Просто все они уже никому не нужны.

# sim | Кому отказать
::: sim shed
Подними нагрузку вдвое выше сил и перебери четыре способа. Найди тот, при котором не потеряна ни одна покупка.
:::

::: q
? Нагрузка вдвое больше сил, очередь короткая, без приоритета. Почему покупок всё равно теряется половина?
+ Отказывают каждому второму, и покупке, и тому, кто листает афишу
- Покупка дольше обрабатывается, поэтому чаще не успевает за свою секунду
- Короткая очередь пропускает только чтение, запись в неё не помещается
> Сервер снова полезен целиком, но тратит силы на всё подряд. Когда хватает не всем, важно решить, **кому**.
:::

Отказать лишним сразу называют [[load-shedding|сбросом нагрузки]]. Отказ стоит микросекунды, работа миллисекунды. Поэтому сервер, который отказывает половине, живёт. А тот, кто не отказывает никому, лежит.

# early | Отказывать рано
Отказ полезен, только если он дешёвый. Вот обработчик, где предел поставили «поближе к делу»:

::: bug
? Под перегрузкой сервер отказал двум третям запросов и всё равно лёг. Какая строка стоит не на своём месте?
```cs
app.MapPost("/buy", async (Cart cart, Db db, Limit limit, HttpContext http) =>
{
    var user = await db.UserByTokenAsync(http.Request.Headers.Authorization!);
    var prices = await db.PricesAsync(cart.Items);
    if (!limit.TryEnter()) return Results.StatusCode(503);
    try { return await PayAsync(user, prices, cart); }
    finally { limit.Exit(); }
});
```
= 5
* Сколько работы сделано к моменту отказа?
> Каждый отказ стоит два похода в базу. Базу-то и нужно было беречь. Предел ставят первым, до разбора тела и до базы. Если пускать надо по важности, важность берут из того, что уже под рукой: путь, заголовок, подписанный токен.
:::

В ASP.NET Core предел одновременных запросов уже есть, писать его не нужно:

```cs
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status503ServiceUnavailable;
    o.OnRejected = (rejected, _) => { rejected.HttpContext.Response.Headers.RetryAfter = "2"; return ValueTask.CompletedTask; };
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(http =>
        http.Request.Path.StartsWithSegments("/buy")
            ? RateLimitPartition.GetConcurrencyLimiter("покупка", _ => new() { PermitLimit = 60, QueueLimit = 60 })
            : RateLimitPartition.GetConcurrencyLimiter("остальное", _ => new() { PermitLimit = 40, QueueLimit = 0 }));
});
app.UseRateLimiter();   // раньше входа, раньше всего тяжёлого
```

Две переборки: афиша не займёт места, оставленные покупкам. `503` стоит по умолчанию и говорит «мне сейчас плохо, приходи позже», здесь он и нужен. `429` ставят для пределов на человека: «ты шлёшь слишком много».

::: q
? Очередь у покупок 60, а у остального 0. Почему не поставить обеим по тысяче, «чтобы реже отказывать»?
+ Длинная очередь только прячет перегрузку: люди в ней дождутся своего таймаута, а не ответа
- Очередь в памяти, и тысяча запросов может её переполнить
- `QueueLimit` больше сотни ASP.NET Core не принимает
> Очередь сглаживает всплеск на доли секунды. Против постоянного перебора она бессильна: она лишь откладывает отказ до мига, когда он уже бесполезен.
:::

# adaptive | Предел, который находит себя сам
Откуда взялось число 60? Из нагрузочного теста в прошлом месяце. С тех пор базу обновили, запрос переписали, сосед стал отвечать вдвое дольше. Число врёт.

Можно не угадывать. Предел ведёт себя как TCP: пока ответы быстрые, понемногу растёт, как только стали медленными, резко падает. Это называется AIMD: прибавляем по чуть-чуть, убавляем долей.

::: task cs
Допиши `AdaptiveLimit`. `target` это время, медленнее которого ответ считается плохим.

- `TryEnter` пускает, пока внутри меньше `Limit` (дробную часть отбрось). Не пускает: `false`, без ожидания.
- `Exit` после **хорошего** ответа (`ok` и не дольше `target`): предел растёт на `1 / предел`. Весь предел удачных ответов прибавит примерно единицу.
- Но расти можно, только если место и правда нужно: в миг выхода внутри, считая выходящего, не меньше половины предела. Иначе за тихую ночь предел уползёт в небо.
- После **плохого** ответа предел умножается на 0,9. Сто медленных ответов из одной пробки это одна новость: снижай не чаще раза в `target`.
- Границы `min` и `max` не переходи.
- Вызывают из многих потоков.
--- start
public class AdaptiveLimit(double start, double min, double max, TimeSpan target, TimeProvider clock)
{
    double limit = start;
    int inside;

    public int Limit => (int)limit;

    public bool TryEnter()
    {
        inside++;
        return inside <= limit;
    }

    public void Exit(TimeSpan took, bool ok)
    {
        inside--;
    }
}
--- solution
public class AdaptiveLimit(double start, double min, double max, TimeSpan target, TimeProvider clock)
{
    readonly Lock gate = new();
    double limit = start;
    int inside;
    DateTimeOffset cutAt = DateTimeOffset.MinValue;   // когда снижали в последний раз

    public int Limit { get { lock (gate) return (int)limit; } }

    public bool TryEnter()
    {
        lock (gate)
        {
            if (inside >= (int)limit) return false;
            inside++;
            return true;
        }
    }

    public void Exit(TimeSpan took, bool ok)
    {
        lock (gate)
        {
            bool needed = inside >= limit / 2;
            inside--;
            if (ok && took <= target)
            {
                if (needed) limit = Math.Min(max, limit + 1 / limit);
                return;
            }
            var now = clock.GetUtcNow();
            if (now - cutAt < target) return;          // про эту пробку уже знаем
            cutAt = now;
            limit = Math.Max(min, limit * 0.9);
        }
    }
}
--- tests
var clock = new Hands(); AdaptiveLimit New(double start = 10, double min = 2, double max = 100) => new(start, min, max, TimeSpan.FromMilliseconds(100), clock);
TimeSpan fast = TimeSpan.FromMilliseconds(20), slow = TimeSpan.FromMilliseconds(300);
int Fill(AdaptiveLimit l) { int n = 0; while (n < 1000 && l.TryEnter()) n++; return n; }
void Drain(AdaptiveLimit l, int n, TimeSpan took, bool ok = true) { for (int i = 0; i < n; i++) l.Exit(took, ok); }
var a = New(); T.Equal("пускает ровно десять", 10, Fill(a)); T.Equal("одиннадцатого нет", false, a.TryEnter()); a.Exit(slow, true); a.Exit(slow, true); T.Equal("отказ не занял места: после двух выходов внутри восемь, предел девять", 1, Fill(a));
a = New(); for (int i = 0; i < 4; i++) Drain(a, Fill(a), fast); T.Check("под нагрузкой и с быстрыми ответами растёт", a.Limit is 11 or 12, $"было 10, стало {a.Limit}, ждали 11 или 12");
a = New(); for (int i = 0; i < 1000; i++) { a.TryEnter(); a.Exit(fast, true); } T.Equal("ночью, по одному запросу, не растёт", 10, a.Limit);
a = New(); Fill(a); Drain(a, 10, slow); T.Equal("десять медленных из одной пробки: снизили один раз", 9, a.Limit); clock.Move(150); Drain(a, Fill(a), slow); T.Equal("пробка не прошла: ещё раз", 8, a.Limit);
clock.Move(150); a = New(); a.TryEnter(); a.Exit(fast, false); T.Equal("быстрая ошибка это тоже плохо", 9, a.Limit);
a = New(3); for (int i = 0; i < 50; i++) { clock.Move(150); a.TryEnter(); a.Exit(slow, true); } T.Equal("ниже минимума не падает", 2, a.Limit); a = New(98, 2, 100); for (int i = 0; i < 20; i++) Drain(a, Fill(a), fast); T.Equal("выше максимума не растёт", 100, a.Limit);
int Live(AdaptiveLimit l, int can, int steps) { for (int i = 0; i < steps; i++) { clock.Move(10); int n = Fill(l); Drain(l, n, n <= can ? fast : slow); } return l.Limit; }
a = New(); int found = Live(a, 40, 3000); T.Check("сервер тянет 40 разом: предел нашёл это сам", found is >= 32 and <= 44, $"остановился на {found}"); found = Live(a, 8, 3000); T.Check("сервер ослаб до 8: предел опустился следом", found is >= 6 and <= 11, $"остановился на {found}");
a = New(3, 3, 3); int peak = 0, now = 0; await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(() => { for (int i = 0; i < 20_000; i++) if (a.TryEnter()) { int n = Interlocked.Increment(ref now); for (int s = peak; n > s; s = peak) Interlocked.CompareExchange(ref peak, n, s); Thread.SpinWait(20); Interlocked.Decrement(ref now); a.Exit(fast, false); } }))); T.Check("предел три, и в восемь потоков внутри не больше трёх", peak <= 3, $"было {peak} сразу"); T.Equal("после толкотни в восемь потоков место свободно целиком", a.Limit, Fill(a));
class Hands : TimeProvider { DateTimeOffset now = new(2026, 12, 29, 12, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => now; public void Move(double ms) => now += TimeSpan.FromMilliseconds(ms); }
--- bad
public class AdaptiveLimit(double start, double min, double max, TimeSpan target, TimeProvider clock)
{
    readonly Lock gate = new(); double limit = start; int inside;
    public int Limit { get { lock (gate) return (int)limit; } }
    public bool TryEnter() { lock (gate) { if (inside >= (int)limit) return false; inside++; return true; } }
    public void Exit(TimeSpan took, bool ok) { lock (gate) { bool needed = inside >= limit / 2; inside--; if (ok && took <= target) { if (needed) limit = Math.Min(max, limit + 1 / limit); } else limit = Math.Max(min, limit * 0.9); } }
}
--- bad
public class AdaptiveLimit(double start, double min, double max, TimeSpan target, TimeProvider clock)
{
    readonly Lock gate = new(); double limit = start; int inside; DateTimeOffset cutAt = DateTimeOffset.MinValue;
    public int Limit { get { lock (gate) return (int)limit; } }
    public bool TryEnter() { lock (gate) { if (inside >= (int)limit) return false; inside++; return true; } }
    public void Exit(TimeSpan took, bool ok) { lock (gate) { inside--; if (ok && took <= target) { limit = Math.Min(max, limit + 1 / limit); return; } var now = clock.GetUtcNow(); if (now - cutAt < target) return; cutAt = now; limit = Math.Max(min, limit * 0.9); } }
}
--- bad
public class AdaptiveLimit(double start, double min, double max, TimeSpan target, TimeProvider clock)
{
    readonly Lock gate = new(); double limit = start; int inside; DateTimeOffset cutAt = DateTimeOffset.MinValue;
    public int Limit { get { lock (gate) return (int)limit; } }
    public bool TryEnter() { if (Volatile.Read(ref inside) >= Limit) return false; Interlocked.Increment(ref inside); return true; }
    public void Exit(TimeSpan took, bool ok) { lock (gate) { bool needed = inside >= limit / 2; Interlocked.Decrement(ref inside); if (ok && took <= target) { if (needed) limit = Math.Min(max, limit + 1 / limit); return; } var now = clock.GetUtcNow(); if (now - cutAt < target) return; cutAt = now; limit = Math.Max(min, limit * 0.9); } }
}
--- hint
Три поля под одним замком: предел дробным числом, сколько внутри и когда снижали в последний раз.
--- hint
«Место нужно» проверяй до того, как уменьшил `inside`: выходящий тоже занимал место.
:::

Готовый такой предел для JVM сделал Netflix, а у Envoy есть `adaptive_concurrency`. В .NET встроенного нет, но теперь есть твой.

# chain | Давление идёт назад
Сброс это ответ на краю, где стоит человек. А внутри системы лучше, когда медленный сам останавливает быстрого. Это и есть [[backpressure|обратное давление]].

::: trace База стала писать вдвое медленнее
| Очередь в канале | Кто ждёт |
```cs
var queue = Channel.CreateBounded<Order>(100);

async Task ReadAsync()          // читает Kafka
{
    while (true)
        await queue.Writer.WriteAsync(consumer.Consume(ct).Message.Value, ct);
}
async Task SaveAsync()          // пишет в базу
{
    await foreach (var order in queue.Reader.ReadAllAsync(ct))
        await db.SaveAsync(order, ct);
}
```
@ 11 | 3 из 100 | никто
Обычный день: база быстрее, чем приходят события.
@ 11 | растёт | `SaveAsync` ждёт базу
Диск занят чужим отчётом. Канал наполняется.
@ 6 | 100 из 100 | `ReadAsync` ждёт места
Канал полон. `WriteAsync` не возвращается, и читатель перестал звать `Consume`.
? Где теперь копятся события?
+ В Kafka, на диске, где им и место
- В памяти процесса, в буфере канала
- Нигде, лишние пропали
> Kafka не толкает события, их забирают. Замедлился ты, и она просто ждёт. Растёт отставание, его видно на графике, и никто не упал от нехватки памяти.
@ 11 | убывает | никто
Отчёт закончился. Накопленное разобрали.
:::

Kafka ждёт, но с двумя условиями. Не звал `Consume` дольше пяти минут, и тебя исключат из группы: на долгую остановку ставят `Pause` и продолжают звать `Consume`, сообщений он не принесёт. А смещение отмечай после записи в базу: `EnableAutoOffsetStore = false`, потом `StoreOffset`. Иначе при падении пропадут заказы, которые лежали в канале. Почему так, есть в главах [Группы и ребаланс](#/lesson/consumer) и [Доставка](#/lesson/delivery).

Правило короткое: **у каждой очереди есть предел, и у каждого предела есть ответ на вопрос «что, если полна?»** Ответов три: подождать, отказать, выбросить старое.

::: q
? Клиент нажал «купить», а канал полон. Какой из трёх ответов верен здесь?
+ Отказать: человек на другом конце не станет ждать, а покупку нельзя выбросить молча
- Подождать: рано или поздно место освободится, и покупка пройдёт
- Выбросить старое: свежая покупка важнее той, что уже лежит в очереди
> Давление доходит до человека, а он не умеет замедляться: он нажмёт ещё раз. Поэтому на краю системы ожидание превращают в быстрый и честный отказ.
:::

# degrade | Меньше, но работает
Между «всё как обычно» и «503» есть ещё много ступеней. [[degradation|Упрощённый режим]] отвечает хуже, но отвечает:

| Обычно | Под нагрузкой |
|---|---|
| Остаток мест точный | «Осталось мало», из кэша минутной давности |
| Рекомендации для тебя | Общий список лучших, одинаковый для всех |
| Поиск по описанию | Только по названию |
| Письмо с билетом сразу | Письмо через час, билет уже в кабинете |

::: order
? Нагрузка растёт. Что отключать раньше, что позже?
1. Рекомендации и счётчики просмотров
2. Поиск по описаниям, остаётся по названиям
3. Точный остаток мест, показываем из кэша
4. Новые входы на сайт, ставим в комнату ожидания
> Сначала то, чего человек не заметит. Потом то, что неудобно. Последним то, что закрывает дверь новым, зато даёт докупить тем, кто уже внутри. Саму оплату не отключают.
:::

::: q
? Упрощённый режим написали два года назад и с тех пор не включали. Чем это опасно?
+ Он сработает впервые в худший день, и окажется, что он давно сломан
- Код занимает место и замедляет обычный путь
- Ничем: раз не понадобился, значит, запас есть
> Путь, по которому не ходят, зарастает. Включай его раз в месяц нарочно: на проценте людей или на учениях. Ещё лучше, когда запасной путь работает всегда, просто малой долей.
:::

::: note Самое дорогое в аварии это повторы
Перегрузка прошла, а сервис не встаёт: отказанные клиенты повторяют, и нагрузка держит себя сама. Поэтому сброс работает только вместе с бюджетом повторов и растущей паузой у клиентов. Ты видел это в главе об устойчивости: шторм из повторов живёт дольше своей причины.
:::

::: explain
? Объясни на собеседовании: «Пришло втрое больше людей, чем сервис выдерживает. Что ты сделаешь?»
* бесконечная очередь губит всех: ответы опаздывают
* отказ ранний и дешёвый, до базы
* приоритет: покупки раньше чтения
* предел одновременных запросов, лучше подстраивающийся сам
* упрощённый режим: что отключаем первым
* клиенты не должны добивать повторами
> Сначала не дам очереди расти: предел одновременных запросов и короткая очередь, лишним сразу `503` с `Retry-After`, до базы и до разбора тела. Внутри предела у покупок свои места, афиша их не займёт. Предел подстраивается по времени ответа, потому что посчитанный в прошлом месяце уже врёт. Параллельно упрощаю ответы: рекомендации общие, остаток из кэша. Тогда втрое больше людей обслужены хуже, но обслужены. И проверяю клиентов: пауза между повторами растёт, а бюджет повторов ограничен, иначе отказы сами станут нагрузкой. Новые серверы поднимаю тоже, но они приедут через минуты, а пережить надо первые.
:::

# quiz | Квиз
::: quiz
? Приходит чуть больше, чем сервер успевает, очередь без предела. Чем кончится?
- Немного вырастет время ответа и на этом остановится
+ Опоздают все ответы, хотя сервер занят целиком
- Лишние запросы получат ошибку, остальные пройдут
> Очередь растёт, пока растёт ожидание, а ожидание не ограничено ничем.

? Где место проверке «пускать или отказать»?
- Рядом с самой дорогой операцией, чтобы беречь именно её
+ Раньше разбора тела и похода в базу
- В базе, отдельной таблицей счётчиков
> Отказ должен быть намного дешевле работы.

? Предел 40, а сервер стал слабее и тянет 15. Что сделает подстраивающийся предел?
- Останется на 40, пока его не поменяют в настройках
- Сразу упадёт до нуля и закроет сервис
+ Будет снижаться по 10 %, пока ответы не станут быстрыми
> Плохие ответы толкают его вниз, хорошие понемногу вверх. Он качается около настоящего предела.

? База замедлилась, канал между чтением Kafka и записью полон. Что происходит с событиями?
+ Ждут в Kafka: читатель остановился сам
- Копятся в памяти, пока процесс не упадёт
- Теряются, начиная с самых старых
> `BoundedChannelFullMode.Wait` стоит по умолчанию. Это и есть обратное давление.

? Сервер отвечает `503` половине запросов. Это авария?
- Да: половина людей ничего не получила
+ Не обязательно: другая половина получает ответ вовремя
- Нет: `503` люди не видят, браузер повторит сам
> Без отказов не получил бы никто. Но сигнал поднять мощность это точно.

? Что отключают последним?
- Рекомендации
- Поиск
+ Оплату
> Ради неё всё остальное и отключали.
:::

# more | Куда копать дальше
::: sources
статья | рус | Сброс нагрузки во избежание перегрузок, Amazon | https://aws.amazon.com/ru/builders-library/using-load-shedding-to-avoid-overload/ | Почему полезная работа падает раньше, чем сервер. Рассказ инженера Amazon, на русском.
книга | англ | Handling Overload, глава SRE Book | https://sre.google/sre-book/handling-overload/ | Четыре уровня важности запроса у Google и отказ на стороне клиента.
статья | англ | Fail at Scale, Бен Маурер, Facebook | https://queue.acm.org/detail.cfm?id=2839461 | Очередь, которая под нагрузкой сама начинает брать последних.
видео | англ | Stop Rate Limiting! Capacity Management Done Right | https://www.youtube.com/watch?v=m64SWl9bfvk | 42 минуты о том, почему считать надо одновременные запросы, а не запросы в секунду.
видео | англ | Metastable Failures in the Wild, OSDI | https://www.youtube.com/watch?v=8iMlUcmyHAc | Перегрузка ушла, а сервис лежит. Разбор настоящих аварий за 15 минут.
инструмент | англ | Netflix concurrency-limits | https://github.com/Netflix/concurrency-limits | Предел, который подстраивается сам. Сравни алгоритмы со своим.
документация | рус | Ограничение скорости в ASP.NET Core | https://learn.microsoft.com/ru-ru/aspnet/core/performance/rate-limit | `AddConcurrencyLimiter`, очереди, разбиение на части.
:::
