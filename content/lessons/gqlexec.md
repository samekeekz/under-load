title: Как исполняется запрос
about: GraphQL это не база и не магия. Это дерево маленьких функций, и у каждой своя цена.
min: 50
# case | Один адрес, любой ответ
Экрану «афиша» нужны название, зал и остаток мест. В REST это три адреса или один особый «для мобильного». В GraphQL клиент пишет, какие поля ему нужны, и получает ровно их.

::: run gql
{
  concerts {
    title
    hall { name }
    seatsLeft
  }
}
--- toggles
user
--- match
Полночный джаз.*Филармония
:::

Убери `seatsLeft`, добавь `price`. Открой «Схему магазина» под запросом: там всё, что можно спросить. Ошибись в названии поля и посмотри, кто тебя остановит.

::: q
? Запрос с несуществующим полем. Сколько раз сервер сходил в базу?
= 0
> Сначала запрос целиком сверяют со схемой и только потом исполняют. Опечатка не стоит базе ничего.
:::

# theory | Теория
GraphQL часто путают с базой данных или с заменой SQL. На деле это три вещи: **язык**, на котором клиент описывает нужную форму ответа, **схема**, в которой сервер перечислил всё, что можно спросить, и **исполнитель**, который обходит запрос и зовёт твои функции. Откуда функции берут данные, он не знает и знать не хочет.

## Три шага до данных
::: scheme Что происходит с запросом
node text 0,1 | Текст | строка и JSON
node parse 1,1 | Разбор | дерево полей
node check 2,1 | Проверка | по схеме
node run 3,1 | Исполнение | зовёт функции
node out 3,2 | Ответ | той же формы
node err 2,0 | Отказ | базу не тронули
wire text > parse
wire parse > check
wire check > run
wire check ~> err | не сошлось
wire run > out
> До исполнения запрос проходит два фильтра, и оба не стоят базе ничего. Опечатка, лишний аргумент, неверный тип отсекаются здесь.
:::

**Разбор** превращает текст в дерево. **Проверка** сверяет дерево со схемой: есть ли поля, те ли типы, все ли обязательные аргументы на месте. **Исполнение** идёт по дереву сверху вниз. Первые два шага для одного и того же текста повторяются, поэтому сервер держит разобранные запросы в памяти. Отсюда правило: значения передают **переменными**, а не вклеивают в текст. И кэш работает, и подставить лишнее нельзя.

## Схема это договор
Из чего она собрана:

| Вид | Что описывает | Пример |
|---|---|---|
| Объект | вещь с полями | `Concert` |
| Скаляр | простое значение | `Int`, `String`, `ID` |
| Перечисление | одно из списка | `OrderStatus` |
| Интерфейс | общие поля у разных | `Error { message }` |
| Объединение | один из нескольких типов | `BookResult` |
| Ввод | аргумент-объект | `BookInput` |

Восклицательный знак значит «пустым не бывает». `[Concert!]!` читается так: список есть всегда, и дыр в нём нет.

У схемы три входа: `Query` читает, `Mutation` меняет, `Subscription` слушает. Договор строгий: разойдись код и схема, и ошибка вылезет сразу. По этому же договору собирают типы для TypeScript, и клиент узнаёт об изменении при сборке, а не от людей.

## Резолвер
За каждым полем функция. Она получает родителя, аргументы и общий контекст запроса. Не написал её, сервер возьмёт свойство с тем же именем.

Важно, чего она **не** знает: сколько её соседей работает рядом и какие поля спросят внутри. Каждая честно делает своё. В этом сила (любую часть графа можно взять из другого места) и слабость: [N+1](#/lesson/dataloader) рождается именно здесь.

## Волны
Поля одного уровня сервер вправе звать одновременно. Поэтому время ответа зависит от **глубины**, а нагрузка на базу от **ширины**.

::: lanes Один запрос, три волны
time 0-24 мс
key work | поход в базу
key wait | ждёт родителя
Концерты | work 0-6 один
Залы | wait 0-6 | work 6-12 трое сразу
Отзывы | wait 0-6 | work 6-12 трое сразу
Авторы | wait 0-12 | work 12-18 шестеро
> Глубина три, волн три, а обращений тринадцать. Удвой число концертов, и время почти не вырастет, зато обращений станет вдвое больше.
:::

С мутациями иначе: верхние поля идут **по очереди**. `book` и `cancel` в одном запросе не поменяются местами. Но это не транзакция: первая уже сохранилась, вторая упала, назад первую никто не вернёт.

## Как это едет по HTTP
Обычно `POST` на один адрес, в теле `query`, `variables`, `operationName`. Запросы на чтение можно слать и через `GET`, мутации нельзя.

Если исполнение началось, ответ `200`, даже когда часть полей не удалась: ошибки лежат рядом, в `errors`. Поэтому наблюдать за GraphQL по кодам бесполезно, и поэтому же каждой операции дают **имя**: `query Afisha { … }`. Без имени в журнале и трассах все запросы на одно лицо.

## Чего он не делает
Не пишет SQL. Не проверяет права. Не кэширует. Не ограничивает жадных. Всё это решения сервера, и каждому посвящена своя глава. Зато он снимает спор «какие поля отдать этому экрану»: решает экран.

Выбирать в SQL только нужные колонки Hot Chocolate умеет, но включать это надо явно, и подходит оно там, где схема почти совпадает с таблицами.

## Частые заблуждения
| Говорят | На деле |
|---|---|
| GraphQL быстрее REST | он экономит поездки по сети, серверу работы больше |
| Он заменяет ORM | он зовёт твои функции, а в них всё тот же EF Core |
| Схема должна повторять таблицы | схема описывает, что нужно экранам |
| Версии больше не нужны | поля помечают `@deprecated` и следят, кто ими ещё пользуется |

::: asked
? Как исполняется запрос GraphQL?
> Разбор текста, проверка по схеме, обход дерева с вызовом резолверов. Поля одного уровня могут идти одновременно, верхние поля мутации строго по очереди.
? Что такое резолвер?
> Функция поля: получает родителя, аргументы, контекст, возвращает значение. Для обычных свойств её подставляет сервер.
? Чем union отличается от interface?
> У интерфейса есть общие поля, их можно спросить у любого варианта. У объединения общего нет, надо разбирать каждый тип через `... on`.
? Почему сервер отвечает 200 при ошибке?
> Часть полей могла получиться. Код говорит о доставке, а о полях говорит `errors` с путём до сломанного.
? Когда мутации в одном запросе выполняются атомарно?
> Сами по себе никогда. Гарантирован порядок, а не откат. Нужна атомарность, сделай одну мутацию с одной транзакцией.
:::

# tree | Дерево функций
За каждым полем стоит функция, [[resolver|резолвер]]. Она получает родителя и аргументы и возвращает значение. Сервер идёт по запросу сверху вниз и зовёт их.

::: trace Кто кого вызывает
| Что вызвано | Что получила функция | Что уже готово |
```gql
{
  concerts(first: 3) {
    title
    hall { name }
  }
}
```
@ 2 | `concerts` | аргумент `first: 3` | три концерта
Верхний уровень. Одна функция, одно обращение к базе.
@ 3 | `title` три раза | концерт | три названия
Поле уже лежит в объекте. Такой резолвер сервер подставляет сам, он ничего не стоит.
@ 4 | `hall` три раза | концерт, а в нём `hallId` | три зала
Функция не знает, что рядом зовут её же для соседних концертов. Каждая идёт в базу сама.
? Сколько обращений к базе вышло всего?
= 4
> Одно за концертами и по одному за каждым залом.
@ 4 | `name` три раза | зал | ответ собран
Дерево пройдено. JSON собирается той же формы, что и запрос.
:::

Проверь на живом сервере. Под ответом видно каждое обращение. **Волна** это один поход к базе и обратно: всё, что внутри волны, уходит одновременно.

::: run gql
{
  concerts(first: 3) {
    title
    hall { name }
    reviews(first: 2) { text author { name } }
  }
}
--- match
обращений 13, волн 3
:::

::: predict
? Поменяли `first: 3` на `first: 6`. Сколько будет волн?
+ 3
- 6
- 24
> Волны зависят от глубины запроса, а обращения от размера списков. Ширина растёт, глубина нет. Проверь выше.
:::

::: q
? А сколько станет обращений при `first: 6`?
= 25
> 1 за концертами, 6 за залами, 6 за отзывами, 12 за авторами. Вот она, беда следующей главы.
:::

# cs | То же на C#
В .NET сервер обычно пишут на **Hot Chocolate**. Схему он строит из классов: публичный метод становится полем, параметр аргументом.

```cs
public class Query
{
    public Task<List<Concert>> GetConcertsAsync(TicketsDb db, int first = 3, CancellationToken ct = default) =>
        db.Concerts.OrderBy(c => c.Date).Take(first).ToListAsync(ct);
}

[ExtendObjectType<Concert>]
public class ConcertFields
{
    public Task<Hall> GetHallAsync([Parent] Concert concert, TicketsDb db, CancellationToken ct) =>
        db.Halls.FirstAsync(h => h.Id == concert.HallId, ct);
}

builder.Services.AddGraphQLServer().AddQueryType<Query>().AddTypeExtension<ConcertFields>();
app.MapGraphQL();
```

`[Parent]` это тот самый родитель. `TicketsDb` приходит из DI. Приставка `Get` и хвост `Async` из имени поля уходят: получится `concerts` и `hall`.

Напиши такой исполнитель сам, и GraphQL перестанет быть загадкой.

::: task cs
Допиши `RunAsync`. На входе поле запроса, на выходе готовое значение.

- Найди резолвер по имени и вызови его с родителем.
- Если вложенных полей нет, верни значение как есть.
- Если есть, собери словарь «имя поля, значение». Для списка собери такой словарь на каждый элемент.
- `null` остаётся `null`, и пустое место внутри списка тоже.
- Соседние поля и элементы списка исполняй одновременно, а порядок в ответе сохрани.
--- start
public record Field(string Name, params Field[] Fields);

public class Executor(Dictionary<string, Func<object?, Task<object?>>> resolvers)
{
    public async Task<object?> RunAsync(Field field, object? parent)
    {
        var value = await resolvers[field.Name](parent);
        return value;
    }
}
--- solution
public record Field(string Name, params Field[] Fields);

public class Executor(Dictionary<string, Func<object?, Task<object?>>> resolvers)
{
    public async Task<object?> RunAsync(Field field, object? parent)
    {
        var value = await resolvers[field.Name](parent);
        if (field.Fields.Length == 0 || value is null) return value;
        if (value is IEnumerable<object?> list)
            return (await Task.WhenAll(list.Select(item => item is null ? Task.FromResult<Dictionary<string, object?>?>(null) : ObjectAsync(field, item)))).ToList();
        return await ObjectAsync(field, value);
    }

    async Task<Dictionary<string, object?>?> ObjectAsync(Field field, object value)
    {
        var values = await Task.WhenAll(field.Fields.Select(f => RunAsync(f, value)));
        return field.Fields.Zip(values).ToDictionary(x => x.First.Name, x => x.Second);
    }
}
--- tests
int now = 0, peak = 0, calls = 0;
async Task<object?> Slow(object? v) { calls++; now++; peak = Math.Max(peak, now); await Task.Delay(30); now--; return v; }
var halls = new[] { "Филармония", "Арена", "Подвал" };
var resolvers = new Dictionary<string, Func<object?, Task<object?>>>
{
    ["concerts"] = _ => Slow(new List<object> { 1, 2, 3 }), ["title"] = p => Task.FromResult<object?>($"концерт {p}"), ["hall"] = p => Slow($"зал {p}"),
    ["name"] = p => Task.FromResult<object?>(halls[int.Parse(((string)p!)[4..]) - 1]), ["one"] = _ => Slow(2), ["none"] = _ => Task.FromResult<object?>(null), ["empty"] = _ => Task.FromResult<object?>(new List<object>()), ["holes"] = _ => Task.FromResult<object?>(new List<object?> { 1, null, 3 }), ["price"] = p => Slow($"цена {p}"),
};
string Show(object? v) => v switch { null => "null", string s => s, IDictionary<string, object?> d => "{" + string.Join(", ", d.Select(x => x.Key + ": " + Show(x.Value))) + "}", System.Collections.IEnumerable l => "[" + string.Join("; ", l.Cast<object?>().Select(Show)) + "]", _ => v.ToString()! };
var run = new Executor(resolvers);
T.Equal("простое поле", "концерт 7", Show(await run.RunAsync(new("title"), 7)));
T.Equal("объект", "{title: концерт 2, hall: {name: Арена}}", Show(await run.RunAsync(new("one", new("title"), new Field("hall", new Field("name"))), null)));
now = peak = calls = 0;
T.Equal("список", "[{title: концерт 1, hall: {name: Филармония}}; {title: концерт 2, hall: {name: Арена}}; {title: концерт 3, hall: {name: Подвал}}]", Show(await run.RunAsync(new("concerts", new("title"), new Field("hall", new Field("name"))), null)));
T.Equal("вызовов с походом в базу", 4, calls);
T.Check("залы спрошены одновременно", peak == 3, $"в пике одновременно: {peak}");
T.Equal("null внутри не ломает ответ", "null", Show(await run.RunAsync(new("none", new Field("title")), null)));
now = peak = 0; await run.RunAsync(new("one", new Field("hall"), new Field("price")), null); T.Check("соседние поля спрошены одновременно", peak == 2, $"в пике одновременно: {peak}");
T.Equal("пустое место в списке", "[{title: концерт 1}; null; {title: концерт 3}]", Show(await run.RunAsync(new("holes", new Field("title")), null)));
T.Equal("пустой список", "[]", Show(await run.RunAsync(new("empty", new Field("title")), null)));
--- bad
public record Field(string Name, params Field[] Fields);
public class Executor(Dictionary<string, Func<object?, Task<object?>>> resolvers)
{
    public async Task<object?> RunAsync(Field field, object? parent)
    {
        var value = await resolvers[field.Name](parent);
        if (field.Fields.Length == 0 || value is null) return value;
        if (value is IEnumerable<object> list) { var all = new List<object?>(); foreach (var x in list) all.Add(await Obj(field, x)); return all; }
        return await Obj(field, value);
    }
    async Task<object?> Obj(Field field, object v) { var d = new Dictionary<string, object?>(); foreach (var f in field.Fields) d[f.Name] = await RunAsync(f, v); return d; }
}
--- bad
public record Field(string Name, params Field[] Fields);

public class Executor(Dictionary<string, Func<object?, Task<object?>>> resolvers)
{
    public async Task<object?> RunAsync(Field field, object? parent)
    {
        var value = await resolvers[field.Name](parent);
        if (field.Fields.Length == 0 || value is null) return value;
        if (value is IEnumerable<object?> list)
            return (await Task.WhenAll(list.Select(item => item is null ? Task.FromResult<Dictionary<string, object?>?>(null) : ObjectAsync(field, item)))).ToList();
        return await ObjectAsync(field, value);
    }

    async Task<Dictionary<string, object?>?> ObjectAsync(Field field, object value)
    {
        var d = new Dictionary<string, object?>(); foreach (var f in field.Fields) d[f.Name] = await RunAsync(f, value); return d;
    }
}
--- hint
Вынеси сборку одного объекта в отдельный метод. Тогда список это «вызвать его для каждого элемента».
--- hint
`Task.WhenAll` возвращает результаты в том же порядке, в каком получил задачи. `field.Fields.Zip(values)` соединит имена со значениями.
:::

# parallel | Что идёт одновременно
Поля запроса сервер вправе исполнять одновременно. А поля **мутации** на верхнем уровне строго по очереди: иначе «спиши» и «отмени» могли бы поменяться местами.

::: run gql
mutation {
  first: book(concertId: 1, seats: 2) { ... on Booked { order { id } } }
  second: book(concertId: 4, seats: 1) { ... on Booked { order { id } } }
}
--- with
{ "user": "alia" }
--- match
"first":\{"order":\{"id":"504"\}\},"second":\{"order":\{"id":"505"\}\}.*\n.*волн 4
:::

`first` и `second` это **псевдонимы**: без них два поля `book` в одном ответе не ужились бы.

::: bug
? Резолверы Hot Chocolate. Под нагрузкой: «A second operation was started on this context instance». Где строка-причина?
```cs
builder.Services.AddDbContext<TicketsDb>(o => o.UseNpgsql(cs));
builder.Services.AddSingleton(sp => sp.CreateScope().ServiceProvider.GetRequiredService<TicketsDb>());
builder.Services.AddGraphQLServer()
    .AddQueryType<Query>()
    .AddTypeExtension<ConcertFields>();
```
= 2
* Резолверы работают одновременно. Сколько у них контекстов на всех?
> Один `DbContext` на всё приложение, а он умеет вести только один запрос за раз. Залы трёх концертов спрашивают его сразу втроём. Каждому резолверу нужен свой контекст: возьми `AddDbContextFactory` или оставь обычную регистрацию, тогда Hot Chocolate выдаст каждому резолверу запроса свою область DI.
:::

::: explain
? Коллега говорит: «GraphQL это язык запросов к базе, он сам напишет нужный SQL». Поправь его.
* GraphQL ничего не знает о базе
* за каждым полем функция, которую пишем мы
* что она делает (SQL, соседний сервис, кэш), решаем мы
* цена запроса это сумма вызванных функций
> GraphQL описывает, какие поля можно спросить, и вызывает за каждым полем нашу функцию. Откуда она берёт данные, ему всё равно: из базы, из кэша или от соседнего сервиса. SQL он не пишет. Поэтому один невинный запрос может вызвать тысячу функций и столько же обращений к базе, и следить за этим наша работа.
:::

# quiz | Квиз
::: quiz
? Что происходит раньше: проверка по схеме или вызов резолверов?
+ Проверка всего запроса
- Вызов резолверов верхнего уровня
> Неверный запрос до твоего кода не доходит.

? От чего зависит число волн?
+ От глубины запроса
- От длины списков
- От числа клиентов
> Следующий уровень можно спросить только когда готов предыдущий.

? Что получает резолвер поля `hall` у концерта?
+ Сам концерт и аргументы поля
- Весь запрос и всю базу
- Только номер зала
> Родитель плюс аргументы. Остальное приходит из DI.

? Как исполняются поля верхнего уровня у мутации?
+ По очереди, в том порядке, как написаны
- Одновременно
- В случайном порядке
> Это требование спецификации.

? `concerts(first: 10) { hall { name } }` без объединения запросов. Сколько обращений к базе?
= 11
> Одно за списком и десять за залами.
:::

# gist | Конспект
- GraphQL это язык, схема и исполнитель. Данные добывают твои функции.
- Разбор, проверка, исполнение. Первые два не трогают базу.
- Значения передавай переменными, операциям давай имена.
- `!` значит «пустым не бывает».
- Резолвер знает родителя и аргументы, но не знает соседей.
- Время зависит от глубины, нагрузка на базу от ширины.
- Верхние поля мутации идут по очереди, но это не транзакция.
- 200 не значит успех: смотри `errors`.
- Права, кэш, пределы и SQL остаются на тебе.
- Каждому параллельному резолверу свой `DbContext`.

# more | Куда копать дальше
::: sources
документация | англ | GraphQL, «Execution» | https://graphql.org/learn/execution/ | Как обходится дерево, от авторов языка.
документация | англ | Спецификация GraphQL | https://spec.graphql.org/September2025/ | Глава 6 короткая и точная: в ней порядок исполнения и правила для null.
документация | англ | Hot Chocolate, «Resolvers» | https://chillicream.com/docs/hotchocolate/resolvers | Все способы написать резолвер на C#.
видео | англ | The GraphQL Documentary | https://www.youtube.com/watch?v=783ccP__No8 | Полчаса о том, зачем его придумали.
инструмент | англ | GraphiQL | https://github.com/graphql/graphiql | Окно для запросов с подсказками, стоит почти на каждом сервере.
:::
