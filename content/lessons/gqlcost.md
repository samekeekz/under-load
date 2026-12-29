title: Права, глубина, стоимость
about: Ты отдал клиенту язык запросов. Теперь он может спросить всё, что связано с чем угодно. Сломай этот сервер сам, а потом закрой.
min: 45
# case | Один запрос вместо атаки
Чтобы положить REST, нужны тысячи запросов. Чтобы положить GraphQL, хватает одного. Попробуй.

::: task gql
Заставь сервер прочитать не меньше 10 000 строк одним запросом. Он короткий, поместится в две строки. Ищи в схеме связь, которая ходит по кругу.
--- start
{
  concerts(first: 100) { title }
}
--- solution
{
  concerts(first: 100) { hall { concerts(first: 100) { reviews(first: 5) { author { name } } } } }
}
--- check
least 10000
no | (concerts[\s\S]*){4} | Концертов в запросе не больше трёх раз
--- bad
{ concerts(first: 100) { reviews(first: 5) { author { name } } } }
--- hint
У концерта есть зал, а у зала есть концерты.
--- hint
Каждый список умножает предыдущий: сто концертов, у каждого зал, у зала до ста концертов, у каждого пять отзывов.
:::

В нашем магазине всего сто концертов и три зала. Представь то же самое на настоящей базе.

::: q
? DataLoader спас бы от этого?
+ Частично: обращений станет мало, но объекты всё равно надо собрать и отправить
- Да, полностью: вместо тысяч запросов останется по одному на уровень
- Нет, с ним хуже
> База выдохнет: повторы схлопнутся. А сервер соберёт десятки тысяч объектов и отдаст мегабайты JSON. Этот счёт платит процессор и сеть.
:::

# cost | Посчитай до запуска
Список умножает всё, что внутри него. Значит, верхнюю границу можно узнать из текста запроса, не трогая базу. Включи предел и повтори атаку.

::: run gql
{
  concerts(first: 100) {
    hall {
      concerts(first: 100) {
        reviews(first: 5) { author { name } }
      }
    }
  }
}
--- toggles
limit
--- with
{ "limit": 1000 }
--- match
слишком дорогой: до 110200 объектов
:::

::: q
? Посчитай сам: `concerts(first: 50) { reviews(first: 4) { author { name } } }`. Сколько объектов самое большее?
= 450
> 50 концертов, 200 отзывов и 200 авторов.
:::

В Hot Chocolate такой анализ включён из коробки: каждый асинхронный резолвер стоит 10, предел 1 000. Казалось бы, можно спать. Я проверил на версии 16.8.3:

```gql
{ concerts(first: 5000) { id reviews(first: 100) { id } } }
```

::: predict
? Поля `concerts` и `reviews` это обычные списки с аргументом `first`. Что сделал сервер с настройками по умолчанию?
- Отказал: полмиллиона объектов дороже 1 000
+ Выполнил и отдал 23 мегабайта
- Обрезал список до 50
> Анализатор не знает, что `first` это размер списка, и посчитал каждый список за одну штуку. Цена вышла около двадцати при пределе в тысячу.
:::

Размер он понимает у полей с `[UsePaging]` (там и предел в 50 на страницу) или там, где ты подсказал сам:

```cs
[ListSize(SlicingArguments = ["first"], AssumedSize = 100, RequireOneSlicingArgument = false)]
public Task<List<Concert>> GetConcertsAsync(TicketsDb db, int first = 3) => ...
```

С этой строкой тот же запрос получил отказ `HC0047`: цена 50 010 при пределе 1 000. Но `{ concerts(first: 5000) { id } }` проходит и теперь: внутри нет резолверов, платить не за что, а на число объектов предел отдельный, 10 000. Поэтому `first` ещё и обрезай в самом резолвере. Вывод простой: **защиту проверяют атакой**, а не наличием настройки.

::: task cs
Напиши оценку сам. `Cost` получает поле и возвращает, сколько объектов оно может вернуть вместе со всем вложенным.

- Поле без вложенных полей это простое значение: 0.
- Поле-объект стоит 1 и ещё столько, сколько внутри.
- Поле-список умножает это на `First`. Если `First` не указан, считай, что придёт `Assumed`.
- Как только сумма превысила `limit`, бросай `InvalidOperationException`: числа растут так быстро, что переполнится даже `long`.
--- start
public record Field(string Name, bool IsList = false, int? First = null, params Field[] Fields);

public static class Analyzer
{
    const int Assumed = 100;

    public static long Cost(Field field, long limit)
    {
        return field.Fields.Length;
    }
}
--- solution
public record Field(string Name, bool IsList = false, int? First = null, params Field[] Fields);

public static class Analyzer
{
    const int Assumed = 100;

    public static long Cost(Field field, long limit) => Walk(field, 1, 0, limit);

    // times: сколько родителей; sum: сколько насчитали до этого поля
    static long Walk(Field field, long times, long sum, long limit)
    {
        if (field.Fields.Length == 0) return sum;
        long count = times * (field.IsList ? field.First ?? Assumed : 1);
        sum += count;
        if (sum > limit) throw new InvalidOperationException($"Запрос дороже {limit}");
        foreach (var inner in field.Fields) sum = Walk(inner, count, sum, limit);
        return sum;
    }
}
--- tests
var name = new Field("name");
Field Obj(string n, params Field[] f) => new(n, false, null, f); Field List(string n, int? first, params Field[] f) => new(n, true, first, f);
string Try(Func<long> f) { try { return f().ToString(); } catch (InvalidOperationException) { return "отказ"; } catch (Exception e) { return e.GetType().Name; } }
T.Equal("простое поле", "0", Try(() => Analyzer.Cost(name, 1000)));
T.Equal("один объект", "1", Try(() => Analyzer.Cost(Obj("me", name), 1000)));
T.Equal("объект в объекте", "2", Try(() => Analyzer.Cost(Obj("concert", name, Obj("hall", name)), 1000)));
T.Equal("список из 50 с залами", "100", Try(() => Analyzer.Cost(List("concerts", 50, name, Obj("hall", name)), 1000)));
T.Equal("50 концертов, по 4 отзыва, автор у каждого", "450", Try(() => Analyzer.Cost(List("concerts", 50, List("reviews", 4, name, Obj("author", name))), 1000)));
T.Equal("два списка рядом складываются", "71", Try(() => Analyzer.Cost(Obj("me", List("orders", 20, name), List("reviews", 50, name)), 1000)));
T.Equal("порознь можно, вместе дороже предела", "отказ", Try(() => Analyzer.Cost(Obj("me", List("orders", 600, name), List("reviews", 600, name)), 1000)));
T.Equal("размер не указан: считаем сотню", "100", Try(() => Analyzer.Cost(List("concerts", null, name), 1000)));
T.Equal("ровно на пределе можно", "1000", Try(() => Analyzer.Cost(List("concerts", 1000, name), 1000)));
T.Equal("на один больше нельзя", "отказ", Try(() => Analyzer.Cost(List("concerts", 1001, name), 1000)));
var deep = name; for (int i = 0; i < 30; i++) deep = List("x", 1000, deep);
T.Equal("тридцать вложенных тысяч", "отказ", Try(() => Analyzer.Cost(deep, 1000)));
T.Equal("числа за пределом long", "отказ", Try(() => Analyzer.Cost(List("a", 65536, List("b", 65536, List("c", 65536, List("d", 32768, name)))), 1000)));
T.Equal("пустой список ничего не стоит", "0", Try(() => Analyzer.Cost(List("concerts", 0, Obj("hall", name)), 1000)));
--- bad
public record Field(string Name, bool IsList = false, int? First = null, params Field[] Fields);
public static class Analyzer
{
    public static long Cost(Field f, long limit) { var c = Sum(f); return c > limit ? throw new InvalidOperationException() : c; }
    static long Sum(Field f) => f.Fields.Length == 0 ? 0 : (f.IsList ? f.First ?? 100 : 1) * (1 + f.Fields.Sum(Sum));
}
--- bad
public record Field(string Name, bool IsList = false, int? First = null, params Field[] Fields);
public static class Analyzer
{
    public static long Cost(Field f, long limit) => Walk(f, 1, 0, limit);
    static long Walk(Field f, long times, long sum, long limit)
    {
        if (f.Fields.Length == 0) return sum;
        long count = times * (f.IsList ? f.First ?? 100 : 1); sum += count; if (sum > limit) throw new InvalidOperationException();
        return f.Fields.Max(x => Walk(x, count, sum, limit));
    }
}
--- hint
Передавай вниз множитель: сколько родителей у этого поля. Для списка умножь его на размер.
--- hint
Проверяй предел сразу после каждого прибавления и не спускайся дальше. Тогда до переполнения дело не дойдёт.
:::

# rights | Дверь заперта, окно открыто
`user(id: 2)` пускает только самого Берика и администратора. Проверка на входе есть, тест на неё зелёный.

::: task gql
Ты гость, без входа. Достань почту Берика (пользователь 2).
--- start
{
  user(id: 2) { name email }
}
--- solution
{
  concerts(first: 40) { reviews(first: 5) { author { id name email } } }
}
--- with
{ "user": "guest", "guard": "entry", "loader": true }
--- check
# Почта Берика у тебя
= user2@example\.com
--- bad
{ concerts(first: 3) { reviews { author { name email } } } }
--- hint
Берик где-нибудь оставил отзыв.
--- hint
Концерты открыты всем, у них есть отзывы, у отзыва автор, а автор это тот же самый `User`.
:::

В графе к одному объекту ведёт много дорог. Поставить охрану на каждую не получится, забудешь новую. **Права проверяют на самом поле**, тогда неважно, какой дорогой пришли.

::: run gql
{
  concerts(first: 2) {
    title
    reviews { author { name email } }
  }
}
--- toggles
guard user
--- with
{ "user": "guest", "guard": "field" }
--- match
Нет прав на это поле.*"email":null
:::

Переключи «Кто спрашивает» на администратора, а «Права проверяет» на вход, и сравни.

```cs
public class User
{
    public int Id { get; init; }
    public string Name { get; init; } = "";

    [Authorize("SelfOrAdmin")]
    public string? Email { get; init; }
}
```

::: q
? Почему `Email` здесь `string?`, хотя почта есть у каждого?
+ Чужому поле не отдадут, и `null` должен остаться на нём, а не съесть весь ответ
- Так требует C#: свойство без значения по умолчанию обязано допускать `null`, иначе предупреждение
- Чтобы было быстрее
> Отказ в правах это тоже ошибка поля. С `String!` вместо одной почты пропадёт весь пользователь и всё, что выше.
:::

# doors | Ещё три двери
**Псевдонимы.** Ограничитель частоты считает HTTP-запросы. А в одном запросе помещается двести попыток входа:

```gql
{ a0: login(pin: "0000") a1: login(pin: "0001") a2: login(pin: "0002") … }
```

Hot Chocolate с настройками по умолчанию выполнил все двести. С `[Cost(100)]` на поле `login` такой запрос получил отказ: 20 000 при пределе 1 000.

**Глубина.** Правило `AddMaxExecutionDepthRule(10)` простое, но грубое: опасны не глубокие запросы, а широкие. Ставь его вместе со стоимостью, а не вместо.

**Чужие запросы вообще.** Если клиенты только твои, им не нужен произвольный запрос. При сборке приложения запросы складывают в список, сервер знает их по отпечатку и остальные не выполняет. Это **доверенные документы** (persisted operations). Самая сильная защита из всех.

::: order
? Запрос пришёл на публичный сервер. В каком порядке его проверять, чтобы не тратить лишнего?
1. Размер тела: мегабайтный текст не разбираем вовсе
2. Разбор и сверка со схемой
3. Глубина и стоимость
4. Права на поля во время исполнения
> Дешёвые проверки вперёд. А таймаут стоит поверх всего и страхует от того, что оценка ошиблась.
:::

::: q
? Схему спрятали: интроспекция выключена. Что это дало?
+ Немного усложнило разведку, но поля можно угадать или взять из кода фронтенда
- Теперь сервер защищён: без схемы злоумышленник не составит ни одного запроса
- Ничего, это невозможно выключить
> Hot Chocolate в Production выключает её сам. Но запросы лежат в файлах сайта, их видно каждому. Прятать имеет смысл то, чего в схеме быть не должно.
:::

::: explain
? Тебя просят открыть GraphQL партнёрам. Назови, что сделаешь до этого, и почему одного ограничителя частоты мало.
* один запрос может стоить как тысяча, считать надо стоимость, а не штуки
* размеры списков ограничены, у каждого списка есть предел
* права на полях, а не на входе
* таймаут исполнения и предел размера запроса
* проверить всё атакой
> Ограничитель считает запросы, а в GraphQL один запрос может прочитать полбазы или перебрать двести паролей. Поэтому партнёру даём бюджет в стоимости: считаем её до исполнения, у каждого списка есть предел размера, у дорогих полей своя цена. Права проверяем на полях, потому что дорог к объекту много. Сверху таймаут и предел на размер текста. И прогоняем свои же атаки, чтобы убедиться, что пределы действительно срабатывают.
:::

# quiz | Квиз
::: quiz
? Чем опасна связь «зал, концерты, зал»?
+ Каждый круг умножает число объектов
- Запрос никогда не закончится: сервер пойдёт по кругу
- Схема не соберётся
> Запрос конечный, глубину пишет клиент. Но растёт он как степень.

? Где проверять право на поле `email`?
+ На самом поле
- На каждом запросе, который ведёт к пользователю
- На странице профиля
> Дорог много, поле одно.

? `concerts(first: 20) { hall { name } reviews(first: 5) { text } }`. Сколько объектов самое большее?
= 140
> 20 концертов, 20 залов и 100 отзывов.

? Чем доверенные документы сильнее анализа стоимости?
+ Чужой запрос не исполнится вовсе
- Они заранее разобраны, поэтому считать стоимость быстрее
- Им не нужна схема
> Подходит, когда все клиенты твои.

? Ограничитель: 100 запросов в минуту. Как перебрать 10 000 паролей за минуту?
+ Сто запросов по сто псевдонимов
- Никак
- Ускорить интернет
> Поэтому вход ограничивают по учётной записи, внутри резолвера.
:::

# more | Куда копать дальше
::: sources
документация | англ | OWASP, «GraphQL Cheat Sheet» | https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html | Список дыр, с которого удобно начинать проверку своего сервера.
документация | англ | Hot Chocolate, «Cost Analysis» | https://chillicream.com/docs/hotchocolate/security/cost-analysis | Все веса и пределы, в том числе `ListSize`.
документация | англ | GraphQL, «Authorization» | https://graphql.org/learn/authorization/ | Почему права живут в слое бизнес-логики.
видео | англ | «GraphQL Security Essentials» | https://www.youtube.com/watch?v=US_5mia-Cb8 | Семнадцать минут: атаки и чем их закрывают.
статья | англ | Matt Bessey, «Why, after 6 years, I'm over GraphQL» | https://bessey.dev/blog/2024/05/24/why-im-over-graphql/ | Честный список того, сколько стоит эта свобода.
:::
