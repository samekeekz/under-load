title: DI и время жизни
about: Контейнер собирает объекты за тебя и решает, кто сколько живёт. Ошибёшься сроком, и чужие данные появятся в чужом запросе.
min: 55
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

# theory | Теория
Внедрение зависимостей это простая мысль: класс не создаёт то, что ему нужно, а получает снаружи. Контейнер лишь избавляет от скучной работы: собрать сто объектов в правильном порядке и вовремя их закрыть.

## Что делает контейнер
У него три обязанности:

1. **Помнит рецепты.** `IBank` это `CardBank`, один на запрос.
2. **Собирает.** Нужен `Checkout`, а ему `IBank` и `DbContext`, а тому настройки. Идёт по конструкторам, пока не соберёт всё дерево.
3. **Закрывает.** Кончился срок, вызвал `Dispose` у всех, кого создал сам.

Рецепты записывают один раз при запуске, дальше они не меняются. Две записи на один интерфейс не ошибка: последняя выигрывает, а `IEnumerable<IBank>` отдаст обе.

## Сроки и области
**Область** (scope) это коробка, в которой живут объекты со сроком `Scoped`. На каждый запрос ASP.NET Core открывает новую коробку и в конце закрывает её вместе с содержимым.

::: scheme Кто в чьей коробке
node root 0,1 | Корень | до остановки
node cache 1,0 | Кэш | Singleton
node s1 1,1 | Запрос 1 | область
node s2 1,2 | Запрос 2 | область
node db1 3,1 | DbContext | свой
node db2 3,2 | DbContext | тоже свой
wire root > cache
wire root > s1
wire root > s2
wire s1 > db1
wire s2 > db2
wire s1 ~> cache | берёт общий
> Из запроса можно дотянуться до общего. Обратно нельзя: кэш живёт дольше запроса и держал бы чужой `DbContext` после его конца.
:::

Отсюда единственное правило: зависимость живёт **не меньше** того, кто её держит. Нарушение называется [[captive|пленённой зависимостью]]. Опасно оно тем, что почти всегда работает: ошибка вылезет, когда два запроса попадут в один `DbContext` одновременно.

`Transient` при этом не значит «живёт мало». Он значит «создаётся каждый раз», а живёт столько, сколько его держат.

## Что каким сроком
| Что | Срок | Почему |
|---|---|---|
| `DbContext` | Scoped | помнит изменения, не потокобезопасен |
| Текущий пользователь | Scoped | свой у каждого запроса |
| Кэш в памяти | Singleton | общий, потокобезопасен |
| Клиент Redis, продавец Kafka | Singleton | держит соединения |
| Правила без состояния | любой, проще Scoped | лишь бы не держали чужое |

Сомневаешься, бери `Scoped`. А `Singleton` это обещание: «я потокобезопасен и не держу ничего короткоживущего».

`HttpClient` стоит особо. Его не держат вечным, потому что он запомнит старый адрес, и не создают каждый раз, потому что кончатся порты. Для него есть `IHttpClientFactory`: клиент новый, а соединения под ним общие и обновляются.

## Где области нет
Фоновая служба, обработчик Kafka, расписание: запроса нет, и коробку никто не открыл. Её открывают сами, через `IServiceScopeFactory`, **на каждый круг работы**. Одна область на всю жизнь службы это тот же плен: `DbContext` будет помнить всё, что прочитал за неделю.

## Настройки тоже зависимость
Строки из конфигурации связывают с классом, а получают одним из трёх способов:

| | Срок | Видит изменения файла |
|---|---|---|
| `IOptions<T>` | Singleton | нет |
| `IOptionsSnapshot<T>` | Scoped | на следующем запросе |
| `IOptionsMonitor<T>` | Singleton | сразу, и умеет сообщать |

Проверку настроек ставят на запуск: `ValidateOnStart`. Лучше не запуститься при выкатке, чем упасть на первой оплате.

## Чего контейнер не должен делать
**Прятать.** `IServiceProvider` в конструкторе и `GetService` внутри это Service Locator: по классу не видно, что ему нужно, и проверка при запуске этого не заметит.

**Решать.** Если при регистрации появляется `if` с бизнес-смыслом, место ему в фабрике.

**Всё.** `new Money(500)` это нормальный код. Через контейнер идёт то, что ходит наружу, имеет срок или подменяется.

Двенадцать зависимостей в конструкторе это не беда контейнера. Это класс, который делает слишком много.

## Частые заблуждения
| Говорят | На деле |
|---|---|
| Transient быстро исчезает | внутри Singleton он вечен |
| Контейнер проверяет сроки всегда | по умолчанию только в разработке |
| Он закроет всё, что я зарегистрировал | только то, что создал сам, готовый экземпляр нет |
| DI нужен ради интерфейсов | можно регистрировать и классы |

::: asked
? Чем отличаются Singleton, Scoped и Transient?
> Один на приложение, один на область (в вебе это запрос), новый при каждом запросе к контейнеру. Важнее другое: зависимость должна жить не меньше владельца.
? Что такое captive dependency?
> Короткоживущий объект, попавший внутрь долгоживущего. Классика: `DbContext` в Singleton. Ловится проверкой областей, её включают и в проде через `ValidateScopes`.
? Как использовать `DbContext` в `BackgroundService`?
> Взять `IServiceScopeFactory`, на каждый круг открыть область и брать контекст из неё. Либо `IDbContextFactory`.
? Почему Service Locator считают плохим?
> Он прячет зависимости: конструктор врёт, ошибка регистрации всплывает во время работы, в тесте непонятно, что подменять.
? Чем `IOptions` отличается от `IOptionsMonitor`?
> Первый читает настройки один раз. Второй отдаёт свежие и сообщает об изменениях, подходит для Singleton. Между ними `IOptionsSnapshot`: свежие на каждый запрос.
:::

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

# gist | Конспект
- Контейнер помнит рецепты, собирает дерево и закрывает созданное.
- Зависимость живёт не меньше того, кто её держит.
- Сомневаешься: Scoped. Singleton обязан быть потокобезопасным.
- Transient внутри Singleton вечен.
- В фоновой службе открывай область на каждый круг.
- Не бери закрываемое из корня: останется до остановки.
- Контейнер закрывает только то, что создал сам.
- Включи `ValidateScopes` и `ValidateOnBuild` везде, а не только в разработке.
- Настройки проверяй при запуске: `ValidateOnStart`.
- Двенадцать зависимостей: дели класс, а не прячь их.

# more | Куда копать дальше
::: sources
документация | рус | .NET: рекомендации по внедрению зависимостей | https://learn.microsoft.com/ru-ru/dotnet/core/extensions/dependency-injection/guidelines | Все ловушки этой главы на одной странице, с примерами.
статья | англ | Mark Seemann, Captive Dependency | https://blog.ploeh.dk/2014/06/02/captive-dependency/ | Откуда взялся сам термин. Коротко и точно.
видео | англ | Nick Chapsas, The Misunderstood DI Lifetime | https://www.youtube.com/watch?v=AF224eUmWLc | Восемь минут про то, что путают даже опытные.
:::
