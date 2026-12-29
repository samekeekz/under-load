title: Как исполняется запрос
about: GraphQL это не база и не магия. Это дерево маленьких функций, и у каждой своя цена.
min: 40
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

# more | Куда копать дальше
::: sources
документация | англ | GraphQL, «Execution» | https://graphql.org/learn/execution/ | Как обходится дерево, от авторов языка.
документация | англ | Спецификация GraphQL | https://spec.graphql.org/September2025/ | Глава 6 короткая и точная: в ней порядок исполнения и правила для null.
документация | англ | Hot Chocolate, «Resolvers» | https://chillicream.com/docs/hotchocolate/resolvers | Все способы написать резолвер на C#.
видео | англ | The GraphQL Documentary | https://www.youtube.com/watch?v=783ccP__No8 | Полчаса о том, зачем его придумали.
инструмент | англ | GraphiQL | https://github.com/graphql/graphiql | Окно для запросов с подсказками, стоит почти на каждом сервере.
:::
