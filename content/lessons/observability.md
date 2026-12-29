title: Наблюдаемость
about: Найти медленное место за пять минут, не подключаясь к серверу и не гадая. Метрики говорят, что плохо, трассы где, журнал почему.
min: 50
# case | «У меня не работает»
Поддержка пишет: «Покупка тормозит, клиенты жалуются». На графике среднее время ответа 90 мс, всё зелёное. Кто прав?

::: run cs
// 1000 запросов: большинство быстрые, пятьдесят попали на медленный путь
var random = new Random(7);
var times = Enumerable.Range(0, 1000).Select(i => i < 950 ? random.Next(20, 60) : random.Next(900, 1300)).Order().ToArray();

Console.WriteLine($"среднее {times.Average():F0} мс");
foreach (var p in new[] { 50, 90, 95, 99 })
    Console.WriteLine($"p{p}: {times[(int)Math.Ceiling(times.Length * p / 100.0) - 1]} мс");
--- match
среднее \d\d мс\np50: \d\d мс\np90: \d\d мс\np95: \d\d мс\np99: 1\d{3} мс
:::

Среднее не описывает никого: ни быстрых, ни медленных. Каждый двадцатый ждёт секунду, и пишут в поддержку именно они. Смотри на **перцентили**: p99 означает «99 % запросов уложились в это время».

::: q
? Страница делает 20 запросов к API. У каждого p99 равен одной секунде. Какая доля открытий страницы встретит хотя бы один такой медленный запрос? В процентах.
= 18 ±1
> 1 − 0,99²⁰ ≈ 0,18. Почти каждый пятый. Чем больше запросов на странице, тем важнее хвост.
:::

# three | Три инструмента
| | Отвечает на | Пример |
|---|---|---|
| Метрики | что плохо и как давно | ошибок стало 4 % в 14:05 |
| Трассы | где именно | 780 мс из 1,2 с в проверке карты |
| Журнал | почему | `Timeout`, карта такого-то банка |

Метрики дешёвые, хранятся годами, но не знают подробностей. Трассы знают путь одного запроса. Журнал знает всё, но в нём тонешь. Идут по порядку: график, трасса, журнал.

::: sim waterfall {"cases":["inner","loop","gap"]}
:::

# trace | Трасса изнутри
Каждый кусок работы это `Activity`: название, начало, конец, родитель. Все куски одного запроса носят общий `TraceId`, он едет между сервисами в заголовке `traceparent`.

::: run cs
var source = new ActivitySource("shop");
ActivitySource.AddActivityListener(new ActivityListener
{
    ShouldListenTo = _ => true,
    Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData,
    ActivityStopped = a => Console.WriteLine($"{a.OperationName}, внутри: {a.Parent?.OperationName ?? "ничего"}, место {a.GetTagItem("seat")}"),
});

using (var order = source.StartActivity("создать заказ"))
{
    order?.SetTag("seat", 7);
    await Task.WhenAll(ReserveAsync(), ChargeAsync());
}

async Task ReserveAsync() { using var a = source.StartActivity("занять место"); a?.SetTag("seat", 7); await Task.Delay(20); }
async Task ChargeAsync() { using var a = source.StartActivity("списать деньги"); await Task.Delay(60); }
--- output
занять место, внутри: создать заказ, место 7
списать деньги, внутри: создать заказ, место 
создать заказ, внутри: ничего, место 7
:::

Родителя никто не передавал. Он едет вместе с `async`, через `AsyncLocal`. OpenTelemetry слушает эти же события: ASP.NET Core, `HttpClient` и Npgsql уже шлют свои, тебе остаётся добавить бизнес-шаги.

::: task cs
Оберни `PayAsync` в трассу: кусок с именем `pay`, тег `order.id`, а при исключении статус `Error` с текстом ошибки. Само исключение должно лететь дальше.
--- start
public class Payments(ActivitySource source, Func<Task> charge)
{
    public async Task PayAsync(int orderId)
    {
        await charge();
    }
}
--- solution
public class Payments(ActivitySource source, Func<Task> charge)
{
    public async Task PayAsync(int orderId)
    {
        using var activity = source.StartActivity("pay");
        activity?.SetTag("order.id", orderId);
        try { await charge(); }
        catch (Exception e)
        {
            activity?.SetStatus(ActivityStatusCode.Error, e.Message);
            throw;
        }
    }
}
--- tests
var seen = new List<Activity>();
using var listener = new ActivityListener { ShouldListenTo = s => s.Name == "test", Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData, ActivityStopped = seen.Add };
var silent = new Payments(new ActivitySource("nobody"), () => Task.CompletedTask);
string? crash = null; try { await silent.PayAsync(1); } catch (Exception e) { crash = e.GetType().Name; }
T.Check("работает, когда трассы никто не слушает", crash is null, crash);
ActivitySource.AddActivityListener(listener);
using var source = new ActivitySource("test");
await new Payments(source, () => Task.Delay(20)).PayAsync(42);
var ok = seen.SingleOrDefault();
T.Equal("имя", "pay", ok?.OperationName);
T.Equal("тег order.id", "42", ok?.GetTagItem("order.id")?.ToString());
T.Check("время списания попало внутрь", ok?.Duration.TotalMilliseconds >= 15, $"{ok?.Duration.TotalMilliseconds:F1} мс");
T.Check("без ошибки статус не Error", ok is not null && ok.Status != ActivityStatusCode.Error);
seen.Clear(); bool thrown = false;
try { await new Payments(source, () => throw new TimeoutException("банк молчит")).PayAsync(43); } catch (TimeoutException) { thrown = true; }
T.Check("исключение летит дальше", thrown);
T.Equal("статус ошибки", ActivityStatusCode.Error, seen.SingleOrDefault()?.Status);
T.Equal("текст ошибки", "банк молчит", seen.SingleOrDefault()?.StatusDescription);
seen.Clear(); string? trace = null;
try { await new Payments(source, BankIsDown).PayAsync(44); } catch (InvalidOperationException e) { trace = e.StackTrace; }
T.Equal("другое исключение тоже отмечено", "Error нет денег 44", $"{seen.SingleOrDefault()?.Status} {seen.SingleOrDefault()?.StatusDescription} {seen.SingleOrDefault()?.GetTagItem("order.id")}");
T.Check("место ошибки не потеряно", trace?.Contains("BankIsDown") == true, "в стеке нет метода, который упал: throw e начинает стек заново");
static Task BankIsDown() => throw new InvalidOperationException("нет денег");
--- bad
public class Payments(ActivitySource source, Func<Task> charge)
{
    public async Task PayAsync(int orderId)
    {
        using var activity = source.StartActivity("pay");
        activity?.SetTag("order.id", orderId);
        try { await charge(); }
        catch (Exception e) { activity?.SetStatus(ActivityStatusCode.Error, e.Message); throw e; }
    }
}
--- bad
public class Payments(ActivitySource source, Func<Task> charge)
{
    public async Task PayAsync(int orderId)
    {
        using var activity = source.StartActivity("pay");
        activity?.SetTag("order.id", orderId);
        try { await charge(); }
        catch (TimeoutException e) { activity?.SetStatus(ActivityStatusCode.Error, e.Message); throw; }
    }
}
--- hint
`using var activity = source.StartActivity("pay");` вернёт `null`, если слушателей нет. Поэтому везде `activity?.`
--- hint
В `catch`: `activity?.SetStatus(ActivityStatusCode.Error, e.Message); throw;`
:::

# logs | Журнал, по которому можно искать
::: q
? Какая запись лучше?
- `log.LogInformation($"Заказ {order.Id} оплачен за {ms} мс")`
  > Получится строка. Найти все заказы дольше секунды по ней нельзя, только текстом.
+ `log.LogInformation("Заказ {OrderId} оплачен за {Ms} мс", order.Id, ms)`
> Шаблон остаётся одним и тем же, а значения ложатся в отдельные поля. Можно спросить «`Ms > 1000`» и «сколько раз сработал этот шаблон». И строка не собирается, если уровень выключен.
:::

::: bug
? После этой записи придётся срочно чистить журнал. Какая строка?
```cs
log.LogInformation("Вход {UserId}", user.Id);
log.LogInformation("Запрос на оплату {@Request}", request);
log.LogWarning("Банк ответил {Status} за {Ms} мс", status, ms);
```
= 2
* Что лежит внутри запроса на оплату?
> `{@Request}` раскладывает объект целиком: номер карты, CVC, телефон. Журнал читают десятки людей и хранят месяцами. Пиши номера и суммы, а не объекты.
:::

Уровни просты. `Error`: кто-то должен посмотреть. `Warning`: странно, но справились. `Information`: важное для бизнеса событие. Если `Error` пишется сто раз в час и никто не приходит, это не `Error`.

# metrics | Метрики и ловушка меток
Для сервиса хватает трёх графиков (RED): сколько запросов, сколько ошибок, сколько длится. Для железа другие три (USE): насколько занято, есть ли очередь, есть ли ошибки.

::: q
? К метрике «длительность запроса» добавили метку `user_id`. Пользователей миллион. Что будет?
+ Миллион отдельных рядов, и хранилище метрик ляжет
- Поиск станет удобнее: сразу видно, у кого именно медленно
- Ничего особенного
> Каждое сочетание меток это отдельный ряд. Метка годится, если значений десятки: метод, код ответа, город. Кто именно страдает, ищи в трассах и журнале.
:::

::: note Перцентили нельзя усреднять
p99 первого сервера 100 мс, второго 900 мс. Общий p99 **не** 500. Чтобы его посчитать, нужны сами гистограммы: их складывают, и уже из суммы берут перцентиль. Поэтому сервис отдаёт корзины, а не готовый p99.
:::

# alert | За что будить ночью
::: q
? Обещали доступность 99,9 % в месяц (30 дней). Сколько минут можно лежать?
= 43 ±1
> 43 200 минут × 0,001. Это бюджет ошибок. Потратил половину за день, выкладки откладываются, чинится надёжность. Не потратил, можно рисковать.
:::

::: q
? На что ставить ночной звонок?
- Процессор выше 80 %
  > Может быть нормой: сервер работает, люди довольны.
+ Больше 2 % покупок кончаются ошибкой уже пять минут
- Любая запись `Error` в журнале
+ p99 покупки выше двух секунд уже десять минут
> Буди за то, что чувствует человек. Процессор и память смотри потом, когда ищешь причину.
:::

::: explain
? Новый сервис уходит в прод через неделю. Что в нём должно быть, чтобы в три часа ночи ты нашёл проблему за пять минут?
* запросы, ошибки, длительность по каждому адресу, перцентилями
* трассы через все сервисы, с общим TraceId
* TraceId в журнале и в теле ошибки
* журнал со структурой, без личных данных
* метрики очередей: длина и возраст самого старого
* звонок по симптомам, со ссылкой на график и инструкцию
> Сначала RED по каждому адресу: видно, что и когда сломалось. Из всплеска на графике открываю пример трассы и вижу, кто съел время. По `TraceId` нахожу строки журнала: они со структурой, поэтому ищу по полям. Тот же номер отдаю клиенту в ошибке, чтобы поддержка принесла его, а не «у меня не работает». И будит меня доля упавших покупок, а не загрузка процессора.
:::

# quiz | Квиз
::: quiz
? Среднее 50 мс, p99 три секунды. Что это значит?
+ Каждый сотый ждёт три секунды или дольше
- Сервис быстрый
- Метрика сломана: p99 не бывает в шестьдесят раз больше среднего
> Среднее тянут вниз быстрые запросы.

? В трассе полоса `payments` длиной 1 000 мс, внутри неё `bank` на 950 мс. Кого чинить?
+ `bank`: своего времени у `payments` пятьдесят миллисекунд
- `payments`: она длиннее, значит, и выиграть можно больше
> Длинная полоса часто просто ждёт того, кто внутри.

? Как связать журнал и трассу?
+ Общим `TraceId` в каждой записи
- По времени
- По имени сервера
> ASP.NET Core добавляет его сам, если включены области журнала.

? Какая метка убьёт хранилище метрик?
+ `order_id`
- `status_code`
- `region`
> Число рядов это произведение числа значений всех меток.

? Что такое бюджет ошибок?
+ Сколько сбоев можно допустить, не нарушив обещание
- Деньги на исправления
- Предел записей уровня `Error` в журнале за сутки
> Он превращает спор «выкладывать или чинить» в арифметику.
:::

# more | Куда копать дальше
::: sources
документация | рус | .NET: наблюдаемость с OpenTelemetry | https://learn.microsoft.com/ru-ru/dotnet/core/diagnostics/observability-with-otel | Как подключить всё сразу и увидеть в Aspire Dashboard.
книга | англ | Google SRE: Monitoring Distributed Systems | https://sre.google/sre-book/monitoring-distributed-systems/ | Бесплатная глава. Четыре золотых сигнала и почему будить надо редко.
видео | рус | Александр Гольдебаев на DotNetRu, «OpenTelemetry для самых маленьких» | https://www.youtube.com/watch?v=X3faF3xw3m8 | Час, от нуля до работающих трасс на .NET.
статья | англ | Google SRE Workbook: Alerting on SLOs | https://sre.google/workbook/alerting-on-slos/ | Как считать скорость сгорания бюджета. Для тех, кто настраивает звонки.
:::
