title: Балансировка
about: Поставить десять серверов легко. Трудно сделать так, чтобы работали все десять.
min: 50
# case | Девять отдыхают
Сервис мест вырос до десяти подов. Графики странные: один загружен на сто процентов, ещё трое на половину, остальные спят. Балансировщик исправен, все поды здоровы. Сервис заказов ходит сюда по gRPC.

::: predict
? Почему запросы не расходятся поровну?
- Он выбирает сервер по адресу клиента, а клиент один
+ Он раздал не запросы, а соединения, и раздал один раз
- Медленные поды сами отказываются от работы
> gRPC держит одно соединение HTTP/2 и пускает по нему все запросы сразу. Обычный балансировщик Kubernetes выбирает под в момент соединения. Соединились один раз утром, и весь день один клиент кормит один под.
:::

С HTTP/1.1 это почти незаметно: соединений много, они часто меняются. С HTTP/2 видно сразу.

# level | Соединения или запросы
| | L4 | L7 |
|---|---|---|
| Что видит | адреса и порты | путь, заголовки, код ответа |
| Что раздаёт | соединения | запросы |
| Цена | почти ничего | разбирает каждый запрос |
| Примеры | Service в Kubernetes | YARP, nginx, Envoy |

::: q
? Десять подов за обычным Service, клиент один, протокол gRPC. Сколько подов работает?
= 1
> Соединение одно. Лечат двумя способами: ставят перед подами балансировщик L7 или учат клиента самого держать соединения со всеми подами. В .NET для второго есть `Grpc.Net.Client` с адресом `dns:///` и правилом `RoundRobinConfig`. Но обычный Service прячет поды за одним адресом, поэтому ему ставят `clusterIP: None` (headless): тогда DNS отдаёт адреса всех подов. И задай `DnsResolverFactory(refreshInterval: …)`, иначе о новых подах клиент узнает только при обрыве связи.
:::

Похожая беда живёт в обычном `HttpClient`.

::: bug
? Сервис увеличили с двух подов до десяти. Клиенты по-прежнему ходят в два старых. Где причина?
```cs
builder.Services.AddSingleton(new HttpClient(new SocketsHttpHandler
{
    MaxConnectionsPerServer = 50,
    ConnectTimeout = TimeSpan.FromSeconds(1),
}));
```
= 1
* Адреса узнают, когда открывают соединение. Когда откроется следующее?
> Соединение живёт, пока по нему ходят, а адрес спрашивают только при открытии. Нужен `PooledConnectionLifetime = TimeSpan.FromMinutes(2)`: старые соединения закроются, новые увидят новых. `IHttpClientFactory` делает это за тебя: меняет обработчик раз в две минуты.
:::

# choose | Кому отдать запрос
::: sim balance
Сначала здоровые серверы, потом больные. Смотри на высоту столбиков.
:::

::: q
? Один сервер из десяти стал впятеро медленнее. Почему раздача по кругу опаснее всего?
+ Он получает столько же, сколько здоровые, и очередь к нему растёт без конца
- По кругу дольше выбирать
- Она замечает задержку и шлёт ему повторы тех же запросов, поэтому работы у него больше
> Десятая часть людей попадает в вечность. Кто смотрит на число незаконченных запросов, замечает медленного сам: у него их копится больше.
:::

Смотреть на всех дорого, а главное, опасно. Если балансировщиков двадцать и все видят одного самого свободного, все двадцать разом бросятся к нему. Поэтому берут [[p2c|лучшего из двух случайных]]: почти тот же результат, без толкотни. В YARP это правило стоит по умолчанию.

# sick | Самый свободный оказался сломан
Сервер 1 потерял доступ к базе и отвечает `500` за миллисекунду. Я поднял десять серверов за настоящим YARP 2.3 и померил.

| Правило | Доля запросов у сломанного |
|---|---|
| `RoundRobin` | 10 % |
| `PowerOfTwoChoices` | 15 % |
| `LeastRequests` | **64 %** |

Кто быстро падает, тот всегда свободен. Лучшее правило для медленного сервера стало худшим для сломанного.

::: predict
? Включаем в YARP проверку здоровья `Passive` с политикой `TransportFailureRate`. Какой станет доля при `LeastRequests`?
- Около нуля
- Около 10 %
+ Останется около 64 %
> В моём прогоне вышло 67 %. Эта политика считает **обрывы связи**, а ответ `500` для неё удачный: связь ведь не порвалась. Когда сервер рвал соединение, его вывели сразу, ошибок осталось 0,1 %.
:::

Значит, нужно одно из двух. Активная проверка: YARP сам раз в 15 секунд зовёт `/ready`, и под без базы честно говорит «не готов». Или своя пассивная политика, которая смотрит на код ответа. Это и есть [[outlier-ejection|вывод сбойного]].

```json
"HealthCheck": {
  "Active": { "Enabled": true, "Policy": "ConsecutiveFailures", "Interval": "00:00:05", "Timeout": "00:00:02", "Path": "/ready" },
  "Passive": { "Enabled": true, "Policy": "FiveInRow", "ReactivationPeriod": "00:00:30" }
}
```

::: task cs
Напиши балансировщик, который выдержит и медленного, и сломанного.

- `Pick()` берёт двух случайных из доступных и выбирает того, у кого меньше незаконченных запросов.
- `Done(server, ok)` зовут, когда ответ пришёл.
- Пять неудач подряд: сервер выведен на 30 секунд. Удача обнуляет счёт.
- Выведены все: лучше слать хоть кому-то, чем отказать каждому. Выбирай из всех.
--- start
public class Balancer(int servers, Random random, TimeProvider clock)
{
    int turn;

    public int Pick() => turn++ % servers;

    public void Done(int server, bool ok) { }
}
--- solution
public class Balancer(int servers, Random random, TimeProvider clock)
{
    readonly Lock gate = new();
    readonly int[] busy = new int[servers], failed = new int[servers];
    readonly DateTimeOffset[] awayUntil = new DateTimeOffset[servers];

    public int Pick()
    {
        lock (gate)
        {
            var now = clock.GetUtcNow();
            int[] can = [.. Enumerable.Range(0, servers).Where(s => awayUntil[s] <= now)];
            if (can.Length == 0) can = [.. Enumerable.Range(0, servers)];

            int a = can[random.Next(can.Length)], b = can[random.Next(can.Length)];
            int best = busy[b] < busy[a] ? b : a;
            busy[best]++;
            return best;
        }
    }

    public void Done(int server, bool ok)
    {
        lock (gate)
        {
            busy[server]--;
            failed[server] = ok ? 0 : failed[server] + 1;
            if (failed[server] < 5) return;
            failed[server] = 0;
            awayUntil[server] = clock.GetUtcNow() + TimeSpan.FromSeconds(30);
        }
    }
}
--- tests
var clock = new Hands(); Balancer New(int n) => new(n, new Random(3), clock);
var b = New(10); var got = new int[10]; for (int i = 0; i < 2000; i++) got[b.Pick()]++;
T.Check("две тысячи незаконченных лежат ровно", got.Max() - got.Min() <= 12, $"у одного {got.Max()}, у другого {got.Min()}");
b = New(10); got = new int[10]; for (int i = 0; i < 3000; i++) { int s = b.Pick(); got[s]++; if (s != 4) b.Done(s, true); }
T.Check("медленный почти ничего не получает", got[4] < 60, $"из 3 000 ему досталось {got[4]}"); T.Check("остальные работают все", got.Where((_, i) => i != 4).Min() > 150, $"кому-то досталось {got.Where((_, i) => i != 4).Min()}");
b = New(10); got = new int[10]; for (int i = 0; i < 3000; i++) { int s = b.Pick(); got[s]++; b.Done(s, s != 4); }
T.Equal("сломанный получил пять запросов и выведен", 5, got[4]);
clock.Move(29); for (int i = 0; i < 500; i++) { int s = b.Pick(); got[s]++; b.Done(s, true); } T.Equal("29 секунд спустя ещё выведен", 5, got[4]);
clock.Move(2); for (int i = 0; i < 500; i++) { int s = b.Pick(); got[s]++; b.Done(s, true); } T.Check("через 30 секунд вернулся", got[4] > 20, $"получил {got[4] - 5}");
b = New(3); for (int i = 0; i < 400; i++) { int s = b.Pick(); b.Done(s, s != 1 || i % 4 != 0); } got = new int[3]; for (int i = 0; i < 300; i++) { int s = b.Pick(); got[s]++; b.Done(s, true); }
T.Check("редкие ошибки не выводят: важны пять подряд", got[1] > 50, $"из 300 ему досталось {got[1]}");
b = New(3); for (int i = 0; i < 60; i++) b.Done(b.Pick(), false); got = new int[3]; for (int i = 0; i < 300; i++) { int s = b.Pick(); got[s]++; b.Done(s, true); }
T.Check("выведены все: шлём всем, а не падаем", got.Min() > 40, $"меньше всех получил {got.Min()}");
class Hands : TimeProvider { DateTimeOffset now = new(2026, 12, 30, 12, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => now; public void Move(double s) => now += TimeSpan.FromSeconds(s); }
--- bad
public class Balancer(int servers, Random random, TimeProvider clock)
{
    readonly int[] busy = new int[servers];
    public int Pick() { int a = random.Next(servers), b = random.Next(servers), s = busy[b] < busy[a] ? b : a; busy[s]++; return s; }
    public void Done(int server, bool ok) => busy[server]--;
}
--- bad
public class Balancer(int servers, Random random, TimeProvider clock)
{
    readonly int[] failed = new int[servers]; readonly DateTimeOffset[] away = new DateTimeOffset[servers];
    public int Pick() { var can = Enumerable.Range(0, servers).Where(s => away[s] <= clock.GetUtcNow()).ToArray(); if (can.Length == 0) can = Enumerable.Range(0, servers).ToArray(); return can[random.Next(can.Length)]; }
    public void Done(int s, bool ok) { failed[s] = ok ? 0 : failed[s] + 1; if (failed[s] >= 5) { failed[s] = 0; away[s] = clock.GetUtcNow().AddSeconds(30); } }
}
--- bad
public class Balancer(int servers, Random random, TimeProvider clock)
{
    readonly int[] busy = new int[servers], failed = new int[servers]; readonly DateTimeOffset[] away = new DateTimeOffset[servers];
    public int Pick() { var can = Enumerable.Range(0, servers).Where(s => away[s] <= clock.GetUtcNow()).ToArray(); if (can.Length == 0) can = Enumerable.Range(0, servers).ToArray(); int a = can[random.Next(can.Length)], b = can[random.Next(can.Length)], x = busy[b] < busy[a] ? b : a; busy[x]++; return x; }
    public void Done(int s, bool ok) { busy[s]--; if (!ok && ++failed[s] >= 5) { failed[s] = 0; away[s] = clock.GetUtcNow().AddSeconds(30); } }
}
--- hint
Три массива по числу серверов: незаконченные, неудачи подряд, «выведен до».
--- hint
Сначала собери список доступных. Пустой: возьми всех. Двух случайных выбирай уже из него.
:::

::: q
? База легла, и `/ready` не прошёл ни один из десяти серверов. Что сделает YARP по умолчанию?
+ Будет слать запросы всем, будто все здоровы
- Сразу ответит 503 на всё, пока хоть один не оживёт
- Остановится
> Правило зовётся `HealthyOrPanic`: если больны все, скорее всего врёт проверка или беда общая. Выгнать всех значит положить сайт самому, вместе со страницами, которым база не нужна.
:::

# stay | Кто должен вернуться туда же
Иногда человека хотят всегда вести на один сервер: там его корзина в памяти. Это [[sticky|липкие сессии]].

::: predict
? Чем они плохи?
+ Сервер перезапустили, и корзины нет; добавили сервер, а он пустует
- Их нельзя настроить без Redis, а он сам станет точкой отказа
- Они медленнее
> Память сервера стала базой данных, только без копий. Держи состояние в Redis или в базе, и любой сервер подойдёт любому человеку.
:::

Исключение честное: WebSocket и SignalR. Соединение долгое, его не перекинуть. Раздай их при подключении, а при выкатке закрывай понемногу, иначе сто тысяч клиентов переподключатся в одну секунду.

::: explain
? Перед тобой схема: клиенты → балансировщик → десять серверов. Какие вопросы ты задашь?
* L4 или L7, какой протокол
* по какому правилу выбирают сервер
* как узнают о больном, и считается ли `500` болезнью
* что будет, если больны все
* есть ли состояние в памяти серверов
* как уходит сервер при выкатке
> Сначала протокол: если HTTP/2 или gRPC, то балансировщик должен раздавать запросы, а не соединения. Потом правило: лучший из двух по незаконченным запросам, и обязательно с выводом тех, кто сыплет ошибками, иначе сломанный соберёт всё на себя. Узнаю, что делает балансировщик, когда больны все. И спрошу про память серверов: если там что-то живёт, то любая выкатка это потеря.
:::

# quiz | Квиз
::: quiz
? Почему gRPC плохо ложится на L4-балансировщик?
+ Все запросы идут по одному долгому соединению
- L4 не умеет TLS, а gRPC без шифрования не работает
- gRPC слишком быстрый
> Раздают соединения, а оно одно.

? Сервер отвечает ошибкой за миллисекунду. Какое правило отдаст ему больше всего запросов?
+ Самому свободному
- По кругу
- Наугад
> У него всегда ноль незаконченных.

? Что считает `TransportFailureRate` в YARP?
+ Обрывы связи и таймауты
- Любые ответы с кодом 5xx
- Долгие ответы
> Код `500` для неё обычный ответ. Для него нужна активная проверка или своя политика.

? Зачем `PooledConnectionLifetime`?
+ Чтобы клиент время от времени заново узнавал адреса
- Чтобы не кончились порты
- Для шифрования
> Адрес спрашивают только при открытии соединения.

? Что даёт выбор лучшего из двух случайных против выбора лучшего из всех?
+ Балансировщики не бросаются все к одному серверу
+ Не нужно просматривать всех
- Точнее распределяет
  > Чуть менее ровно, но этого не заметно.
> Почти тот же результат дешевле и без толкотни.
:::

# more | Куда копать дальше
::: sources
статья | англ | Sam Rose, «Load Balancing» | https://samwho.dev/load-balancing/ | Живые картинки: видно, как разные правила раздают запросы.
документация | англ | YARP, балансировка | https://learn.microsoft.com/en-us/aspnet/core/fundamentals/servers/yarp/load-balancing | Готовые правила и как написать своё.
документация | англ | YARP, проверки здоровья | https://learn.microsoft.com/en-us/aspnet/core/fundamentals/servers/yarp/dests-health-checks | Активные, пассивные и что делать, когда больны все.
документация | англ | gRPC в .NET, балансировка на клиенте | https://learn.microsoft.com/en-us/aspnet/core/grpc/loadbalancing | Как клиент сам держит соединения со всеми.
книга | англ | Google SRE, «Load Balancing in the Datacenter» | https://sre.google/sre-book/load-balancing-datacenter/ | Почему простые правила не хватают и что придумали вместо.
видео | англ | Tyler McMullen, «Load Balancing is Impossible» | https://www.youtube.com/watch?v=kpvbOzHUakA | Полчаса о том, где ломается каждое правило.
:::
