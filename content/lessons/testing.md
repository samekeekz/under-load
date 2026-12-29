title: Тесты
about: Зелёные тесты и сломанный прод это обычное дело. Разбираемся, какие тесты ловят ошибки, а какие только греют душу.
min: 50
# case | Двести зелёных тестов
Скидку посчитали неправильно, и день продавали билеты по минус пятьсот. Покрытие 92 %, все двести тестов зелёные.

::: bug
? Вот тест на эту скидку. Почему он не мог упасть?
```cs
[Fact]
public void Discount_is_applied()
{
    var pricing = new Mock<IPricing>();
    pricing.Setup(p => p.Total(1000, 10)).Returns(900);
    var total = pricing.Object.Total(1000, 10);
    Assert.Equal(900, total);
}
```
= 5 6
* Чей код вызывает этот тест?
> Он проверяет заглушку, которой сам же продиктовал ответ. Настоящий расчёт не запускался ни разу. А 92 % дали другие тесты: они прошли по строкам, но результат не проверили. Покрытие говорит, что код выполнялся, а не что он верный.
:::

Хороший тест отвечает на один вопрос: **упадёт ли он, если сломать код?** Проверь себя прямо сейчас.

::: task cs
Напиши тесты на расчёт цены. Правила: `count` билетов по `price`; от 5 билетов скидка 10 %; нельзя меньше 1 и больше 8 билетов: `ArgumentException`. Твои тесты я запущу на верном коде и на **шести сломанных**. На верном они должны пройти, на каждом сломанном упасть.
--- start
public static class PriceTests
{
    // Чтобы тест упал, брось исключение. Помощники ниже это делают.
    public static void Run(Func<decimal, int, decimal> total)
    {
        Equal(1000, total(1000, 1));
    }

    static void Equal(decimal expected, decimal actual) { if (expected != actual) throw new Exception($"ожидалось {expected}, получилось {actual}"); }
    static void Rejects(Action action) { try { action(); } catch (ArgumentException) { return; } throw new Exception("должно быть отклонено"); }
}
--- solution
public static class PriceTests
{
    public static void Run(Func<decimal, int, decimal> total)
    {
        Equal(1000, total(1000, 1));
        Equal(4000, total(1000, 4));          // граница: скидки ещё нет
        Equal(4500, total(1000, 5));          // граница: скидка уже есть
        Equal(7200, total(1000, 8));
        Equal(449.55m, total(99.90m, 5));     // копейки не теряются
        Rejects(() => total(1000, 0));
        Rejects(() => total(1000, 9));
    }

    static void Equal(decimal expected, decimal actual) { if (expected != actual) throw new Exception($"ожидалось {expected}, получилось {actual}"); }
    static void Rejects(Action action) { try { action(); } catch (ArgumentException) { return; } throw new Exception("должно быть отклонено"); }
}
--- tests
static decimal Right(decimal p, int n) => n is < 1 or > 8 ? throw new ArgumentException() : n >= 5 ? p * n * 0.9m : p * n;
string? Fails(Func<decimal, int, decimal> f) { try { PriceTests.Run(f); return null; } catch (Exception e) { return e.Message; } }
var onRight = Fails(Right);
T.Check("на верном коде тесты проходят", onRight is null, onRight);
T.Check("пойман: скидка с шести билетов", Fails((p, n) => n is < 1 or > 8 ? throw new ArgumentException() : n > 5 ? p * n * 0.9m : p * n) is not null, "пять билетов посчитаны без скидки, а тесты зелёные");
T.Check("пойман: скидка с четырёх", Fails((p, n) => n is < 1 or > 8 ? throw new ArgumentException() : n >= 4 ? p * n * 0.9m : p * n) is not null, "четыре билета со скидкой, а тесты зелёные");
T.Check("пойман: скидка только на один билет", Fails((p, n) => n is < 1 or > 8 ? throw new ArgumentException() : n >= 5 ? p * n - p * 0.1m : p * n) is not null, "скидка дана с одного билета, а тесты зелёные");
T.Check("пойман: ноль билетов", Fails((p, n) => n is < 0 or > 8 ? throw new ArgumentException() : n >= 5 ? p * n * 0.9m : p * n) is not null, "заказ на ноль билетов прошёл, а тесты зелёные");
T.Check("пойман: девять билетов", Fails((p, n) => n is < 1 or > 9 ? throw new ArgumentException() : n >= 5 ? p * n * 0.9m : p * n) is not null, "девять билетов проданы, а тесты зелёные");
T.Check("пойман: копейки отброшены", Fails((p, n) => n is < 1 or > 8 ? throw new ArgumentException() : n >= 5 ? Math.Floor(p * n * 0.9m) : p * n) is not null, "копейки потеряны, а тесты зелёные");
--- hint
Ошибки живут на границах. Граница здесь не одна: 0 и 1, 4 и 5, 8 и 9.
--- hint
Чтобы поймать потерянные копейки, возьми цену, которая не делится ровно: `99.90m`.
:::

Ты только что сделал руками **мутационное тестирование**. Инструмент Stryker.NET ломает твой код сам, сотнями способов, и показывает, какие поломки тесты не заметили. Эта цифра говорит о тестах правду, в отличие от покрытия.

# what | Что нельзя подменять
::: predict
? Репозиторий проверен на базе в памяти (`UseInMemoryDatabase`). Что из этого такой тест поймает?
- Нарушение уникального индекса
- Гонку двух покупок
- Запрос, который не переводится в SQL
+ Ничего из перечисленного
> Это словарь с интерфейсом EF: ни SQL, ни ограничений, ни транзакций. Сама документация EF Core советует его не использовать для этого.
:::

Подменяй то, что не твоё и чем не управляешь: банк, почту, часы, случайность. **Базу не подменяй**: половина ошибок живёт именно в разговоре с ней. Testcontainers поднимает настоящий Postgres на время тестов:

```cs
public class Database : IAsyncLifetime
{
    readonly PostgreSqlContainer container = new PostgreSqlBuilder("postgres:18-alpine").Build();
    public string Url => container.GetConnectionString();
    public Task InitializeAsync() => container.StartAsync();
    public Task DisposeAsync() => container.DisposeAsync().AsTask();
}
```

Один контейнер на весь прогон, а чистоту между тестами дают отдельные данные: свой покупатель и свой концерт в каждом тесте. Тогда тесты можно гнать параллельно.

::: q
? Что поднимет `WebApplicationFactory<Program>`?
+ Всё приложение целиком, с маршрутами, middleware и DI, без настоящей сети
- Только контроллеры и их зависимости, без маршрутов и middleware
- Браузер
> Тест шлёт настоящий HTTP-запрос в память. Так ловится то, чего не видит тест на класс: права, коды ответа, привязка модели, порядок middleware.
:::

# time | Время под контролем
Бронь живёт десять минут. Ждать их в тесте нельзя, а `Thread.Sleep` делает тесты медленными и дёргаными.

::: task cs
Сделай `Booking` проверяемым: время он должен брать из `TimeProvider`, который передали в конструктор. Бронь действует десять минут, ровно в десятую минуту она уже истекла.
--- start
public class Booking(TimeProvider time)
{
    readonly DateTimeOffset createdAt = DateTimeOffset.UtcNow;

    public bool IsActive => DateTimeOffset.UtcNow - createdAt < TimeSpan.FromMinutes(10);
}
--- solution
public class Booking(TimeProvider time)
{
    readonly DateTimeOffset createdAt = time.GetUtcNow();

    public bool IsActive => time.GetUtcNow() - createdAt < TimeSpan.FromMinutes(10);
}
--- tests
var clock = new Clock();
var booking = new Booking(clock);
T.Check("сразу после создания активна", booking.IsActive);
clock.Now += TimeSpan.FromMinutes(9.99);
T.Check("почти десять минут: ещё активна", booking.IsActive);
clock.Now += TimeSpan.FromMinutes(0.01);
T.Check("ровно десять: истекла", !booking.IsActive, "часы подвинули на десять минут, а бронь жива");
class Clock : TimeProvider { public DateTimeOffset Now = new(2026, 5, 1, 23, 55, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => Now; public override long TimestampFrequency => TimeSpan.TicksPerSecond; public override long GetTimestamp() => Now.UtcTicks; }
--- rules
no | DateTime(Offset)?\.(Utc)?Now | Код не спрашивает системные часы
--- hint
`TimeProvider` это часы, которые можно подменить. В работе передают `TimeProvider.System`, в тесте свои.
:::

`Task.Delay` и таймеры тоже принимают `TimeProvider`. Готовые управляемые часы лежат в пакете `Microsoft.Extensions.TimeProvider.Testing`.

# flaky | Тест, который иногда падает
::: q
? Каждый тест случайно падает один раз из тысячи. Тестов тысяча. Какая доля прогонов будет красной? Ответ в процентах.
= 63 ±2
> 1 − 0,999¹⁰⁰⁰ ≈ 0,63. Когда красное случается без причины, на красное перестают смотреть. И однажды пропустят настоящее.
:::

::: order
? Тест падает раз в двадцать прогонов. Что делать?
1. Записать, что именно было при падении: порядок, время, данные
2. Прогнать его двести раз подряд и увидеть падение своими глазами
3. Искать обычных виновников: общие данные, `Sleep`, порядок строк без `ORDER BY`, системные часы
4. Починить причину и снова прогнать двести раз
> Перезапуск «пока не позеленеет» прячет и настоящие гонки. Иногда мигает не тест, а сам код.
:::

::: bug
? Тест зелёный днём и красный по ночам. Какая строка?
```cs
[Fact]
public async Task Shows_todays_orders()
{
    await store.AddAsync(new Order(DateTime.UtcNow.AddHours(-2)));
    var today = await store.TodayAsync(DateTime.UtcNow);
    Assert.Single(today);
}
```
= 4
* Который час был два часа назад, если сейчас час ночи?
> После полуночи «два часа назад» это вчера. Возьми твёрдую дату: `new DateTime(2026, 5, 1, 15, 0, 0)`.
:::

# where | Сколько каких
| Вид | Что ловит | Цена |
|---|---|---|
| На функцию | расчёты, границы, правила | миллисекунды |
| На приложение с настоящей базой | SQL, права, коды, привязку, гонки | десятки миллисекунд после старта контейнера |
| Через браузер | «кнопка не нажимается» | секунды, и чаще мигает |
| Контрактный | соседний сервис поменял ответ | мало, но нужна договорённость |

::: q
? Код почти целиком перекладывает данные из запроса в базу и обратно. Каких тестов должно быть больше?
+ На приложение с настоящей базой
- На отдельные функции с заглушками
  > Заглушки повторят твоё представление о базе, а не базу.
- Через браузер
> Форма пирамиды зависит от того, где живёт сложность. Много расчётов, больше тестов на функции. Много хождения в базу, больше тестов с базой.
:::

::: explain
? На ревью просят «довести покрытие до 90 %». Что ответишь?
* покрытие говорит, что строка выполнялась, а не что её проверили
* тест без проверки тоже даёт покрытие
* низкое покрытие полезный сигнал: сюда не смотрели вовсе
* лучше спросить, какая поломка пройдёт незамеченной
* проверить мутациями важные места: деньги, права, остатки
> Цифра хороша в одну сторону: ноль процентов в расчёте скидки это тревога. А девяносто ничего не обещают, потому что считают выполненные строки, а не замеченные ошибки. Я предлагаю выбрать места, где ошибка стоит денег, сломать их нарочно и посмотреть, упадёт ли хоть один тест. Для остального хватит пары тестов на приложение целиком.
:::

# quiz | Квиз
::: quiz
? По чему судить о качестве тестов?
+ Падают ли они, когда код сломан
- По покрытию
- По количеству
> Мутационное тестирование измеряет именно это.

? Что подменять в тестах?
+ Платёжный сервис
- Postgres
+ Часы
- Собственные классы с расчётами
> Чужое и неповторимое. Своё пусть работает по-настоящему.

? Чем плох `UseInMemoryDatabase`?
+ Не проверяет SQL, ограничения и транзакции
- Он медленный: каждый тест заново строит всю модель
- Он не поддерживает LINQ
> Тест зелёный, а в проде запрос падает.

? Как проверить, что бронь истекает через десять минут?
+ Подвинуть часы, переданные через `TimeProvider`
- `await Task.Delay(TimeSpan.FromMinutes(10))`
- Уменьшить срок до секунды в настройках тестов
  > Мигать будет: на загруженном сервере секунда проходит незаметно.
> Время это такая же зависимость, как база.

? Тесты делят одну таблицу и запускаются параллельно. Как им не мешать друг другу?
+ Каждый создаёт свои данные и ищет только их
- Запускать по одному
- Чистить таблицу перед каждым тестом, чтобы все начинали с пустой
  > Очистка одного теста сотрёт данные другого.
> Свой покупатель, свой концерт. Изоляция данными, а не очередью.
:::

# more | Куда копать дальше
::: sources
документация | рус | ASP.NET Core: интеграционные тесты | https://learn.microsoft.com/ru-ru/aspnet/core/test/integration-tests | `WebApplicationFactory` и подмена сервисов.
инструмент | англ | Testcontainers for .NET | https://dotnet.testcontainers.org/ | Postgres, Redis и Kafka из тестов одной строкой.
инструмент | англ | Stryker.NET | https://stryker-mutator.io/docs/stryker-net/introduction/ | Ломает код за тебя. Запусти на одном важном классе и удивись.
видео | англ | Milan Jovanović, Stop Mocking Your Database | https://www.youtube.com/watch?v=ssRE0pBNvpE | Шестнадцать минут: от заглушки к настоящей базе.
статья | англ | The Practical Test Pyramid | https://martinfowler.com/articles/practical-test-pyramid.html | Большой разбор видов тестов с кодом.
:::
