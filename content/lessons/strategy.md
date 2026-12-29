title: Strategy, Factory, Decorator
about: Пять способов оплаты без лестницы if. И как добавить кэш, повтор и журнал, не трогая сам класс.
min: 50
# case | Шестой способ оплаты
Карта, Kaspi, счёт для компаний, подарочный сертификат, баллы. В `PayAsync` лестница из пяти `if`, такая же в возвратах и такая же в отчёте. Приходит шестой способ.

::: predict
? Где ошибутся?
- В новом коде оплаты
+ В одном из трёх мест забудут добавить ветку
- Нигде: компилятор подскажет про забытую ветку
  > Лестница `if` молчит. Последний `else` тихо обработает новый способ как карту.
> Повторяется не условие, а **выбор**. Если собрать всё про один способ оплаты в одном классе, выбирать придётся один раз.
:::

# strategy | Стратегия и словарь
Каждый способ это класс с общим интерфейсом. Кто из них нужен, решает одно место. Контейнер .NET умеет хранить их по ключу:

::: run cs
var services = new ServiceCollection();
services.AddKeyedSingleton<IPayment, Card>("card");
services.AddKeyedSingleton<IPayment, Bonus>("bonus");
var provider = services.BuildServiceProvider();

foreach (var way in new[] { "card", "bonus", "crypto" })
{
    var payment = provider.GetKeyedService<IPayment>(way);
    Console.WriteLine(payment is null ? $"{way}: такого способа нет" : $"{way}: {payment.Fee(1000)} ₸ комиссии");
}

interface IPayment { decimal Fee(decimal sum); }
class Card : IPayment { public decimal Fee(decimal sum) => sum * 0.02m; }
class Bonus : IPayment { public decimal Fee(decimal sum) => 0; }
--- output
card: 20.00 ₸ комиссии
bonus: 0 ₸ комиссии
crypto: такого способа нет
:::

::: task cs
Убери лестницу. `Checkout` получает **все** способы оплаты и выбирает по `Code`. Неизвестный код это `ArgumentException`. Если два способа с одним кодом, пусть упадёт сразу при создании, а не при оплате. Новый способ должен добавляться без правки `Checkout`.
--- start
public interface IPayment
{
    string Code { get; }
    string Pay(decimal sum);
}

public class Checkout(IEnumerable<IPayment> payments)
{
    public string Pay(string code, decimal sum)
    {
        if (code == "card") return $"карта: {sum}";
        else if (code == "kaspi") return $"kaspi: {sum}";
        else return $"карта: {sum}";
    }
}
--- solution
public interface IPayment
{
    string Code { get; }
    string Pay(decimal sum);
}

public class Checkout(IEnumerable<IPayment> payments)
{
    // ToDictionary сам упадёт на повторе ключа, прямо при создании
    readonly Dictionary<string, IPayment> byCode = payments.ToDictionary(p => p.Code);

    public string Pay(string code, decimal sum) =>
        byCode.TryGetValue(code, out var payment) ? payment.Pay(sum) : throw new ArgumentException($"Неизвестный способ оплаты: {code}");
}
--- tests
var shop = new Checkout([new P("card"), new P("kaspi"), new P("gift")]);
T.Equal("карта", "card/100", shop.Pay("card", 100));
T.Equal("способ, о котором Checkout не знал", "gift/5", shop.Pay("gift", 5));
string? error = null; try { shop.Pay("crypto", 1); } catch (ArgumentException e) { error = e.Message; }
T.Check("неизвестный способ отклонён", error is not null, "оплата неизвестным способом прошла");
bool early = false; try { _ = new Checkout([new P("card"), new P("card")]); } catch (Exception) { early = true; }
T.Check("два одинаковых кода замечены при создании", early, "ошибка осталась до первой оплаты");
class P(string code) : IPayment { public string Code => code; public string Pay(decimal sum) => $"{code}/{sum}"; }
--- hint
Построй словарь один раз в поле: `payments.ToDictionary(p => p.Code)`.
:::

# switch | Когда лестница лучше
Стратегия хороша, когда вариантов **прибавляется**, а действий с ними мало. Бывает наоборот: вариантов три навсегда, а действия с ними каждый день новые.

::: q
? Состояния билета: продан, возвращён, использован. Нужно вывести цвет, подпись, значок и право на возврат. Что проще?
- Класс на каждое состояние с четырьмя методами
+ `switch` по перечислению в четырёх местах
> Новое действие это одна новая функция. А чтобы не забыть новое состояние, пиши `switch`-выражение без ветки `_`: компилятор предупредит о пропущенном значении (CS8509). Сделай это предупреждение ошибкой. Обычный оператор `switch` промолчит.
:::

| | Новый вариант | Новое действие |
|---|---|---|
| Классы с интерфейсом | добавить класс | править все классы |
| `switch` | править все `switch` | добавить функцию |

Выбирай по тому, что будет расти.

# decorator | Обёртка
Курс валют приходит из чужого сервиса. Нужен кэш, повтор при сбое и замер времени. Засунуть всё в `RatesClient` легко, вынуть потом нет. **Декоратор** реализует тот же интерфейс, держит внутри следующий такой же и добавляет одно своё дело.

::: task cs
Напиши `CachedRates`: первый вопрос о валюте уходит внутрь, следующие отвечает сам. Ошибку запоминать нельзя: после неё следующий вопрос снова уходит внутрь.
--- start
public interface IRates { Task<decimal> GetAsync(string currency); }

public class CachedRates(IRates inner) : IRates
{
    public Task<decimal> GetAsync(string currency) => inner.GetAsync(currency);
}
--- solution
public interface IRates { Task<decimal> GetAsync(string currency); }

public class CachedRates(IRates inner) : IRates
{
    readonly ConcurrentDictionary<string, decimal> known = new();

    public async Task<decimal> GetAsync(string currency)
    {
        if (known.TryGetValue(currency, out var rate)) return rate;
        rate = await inner.GetAsync(currency);
        known[currency] = rate;      // сюда дойдём только без ошибки
        return rate;
    }
}
--- tests
var bank = new Bank(); IRates rates = new CachedRates(bank);
T.Equal("ответ верный", 520m, await rates.GetAsync("USD"));
await rates.GetAsync("USD"); await rates.GetAsync("USD");
T.Equal("три вопроса, один поход в банк", 1, bank.Calls);
T.Equal("другая валюта это другой ключ", 600m, await rates.GetAsync("EUR"));
bank.Down = true; bool failed = false;
try { await rates.GetAsync("RUB"); } catch (TimeoutException) { failed = true; }
T.Check("ошибка банка видна вызвавшему", failed);
bank.Down = false; decimal after = 0;
try { after = await rates.GetAsync("RUB"); } catch (TimeoutException) { }
T.Equal("после сбоя спросили снова", 6m, after);
class Bank : IRates { public int Calls; public bool Down; public async Task<decimal> GetAsync(string c) { Calls++; await Task.Yield(); return Down ? throw new TimeoutException() : c switch { "USD" => 520, "EUR" => 600, _ => 6 }; } }
--- bad
public interface IRates { Task<decimal> GetAsync(string currency); }

public class CachedRates(IRates inner) : IRates
{
    readonly ConcurrentDictionary<string, Task<decimal>> known = new();
    public Task<decimal> GetAsync(string currency) => known.GetOrAdd(currency, inner.GetAsync);
}
--- hint
Если хранить в словаре `Task`, вместе с удачным ответом запомнится и ошибка. Храни число, и только после `await`.
:::

Обёртки вкладывают друг в друга, и порядок меняет смысл.

::: q
? Замер времени должен показать, сколько ждал **пользователь**. Как собрать?
+ `new Timed(new Cached(new Retry(client)))`
- `new Cached(new Retry(new Timed(client)))`
  > Измерит каждую попытку похода к банку. Тоже полезно, но это про банк, а не про пользователя. И попаданий в кэш не увидит вовсе.
> Внешняя обёртка видит всё, что внутри: кэш, повторы и паузы между ними.
:::

::: q
? А повтор снаружи кэша или внутри?
+ Внутри: `Cached(Retry(client))`
- Снаружи: `Retry(Cached(client))`
> Работать будут оба. Но повторять обращение к памяти незачем, и так видно, что повтор относится к сети.
:::

В ASP.NET Core ты уже пользуешься декораторами: middleware это они и есть, а `DelegatingHandler` оборачивает `HttpClient`.

# factory | Фабрика
Фабрика нужна в одном случае: **создать объект сложнее, чем написать `new`**. Его параметры известны только сейчас, или жизнью объекта должен управлять кто-то другой.

::: bug
? Через пару часов под нагрузкой: `SocketException: Cannot assign requested address`. Какая строка?
```cs
public async Task<decimal> GetAsync(string currency)
{
    using var http = new HttpClient();
    http.Timeout = TimeSpan.FromSeconds(3);
    return await http.GetFromJsonAsync<decimal>(url + currency);
}
```
= 3
* Что остаётся в системе после закрытия соединения?
> Каждый вызов открывает новое соединение, а закрытое ещё минуту висит в `TIME_WAIT`. Порты кончаются. Для этого и сделана `IHttpClientFactory`: клиент лёгкий и новый, а соединения под ним общие и живут, сколько надо.
:::

::: explain
? Новичок принёс `PaymentStrategyFactoryProvider`. Способов оплаты два, третий не планируется. Что скажешь?
* паттерн это ответ на проблему, а её пока нет
* два варианта читаются лучше как switch или один if
* цена: новые классы, переходы, труднее отлаживать
* договориться о сигнале, когда переделать: третий вариант или второе место с тем же выбором
> Скажу спасибо за старание и спрошу, какую боль это лечит. Два варианта в одном месте я прочитаю за пять секунд, а здесь мне надо открыть пять файлов. Договоримся о сигнале: появится третий способ или такой же выбор во втором месте, тогда выделим стратегию. Это полчаса работы, и мы уже будем знать, какой интерфейс нужен.
:::

# quiz | Квиз
::: quiz
? Что даёт стратегия?
+ Всё про один вариант лежит в одном месте, а выбор делается один раз
- Код работает быстрее: вместо цепочки `if` один вызов через интерфейс
- Меньше классов
> Лестница размазывает один вариант по всем местам, где он важен.

? Чем декоратор отличается от стратегии?
+ Он добавляет дело вокруг такого же объекта, а не заменяет его
- Ничем
- Он работает только с классами без интерфейса, через наследование
> Стратегий выбирают одну. Обёртки надевают друг на друга.

? Вариантов три и новых не будет, а действия с ними появляются постоянно. Что взять?
+ `switch` без ветки по умолчанию
- Класс на каждый вариант с общим интерфейсом
> Компилятор сам покажет пропущенный случай.

? `Timed(Cached(client))`: что покажет замер при попадании в кэш?
+ Почти ноль: столько и ждал пользователь
- Время похода в сеть
- Ничего не покажет
> Внешняя обёртка меряет весь путь, каким бы он ни был.

? Почему не `new HttpClient()` на каждый запрос?
+ Кончаются порты: закрытые соединения ещё долго висят
- Он не потокобезопасный
- Он медленно создаётся: каждый раз читает сертификаты с диска
> Берут `IHttpClientFactory` или один общий клиент.
:::

# more | Куда копать дальше
::: sources
статья | рус | Refactoring.Guru: Декоратор | https://refactoring.guru/ru/design-patterns/decorator | С картинками и примером на C#. Там же все остальные паттерны.
видео | рус | Mihail Bury, «Паттерн Стратегия за 11 минут» | https://www.youtube.com/watch?v=6NLZMVyAhl4 | От лестницы `if` до стратегии на живом коде.
документация | рус | .NET: IHttpClientFactory | https://learn.microsoft.com/ru-ru/dotnet/core/extensions/httpclient-factory | Фабрика и обработчики-обёртки, которыми ты будешь пользоваться каждый день.
статья | рус | Refactoring.Guru: Стратегия | https://refactoring.guru/ru/design-patterns/strategy | Когда применять и, что важнее, когда не стоит.
:::
