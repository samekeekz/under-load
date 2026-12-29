title: Отмена и корректная остановка
about: Покупатель закрыл вкладку, банк не отвечает, а дежурный выкатывает новую версию. Что отменять, что доделать и как не потерять заказ на полпути.
min: 50
# case | Деньги списаны, билета нет
После каждой выкатки в поддержку приходит два-три письма: «Деньги сняли, билет не пришёл». Обработчик выглядит образцово, токен отмены передан везде:

```cs
app.MapPost("/buy", async (Order order, CancellationToken stop) =>
{
    await bank.ChargeAsync(order, stop);
    await db.SaveTicketAsync(order, stop);
    await mail.SendAsync(order, stop);
});
```

::: predict
? Покупатель нажал «Купить» и сразу закрыл вкладку. Банк уже списал деньги. Что сделает этот код?
- Доделает всё до конца: сервер не знает, что вкладку закрыли
  > Знает: соединение разорвано, и ASP.NET Core отменяет `stop`.
+ Списание пройдёт, билет не сохранится
- Банк вернёт деньги сам
> Токен отменён, и `SaveTicketAsync` кинет `OperationCanceledException`, ничего не записав. Банк о нашей отмене не узнает. То же случится, если соединение оборвёт выкатка.
:::

Отмена полезна: незачем считать отчёт для того, кто ушёл. Но в этом коде есть строка, после которой отменять уже нельзя. Найдём её чуть позже.

# token | Отмена это просьба
Токен никого не останавливает. Он только сообщает: «больше не нужно». Остановится тот, кто слушает.

::: run cs
using var stop = new CancellationTokenSource(200);   // отмена через 200 мс

async Task Listens(CancellationToken token)
{
    try { await Task.Delay(600, token); Console.WriteLine("Первый: доработал"); }
    catch (OperationCanceledException) { Console.WriteLine("Первый: понял, заканчиваю"); }
}
async Task Ignores(CancellationToken token)
{
    await Task.Delay(600);                            // токен не передали
    Console.WriteLine($"Второй: доработал. Отмена была? {token.IsCancellationRequested}");
}

await Task.WhenAll(Listens(stop.Token), Ignores(stop.Token));
--- output
Первый: понял, заканчиваю
Второй: доработал. Отмена была? True
:::

Три правила, которых хватает почти всегда:

- **Передавай токен дальше.** Базе, `HttpClient`, `Task.Delay`. Если его забыли в одном месте, цепочка там и оборвётся.
- **Долгий счёт проверяй сам.** В цикле без `await` вызови `token.ThrowIfCancellationRequested()` раз в несколько тысяч шагов.
- **Не глотай отмену.** `catch (Exception)` поймает и её, запишет в журнал «ошибка» и продолжит работу, от которой просили отказаться.

::: bug
? Ночью в журнале тысячи «Ошибка отчёта», хотя отчёты в порядке. Какая строка виновата?
```cs
try
{
    var rows = await db.LoadAsync(filter, stop);
    return Build(rows, stop);
}
catch (Exception e)
{
    log.LogError(e, "Ошибка отчёта");
    throw;
}
```
= 6
* Что кидает `LoadAsync`, когда покупатель закрыл вкладку?
> Обычный уход покупателя записывается как ошибка. Помогает фильтр: `when (e is not OperationCanceledException || !stop.IsCancellationRequested)`. Вторая половина важна: таймаут `HttpClient` тоже приходит как `OperationCanceledException`, но покупатель при этом никуда не уходил, и такую ошибку надо видеть.
:::

# timeout | Перестать ждать и остановить не одно и то же
::: predict
? Списание в банке идёт 300 мс. Мы ждём 100 мс и сдаёмся. Что напечатает программа?
```cs
async Task Charge() { await Task.Delay(300); Console.WriteLine("Банк: списано"); }

var charge = Charge();
try { await charge.WaitAsync(TimeSpan.FromMilliseconds(100)); }
catch (TimeoutException) { Console.WriteLine("Мы: не вышло"); }
await Task.Delay(500);
```
- Только «Мы: не вышло»
+ «Мы: не вышло», потом «Банк: списано»
- Только «Банк: списано»
> `WaitAsync` перестаёт **ждать** задачу, но не останавливает её. Банк спокойно доделал своё.
:::

::: run cs
async Task Charge() { await Task.Delay(300); Console.WriteLine("Банк: списано"); }

var charge = Charge();
try { await charge.WaitAsync(TimeSpan.FromMilliseconds(100)); }
catch (TimeoutException) { Console.WriteLine("Мы: не вышло"); }
await Task.Delay(500);
--- output
Мы: не вышло
Банк: списано
:::

По сети всё ещё хуже: даже честно отменённый запрос мог успеть дойти. После таймаута у списания не два исхода, а три: прошло, не прошло и **неизвестно**. Поэтому повторять его можно только с ключом идемпотентности, о нём глава про HTTP API.

Свой предел времени вместе с отменой от покупателя собирают так:

```cs
using var limit = CancellationTokenSource.CreateLinkedTokenSource(stop);
limit.CancelAfter(TimeSpan.FromSeconds(2));
var price = await prices.GetAsync(id, limit.Token);
```

::: q
? Сработал `limit.Token`. Как понять, кто отменил: покупатель ушёл или вышли две секунды?
+ Посмотреть `stop.IsCancellationRequested`: если `false`, это наш таймаут
- По типу исключения: уход человека и таймаут бросают разные классы, у таймаута свой
  > В обоих случаях придёт `OperationCanceledException`.
- Никак
> Разница важна: уход покупателя это норма, а таймаут это сигнал, что соседу плохо, и его надо посчитать в метриках.
:::

# point | Точка невозврата
Раздели обработчик на две части. **До** первого необратимого действия отменять можно и нужно. **После** него доделывай до конца, что бы ни случилось с покупателем.

::: order
? Расставь шаги покупки. Где проходит граница, увидишь сам.
1. Проверить, что место свободно, и посчитать цену (`stop`)
2. Списать деньги (`CancellationToken.None` и свой предел времени)
3. Записать билет в базу (`CancellationToken.None`)
4. Поставить письмо в очередь (`CancellationToken.None`)
5. Ответить покупателю, если он ещё здесь
> Граница между первым и вторым шагом. Само списание тоже нельзя отменять по уходу покупателя: в момент отмены банк мог его уже провести.
:::

`CancellationToken.None` защищает от отмены, но не от выключенного питания. Процесс может умереть ровно между списанием и записью. Эту дыру закрывает не токен, а запись намерения в базу **до** списания. Полный ответ будет в главе про outbox.

# stop | Что происходит при выкатке
Kubernetes решил убрать старый под. Он посылает процессу сигнал `SIGTERM` и ждёт, по умолчанию 30 секунд. Кто не успел, того убивают без предупреждения.

Вот как это выглядит изнутри. Я запустил настоящий ASP.NET Core 10 и послал сигнал, пока шёл запрос на 2,5 секунды:

::: trace Остановка по шагам
| Время | Веб-сервер | Начатый запрос | Фоновая служба |
@ - | 0 мс | принимает | идёт | работает
Обычная жизнь: один запрос в работе, фоновая служба разбирает очередь.
@ - | 390 мс | **SIGTERM**, новые соединения отклоняет | идёт | работает
Срабатывает `ApplicationStopping`. Новый запрос в этот момент получил отказ в соединении.
? Что будет с запросом, который уже идёт?
- Его сразу отменят через токен
+ Ему дадут закончить
- Соединение оборвётся
> Сервер ждёт начатые запросы. Токен запроса отменяется, только когда кончится терпение: `HostOptions.ShutdownTimeout`, по умолчанию 30 секунд.
@ - | 2 500 мс | ждёт | закончен, ответ ушёл | работает
Покупатель получил билет и ничего не заметил.
@ - | 2 510 мс | остановлен | закончен | получила отмену
Только теперь очередь фоновой службы: службы останавливаются по одной, в порядке, обратном запуску. Веб-сервер запускался последним.
@ - | 2 810 мс | остановлен | закончен | закончила
Процесс выходит сам, задолго до предела.
:::

Тридцать секунд **общие**. Когда я оставил терпения одну секунду, долгий запрос съел её целиком. Фоновая служба получила отмену, и в ту же миллисекунду процесс закончился: ждать её было уже некогда.

::: q
? Предел у Kubernetes 30 секунд, перед остановкой пауза 5 секунд. Какой `ShutdownTimeout` поставить, чтобы приложение успело закончить само?
= 24 ±1
> Пауза входит в те же 30 секунд. Остаётся 25, и секунду-две лучше оставить на выход. Если оставить 30, приложение будет уверено, что время есть, а его убьют на полуслове.
:::

# sim | Выкатка без потерь
Зачем вообще пауза? Kubernetes начинает останавливать под и **одновременно** вычёркивает его адрес из списка живых. Балансировщики узнают об этом не сразу и ещё несколько секунд шлют запросы туда, где уже никто не слушает.

::: sim rollout
Подбери настройки, при которых не пострадал ни один покупатель. Лишнюю паузу не ставь: каждая секунда умножается на число подов.
:::

В Kubernetes пауза делается шагом `preStop`, предел задаёт `terminationGracePeriodSeconds`:

```yaml
terminationGracePeriodSeconds: 30
containers:
  - name: tickets
    lifecycle:
      preStop:
        exec: { command: ["sleep", "5"] }
```

Сигнал приложению придёт только после этой паузы. Команда `sleep` должна быть в образе, а в урезанных образах .NET её нет. Тогда бери встроенный шаг: `preStop: { sleep: { seconds: 5 } }`.

# fix | Служба, которая не теряет заказы
::: task cs
Фоновая служба списывает деньги и сохраняет билеты. При остановке бывает, что списано, а не сохранено. Исправь: начатый заказ доделать, новых не брать, закончить без исключения.
--- start
public class Seller(Func<int, CancellationToken, Task> charge, Func<int, CancellationToken, Task> save)
{
    public async Task Run(ChannelReader<int> orders, CancellationToken stop)
    {
        await foreach (var id in orders.ReadAllAsync(stop))
        {
            await charge(id, stop);
            await save(id, stop);
        }
    }
}
--- solution
public class Seller(Func<int, CancellationToken, Task> charge, Func<int, CancellationToken, Task> save)
{
    public async Task Run(ChannelReader<int> orders, CancellationToken stop)
    {
        try
        {
            while (!stop.IsCancellationRequested)
            {
                var id = await orders.ReadAsync(stop);
                await charge(id, CancellationToken.None);
                await save(id, CancellationToken.None);
            }
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        catch (ChannelClosedException) { }
    }
}
--- tests
async Task<(int Charged, int Saved, string End, long Ms)> Play(int count, int stopAfter, bool close)
{
    var charged = new ConcurrentBag<int>(); var saved = new ConcurrentBag<int>();
    var seller = new Seller(async (id, t) => { charged.Add(id); await Task.Delay(25, t); }, async (id, t) => { t.ThrowIfCancellationRequested(); await Task.Delay(25, t); saved.Add(id); });
    var orders = Channel.CreateUnbounded<int>(); for (int i = 0; i < count; i++) orders.Writer.TryWrite(i);
    if (close) orders.Writer.Complete();
    using var stop = new CancellationTokenSource();
    var run = seller.Run(orders.Reader, stop.Token);
    await Task.WhenAny(run, Task.Delay(stopAfter)); stop.Cancel();
    var clock = Stopwatch.StartNew(); await Task.WhenAny(run, Task.Delay(1500));
    var end = !run.IsCompleted ? "не закончилась" : run.IsFaulted ? run.Exception!.InnerException!.GetType().Name : run.IsCanceled ? "OperationCanceledException" : "ок";
    return (charged.Count, saved.Count, end, clock.ElapsedMilliseconds);
}
var normal = await Play(5, 3000, close: true);
T.Check("Без остановки обработаны все пять", normal is { Charged: 5, Saved: 5 }, $"списано {normal.Charged}, сохранено {normal.Saved}");
var mid = await Play(60, 110, close: false);
T.Check("Сколько списано, столько и сохранено", mid.Charged == mid.Saved && mid.Saved > 0, $"списано {mid.Charged}, сохранено {mid.Saved}");
T.Check("После остановки новых заказов не берёт", mid.Charged < 12, $"списано {mid.Charged} из 60");
T.Check("Закончила сама и без исключения", mid.End == "ок" && mid.Ms < 500, $"{mid.End}, через {mid.Ms} мс");
var idle = await Play(0, 60, close: false);
T.Check("Пустая очередь остановке не мешает", idle.End == "ок" && idle.Ms < 500, $"{idle.End}, через {idle.Ms} мс");
--- bad
public class Seller(Func<int, CancellationToken, Task> charge, Func<int, CancellationToken, Task> save)
{
    public async Task Run(ChannelReader<int> orders, CancellationToken stop)
    {
        try
        {
            await foreach (var id in orders.ReadAllAsync(stop))
            {
                await charge(id, CancellationToken.None);
                await save(id, CancellationToken.None);
            }
        }
        catch (OperationCanceledException) { }
    }
}
--- hint
После списания отменять нельзя, и само списание тоже: `CancellationToken.None` в оба вызова. А `stop` нужен там, где служба ждёт следующий заказ.
--- hint
`ReadAllAsync(stop)` проверяет отмену, только когда очередь пуста. Если заказы уже лежат в канале, он отдаст их все. Проверяй `stop.IsCancellationRequested` перед каждым заказом.
--- hint
Ожидание пустой очереди при остановке кинет `OperationCanceledException`. Поймай его снаружи цикла: это нормальный конец, а не ошибка.
:::

Честно говоря, заказы из очереди мы всё-таки бросили: взятый доделан, а остальные пропадут вместе с памятью процесса. Поэтому настоящая очередь живёт снаружи, в базе или Kafka, и следующий запуск продолжит с того же места.

::: explain
? Коллега говорит: «Просто поставим предел на остановку пять минут, и ничего теряться не будет». Что ответишь?
* предел спасает только тех, кто умеет закончить: код с отменой после списания всё равно потеряет заказ
* запросы на уже закрытый под теряются независимо от предела, нужна пауза
* выкатка растянется: каждый под может ждать до пяти минут
* сервер может упасть и без выкатки, значит, нужно переживать обрыв в любой точке
* лучше делить долгую работу на короткие шаги, которые можно продолжить
> Долгий предел лечит только один случай: честный долгий запрос. Остальное решает порядок в коде. Не брать новую работу после сигнала, не отменять начатое после точки невозврата, хранить намерение в базе, чтобы после падения продолжить с того же места. Тогда хватает и тридцати секунд.
:::

# quiz | Квиз
::: quiz
? Что делает `source.Cancel()`?
+ Сообщает всем, кто слушает токен; остановятся они сами
- Останавливает поток, который выполняет задачу
- Кидает исключение в том месте, где сейчас выполнение
> Отмена в .NET добровольная. Кто не слушает, тот доработает.

? Покупатель ушёл сразу после списания. С каким токеном сохранять билет?
+ `CancellationToken.None`
- Токен запроса
- Токен запроса с пределом в 30 секунд
  > Он всё равно отменится вместе с запросом.
> После необратимого действия работу надо довести до конца.

? `task.WaitAsync(1 секунда)` кинул `TimeoutException`. Что с самой задачей?
+ Продолжает выполняться
- Остановлена
- Отменена через токен
> Мы перестали ждать, вот и всё.

? Зачем пауза перед остановкой веб-сервера?
+ Балансировщики узнают об остановке не сразу и ещё шлют запросы
- Чтобы успел сработать сборщик мусора
- Чтобы закрылись соединения с базой и закончились начатые в ней транзакции
> Адрес начинают вычёркивать одновременно с остановкой пода, а не заранее.

? Предел Kubernetes 30 секунд, `ShutdownTimeout` тоже 30, пауза `preStop` 10. Чем это плохо?
+ Приложение рассчитывает на 30 секунд, а получит 20, и его убьют посреди работы
- Ничем
- Пауза не сработает
> Пауза входит в общий предел.

? Когда фоновая служба в ASP.NET Core получает отмену?
+ После того как веб-сервер закончил начатые запросы
- Сразу вместе с сигналом, раньше веб-сервера, чтобы успеть закончить
- Никогда, её надо останавливать вручную
> Службы останавливаются по очереди, в порядке, обратном запуску. И время у них общее.
:::

# more | Куда копать дальше
::: sources
документация | рус | Microsoft: отмена в управляемых потоках | https://learn.microsoft.com/ru-ru/dotnet/standard/threading/cancellation-in-managed-threads | Полные правила: связанные токены, регистрация, проверка в цикле.
статья | англ | Andrew Lock: выкатка в Kubernetes без простоя | https://andrewlock.net/deploying-asp-net-core-applications-to-kubernetes-part-11-avoiding-downtime-in-rolling-deployments-by-blocking-sigterm/ | Как автор ловил ошибки 502 при каждой выкатке и чем это кончилось.
документация | англ | Kubernetes: Pod Lifecycle | https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/ | Раздел Termination of Pods: точный порядок, секунда за секундой.
документация | рус | Microsoft: хост .NET | https://learn.microsoft.com/ru-ru/dotnet/core/extensions/generic-host | События запуска и остановки, `ShutdownTimeout`.
видео | рус | Кирилл Сачков, «Зачем нужен CancellationToken» | https://www.youtube.com/watch?v=lK7wEYZJPdM | Коротко и на примерах.
видео | англ | TheCodeAlchemist, Kubernetes Pod Lifecycle | https://www.youtube.com/watch?v=Au1vv9r8UlU | Жизнь пода от запуска до сигнала, с живым кластером.
:::
