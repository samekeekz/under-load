title: Мутации, ошибки, пагинация
about: Код ответа 200, а внутри ошибка. Как проектировать изменения и списки, чтобы клиент не гадал.
min: 50
# case | 200, а билета нет
Мониторинг зелёный: ошибок 5xx нет. В поддержке при этом сорок обращений за час: «нажал купить, ничего не произошло». Сервер на каждую такую покупку отвечал 200.

::: run gql
{
  concerts {
    title
    seatsLeft
  }
}
--- toggles
strict
--- match
"errors".*Служба мест не ответила.*"seatsLeft":null
:::

В одном ответе и данные, и ошибка. Один концерт не узнал остаток мест, остальные в порядке. Ошибка лежит в `errors` и указывает путь: `concerts`, второй по счёту, `seatsLeft`.

::: predict
? Теперь переключи поле на `Int!`: «остаток есть всегда». Что останется от ответа?
- Тот же ответ, но с нулём
- Пропадёт только второй концерт
+ Не останется ничего: `data` станет `null`
> В поле, где `null` запрещён, его поставить нельзя. Тогда `null` поднимается к родителю, пока не найдёт место, где он разрешён. Концерт в списке `Concert!`, сам список тоже с восклицательным знаком, и так до самого верха.
:::

Одна заболевшая служба убрала с экрана всю афишу. Отсюда правило: **`!` ставь там, где без этого поля объект не имеет смысла**: `id`, `title`. Всё, что приходит по сети от соседа, оставь с правом на `null`.

::: q
? Как настроить наблюдение за GraphQL?
+ Считать ответы, где есть `errors`, и по каким полям
- Считать ответы 5xx, как и у обычного HTTP
- Ничего не нужно, клиент сам расскажет
> Коды HTTP здесь почти ничего не говорят. Слушай события исполнителя: в Hot Chocolate это `ExecutionDiagnosticEventListener`.
:::

# errors | Сбой и отказ это разное
«База не ответила» это **сбой**: клиент ничего не решит, только покажет «попробуйте позже». «Осталось одно место» это **ответ**: клиент должен предложить взять одно. Сбою место в `errors`. Ожидаемый отказ опиши в схеме.

::: task gql
Купи 2 места на концерт 1, 1 место на концерт 3 и 5 мест на концерт 45, всё одной мутацией. Для каждой покупки узнай:

- если получилось, номер заказа и сумму;
- если мест не хватило, сколько осталось;
- если продажи закрыты, с какого дня.
--- start
mutation {
  book(concertId: 1, seats: 2) {
    __typename
  }
}
--- solution
mutation {
  a: book(concertId: 1, seats: 2) { ...result }
  b: book(concertId: 3, seats: 1) { ...result }
  c: book(concertId: 45, seats: 5) { ...result }
}

fragment result on BookResult {
  ... on Booked { order { id total } }
  ... on NotEnoughSeats { left }
  ... on SalesClosed { since }
}
--- with
{ "user": "alia" }
--- check
# Первая покупка: заказ и сумма
= "id":"504".*8000
# Концерт 3: день закрытия продаж
= "since":"2027-01-05"
# Концерт 45: сколько мест осталось
= "left":0
# Ошибок в ответе нет
= ^\{"data"
yes | on\s+BookResult|(on\s+Booked[\s\S]*){3} | Все три исхода спрошены у каждой покупки
yes | (on\s+SalesClosed[\s\S]*){3}|(\.\.\.\s*(?!on\b)\w+[\s\S]*){3} | Закрытые продажи проверены у всех трёх
--- bad
mutation { a: book(concertId: 1, seats: 2) { ... on Booked { order { id total } } } b: book(concertId: 3, seats: 1) { ... on SalesClosed { since } } }
--- bad
mutation { a: book(concertId: 1, seats: 2) { ...r } b: book(concertId: 3, seats: 1) { ... on SalesClosed { since } } c: book(concertId: 45, seats: 5) { ... on NotEnoughSeats { left } } } fragment r on BookResult { ... on Booked { order { id total } } }
--- hint
Три поля `book` в одном ответе не уживутся. Дай каждому псевдоним: `a: book(...)`.
--- hint
Чтобы не писать одно и то же трижды, вынеси поля во фрагмент: `fragment result on BookResult { ... }`.
:::

`BookResult` это **union**: один из трёх исходов. Клиент видит в схеме все, и компилятор в TypeScript не даст забыть ни один.

В C# это почти бесплатно. Бросаешь обычное исключение, а атрибут превращает его в тип схемы:

```cs
public class NotEnoughSeatsException(int left) : Exception($"Осталось мест: {left}")
{
    public int Left => left;
}

public class Mutation
{
    [Error<NotEnoughSeatsException>]
    public Task<Order> BookAsync(int concertId, int seats, Sales sales, CancellationToken ct) =>
        sales.BookAsync(concertId, seats, ct);
}

builder.Services.AddGraphQLServer().AddMutationType<Mutation>().AddMutationConventions();
```

Клиент получит `book { order { id } errors { ... on NotEnoughSeatsError { left } } }`. Не перечисленное исключение уйдёт в общий `errors` как `Unexpected Execution Error`, без текста: подробности остаются в журнале сервера.

::: order
? Ответ на мутацию пришёл. В каком порядке клиент его разбирает?
1. Сеть: ответа нет вовсе, повторить с тем же ключом идемпотентности
2. `errors` на верхнем уровне: сбой, показать «попробуйте позже»
3. Поле с отказом: «осталось одно место», предложить выход
4. Данные: показать заказ
> Повтор мутации после обрыва так же опасен, как повтор POST. Ключ идемпотентности передают аргументом или заголовком.
:::

# design | Форма мутации
Мутацию меняют реже всего, а ошибаются в ней чаще всего. Три правила, которые окупаются:

1. **Действие, а не таблица.** `cancelOrder`, `payOrder`, а не `updateOrder` с двадцатью полями, где непонятно, что можно трогать.
2. **Один аргумент `input`.** Новое поле добавится в него без поломки старых клиентов.
3. **Отвечай тем, что изменилось.** Клиент обновит экран без второго запроса.

::: task sdl
Опиши схему отмены заказа. Запросы, которые должны проходить:

- `cancelOrder(input: { orderId, reason })`, причина необязательна;
- в ответе заказ `order` с полями `id`, `status` и список ошибок `errors`;
- ошибка это `AlreadyCancelled` с полем `message` или `ConcertStarted` с полями `message` и `startedAt`.
--- start
type Query {
  order(id: ID!): Order
}

type Order {
  id: ID!
  status: String!
}

type Mutation {
  updateOrder(id: ID!, status: String): Order
}
--- solution
type Query {
  order(id: ID!): Order
}

type Order {
  id: ID!
  status: String!
}

type Mutation {
  cancelOrder(input: CancelOrderInput!): CancelOrderPayload!
}

input CancelOrderInput {
  orderId: ID!
  reason: String
}

type CancelOrderPayload {
  order: Order
  errors: [CancelOrderError!]
}

union CancelOrderError = AlreadyCancelled | ConcertStarted

type AlreadyCancelled {
  message: String!
}

type ConcertStarted {
  message: String!
  startedAt: String!
}
--- check
no | updateOrder | Правки «чего угодно» в схеме нет
# Отмена с причиной
mutation { cancelOrder(input: { orderId: "1", reason: "заболел" }) { order { id status } } }
= да
# Причина необязательна
mutation { cancelOrder(input: { orderId: "1" }) { order { id } } }
= да
# Без номера заказа нельзя
mutation { cancelOrder(input: { reason: "просто так" }) { order { id } } }
= нет
# Клиент различает две ошибки
mutation { cancelOrder(input: { orderId: "1" }) { errors { __typename ... on AlreadyCancelled { message } ... on ConcertStarted { message startedAt } } } }
= да
# У «уже отменён» нет времени начала
mutation { cancelOrder(input: { orderId: "1" }) { errors { ... on AlreadyCancelled { startedAt } } } }
= нет
--- bad
type Query { order(id: ID!): Order }
type Order { id: ID! status: String! }
type Mutation { cancelOrder(input: CancelInput!): Payload! }
input CancelInput { orderId: ID reason: String }
type Payload { order: Order errors: [Err!] }
union Err = AlreadyCancelled | ConcertStarted
type AlreadyCancelled { message: String! }
type ConcertStarted { message: String! startedAt: String! }
--- hint
Аргумент-объект объявляют словом `input`, а не `type`.
--- hint
`union CancelOrderError = AlreadyCancelled | ConcertStarted`, и каждый из двух это обычный `type`.
:::

`union` или `interface` с общим `message`? Со временем выигрывает интерфейс: старый клиент спросит `errors { message }` и покажет текст даже для ошибки, которую добавили после него. Mutation Conventions в Hot Chocolate делают и то и другое.

# pages | Страницы без номера
«Дай концерты с 41-го по 60-й» ломается, стоит кому-то добавить концерт в начало: строки сдвинутся, и один концерт покажется дважды. Поэтому в GraphQL принят **курсор**: «дай двадцать после вот этого».

::: run gql
query Page($after: String) {
  catalog(first: 3, after: $after) {
    nodes { id title }
    pageInfo { endCursor hasNextPage }
  }
}
--- vars
{ "after": "aWQ6Mw==" }
--- match
"nodes":\[\{"id":"4".*"hasNextPage":true
:::

Курсор для клиента это непрозрачная строка: взял из `endCursor`, отдал в `after`. Внутри здесь `id:3` в Base64, и сервер вправе завтра положить туда другое.

::: q
? Запрос был на 3 концерта, а в журнале `limit 4`. Зачем четвёртый?
+ Чтобы узнать, есть ли следующая страница
- Ошибка на единицу
- Про запас: вдруг один из трёх удалят, пока идёт запрос
> Пришло четыре, значит, дальше есть ещё. Дешевле, чем `count(*)` по всей таблице.
:::

::: task gql
Собери весь каталог с концами: напиши запрос страницы с переменными `$size` и `$after`. Проверка сама пройдёт им от начала до конца.

- размер страницы и курсор приходят переменными, `$after` может отсутствовать;
- нужны номера концертов и всё, без чего нельзя попросить следующую страницу.
--- start
{
  catalog(first: 3) {
    nodes { id }
  }
}
--- solution
query Catalog($size: Int!, $after: String) {
  catalog(first: $size, after: $after) {
    nodes { id }
    pageInfo { endCursor hasNextPage }
  }
}
--- vars
{ "size": 3 }
--- check
# Первая страница
{ "size": 3 }
= "id":"1".*"id":"3".*"hasNextPage":true
# Следующая, с курсором
{ "size": 5, "after": "aWQ6Mw==" }
= "id":"4".*"id":"8".*"endCursor":"aWQ6OA=="
# Последняя страница честно говорит, что она последняя
{ "size": 50, "after": "aWQ6OTg=" }
= "id":"100".*"hasNextPage":false
--- bad
query Catalog($size: Int!, $after: String!) { catalog(first: $size, after: $after) { nodes { id } pageInfo { endCursor hasNextPage } } }
--- hint
`query Catalog($size: Int!, $after: String) { ... }`. Восклицательный знак означает «обязательно».
:::

В Hot Chocolate достаточно атрибута `[UsePaging]`. Он даёт `nodes`, `edges`, `pageInfo`, страницу в 10 по умолчанию и не больше 50. Попросят 51, ответит ошибкой `HC0051`.

::: note Курсор и индекс
Курсор это «всё, что после этой строки», то есть `where (starts_at, id) > (…, …) order by starts_at, id limit 21`. Для него нужен индекс по тем же колонкам и тот же порядок. Второй колонкой всегда ставь уникальную: иначе два концерта в одну минуту потеряются на стыке страниц.
:::

::: explain
? Фронтенд просит: «сделайте номер страницы и общее число, как в старом API». Что ответишь?
* номер страницы сдвигается, когда список меняется
* большой `offset` заставляет базу прочитать и выбросить все прошлые строки
* точное общее число это проход по всем подходящим строкам
* если номера действительно нужны (админка, малый список), дай их отдельно
> Для бесконечной ленты курсор лучше: ничего не двоится и сотая страница такая же быстрая, как первая. Номер страницы ломается при вставках, а большой offset читает и выбрасывает всё, что было раньше. Общее число считать дорого, для ленты хватит `hasNextPage`. Если это админка на пятьсот строк, номера там уместны: сделаю отдельное поле с постраничным выводом.
:::

# quiz | Квиз
::: quiz
? Сервер вернул `data` с одним `null` и `errors` с одним путём. Что это?
+ Частичный ответ: остальными данными можно пользоваться
- Полный сбой: раз есть `errors`, верить нельзя ничему
- Ошибка клиента
> Для этого `errors` и лежит рядом с `data`.

? Поле с `!` не смогло получить значение. Что будет?
+ `null` поднимется к ближайшему предку, которому можно быть `null`
- Поле станет пустой строкой
- Сервер отбросит это поле, а остальные вернёт как обычно
> Чем больше восклицательных знаков, тем больше ответа пропадёт.

? Где место отказу «осталось одно место»?
+ В схеме, отдельным типом результата
- В `errors`, с понятным текстом для человека
- В коде HTTP 409
> Клиент должен на него реагировать, а для этого нужны поля, а не текст.

? Почему `cancelOrder` лучше `updateOrder(status: …)`?
+ У действия свои правила и свои ошибки, их видно в схеме
- Короче название, и клиенту не надо знать список статусов
- Быстрее работает
> Общая правка прячет, что именно разрешено.

? Клиент просит `first: 20`. Сколько строк спросит сервер у базы?
= 21
> Одна лишняя строка отвечает на вопрос «есть ли дальше».
:::

# more | Куда копать дальше
::: sources
видео | англ | Sasha Solomon, «200 OK! Error Handling in GraphQL» | https://www.youtube.com/watch?v=A5-H6MtTvqk | Двадцать минут, после которых ошибки в схеме кажутся очевидными.
документация | англ | GraphQL, «Response» | https://graphql.org/learn/response/ | Точные правила: что лежит в `data`, `errors` и когда.
документация | англ | Hot Chocolate, «Mutations» | https://chillicream.com/docs/hotchocolate/defining-a-schema/mutations | Соглашения для мутаций и ошибки из исключений.
документация | англ | Relay, «Cursor Connections» | https://relay.dev/graphql/connections.htm | Откуда взялись `edges`, `node` и `pageInfo`.
книга | англ | Marc-André Giroux, «Production Ready GraphQL» | https://productionreadygraphql.com/ | Лучшая книга о проектировании схем, автор делал GraphQL в GitHub и Shopify.
:::
