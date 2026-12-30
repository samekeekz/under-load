title: Подписки, федерация, сравнение с REST и gRPC
about: Как сервер сам пишет клиенту, как пять команд держат одну схему и когда GraphQL брать не стоит.
min: 55
# subs | Сервер пишет первым
Человек смотрит на схему зала, а места раскупают. Спрашивать каждую секунду дорого. **Подписка** держит соединение открытым, и сервер шлёт изменения сам.

```gql
subscription {
  onSeatTaken(concertId: 7) { row seat }
}
```

```cs
public class Subscription
{
    [Subscribe, Topic("seats-{concertId}")]
    public Seat OnSeatTaken(int concertId, [EventMessage] Seat seat) => seat;
}

// где-то в продаже, после commit
await events.SendAsync($"seats-{concertId}", seat, ct);

builder.Services.AddGraphQLServer().AddSubscriptionType<Subscription>().AddInMemorySubscriptions();
app.UseWebSockets();
```

Ходит это через WebSocket или через SSE, обычный долгий ответ HTTP. SSE проще пустить через прокси: это обычный HTTP. Две строки в nginx всё же понадобятся: `proxy_buffering off`, иначе события копятся в буфере, и `proxy_read_timeout` больше минуты, иначе тихое соединение оборвут.

::: predict
? Запустили второй экземпляр сервиса. Половина людей перестала видеть занятые места. Почему?
- WebSocket не работает с двумя серверами
+ Событие опубликовали в памяти одного сервера, а подписчик сидит на другом
- Балансировщик отдаёт событие только одному серверу, второй про него не знает и молчит
> `AddInMemorySubscriptions` это почта внутри одного процесса. Нескольким экземплярам нужна общая: `AddRedisSubscriptions`, она работает на Redis Pub/Sub.
:::

::: q
? Телефон был в тоннеле минуту. Что с событиями за это время?
+ Потеряны: Pub/Sub никому ничего не хранит
- Придут все разом, когда связь вернётся
- Придут дважды
> После восстановления связи клиент сначала перечитывает состояние обычным запросом и только потом слушает изменения. Подписка это ускоритель, а не источник правды.
:::

# theory | Теория
В этой главе три вопроса, которые обычно задают вместе: как серверу говорить первым, как держать одну схему, когда команд много, и что вообще выбрать для связи.

## Когда серверу есть что сказать
Способов узнать о новом четыре, и отличаются они тем, кто держит соединение.

| Способ | Как работает | Когда брать |
|---|---|---|
| Опрос | клиент спрашивает раз в N секунд | хватает свежести в полминуты |
| Долгий опрос | сервер держит вопрос, пока нечего сказать | старые сети и прокси |
| SSE | один долгий ответ, сервер дописывает | только от сервера к клиенту |
| WebSocket | канал в обе стороны | чат, игра, совместная правка |

Подписка GraphQL это описание того, **что** слать, а везут её SSE или WebSocket.

За открытые соединения платят памятью и сложностью: их надо пересаживать при выкатке, а событие должно попасть на тот сервер, где сидит нужный человек. Поэтому между серверами ставят общую рассылку, чаще всего Redis Pub/Sub.

Рассылка **не хранит**: кого не было на связи, тот пропустил. Отсюда правило: сначала прочитай состояние, потом слушай изменения, после обрыва начни сначала. Так же устроены [уведомления](#/lesson/notifications).

## Одна схема, много команд
Пока команда одна, хватает одного сервера GraphQL. Когда их пять, все правят одну схему и ждут друг друга при выкатке. [[federation|Федерация]] делит **владение**, сохраняя клиенту единый граф.

::: scheme Кто чем владеет
node cl 0,1 | Клиент | один запрос
node gw 1,1 | Шлюз | план запроса
node a 3,0 | Концерты | название, дата
node b 3,1 | Отзывы | оценка, текст
node c 3,2 | Места | остаток
node reg 1,2 | Общая схема | из трёх частей
wire cl > gw
wire gw > a
wire gw > b
wire gw > c
wire reg > gw
> Объект `Concert` один, а поля у него от трёх команд. Склеивают их по ключу `id`.
:::

Три понятия, на которых всё держится:

- **Сущность:** тип, который описан в нескольких сервисах и находится по ключу.
- **Сборка схемы:** части складывают в одну и проверяют, что они не спорят. Делают это до выкатки, в CI.
- **План запроса:** шлюз решает, кого спросить, в каком порядке и что можно спросить одновременно.

::: lanes План одного запроса
time 0-60 мс
key work | сервис отвечает
key wait | ждёт ключи
Концерты | work 0-20 даёт номера
Отзывы | wait 0-20 | work 20-45
Места | wait 0-20 | work 20-35
> Отзывы и места спросили одновременно, но только после концертов: без номеров спрашивать не о чем. Каждая зависимость между сервисами это ещё одна ступенька.
:::

Чем платят: шлюз стоит на пути у всех, одно поле может добавить лишний поход, а медленный сервис тормозит чужие экраны. Поэтому у каждого соседа срок, а поля на границе могут быть пустыми. Для обмена между разными реализациями общий стандарт пишет рабочая группа GraphQL Foundation, а пока Apollo Federation и Fusion устроены похоже, но не одинаково.

## REST, gRPC, GraphQL
Выбирают не по скорости, а по тому, **кто на другом конце**.

- **Незнакомые люди, открытые данные, CDN:** REST. Его понимают все, а кэш бесплатный.
- **Свои сервисы между собой:** gRPC. Договор в `.proto`, двоичный формат, срок на вызов, потоки в обе стороны.
- **Свои экраны, разные и меняющиеся:** GraphQL. Клиент сам берёт нужное, поездок по сети меньше.

Они спокойно живут вместе: наружу GraphQL, внутри gRPC, для партнёров REST.

А если событие можно обработать позже, не нужен ни один из трёх: нужна [очередь](#/lesson/sync-async).

## Когда GraphQL лишний
Один клиент и один сервис. Простые формы «создать, показать, поправить». Публичные страницы, где всё решает кэш. Файлы. Во всех этих случаях ты заплатишь за стоимость запросов, загрузчики и права на полях, а получишь то же самое, что дал бы REST с тремя адресами.

## Частые заблуждения
| Говорят | На деле |
|---|---|
| Подписка гарантирует доставку | пропущенное за время обрыва потеряно |
| Федерация нужна микросервисам | она нужна нескольким командам с общим графом |
| gRPC быстрее, значит, лучше везде | браузеру нужен посредник, а глазами его не прочесть |
| GraphQL нельзя кэшировать | можно, через доверенные документы и `GET` |

::: asked
? Чем SSE отличается от WebSocket?
> SSE это обычный ответ HTTP, который не кончается: только от сервера, зато браузер переподключится сам. WebSocket двусторонний, но требует отдельной поддержки у прокси.
? Как масштабировать подписки?
> Соединение держит один сервер, событие рождается на другом. Между ними общая рассылка: Redis Pub/Sub или брокер.
? Что такое федерация GraphQL?
> Несколько сервисов описывают части одной схемы, шлюз собирает их, строит план запроса и склеивает ответы по ключам.
? REST, gRPC или GraphQL?
> Наружу и под кэш REST, между своими сервисами gRPC, для своих разнообразных экранов GraphQL. Смотрю, кто клиент и кто решает, что в ответе.
? Чем опасен шлюз?
> Общая точка отказа и лишние походы. Нужны несколько копий, сроки на соседей и право полей быть пустыми.
:::

# fed | Одна схема на пять команд
Концерты ведёт одна команда, отзывы другая, места третья. Клиент хочет один запрос. [[federation|Федерация]] собирает из частей общую схему: перед сервисами стоит шлюз, он знает, у кого какое поле.

```gql
# сервис каталога                       # сервис отзывов
type Concert @key(fields: "id") {       type Concert @key(fields: "id") {
  id: ID!                                 id: ID!
  title: String!                          reviews: [Review!]!
}                                       }
```

Один и тот же `Concert` описан в двух местах, и каждый сервис отдаёт только своё. Склеивают их по ключу.

::: trace План шлюза
| Шлюз | Каталог | Отзывы |
```gql
{
  concerts(first: 3) {
    title
    reviews { stars }
  }
}
```
@ 2,3 | «это каталог» | `concerts(first: 3) { id title }` | ждёт
Шлюз разделил запрос. Поле `id` он добавил сам: без ключа склеить нечем.
@ 2,3 | собирает ключи | вернул 3 концерта | ждёт
Второй сервис спросить раньше нельзя: ещё неизвестно, про какие концерты.
? Сколько запросов получит сервис отзывов?
= 1
> Шлюз поступает как DataLoader: все ключи одним запросом. В Apollo Federation для этого есть служебное поле `_entities`, в Fusion на .NET ту же работу делают обычные поля поиска по ключу, помеченные `[Lookup]`.
@ 4 | «это отзывы» | готов | `_entities(ключи: 1, 2, 3) { reviews { stars } }`
Пачка из трёх ключей.
@ 2,3,4 | склеил по `id` | готов | вернул отзывы
Клиент получил один ответ и не знает, что сервисов два.
:::

::: q
? Сервис отзывов лежит. Что должен увидеть клиент?
+ Концерты с названиями и ошибку про отзывы
- Ошибку вместо всего
- Концерты со старыми отзывами из кэша шлюза, без ошибки
> Если `reviews` может быть `null`. С восклицательным знаком одна чужая служба обрушит весь экран. На границах сервисов `!` особенно дорог.
:::

Собери такую склейку руками.

::: task cs
Допиши шлюз. `concerts` отдаёт концерты, `reviews` получает номера и отдаёт средние оценки.

- Оценки спрашивай одним запросом на все концерты.
- Порядок концертов сохрани.
- Для концерта без отзывов оценки в ответе нет: `Stars` остаётся `null`.
- Служба отзывов упала или не ответила за `timeout`: отдай концерты без оценок и добавь в `Errors` строку «отзывы недоступны». И отмени сам запрос: иначе у соседа копится работа, которая никому не нужна.
- Упал каталог: ошибка выходит наружу, показывать нечего.
--- start
public record Concert(int Id, string Title);
public record Card(int Id, string Title, double? Stars);
public record Page(List<Card> Cards, List<string> Errors);

public class Gateway(
    Func<CancellationToken, Task<List<Concert>>> concerts,
    Func<IReadOnlyList<int>, CancellationToken, Task<Dictionary<int, double>>> reviews,
    TimeSpan timeout)
{
    public async Task<Page> GetPageAsync(CancellationToken ct)
    {
        var cards = new List<Card>();
        foreach (var c in await concerts(ct))
            cards.Add(new(c.Id, c.Title, (await reviews([c.Id], ct))[c.Id]));
        return new(cards, []);
    }
}
--- solution
public record Concert(int Id, string Title);
public record Card(int Id, string Title, double? Stars);
public record Page(List<Card> Cards, List<string> Errors);

public class Gateway(
    Func<CancellationToken, Task<List<Concert>>> concerts,
    Func<IReadOnlyList<int>, CancellationToken, Task<Dictionary<int, double>>> reviews,
    TimeSpan timeout)
{
    public async Task<Page> GetPageAsync(CancellationToken ct)
    {
        var found = await concerts(ct);
        Dictionary<int, double> stars = [];
        List<string> errors = [];
        if (found.Count > 0)
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(timeout);
            try { stars = await reviews([.. found.Select(c => c.Id)], limit.Token).WaitAsync(limit.Token); }
            catch (Exception) when (!ct.IsCancellationRequested) { errors.Add("отзывы недоступны"); }
        }
        return new([.. found.Select(c => new Card(c.Id, c.Title, stars.TryGetValue(c.Id, out var s) ? s : null))], errors);
    }
}
--- tests
int asks = 0; string keys = "";
Gateway New(Func<CancellationToken, Task<Dictionary<int, double>>> answer, Func<Task<List<Concert>>>? catalog = null) { asks = 0; keys = ""; return new(_ => catalog?.Invoke() ?? Task.FromResult<List<Concert>>([new(3, "Рок"), new(1, "Джаз"), new(2, "Опера")]), (ids, ct) => { asks++; keys = string.Join(",", ids); return answer(ct); }, TimeSpan.FromMilliseconds(200)); }
string Show(Page p) => string.Join(" ", p.Cards.Select(c => $"{c.Title}:{(c.Stars is { } s ? s.ToString(System.Globalization.CultureInfo.InvariantCulture) : "нет")}")) + (p.Errors.Count > 0 ? " | " + string.Join(", ", p.Errors) : "");
async Task<string> Run(Gateway g, CancellationToken ct = default) { try { return Show(await g.GetPageAsync(ct).WaitAsync(TimeSpan.FromSeconds(3))); } catch (OperationCanceledException) { return "отмена"; } catch (Exception e) { return e.GetType().Name; } }
T.Equal("склеено по ключу, порядок каталога", "Рок:4.5 Джаз:5 Опера:3", await Run(New(_ => Task.FromResult(new Dictionary<int, double> { [1] = 5, [2] = 3, [3] = 4.5 }))));
T.Equal("отзывы спросили один раз", "1 раз: 3,1,2", $"{asks} раз: {keys}");
T.Equal("у концерта нет отзывов", "Рок:нет Джаз:5 Опера:нет", await Run(New(_ => Task.FromResult(new Dictionary<int, double> { [1] = 5 }))));
T.Equal("служба отзывов упала", "Рок:нет Джаз:нет Опера:нет | отзывы недоступны", await Run(New(_ => Task.FromException<Dictionary<int, double>>(new HttpRequestException("503")))));
T.Equal("служба отзывов зависла", "Рок:нет Джаз:нет Опера:нет | отзывы недоступны", await Run(New(async ct => { await Task.Delay(Timeout.Infinite, ct); return []; })));
bool stopped = false; await Run(New(async ct => { try { await Task.Delay(3000, ct); } catch (OperationCanceledException) { stopped = true; throw; } return []; })); await Task.Delay(50); T.Check("запрос к отзывам отменён, а не брошен", stopped, "сосед всё ещё работает над ответом, который уже не ждут");
T.Equal("зависла и отмену не слушает", "Рок:нет Джаз:нет Опера:нет | отзывы недоступны", await Run(New(async _ => { await Task.Delay(5000); return []; })));
T.Equal("каталог упал: показывать нечего", "HttpRequestException", await Run(New(_ => Task.FromResult(new Dictionary<int, double>()), () => Task.FromException<List<Concert>>(new HttpRequestException()))));
T.Equal("концертов нет", "", await Run(New(_ => Task.FromResult(new Dictionary<int, double>()), () => Task.FromResult<List<Concert>>([]))));
T.Equal("и отзывы тогда не спрашиваем", 0, asks);
using var gone = new CancellationTokenSource(50); T.Equal("клиент ушёл: это отмена, а не ошибка отзывов", "отмена", await Run(New(async ct => { await Task.Delay(Timeout.Infinite, ct); return []; }), gone.Token));
--- bad
public record Concert(int Id, string Title);
public record Card(int Id, string Title, double? Stars);
public record Page(List<Card> Cards, List<string> Errors);
public class Gateway(Func<CancellationToken, Task<List<Concert>>> concerts, Func<IReadOnlyList<int>, CancellationToken, Task<Dictionary<int, double>>> reviews, TimeSpan timeout)
{
    public async Task<Page> GetPageAsync(CancellationToken ct)
    {
        var found = await concerts(ct); Dictionary<int, double> stars = []; List<string> errors = [];
        try { stars = await reviews([.. found.Select(c => c.Id)], ct); } catch (Exception) { errors.Add("отзывы недоступны"); }
        return new([.. found.Select(c => new Card(c.Id, c.Title, stars.TryGetValue(c.Id, out var s) ? s : null))], errors);
    }
}
--- bad
public record Concert(int Id, string Title);
public record Card(int Id, string Title, double? Stars);
public record Page(List<Card> Cards, List<string> Errors);

public class Gateway(
    Func<CancellationToken, Task<List<Concert>>> concerts,
    Func<IReadOnlyList<int>, CancellationToken, Task<Dictionary<int, double>>> reviews,
    TimeSpan timeout)
{
    public async Task<Page> GetPageAsync(CancellationToken ct)
    {
        var found = await concerts(ct);
        Dictionary<int, double> stars = [];
        List<string> errors = [];
        if (found.Count > 0)
        {
            using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
            limit.CancelAfter(timeout);
            try { stars = await reviews([.. found.Select(c => c.Id)], ct).WaitAsync(limit.Token); }
            catch (Exception) when (!ct.IsCancellationRequested) { errors.Add("отзывы недоступны"); }
        }
        return new([.. found.Select(c => new Card(c.Id, c.Title, stars.TryGetValue(c.Id, out var s) ? s : null))], errors);
    }
}
--- hint
Свяжи токен клиента со своим таймаутом: `CancellationTokenSource.CreateLinkedTokenSource(ct)` и `CancelAfter`.
--- hint
Сосед может не слушать отмену. `WaitAsync(token)` перестанет ждать его в любом случае.
:::

На .NET шлюз готовый: **Fusion** от авторов Hot Chocolate. Своим его писать не надо, но понимать, что он делает, полезно в три часа ночи.

::: note Цена федерации
Шлюз видит все запросы: упал он, упало всё. Схему проверяют при сборке каждого сервиса, иначе одна команда сломает общий граф. Двум сервисам и одной команде это не нужно, хватит одного сервера GraphQL.
:::

# compare | Что взять
| | REST | gRPC | GraphQL |
|---|---|---|---|
| Кто решает, что в ответе | сервер | сервер | клиент |
| Формат | JSON | двоичный, по схеме | JSON |
| Кэш в браузере и CDN | из коробки | нет | почти нет: всё POST на один адрес |
| Поток событий | SSE | в обе стороны | подписки |
| Из браузера напрямую | да | только через gRPC-Web | да |
| Что следить | адреса | контракт `.proto` | стоимость запросов |

Насколько двоичный формат меньше? Посчитай сам: вот заказ в JSON и он же по правилам Protobuf. Каждое поле это байт с номером и типом, потом значение; числа занимают столько байтов, сколько им нужно.

::: run cs
using System.Text; using System.Text.Json;

var order = new { orderId = 41, concertId = 7, seats = 2, total = 18000, status = "paid" };
var json = JsonSerializer.SerializeToUtf8Bytes(order);

var proto = new List<byte>();
void Varint(ulong v) { while (v > 127) { proto.Add((byte)(v | 128)); v >>= 7; } proto.Add((byte)v); }
void Number(int field, ulong v) { Varint((ulong)(field << 3)); Varint(v); }
void Text(int field, string s) { Varint((ulong)(field << 3 | 2)); Varint((ulong)s.Length); proto.AddRange(Encoding.UTF8.GetBytes(s)); }
Number(1, 41); Number(2, 7); Number(3, 2); Number(4, 18000); Text(5, "paid");

Console.WriteLine($"JSON     {json.Length} байт: {Encoding.UTF8.GetString(json)}");
Console.WriteLine($"Protobuf {proto.Count} байт: {Convert.ToHexString(proto.ToArray())}");
--- output
JSON     68 байт: {"orderId":41,"concertId":7,"seats":2,"total":18000,"status":"paid"}
Protobuf 16 байт: 08291007180220D08C012A0470616964
:::

::: q
? Что исчезло из двоичного сообщения?
+ Имена полей: вместо них номера
- Значения по умолчанию и проверка типов
- Проверка типов
> Поэтому номера полей в `.proto` нельзя менять и переиспользовать, а переименовать поле можно.
:::

::: q
? Мобильное приложение, три экрана с разными данными, медленная сеть. Что взять?
+ GraphQL: один запрос на экран и ничего лишнего
- gRPC между телефоном и сервером
- REST с отдельным адресом под каждый экран и сжатием ответа
> Здесь он и родился. Экраны меняются чаще сервера, а каждая лишняя поездка по сети стоит полсекунды.
:::

::: q
? Служба заказов спрашивает службу мест тысячу раз в секунду. Что взять?
+ gRPC
- GraphQL
- Подписки
> Оба конца твои, контракт строгий, полей немного. Гибкость не нужна, нужна скорость и срок на каждый вызов: в gRPC он называется `deadline`. Дальше по цепочке .NET передаёт его, если у клиента включить `EnableCallContextPropagation()`.
:::

::: q
? Публичная афиша, миллион читателей, все видят одно и то же.
+ REST с кэшем в CDN
- GraphQL: каждый клиент возьмёт только нужные поля
- gRPC
> `GET /concerts/7` с `Cache-Control` ответит ближайший к человеку сервер, до тебя запрос не дойдёт. GraphQL ходит `POST`, и такой кэш его не видит. Спасают доверенные документы, их можно звать через GET.
:::

::: explain
? Команда из четырёх человек, один сайт, один сервис. Тимлид предлагает GraphQL, «потому что современно». Твоё мнение?
* выигрыш есть там, где много клиентов с разными экранами
* цена: N+1, стоимость, права на полях, наблюдение, нет простого кэша
* для одного клиента хватит REST или BFF
* решение можно поменять позже
> GraphQL окупается, когда клиентов много и каждому нужно своё, а сервер не поспевает за экранами. У нас один сайт и один сервис: лишние поля можно просто не отдавать. За свободу придётся платить загрузчиками, оценкой стоимости, правами на каждом поле и отдельным наблюдением, а обычный кэш HTTP перестанет работать. Я бы начал с REST, а к GraphQL вернулся, когда появится мобильное приложение или партнёры.
:::

# quiz | Квиз
::: quiz
? Два экземпляра сервера и подписки в памяти. Что сломается?
+ Часть подписчиков не увидит событий
- Ничего
- Сервер не запустится: два подписчика на одно имя события
> Нужна общая шина, например Redis.

? Что делает клиент после обрыва подписки?
+ Перечитывает состояние запросом и подписывается снова
- Ждёт: сервер пришлёт пропущенные события по порядку
- Ничего
> Пропущенного никто не хранил.

? Зачем `@key` в федерации?
+ По нему шлюз склеивает части одного объекта из разных сервисов
- Для шифрования
- Чтобы сервис поставил индекс на это поле и быстрее отвечал шлюзу
> Ключ шлюз добавляет в запрос сам.

? Почему GraphQL плохо кэшируется в CDN?
+ Запросы идут методом POST на один адрес
- Ответы слишком большие
- CDN не умеет JSON
> Ключ обычного кэша это адрес, а он у всех один.

? Можно ли переименовать поле в `.proto`, не сломав старых клиентов?
+ Да, в сообщении ходят номера, а не имена
- Нет: старый клиент ищет поле по имени и получит пустоту
  > Нельзя менять номер и тип. Имя видно только в коде.
> Если кто-то читает то же сообщение как JSON, имя уже важно.
:::

# gist | Конспект
- Подписка описывает, что слать. Везут SSE или WebSocket.
- Рассылка не хранит: сначала состояние, потом изменения.
- Несколько серверов: нужна общая рассылка.
- Федерация делит владение схемой, клиент видит один граф.
- Склейка по ключу, план строит шлюз.
- Схему собирают и проверяют до выкатки.
- Поля на границе сервисов оставляй с правом на `null`.
- REST для чужих и кэша, gRPC для своих сервисов, GraphQL для своих экранов.
- Номера полей в `.proto` не меняют и не используют заново.
- Один клиент и один сервис: GraphQL не нужен.

# more | Куда копать дальше
::: sources
документация | англ | GraphQL, «Federation» | https://graphql.org/learn/federation/ | Коротко о самой идее, без привязки к продукту.
документация | англ | ChilliCream, «Fusion» | https://chillicream.com/docs/fusion | Шлюз для .NET от авторов Hot Chocolate.
видео | англ | «How Netflix Scales Its API with GraphQL Federation» | https://www.youtube.com/watch?v=QrEOvHdH2Cg | Что вышло, когда схему ведут десятки команд.
документация | рус | Microsoft, «Сравнение gRPC и HTTP API» | https://learn.microsoft.com/ru-ru/aspnet/core/grpc/comparison | Таблица и советы, когда что.
статья | англ | Phil Sturgeon, «Understanding RPC, REST and GraphQL» | https://apisyouwonthate.com/blog/understanding-rpc-rest-and-graphql/ | Чем они отличаются по сути, а не по моде.
документация | англ | Protocol Buffers, «Encoding» | https://protobuf.dev/programming-guides/encoding/ | Как устроены байты из примера выше.
видео | англ | «GraphQL: The Documentary» | https://www.youtube.com/watch?v=783ccP__No8 | История: какую боль он лечил.
:::
