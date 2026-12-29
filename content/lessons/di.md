title: DI и время жизни
about: Контейнер собирает объекты за тебя и решает, кто сколько живёт. Ошибёшься сроком, и чужие данные появятся в чужом запросе.
min: 45
# case | Работает у меня, ломается у вас
В проде раз в несколько часов сыплется `A second operation was started on this context instance`. На машине разработчика приложение с тем же кодом даже не запускается.

::: predict
? Почему в разработке не запускается, а в проде работает до поры?
- В проде другой контейнер, и он не поддерживает разные сроки жизни
+ Проверка сроков жизни включена только в окружении `Development`
- В проде больше памяти
> `ValidateScopes` и `ValidateOnBuild` по умолчанию работают только в разработке. В проде та же ошибка молча проходит и превращается в плавающую.
:::

Вот что говорит контейнер, когда проверка включена. Это настоящий `Microsoft.Extensions.DependencyInjection`, он работает прямо здесь:

::: run cs
var services = new ServiceCollection();
services.AddScoped<Repository>();
services.AddSingleton<PriceCache>();          // живёт вечно, а внутри держит Repository

try
{
    services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true, ValidateOnBuild = true });
}
catch (AggregateException e) { Console.WriteLine(e.InnerExceptions[0].InnerException!.Message); }

var prod = services.BuildServiceProvider();   // как в проде: без проверки
using var alia = prod.CreateScope();
using var berik = prod.CreateScope();
var a = alia.ServiceProvider.GetRequiredService<PriceCache>().Repository;
var b = berik.ServiceProvider.GetRequiredService<PriceCache>().Repository;
Console.WriteLine($"у двух запросов один репозиторий: {ReferenceEquals(a, b)}");

class Repository { }
class PriceCache(Repository repository) { public Repository Repository => repository; }
--- output
Cannot consume scoped service 'Repository' from singleton 'PriceCache'.
у двух запросов один репозиторий: True
:::

Это [[captive|пленённая зависимость]]: короткоживущий объект попал внутрь вечного и стал вечным. Если внутри `DbContext`, его одновременно дёргают все запросы.

# three | Три срока
| Срок | Живёт | Подходит |
|---|---|---|
| `Singleton` | всё время работы | кэш, настройки, `IHttpClientFactory`: всё, что потокобезопасно |
| `Scoped` | один запрос | `DbContext`, текущий пользователь |
| `Transient` | столько, сколько его держат | лёгкие объекты без состояния |

Правило одно: **зависимость должна жить не меньше того, кто от неё зависит**.

::: q
? Что можно передать в конструктор `Singleton`?
+ Другой `Singleton`
- `Scoped`
+ `IServiceScopeFactory`
- `DbContext`
> Фабрика сама вечная и умеет открыть новый срок, когда понадобится.
:::

::: q
? `Transient` попал в конструктор `Singleton`. Сколько он проживёт?
+ Всё время работы приложения
- До конца запроса
- До следующего обращения
> Его создали один раз, вместе с хозяином. Проверка сроков этого не ловит: формально всё законно.
:::

# background | Фоновая служба и база
`BackgroundService` это `Singleton`. Ему нужен `DbContext`, а он `Scoped`.

::: task cs
`Mailer` работает в фоне и на каждый круг должен получать **свежий** `Outbox`, а после круга закрывать его. Сейчас он держит один и тот же. Исправь `Mailer`, остальное не трогай.
--- start
public class Outbox : IDisposable
{
    public static int Created, Closed, Sent, Most;   // Most: сколько было открыто разом
    public Outbox() => Created++;
    public Task SendAsync() { Sent++; Most = Math.Max(Most, Created - Closed); return Task.CompletedTask; }
    public void Dispose() => Closed++;
}

public class Mailer(IServiceProvider services)
{
    public async Task RunAsync(int rounds)
    {
        var outbox = services.GetRequiredService<Outbox>();
        for (int i = 0; i < rounds; i++) await outbox.SendAsync();
    }
}
--- solution
public class Outbox : IDisposable
{
    public static int Created, Closed, Sent, Most;   // Most: сколько было открыто разом
    public Outbox() => Created++;
    public Task SendAsync() { Sent++; Most = Math.Max(Most, Created - Closed); return Task.CompletedTask; }
    public void Dispose() => Closed++;
}

public class Mailer(IServiceScopeFactory scopes)
{
    public async Task RunAsync(int rounds)
    {
        for (int i = 0; i < rounds; i++)
        {
            await using var scope = scopes.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<Outbox>().SendAsync();
        }
    }
}
--- tests
var services = new ServiceCollection();
int made = 0; services.AddScoped(_ => { made++; return new Outbox(); });
services.AddSingleton<Mailer>();
using var root = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true });
string? error = null;
try { await root.GetRequiredService<Mailer>().RunAsync(5); } catch (Exception e) { error = e.Message; }
T.Check("работает со строгой проверкой сроков", error is null, error);
T.Equal("на каждый круг свой Outbox, и он из контейнера", 5, made);
T.Equal("писем отправлено", 5, Outbox.Sent);
T.Equal("каждый закрыт", 5, Outbox.Closed);
T.Equal("открыт всегда один: круг кончился, Outbox закрыли", 1, Outbox.Most);
--- bad
public class Outbox : IDisposable
{
    public static int Created, Closed, Sent, Most;   // Most: сколько было открыто разом
    public Outbox() => Created++;
    public Task SendAsync() { Sent++; Most = Math.Max(Most, Created - Closed); return Task.CompletedTask; }
    public void Dispose() => Closed++;
}
public class Mailer(IServiceScopeFactory scopes)
{
    public async Task RunAsync(int rounds)
    {
        var all = new List<IServiceScope>();
        for (int i = 0; i < rounds; i++) { var scope = scopes.CreateScope(); all.Add(scope); await scope.ServiceProvider.GetRequiredService<Outbox>().SendAsync(); }
        all.ForEach(s => s.Dispose());
    }
}
--- hint
Попроси в конструкторе `IServiceScopeFactory`.
--- hint
Внутри цикла: `await using var scope = scopes.CreateAsyncScope();` и бери `Outbox` из `scope.ServiceProvider`.
:::

# dispose | Кто закроет
Контейнер сам вызывает `Dispose` у того, что **создал**, когда заканчивается срок. Отсюда ловушка.

::: run cs
var services = new ServiceCollection();
services.AddTransient<Connection>();
var root = services.BuildServiceProvider();

for (int i = 0; i < 1000; i++) root.GetRequiredService<Connection>();   // берём из корня
Console.WriteLine($"закрыто: {Connection.Closed}");

for (int i = 0; i < 1000; i++)
{
    using var scope = root.CreateScope();
    scope.ServiceProvider.GetRequiredService<Connection>();
}
Console.WriteLine($"закрыто: {Connection.Closed}");

class Connection : IDisposable
{
    public static int Closed;
    public void Dispose() => Closed++;
}
--- output
закрыто: 0
закрыто: 1000
:::

Корневой контейнер помнит всё, что надо закрыть, до самой остановки приложения. Тысяча соединений из корня это тысяча соединений, которые не закроются никогда. Я проверил: сборщик мусора их тоже не уберёт, контейнер держит ссылки.

::: bug
? Память растёт с каждым входом пользователя. Какая строка?
```cs
builder.Services.AddTransient<IReport, PdfReport>();   // PdfReport : IDisposable
var app = builder.Build();
app.MapGet("/report", async context =>
{
    var report = app.Services.GetRequiredService<IReport>();
    await report.WriteAsync(context.Response.Body);
});
```
= 5
* Из какого контейнера берут отчёт?
> `app.Services` это корень. Каждый `PdfReport` останется в нём до остановки. Бери из `context.RequestServices`, а лучше попроси параметром: `(IReport report, HttpContext context) => …`.
:::

# design | Когда DI помогает, а когда мешает
Контейнер нужен, чтобы **заменять**: базу на настоящую в тестах, часы на управляемые, банк на заглушку. Но у него есть цена: по коду не видно, кто что создаёт.

::: q
? Для чего из этого стоит заводить интерфейс и регистрацию?
+ Клиент платёжного сервиса
- Класс, который складывает цены в корзине
  > Чистая функция. Позови её прямо, заменять нечего.
+ Часы: `TimeProvider`
- `OrderMapper`, который перекладывает поля
> Заменяй то, что ходит наружу или не повторяется: сеть, время, случайность. Остальное пусть будет обычным кодом.
:::

::: bug
? Что в этом классе спрячет зависимости и сломает проверку при запуске?
```cs
public class OrderService(IServiceProvider services, IOrderRepository orders)
{
    public async Task PayAsync(int id)
    {
        var order = await orders.GetAsync(id);
        var bank = services.GetRequiredService<IBank>();
        await bank.ChargeAsync(order.Total);
    }
}
```
= 6
* Узнаешь ли ты о зависимости от банка, читая конструктор?
> Это `Service Locator`. Конструктор врёт: зависимостей на самом деле три. `ValidateOnBuild` не увидит, что `IBank` не зарегистрирован, и ошибка выстрелит при первой оплате. Исключение: фоновые службы и фабрики, где объект нужен не сразу.
:::

::: explain
? Конструктор разросся до двенадцати зависимостей. Коллега предлагает спрятать их в один класс `Services`. Что скажешь?
* двенадцать зависимостей это симптом: класс делает много разного
* спрятав, мы не уменьшим связи, а перестанем их видеть
* разделить класс по задачам, а не по техническим слоям
* часть зависимостей могут быть чистыми функциями
* в минимальных API зависимости можно просить на уровне одного метода
> Длинный конструктор это честный сигнал. Общий класс `Services` уберёт сигнал, а причину оставит, и в тестах придётся собирать всё сразу. Лучше посмотреть, какие зависимости ходят парами: обычно внутри прячутся два или три разных сценария, и у каждого своих три-четыре. То, что не ходит наружу, часто превращается в обычный метод.
:::

# quiz | Квиз
::: quiz
? `DbContext` в `Singleton`-сервисе. Чем кончится?
+ Все запросы будут пользоваться одним контекстом, и начнутся плавающие ошибки
- Приложение не запустится нигде
  > В разработке не запустится, а в проде проверка выключена.
- Ничем: контекст потокобезопасен, а соединения он всё равно берёт из пула на время запроса
> Включи проверку и в проде: `UseDefaultServiceProvider(o => { o.ValidateScopes = true; o.ValidateOnBuild = true; })`.

? Как фоновой службе получить `DbContext`?
+ Открыть свой срок через `IServiceScopeFactory` на каждый круг
- Попросить его в конструкторе и держать, пока служба работает
- Сделать контекст `Singleton`
> Или взять `IDbContextFactory`: она для этого и сделана.

? Кто вызывает `Dispose` у сервиса, который создал контейнер?
+ Сам контейнер, когда закончится срок
- Тот, кто его получил
- Сборщик мусора
> Поэтому полученное из контейнера вручную не закрывают.

? Два `Scoped`-сервиса в одном запросе просят один и тот же `DbContext`. Они получат...
+ Один и тот же экземпляр
- Два разных
> На этом держится общая транзакция: репозитории работают с одним контекстом.

? Чем плох `Service Locator`?
+ Зависимости не видны снаружи, и об ошибке узнаёшь при вызове
- Он медленный
- Он не умеет `Scoped` и каждый раз создаёт новый экземпляр сервиса
> Конструктор должен честно говорить, что нужно классу.
:::

# more | Куда копать дальше
::: sources
документация | рус | .NET: рекомендации по внедрению зависимостей | https://learn.microsoft.com/ru-ru/dotnet/core/extensions/dependency-injection/guidelines | Все ловушки этой главы на одной странице, с примерами.
статья | англ | Mark Seemann, Captive Dependency | https://blog.ploeh.dk/2014/06/02/captive-dependency/ | Откуда взялся сам термин. Коротко и точно.
видео | англ | Nick Chapsas, The Misunderstood DI Lifetime | https://www.youtube.com/watch?v=AF224eUmWLc | Восемь минут про то, что путают даже опытные.
:::
