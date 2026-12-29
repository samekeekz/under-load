title: Трассировка и контрактные тесты
about: Кто из семи сервисов тормозит, где оборвалась нить и как не сломать соседа, не запуская весь зоопарк.
min: 45
# case | Все быстрые, а страница три секунды
Семь команд, у каждой свой график, и на каждом всё зелёное. Страница при этом открывается три секунды. Каждый показывает своё время и говорит: «не мы».

::: sim waterfall {"cases":["timeout","inner","gap"]}
Найди виновного в каждой трассе.
:::

[[trace|Трасса]] складывает рассказ из кусков, которые прислали разные сервисы. Соединяет их один номер. Потеряли номер по дороге, и рассказ распался.

# thread | Нить через сеть
Сервис передаёт соседу строку, заголовок **`traceparent`**:

```text
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             версия  номер всей трассы              мой номер        записывать
```

Сосед начинает свой кусок с тем же номером трассы и пишет, что его родитель `00f067aa…`. `HttpClient` и ASP.NET Core делают это сами.

::: run cs
using System.Diagnostics;

using var source = new ActivitySource("shop");
using var listener = new ActivityListener { ShouldListenTo = _ => true, Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllDataAndRecorded };
ActivitySource.AddActivityListener(listener);

string header;
using (var order = source.StartActivity("заказы: POST /orders")!)
{
    header = order.Id!;                                   // это и есть traceparent
    Console.WriteLine($"заказы   трасса {order.TraceId.ToString()[..6]}…  родитель нет");
}

// другой процесс: из сети пришла только строка
var parent = ActivityContext.Parse(header, null);
using (var pay = source.StartActivity("оплата: списать", ActivityKind.Server, parent)!)
    Console.WriteLine($"оплата   та же трасса: {header.Contains(pay.TraceId.ToString())}, родитель заказы: {header.Contains(pay.ParentSpanId.ToString())}");

using (var lost = source.StartActivity("письма: отправить", ActivityKind.Consumer)!)
    Console.WriteLine($"письма   та же трасса: {header.Contains(lost.TraceId.ToString())}");
--- match
та же трасса: True, родитель заказы: True\nписьма   та же трасса: False
:::

Письма потерялись: им не передали заголовок. Так бывает там, где между сервисами не HTTP.

::: q
? В каких местах нить рвётся чаще всего?
+ Сообщение в Kafka: заголовок надо положить и достать самому или поставить библиотеку
+ Таблица outbox: отправитель читает её позже, в другой трассе
- Обычный вызов через `HttpClient`
> Для outbox заведи колонку `traceparent` и положи туда `Activity.Current?.Id`. Отправитель восстановит нить, даже если пройдёт час.
:::

::: bug
? Обработчик Kafka. Трассы писем всегда состоят из одного куска. Где исправить?
```cs
var record = consumer.Consume(ct);
var parent = record.Message.Headers.TryGetLastBytes("traceparent", out var raw)
    ? ActivityContext.Parse(Encoding.UTF8.GetString(raw), null) : default;
using var span = source.StartActivity("письма: отправить", ActivityKind.Consumer);
span?.SetTag("order.id", record.Message.Key);
await mail.SendAsync(record.Message.Value, ct);
```
= 4
* Достали и не использовали.
> Родителя прочли, а в `StartActivity` не передали. Нужен третий аргумент: `StartActivity("письма: отправить", ActivityKind.Consumer, parent)`.
:::

# own | Чьё это время
Длинный кусок не обязательно виноват: он мог ждать других. Смотрят на **собственное время**: длина минус то, что закрыто детьми.

::: task cs
Напиши `Own`: собственное время каждого куска. Дети могут идти одновременно и перекрываться: общий отрезок вычитай один раз. Ребёнок может закончиться позже родителя (письмо ушло в фон): лишнее не считай.
--- start
public record Span(string Id, string? Parent, int From, int To);

public static class Trace
{
    public static Dictionary<string, int> Own(List<Span> spans) =>
        spans.ToDictionary(s => s.Id, s => s.To - s.From - spans.Where(c => c.Parent == s.Id).Sum(c => c.To - c.From));
}
--- solution
public record Span(string Id, string? Parent, int From, int To);

public static class Trace
{
    public static Dictionary<string, int> Own(List<Span> spans)
    {
        var children = spans.ToLookup(s => s.Parent);
        return spans.ToDictionary(s => s.Id, s =>
        {
            int covered = 0, end = s.From;
            foreach (var c in children[s.Id].OrderBy(c => c.From))
            {
                int from = Math.Max(c.From, end), to = Math.Min(c.To, s.To);
                if (to > from) { covered += to - from; end = to; }
            }
            return s.To - s.From - covered;
        });
    }
}
--- tests
string Own(params Span[] s) { try { return string.Join(" ", Trace.Own([.. s]).OrderBy(x => x.Key).Select(x => $"{x.Key}={x.Value}")); } catch (Exception e) { return e.GetType().Name; } }
T.Equal("один кусок", "a=100", Own(new Span("a", null, 0, 100)));
T.Equal("ребёнок внутри", "a=30 b=70", Own(new("a", null, 0, 100), new("b", "a", 20, 90)));
T.Equal("двое по очереди", "a=20 b=30 c=50", Own(new("a", null, 0, 100), new("b", "a", 10, 40), new("c", "a", 40, 90)));
T.Equal("двое одновременно", "a=20 b=60 c=70", Own(new("a", null, 0, 100), new("b", "a", 10, 70), new("c", "a", 20, 90)));
T.Equal("один внутри другого, порядок записи любой", "a=20 b=80 c=10", Own(new("c", "a", 30, 40), new("b", "a", 10, 90), new("a", null, 0, 100)));
T.Equal("фоновое письмо кончилось позже", "a=80 b=300", Own(new("a", null, 0, 100), new("b", "a", 80, 380)));
T.Equal("ребёнок начался после конца родителя", "a=100 b=50", Own(new("a", null, 0, 100), new("b", "a", 150, 200)));
T.Equal("внуки вычитаются у детей, не у дедов", "a=10 b=10 c=80", Own(new("a", null, 0, 100), new("b", "a", 5, 95), new("c", "b", 10, 90)));
--- bad
public record Span(string Id, string? Parent, int From, int To);
public static class Trace
{
    public static Dictionary<string, int> Own(List<Span> spans) => spans.ToDictionary(s => s.Id, s => { int covered = 0, end = s.From; foreach (var c in spans.Where(c => c.Parent == s.Id).OrderBy(c => c.From)) { covered += Math.Max(0, c.To - Math.Max(c.From, end)); end = Math.Max(end, c.To); } return s.To - s.From - covered; });
}
--- hint
Отсортируй детей по началу и веди правый край уже закрытого. Новый ребёнок добавляет только то, что правее этого края.
:::

# sample | Все трассы не сохранить
Тысяча запросов в секунду по тридцать кусков это два с половиной миллиарда записей в день. Хранят часть.

| | Решаем в начале | Решаем в конце |
|---|---|---|
| Как | сервис кидает монету и пишет решение в `traceparent` | сборщик держит трассу минуту и смотрит, стоит ли она того |
| Плюс | дёшево | медленные и упавшие сохраним все |
| Минус | редкая ошибка почти наверняка потеряна | сборщику нужна память и вся трасса на одном узле |

::: q
? Храним 1 % трасс, решая в начале. Ошибка случается 20 раз в день. Сколько примеров останется за день?
= 0,2
> Один пример в пять дней. Для частых и медленных запросов процента хватит, для редких ошибок нужен выбор в конце.
:::

::: q
? Почему решение принимает первый сервис, а не каждый сам?
+ Иначе от трассы останутся случайные клочки
- Так быстрее: остальным не нужно считать вероятность
- Остальные не умеют
> Последние две цифры `traceparent` это и есть решение: `01` записываем, `00` нет.
:::

::: note Номер трассы в ответе
Верни его клиенту в заголовке и покажи на экране ошибки. Человек пришлёт снимок, и ты откроешь ровно его запрос, а не «что-то около шести вечера».
:::

# contract | Не сломать соседа
Каталог переименовал `price` в `basePrice`. Его тесты зелёные, а заказы упали. Поднимать все семь сервисов ради каждой проверки долго и ненадёжно: в таком стенде всегда что-нибудь лежит.

[[contract-test|Контрактный тест]] делает иначе. Потребитель записывает, что именно он спрашивает и какие поля читает. Поставщик в своей сборке проигрывает эту запись на себе.

::: order
? Как это идёт по шагам?
1. Заказы пишут тест: «спрошу `/concerts/7`, мне нужны `id` и число `price`»
2. Из теста получается файл контракта
3. Файл попадает в общее место, где его видит каталог
4. Каталог в своей сборке отвечает на запрос из файла и сверяет ответ
5. Сборка каталога краснеет до выкатки, если поле пропало
> Поэтому и называется «ведомый потребителем»: поставщик узнаёт, что именно от него нужно, а остальное меняет свободно.
:::

::: task cs
Напиши сверку. Контракт это пример ответа: важны имена и **виды** значений, а не сами значения. Верни список расхождений вида `price: нет поля` или `hall.id: ждали число, пришла строка`.

- Лишние поля в ответе допустимы.
- Вложенные объекты сверяй так же, путь пиши через точку.
- Для списка сверь каждый элемент ответа с первым элементом примера, путь `seats[2].row`. Пустой список в ответе допустим.
- Виды: строка, число, логическое, объект, список, пусто. Слово «пришла» или «пришёл» ставь по роду: пришла строка, пришёл объект, пришло число.
- Если не сошёлся сам ответ целиком, путь для него `ответ`.
--- start
using System.Text.Json.Nodes;
using System.Text.Json;

public static class Contract
{
    public static List<string> Compare(string sample, string answer)
    {
        return sample == answer ? [] : ["ответ отличается"];
    }
}
--- solution
using System.Text.Json.Nodes;
using System.Text.Json;

public static class Contract
{
    public static List<string> Compare(string sample, string answer)
    {
        List<string> found = [];
        Walk("", JsonNode.Parse(sample), JsonNode.Parse(answer), found);
        return found;
    }

    static void Walk(string path, JsonNode? want, JsonNode? got, List<string> found)
    {
        if (Kind(want) != Kind(got))
        {
            found.Add($"{(path == "" ? "ответ" : path)}: ждали {Kind(want)}, {(Kind(got) is "строка" ? "пришла" : Kind(got) is "объект" or "список" ? "пришёл" : "пришло")} {Kind(got)}");
            return;
        }
        if (want is JsonObject fields)
            foreach (var (name, value) in fields)
            {
                var full = path == "" ? name : $"{path}.{name}";
                if (((JsonObject)got!).TryGetPropertyValue(name, out var inner)) Walk(full, value, inner, found);
                else found.Add($"{full}: нет поля");
            }
        else if (want is JsonArray { Count: > 0 } list)
            for (int i = 0; i < ((JsonArray)got!).Count; i++) Walk($"{path}[{i}]", list[0], got[i], found);
    }

    static string Kind(JsonNode? node) => node?.GetValueKind() switch
    {
        null or JsonValueKind.Null => "пусто",
        JsonValueKind.String => "строка",
        JsonValueKind.Number => "число",
        JsonValueKind.True or JsonValueKind.False => "логическое",
        JsonValueKind.Array => "список",
        _ => "объект",
    };
}
--- tests
const string Sample = """{ "id": 7, "title": "Джаз", "price": 5000, "open": true, "hall": { "id": 1, "name": "Арена" }, "seats": [{ "row": 1, "free": true }] }""";
string Go(string answer) { try { var f = Contract.Compare(Sample, answer); return f.Count == 0 ? "совпало" : string.Join("; ", f.Order()); } catch (Exception e) { return "упал: " + e.GetType().Name; } }
T.Equal("другие значения, те же виды", "совпало", Go("""{ "id": 9, "title": "Рок", "price": 12.5, "open": false, "hall": { "id": 3, "name": "Клуб" }, "seats": [{ "row": 4, "free": false }, { "row": 5, "free": true }] }"""));
T.Equal("лишние поля", "совпало", Go("""{ "id": 9, "title": "Рок", "price": 1, "open": true, "city": "Алматы", "hall": { "id": 3, "name": "Клуб", "size": 90 }, "seats": [] }"""));
T.Equal("цену переименовали", "price: нет поля", Go("""{ "id": 9, "title": "Рок", "basePrice": 1, "open": true, "hall": { "id": 3, "name": "Клуб" }, "seats": [] }"""));
T.Equal("номер зала стал строкой", "hall.id: ждали число, пришла строка", Go("""{ "id": 9, "title": "Рок", "price": 1, "open": true, "hall": { "id": "3", "name": "Клуб" }, "seats": [] }"""));
T.Equal("сломан третий элемент списка", "seats[2].row: нет поля", Go("""{ "id": 9, "title": "Рок", "price": 1, "open": true, "hall": { "id": 3, "name": "Клуб" }, "seats": [{ "row": 1, "free": true }, { "row": 2, "free": true }, { "free": true }] }"""));
T.Equal("две беды сразу", "open: нет поля; title: ждали строка, пришло пусто", Go("""{ "id": 9, "title": null, "price": 1, "hall": { "id": 3, "name": "Клуб" }, "seats": [] }"""));
T.Equal("вместо объекта список", "ответ: ждали объект, пришёл список", Go("[]"));
--- bad
using System.Text.Json.Nodes; using System.Text.Json;
public static class Contract
{
    public static List<string> Compare(string sample, string answer) { List<string> f = []; Walk("", JsonNode.Parse(sample)!.AsObject(), JsonNode.Parse(answer)!.AsObject(), f); return f; }
    static void Walk(string p, JsonObject want, JsonObject got, List<string> f) { foreach (var (n, v) in want) { if (!got.ContainsKey(n)) f.Add($"{p}{n}: нет поля"); else if (v is JsonObject o) Walk(p + n + ".", o, got[n]!.AsObject(), f); } }
}
--- hint
Один рекурсивный метод: путь, ожидаемый узел, пришедший узел. Сначала сравни виды, потом иди внутрь.
--- hint
`TryGetPropertyValue` отличает «поля нет» от «поле есть, и в нём null».
:::

Готовый инструмент это **Pact**: он делает файл из теста потребителя и умеет отвечать на вопрос «можно ли мне выкатиться прямо сейчас».

::: explain
? Зачем контрактные тесты, если есть сквозные на общем стенде?
* сквозной стенд медленный, хрупкий, и виноватого искать долго
* контракт проверяется в сборке каждого сервиса отдельно
* поставщик видит, какие поля кому нужны, и смело меняет остальные
* пара сквозных на главный путь всё равно остаётся
> На общем стенде должны одновременно жить семь сервисов, и красный тест чаще значит «кто-то лежит», чем «я сломал». Контракт проверяется без соседей: потребитель записал, что ему нужно, поставщик сверяет это в своей сборке за секунды и узнаёт о поломке до выкатки. Заодно видно, какие поля никто не читает. Один-два сквозных теста на покупку я бы оставил: контракт не проверит, что всё вместе имеет смысл.
:::

# quiz | Квиз
::: quiz
? Что переносит `traceparent`?
+ Номер трассы, номер родителя и решение, записывать ли
- Имена всех сервисов, через которые прошёл запрос
- Имя пользователя
> Одна короткая строка. Куски каждый сервис отправляет в хранилище сам.

? Кусок длится 900 мс, внутри него два дочерних: с 100 по 500 мс и с 300 по 800 мс. Сколько у него своих миллисекунд?
= 200
> Дети закрыли отрезок со 100 по 800, это 700 мс.

? Как сохранить все трассы с ошибками, не храня остальные?
+ Решать в конце, когда трасса собрана
- Увеличить долю до 10 %
- Писать ошибки в журнал и искать трассу по времени
> В начале ещё неизвестно, чем кончится.

? Кто пишет контракт?
+ Потребитель
- Поставщик
- Архитектор
> Только он знает, что ему на самом деле нужно.

? Поставщик добавил новое поле. Что покажет контрактный тест?
+ Ничего, это допустимо
- Ошибку: ответ больше не совпадает с примером
> Ошибкой было бы пропавшее поле или другой вид значения.
:::

# more | Куда копать дальше
::: sources
документация | англ | OpenTelemetry для .NET | https://opentelemetry.io/docs/languages/dotnet/ | Подключение, свои куски, отправка.
документация | англ | W3C, «Trace Context» | https://www.w3.org/TR/trace-context/ | Что значит каждый знак в `traceparent`.
видео | англ | Milan Jovanović, «A practical introduction to OpenTelemetry for .NET developers» | https://www.youtube.com/watch?v=HrRrJ5wTtdk | Четырнадцать минут, всё на .NET и с готовой панелью.
инструмент | англ | Pact | https://docs.pact.io/ | Контрактные тесты, есть библиотека для .NET.
статья | англ | Martin Fowler, «Consumer-Driven Contracts» | https://martinfowler.com/articles/consumerDrivenContracts.html | Идея целиком, без инструмента.
:::
