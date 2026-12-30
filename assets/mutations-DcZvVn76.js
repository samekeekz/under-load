var e=`mutations`,t=`Мутации, ошибки, пагинация`,n=`Код ответа 200, а внутри ошибка. Как проектировать изменения и списки, чтобы клиент не гадал.`,r=50,i=[{id:`case`,title:`200, а билета нет`,blocks:[{kind:`text`,html:`<p>Мониторинг зелёный: ошибок 5xx нет. В поддержке при этом сорок обращений за час: «нажал купить, ничего не произошло». Сервер на каждую такую покупку отвечал 200.</p>`},{id:`run1`,kind:`run`,lang:`gql`,code:`{
  concerts {
    title
    seatsLeft
  }
}`,toggles:[`strict`]},{kind:`text`,html:`<p>В одном ответе и данные, и ошибка. Один концерт не узнал остаток мест, остальные в порядке. Ошибка лежит в <code>errors</code> и указывает путь: <code>concerts</code>, второй по счёту, <code>seatsLeft</code>.</p>`},{id:`predict1`,kind:`predict`,q:{key:`invy7l`,text:`Теперь переключи поле на <code>Int!</code>: «остаток есть всегда». Что останется от ответа?`,options:[{ok:!1,text:`Тот же ответ, но с нулём`},{ok:!1,text:`Пропадёт только второй концерт`},{ok:!0,text:`Не останется ничего: <code>data</code> станет <code>null</code>`}],why:`В поле, где <code>null</code> запрещён, его поставить нельзя. Тогда <code>null</code> поднимается к родителю, пока не найдёт место, где он разрешён. Концерт в списке <code>Concert!</code>, сам список тоже с восклицательным знаком, и так до самого верха.`}},{kind:`text`,html:`<p>Одна заболевшая служба убрала с экрана всю афишу. Отсюда правило: <strong><code>!</code> ставь там, где без этого поля объект не имеет смысла</strong>: <code>id</code>, <code>title</code>. Всё, что приходит по сети от соседа, оставь с правом на <code>null</code>.</p>`},{id:`q1`,kind:`q`,q:{key:`casgjc`,text:`Как настроить наблюдение за GraphQL?`,options:[{ok:!0,text:`Считать ответы, где есть <code>errors</code>, и по каким полям`},{ok:!1,text:`Считать ответы 5xx, как и у обычного HTTP`},{ok:!1,text:`Ничего не нужно, клиент сам расскажет`}],why:`Коды HTTP здесь почти ничего не говорят. Слушай события исполнителя: в Hot Chocolate это <code>ExecutionDiagnosticEventListener</code>.`}}]},{id:`errors`,title:`Сбой и отказ это разное`,blocks:[{kind:`text`,html:`<p>«База не ответила» это <strong>сбой</strong>: клиент ничего не решит, только покажет «попробуйте позже». «Осталось одно место» это <strong>ответ</strong>: клиент должен предложить взять одно. Сбою место в <code>errors</code>. Ожидаемый отказ опиши в схеме.</p>`},{id:`task1`,kind:`task`,lang:`gql`,text:`<p>Купи 2 места на концерт 1, 1 место на концерт 3 и 5 мест на концерт 45, всё одной мутацией. Для каждой покупки узнай:</p><ul><li>если получилось, номер заказа и сумму;</li><li>если мест не хватило, сколько осталось;</li><li>если продажи закрыты, с какого дня.</li></ul>`,start:`mutation {
  book(concertId: 1, seats: 2) {
    __typename
  }
}`,solution:`mutation {
  a: book(concertId: 1, seats: 2) { ...result }
  b: book(concertId: 3, seats: 1) { ...result }
  c: book(concertId: 45, seats: 5) { ...result }
}

fragment result on BookResult {
  ... on Booked { order { id total } }
  ... on NotEnoughSeats { left }
  ... on SalesClosed { since }
}`,check:{try:[{name:`Первая покупка: заказ и сумма`,run:``,want:`"id":"504".*8000`},{name:`Концерт 3: день закрытия продаж`,run:``,want:`"since":"2027-01-05"`},{name:`Концерт 45: сколько мест осталось`,run:``,want:`"left":0`},{name:`Ошибок в ответе нет`,run:``,want:`^\\{"data"`}],code:[[`yes`,`on\\s+BookResult|(on\\s+Booked[\\s\\S]*){3}`,`Все три исхода спрошены у каждой покупки`],[`yes`,`(on\\s+SalesClosed[\\s\\S]*){3}|(\\.\\.\\.\\s*(?!on\\b)\\w+[\\s\\S]*){3}`,`Закрытые продажи проверены у всех трёх`]]},with:{user:`alia`},hints:[`<p>Три поля <code>book</code> в одном ответе не уживутся. Дай каждому псевдоним: <code>a: book(...)</code>.</p>`,`<p>Чтобы не писать одно и то же трижды, вынеси поля во фрагмент: <code>fragment result on BookResult { ... }</code>.</p>`]},{kind:`text`,html:`<p><code>BookResult</code> это <strong>union</strong>: один из трёх исходов. Клиент видит в схеме все, и компилятор в TypeScript не даст забыть ни один.</p><p>В C# это почти бесплатно. Бросаешь обычное исключение, а атрибут превращает его в тип схемы:</p><pre class="code"><code><span class="tok-keyword">public</span> <span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">NotEnoughSeatsException</span>(<span class="tok-typeName">int</span> <span class="tok-variableName">left</span>) : <span class="tok-variableName">Exception</span>(<span class="tok-variableName">$</span><span class="tok-string">&quot;Осталось мест: {left}&quot;</span>)
{
    <span class="tok-keyword">public</span> <span class="tok-typeName">int</span> <span class="tok-variableName">Left</span> <span class="tok-operator">=&gt;</span> <span class="tok-variableName">left</span>;
}

<span class="tok-keyword">public</span> <span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">Mutation</span>
{
    [<span class="tok-variableName">Error</span><span class="tok-operator">&lt;</span><span class="tok-variableName">NotEnoughSeatsException</span><span class="tok-operator">&gt;</span>]
    <span class="tok-keyword">public</span> <span class="tok-typeName">Task</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Order</span><span class="tok-operator">&gt;</span> <span class="tok-variableName">BookAsync</span>(<span class="tok-typeName">int</span> <span class="tok-variableName">concertId</span>, <span class="tok-typeName">int</span> <span class="tok-variableName">seats</span>, <span class="tok-variableName">Sales</span> <span class="tok-variableName">sales</span>, <span class="tok-variableName">CancellationToken</span> <span class="tok-variableName">ct</span>) <span class="tok-operator">=&gt;</span>
        <span class="tok-variableName">sales</span>.<span class="tok-variableName">BookAsync</span>(<span class="tok-variableName">concertId</span>, <span class="tok-variableName">seats</span>, <span class="tok-variableName">ct</span>);
}

<span class="tok-variableName">builder</span>.<span class="tok-variableName">Services</span>.<span class="tok-variableName">AddGraphQLServer</span>().<span class="tok-variableName">AddMutationType</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Mutation</span><span class="tok-operator">&gt;</span>().<span class="tok-variableName">AddMutationConventions</span>();</code></pre><p>Клиент получит <code>book { order { id } errors { ... on NotEnoughSeatsError { left } } }</code>. Не перечисленное исключение уйдёт в общий <code>errors</code> как <code>Unexpected Execution Error</code>, без текста: подробности остаются в журнале сервера.</p>`},{id:`order1`,kind:`order`,text:`Ответ на мутацию пришёл. В каком порядке клиент его разбирает?`,items:[`Сеть: ответа нет вовсе, повторить с тем же ключом идемпотентности`,`<code>errors</code> на верхнем уровне: сбой, показать «попробуйте позже»`,`Поле с отказом: «осталось одно место», предложить выход`,`Данные: показать заказ`],why:`Повтор мутации после обрыва так же опасен, как повтор POST. Ключ идемпотентности передают аргументом или заголовком.`}]},{id:`design`,title:`Форма мутации`,blocks:[{kind:`text`,html:`<p>Мутацию меняют реже всего, а ошибаются в ней чаще всего. Три правила, которые окупаются:</p><ol><li><strong>Действие, а не таблица.</strong> <code>cancelOrder</code>, <code>payOrder</code>, а не <code>updateOrder</code> с двадцатью полями, где непонятно, что можно трогать.</li><li><strong>Один аргумент <code>input</code>.</strong> Новое поле добавится в него без поломки старых клиентов.</li><li><strong>Отвечай тем, что изменилось.</strong> Клиент обновит экран без второго запроса.</li></ol>`},{id:`task1`,kind:`task`,lang:`sdl`,text:`<p>Опиши схему отмены заказа. Запросы, которые должны проходить:</p><ul><li><code>cancelOrder(input: { orderId, reason })</code>, причина необязательна;</li><li>в ответе заказ <code>order</code> с полями <code>id</code>, <code>status</code> и список ошибок <code>errors</code>;</li><li>ошибка это <code>AlreadyCancelled</code> с полем <code>message</code> или <code>ConcertStarted</code> с полями <code>message</code> и <code>startedAt</code>.</li></ul>`,start:`type Query {
  order(id: ID!): Order
}

type Order {
  id: ID!
  status: String!
}

type Mutation {
  updateOrder(id: ID!, status: String): Order
}`,solution:`type Query {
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
}`,check:{try:[{name:`Отмена с причиной`,run:`mutation { cancelOrder(input: { orderId: "1", reason: "заболел" }) { order { id status } } }
`,want:`да`},{name:`Причина необязательна`,run:`mutation { cancelOrder(input: { orderId: "1" }) { order { id } } }
`,want:`да`},{name:`Без номера заказа нельзя`,run:`mutation { cancelOrder(input: { reason: "просто так" }) { order { id } } }
`,want:`нет`},{name:`Клиент различает две ошибки`,run:`mutation { cancelOrder(input: { orderId: "1" }) { errors { __typename ... on AlreadyCancelled { message } ... on ConcertStarted { message startedAt } } } }
`,want:`да`},{name:`У «уже отменён» нет времени начала`,run:`mutation { cancelOrder(input: { orderId: "1" }) { errors { ... on AlreadyCancelled { startedAt } } } }
`,want:`нет`}],code:[[`no`,`updateOrder`,`Правки «чего угодно» в схеме нет`]]},hints:[`<p>Аргумент-объект объявляют словом <code>input</code>, а не <code>type</code>.</p>`,`<p><code>union CancelOrderError = AlreadyCancelled | ConcertStarted</code>, и каждый из двух это обычный <code>type</code>.</p>`]},{kind:`text`,html:`<p><code>union</code> или <code>interface</code> с общим <code>message</code>? Со временем выигрывает интерфейс: старый клиент спросит <code>errors { message }</code> и покажет текст даже для ошибки, которую добавили после него. Mutation Conventions в Hot Chocolate делают и то и другое.</p>`}]},{id:`pages`,title:`Страницы без номера`,blocks:[{kind:`text`,html:`<p>«Дай концерты с 41-го по 60-й» ломается, стоит кому-то добавить концерт в начало: строки сдвинутся, и один концерт покажется дважды. Поэтому в GraphQL принят <strong>курсор</strong>: «дай двадцать после вот этого».</p>`},{id:`run1`,kind:`run`,lang:`gql`,code:`query Page($after: String) {
  catalog(first: 3, after: $after) {
    nodes { id title }
    pageInfo { endCursor hasNextPage }
  }
}`,vars:{after:`aWQ6Mw==`}},{kind:`text`,html:`<p>Курсор для клиента это непрозрачная строка: взял из <code>endCursor</code>, отдал в <code>after</code>. Внутри здесь <code>id:3</code> в Base64, и сервер вправе завтра положить туда другое.</p>`},{id:`q1`,kind:`q`,q:{key:`1car9kj`,text:`Запрос был на 3 концерта, а в журнале <code>limit 4</code>. Зачем четвёртый?`,options:[{ok:!0,text:`Чтобы узнать, есть ли следующая страница`},{ok:!1,text:`Ошибка на единицу`},{ok:!1,text:`Про запас: вдруг один из трёх удалят, пока идёт запрос`}],why:`Пришло четыре, значит, дальше есть ещё. Дешевле, чем <code>count(*)</code> по всей таблице.`}},{id:`task1`,kind:`task`,lang:`gql`,text:`<p>Собери весь каталог с концами: напиши запрос страницы с переменными <code>$size</code> и <code>$after</code>. Проверка сама пройдёт им от начала до конца.</p><ul><li>размер страницы и курсор приходят переменными, <code>$after</code> может отсутствовать;</li><li>нужны номера концертов и всё, без чего нельзя попросить следующую страницу.</li></ul>`,start:`{
  catalog(first: 3) {
    nodes { id }
  }
}`,solution:`query Catalog($size: Int!, $after: String) {
  catalog(first: $size, after: $after) {
    nodes { id }
    pageInfo { endCursor hasNextPage }
  }
}`,check:{try:[{name:`Первая страница`,run:`{ "size": 3 }
`,want:`"id":"1".*"id":"3".*"hasNextPage":true`},{name:`Следующая, с курсором`,run:`{ "size": 5, "after": "aWQ6Mw==" }
`,want:`"id":"4".*"id":"8".*"endCursor":"aWQ6OA=="`},{name:`Последняя страница честно говорит, что она последняя`,run:`{ "size": 50, "after": "aWQ6OTg=" }
`,want:`"id":"100".*"hasNextPage":false`}],code:[]},vars:{size:3},hints:[`<p><code>query Catalog($size: Int!, $after: String) { ... }</code>. Восклицательный знак означает «обязательно».</p>`]},{kind:`text`,html:`<p>В Hot Chocolate достаточно атрибута <code>[UsePaging]</code>. Он даёт <code>nodes</code>, <code>edges</code>, <code>pageInfo</code>, страницу в 10 по умолчанию и не больше 50. Попросят 51, ответит ошибкой <code>HC0051</code>.</p>`},{id:`note1`,kind:`note`,title:`Курсор и индекс`,text:`<p>Курсор это «всё, что после этой строки», то есть <code>where (starts_at, id) &gt; (…, …) order by starts_at, id limit 21</code>. Для него нужен индекс по тем же колонкам и тот же порядок. Второй колонкой всегда ставь уникальную: иначе два концерта в одну минуту потеряются на стыке страниц.</p>`},{id:`explain1`,kind:`explain`,text:`Фронтенд просит: «сделайте номер страницы и общее число, как в старом API». Что ответишь?`,points:[`номер страницы сдвигается, когда список меняется`,`большой <code>offset</code> заставляет базу прочитать и выбросить все прошлые строки`,`точное общее число это проход по всем подходящим строкам`,`если номера действительно нужны (админка, малый список), дай их отдельно`],sample:`Для бесконечной ленты курсор лучше: ничего не двоится и сотая страница такая же быстрая, как первая. Номер страницы ломается при вставках, а большой offset читает и выбрасывает всё, что было раньше. Общее число считать дорого, для ленты хватит <code>hasNextPage</code>. Если это админка на пятьсот строк, номера там уместны: сделаю отдельное поле с постраничным выводом.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`yp2h34`,text:`Сервер вернул <code>data</code> с одним <code>null</code> и <code>errors</code> с одним путём. Что это?`,options:[{ok:!0,text:`Частичный ответ: остальными данными можно пользоваться`},{ok:!1,text:`Полный сбой: раз есть <code>errors</code>, верить нельзя ничему`},{ok:!1,text:`Ошибка клиента`}],why:`Для этого <code>errors</code> и лежит рядом с <code>data</code>.`},{key:`1pbzy0q`,text:`Поле с <code>!</code> не смогло получить значение. Что будет?`,options:[{ok:!0,text:`<code>null</code> поднимется к ближайшему предку, которому можно быть <code>null</code>`},{ok:!1,text:`Поле станет пустой строкой`},{ok:!1,text:`Сервер отбросит это поле, а остальные вернёт как обычно`}],why:`Чем больше восклицательных знаков, тем больше ответа пропадёт.`},{key:`170c81s`,text:`Где место отказу «осталось одно место»?`,options:[{ok:!0,text:`В схеме, отдельным типом результата`},{ok:!1,text:`В <code>errors</code>, с понятным текстом для человека`},{ok:!1,text:`В коде HTTP 409`}],why:`Клиент должен на него реагировать, а для этого нужны поля, а не текст.`},{key:`amni7k`,text:`Почему <code>cancelOrder</code> лучше <code>updateOrder(status: …)</code>?`,options:[{ok:!0,text:`У действия свои правила и свои ошибки, их видно в схеме`},{ok:!1,text:`Короче название, и клиенту не надо знать список статусов`},{ok:!1,text:`Быстрее работает`}],why:`Общая правка прячет, что именно разрешено.`},{key:`1ceqjz1`,text:`Клиент просит <code>first: 20</code>. Сколько строк спросит сервер у базы?`,answer:`21`,why:`Одна лишняя строка отвечает на вопрос «есть ли дальше».`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`видео`,lang:`англ`,title:`Sasha Solomon, «200 OK! Error Handling in GraphQL»`,url:`https://www.youtube.com/watch?v=A5-H6MtTvqk`,why:`Двадцать минут, после которых ошибки в схеме кажутся очевидными.`},{type:`документация`,lang:`англ`,title:`GraphQL, «Response»`,url:`https://graphql.org/learn/response/`,why:"Точные правила: что лежит в `data`, `errors` и когда."},{type:`документация`,lang:`англ`,title:`Hot Chocolate, «Mutations»`,url:`https://chillicream.com/docs/hotchocolate/defining-a-schema/mutations`,why:`Соглашения для мутаций и ошибки из исключений.`},{type:`документация`,lang:`англ`,title:`Relay, «Cursor Connections»`,url:`https://relay.dev/graphql/connections.htm`,why:"Откуда взялись `edges`, `node` и `pageInfo`."},{type:`книга`,lang:`англ`,title:`Marc-André Giroux, «Production Ready GraphQL»`,url:`https://productionreadygraphql.com/`,why:`Лучшая книга о проектировании схем, автор делал GraphQL в GitHub и Shopify.`}]}]}],a={id:e,title:t,about:n,min:50,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};