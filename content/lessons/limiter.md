title: Ограничитель частоты
about: Один счётчик в Redis ты уже писал. Теперь запросов двести тысяч в секунду, клиентов миллион, и за точность приходится платить.
min: 50
# ask | Требования
Публичный API: чужие программы ходят к нам по ключам. Отдел продаж обещал каждому клиенту предел по договору, обычно тысячу запросов в минуту. Договорились:

- двадцать серверов, в пик 200 000 запросов в секунду, миллион клиентов;
- проверка добавляет к запросу не больше миллисекунды, в том числе на 99-м перцентиле;
- пропустить лишние десять процентов можно, отказать раньше договора нельзя;
- сломался ограничитель, API продолжает работать и **остаётся защищённым**.

::: q
? Предложили хранить журнал: время каждого запроса за последнюю минуту, около 60 байт на запись. Сколько гигабайт займут миллион клиентов, если каждый выбирает свою тысячу?
= 60 ±3
* Миллион клиентов × тысяча записей × 60 байт.
> 60 ГБ оперативной памяти, чтобы считать до тысячи. Журнал точнее всех, но платишь за каждый запрос. Два числа на клиента уложатся в сотню мегабайт.
:::

# two | Два числа вместо журнала
Счётчик на каждую минуту дёшев, но на границе окна пропускает двойную порцию. Журнал точен, но дорог. Середину придумали в Cloudflare: берём счётчик прошлой минуты **с весом**, равным доле, которая ещё попадает в последние шестьдесят секунд.

```text
оценка = прошлая минута × (1 − прошло / 60) + текущая минута
```

::: q
? В прошлую минуту клиент прислал 80 запросов. Идёт 15-я секунда новой, в ней уже 30. Какова оценка?
= 90
* От прошлой минуты в окно попадает ещё 45 секунд из 60.
> 80 × 0,75 + 30 = 90. Предположили, что прошлые восемьдесят шли ровно. Это неправда, но на 400 миллионах запросов Cloudflare ошибся в 0,003 % случаев.
:::

::: q
? Когда такая оценка врёт сильнее всего?
+ Когда все запросы прошлой минуты пришли одной пачкой в её начале или в конце
- Когда клиентов стало больше миллиона и счётчики не помещаются в память
- Когда часы серверов переводят на летнее время
> Пачка пришла в первую секунду прошлой минуты: её уже можно забыть, а формула помнит ещё почти минуту. Пачка в последнюю секунду: формула забывает её слишком рано.
:::

# trips | Каждый запрос через Redis?
200 000 проверок в секунду это 200 000 походов в сеть. Один узел Redis на таком темпе уже упирается в своё единственное ядро, а каждый запрос ждёт дорогу туда и обратно.

::: predict
? Тогда считаем в памяти сервера и раз в секунду сверяемся с общим счётом. Предел тысяча в минуту. Клиент выпалил 2 000 запросов за одну секунду, они разошлись по двадцати серверам поровну. Сколько пройдёт?
- 1 000: общий предел никуда не делся
- Около 1 050, ошибка в пределах пары процентов
+ Почти все 2 000
> Каждый сервер увидел свои сто запросов и решил, что всё в порядке. Правду они узнают через секунду, и тогда закроют клиента надолго. Ошибка равна темпу клиента, умноженному на время между сверками.
:::

Есть и другой способ не ходить в Redis каждый раз: **брать разрешения пачкой**. Сервер просит сразу двадцать штук и раздаёт их из кармана. Выдать больше предела так нельзя: разрешения кончаются в общем кошельке.

| Способ | Походов в Redis | Куда ошибается |
|---|---|---|
| Спрашивать каждый раз | 200 000 в секунду | никуда |
| Считать у себя, сверяться раз в секунду | 20 серверов, раз в секунду | пропустит лишнее при рывке |
| Брать пачками по 20 | 10 000 в секунду | откажет чуть раньше: разрешения лежат в чужих карманах |

::: q
? Предел 1 000 в минуту, пачка 20, серверов двадцать. Сколько разрешений в худшем случае застрянет в карманах девятнадцати других серверов, когда двадцатому откажут?
= 380 ±19
* По одной почти полной пачке у каждого.
> 19 × 20 = 380, больше трети предела. Вот цена пачки. Поэтому размер пачки выбирают от предела: для тысячи возьми пять, для миллиона хоть тысячу.
:::

::: task cs
Напиши карман разрешений. `take(клиент, минута, сколько)` это поход в общее хранилище: вернёт, сколько дали, от нуля до запрошенного.

- Пока в кармане есть разрешения, в хранилище не ходим.
- Дали меньше, чем просили: кошелёк пуст. До конца минуты больше не спрашиваем. Именно тот, кому отказано, стучится чаще всех.
- Новая минута: старые разрешения сгорели, отказ забыт. Номер минуты это секунды Unix, делённые на 60.
- Вызывают из многих потоков. Пока для одного клиента ждём хранилище, остальные клиенты работают.
--- start
public class Pocket(Func<string, long, int, int> take, int portion, TimeProvider clock)
{
    public bool TryAcquire(string client)
    {
        long minute = clock.GetUtcNow().ToUnixTimeSeconds() / 60;
        return take(client, minute, 1) == 1;
    }
}
--- solution
public class Pocket(Func<string, long, int, int> take, int portion, TimeProvider clock)
{
    class Purse { public long Minute; public int Left; public bool Closed; }

    readonly ConcurrentDictionary<string, Purse> purses = new();

    public bool TryAcquire(string client)
    {
        var purse = purses.GetOrAdd(client, _ => new());
        lock (purse)                                     // замок на одного клиента, не на всех
        {
            long minute = clock.GetUtcNow().ToUnixTimeSeconds() / 60;
            if (purse.Minute != minute) (purse.Minute, purse.Left, purse.Closed) = (minute, 0, false);
            if (purse.Left == 0 && !purse.Closed)
            {
                purse.Left = take(client, minute, portion);
                purse.Closed = purse.Left < portion;     // дали меньше: больше там нет
            }
            if (purse.Left == 0) return false;
            purse.Left--;
            return true;
        }
    }
}
--- tests
var clock = new Hands(); var shop = new Shop(100); int Pass(Pocket p, string who, int n) => Enumerable.Range(0, n).Count(_ => p.TryAcquire(who));
var one = new Pocket(shop.Take, 10, clock); T.Equal("предел 100, просили 1000", 100, Pass(one, "а", 1000)); T.Check("в хранилище сходили не больше 11 раз", shop.Trips <= 11, $"походов: {shop.Trips}"); int was = shop.Trips; T.Equal("отказанный продолжает стучаться", 0, Pass(one, "а", 5000)); T.Equal("и до хранилища не доходит", was, shop.Trips);
T.Equal("другой клиент считается отдельно", 100, Pass(one, "б", 200));
clock.Move(60); T.Equal("новая минута, новые сто", 100, Pass(one, "а", 300));
shop = new(100); var left = new Pocket(shop.Take, 10, clock); var right = new Pocket(shop.Take, 10, clock); int both = 0; for (int i = 0; i < 300; i++) both += (left.TryAcquire("а") ? 1 : 0) + (right.TryAcquire("а") ? 1 : 0); T.Equal("два сервера на один кошелёк", 100, both);
shop = new(25); var small = new Pocket(shop.Take, 10, clock); T.Equal("предел не делится на пачку", 25, Pass(small, "а", 100)); T.Equal("дали меньше, чем просили: четвёртый раз не спрашиваем", 3, shop.Trips);
shop = new(100); var burn = new Pocket(shop.Take, 10, clock); Pass(burn, "а", 1); clock.Move(60); shop.Limit = 0; T.Equal("разрешения прошлой минуты сгорели", 0, Pass(burn, "а", 20));
shop = new(100); var busy = new Pocket(shop.Take, 10, clock); int sum = 0; await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(() => Interlocked.Add(ref sum, Pass(busy, "а", 500))))); T.Equal("восемь потоков сразу", 100, sum); T.Check("и походов всё ещё не больше 11", shop.Trips <= 11, $"походов: {shop.Trips}");
var gate = new ManualResetEventSlim(); var slow = new Pocket((who, m, n) => { if (who == "медленный") gate.Wait(4000); return n; }, 10, clock); var stuck = Task.Run(() => slow.TryAcquire("медленный")); await Task.Delay(100); var quick = Task.Run(() => slow.TryAcquire("быстрый")); bool free = await Task.WhenAny(quick, Task.Delay(1500)) == quick; gate.Set(); await stuck; T.Check("чужое ожидание не мешает", free, "пока один клиент ждал хранилище, другой стоял вместе с ним: замок один на всех");
class Shop(int limit) { public int Limit = limit, Trips; readonly Dictionary<(string, long), int> given = []; public int Take(string who, long minute, int n) { lock (given) { Trips++; given.TryGetValue((who, minute), out int g); int ok = Math.Clamp(Limit - g, 0, n); given[(who, minute)] = g + ok; return ok; } } }
class Hands : TimeProvider { DateTimeOffset now = new(2026, 12, 30, 12, 0, 5, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => now; public void Move(double s) => now += TimeSpan.FromSeconds(s); }
--- bad
public class Pocket(Func<string, long, int, int> take, int portion, TimeProvider clock)
{
    readonly Dictionary<string, (long Minute, int Left)> purses = [];
    public bool TryAcquire(string client)
    {
        lock (purses)
        {
            long minute = clock.GetUtcNow().ToUnixTimeSeconds() / 60;
            if (!purses.TryGetValue(client, out var p) || p.Minute != minute) p = (minute, 0);
            if (p.Left == 0) p.Left = take(client, minute, portion);
            bool ok = p.Left > 0; purses[client] = (minute, ok ? p.Left - 1 : 0); return ok;
        }
    }
}
--- bad
public class Pocket(Func<string, long, int, int> take, int portion, TimeProvider clock)
{
    class Purse { public int Left; public bool Closed; }
    readonly ConcurrentDictionary<string, Purse> purses = new();
    public bool TryAcquire(string client)
    {
        var purse = purses.GetOrAdd(client, _ => new());
        lock (purse)
        {
            if (purse.Left == 0 && !purse.Closed) { purse.Left = take(client, clock.GetUtcNow().ToUnixTimeSeconds() / 60, portion); purse.Closed = purse.Left < portion; }
            if (purse.Left == 0) return false;
            purse.Left--; return true;
        }
    }
}
--- bad
public class Pocket(Func<string, long, int, int> take, int portion, TimeProvider clock)
{
    class Purse { public long Minute; public int Left; public bool Closed; }
    readonly ConcurrentDictionary<string, Purse> purses = new();
    public bool TryAcquire(string client)
    {
        var purse = purses.GetOrAdd(client, _ => new());
        lock (purse)
        {
            long minute = clock.GetUtcNow().ToUnixTimeSeconds() / 60;
            if (purse.Minute != minute) (purse.Minute, purse.Left, purse.Closed) = (minute, 0, false);
            if (purse.Left == 0 && !purse.Closed) { purse.Left = take(client, minute, portion); purse.Closed = purse.Left == 0; }
            if (purse.Left == 0) return false;
            purse.Left--; return true;
        }
    }
}
--- hint
На каждого клиента нужны три поля: номер минуты, сколько осталось, закрыт ли до конца минуты.
--- hint
`ConcurrentDictionary.GetOrAdd` вернёт объект клиента, а `lock` бери на нём самом.
:::

В настоящем сервисе `take` асинхронный, и вместо `lock` там `SemaphoreSlim`. Мысль та же.

# scheme | Собери и сломай
::: design Ограничитель для публичного API
node client 0,1 | Программа | клиента
node gate 1,1 | Gateway | двадцать копий | place=gate
node lib 1,1 | Сервисы | каждый сам | place=lib
node redis 2,0 | Redis | счётчики | count=redis/pocket
node api 2,1 | API
node plans 2,2 | Договоры | пределы
wire client > gate | | place=gate
wire client > lib | | place=lib
wire gate > redis | каждый раз | place=gate, count=redis
wire lib > redis | каждый раз | place=lib, count=redis
wire gate > redis | пачками | place=gate, count=pocket
wire lib > redis | пачками | place=lib, count=pocket
wire gate > api | | place=gate
wire lib > api | | place=lib
wire plans ~> gate | изменения | place=gate
wire plans ~> lib | изменения | place=lib
choice place | Где стоит проверка
- gate | В gateway, перед всеми сервисами
- lib | В каждом сервисе своя, через общую библиотеку
choice count | Где счёт
- local | В памяти сервера, предел делим на двадцать
- redis | В Redis, спрашиваем на каждый запрос
- pocket | В Redis, но разрешения берём пачками
choice algo | Что храним на клиента
- fixed | Один счётчик на минуту
- log | Время каждого запроса
- two | Счётчики двух соседних минут, прошлая с весом
choice down | Redis не отвечает
- open | Пускаем всех, пока не поднимется
- closed | Отказываем всем: без счёта пускать нельзя
- own | Каждый сервер считает у себя свою долю предела
case Клиент держит два соединения, и попал на два сервера из двадцати
no | count=local | Каждому серверу досталась двадцатая доля, пятьдесят. Клиент получил отказ на сотом запросе, а в договоре тысяча.
yes | * | Счёт общий: неважно, на какие серверы он попал.
case Пик, 200 000 запросов в секунду
no | count=redis | Двести тысяч походов в сеть. Узел Redis упёрся в ядро, хвост задержки вырос до десятков миллисекунд у всех сразу.
yes | count=local | Считаем в памяти, сеть не нужна.
yes | count=pocket | Походов в разы меньше, остальное берётся из кармана за микросекунды.
case Миллион клиентов, у каждого предел тысяча
no | algo=log | Шестьдесят гигабайт меток времени ради одного сравнения.
yes | * | По паре чисел на клиента: сотня мегабайт.
case Тысяча запросов в 11:59:59 и ещё тысяча в 12:00:00
no | algo=fixed | Минута новая, счётчик новый. За две секунды прошли две тысячи.
yes | algo=log | Журнал помнит последние шестьдесят секунд, где бы они ни начались.
yes | algo=two | В 12:00:00 прошлая минута ещё весит почти целиком: вторая тысяча не пройдёт.
case Redis лёг на десять минут, а у клиента цикл с ошибкой
yes | count=local | Счёт и так лежал в памяти каждого сервера. Redis здесь ни при чём.
no | down=open | Защита исчезла вместе с Redis. Один клиент шлёт пятьдесят тысяч в секунду, и API ложится следом.
no | down=closed | Вспомогательная деталь выключила весь API. Клиенты без всякой вины получают отказ.
yes | down=own | Счёт стал грубым: кому-то достанется меньше, кому-то больше. Но цикл с ошибкой упрётся в стену, а остальные работают.
case Команда выкатила новый сервис и забыла про ограничитель
no | place=lib | Он стоит открытый. Узнаете, когда его положат.
yes | place=gate | Мимо gateway дороги нет, новый сервис защищён с первой минуты.
> Точность оказалась покупкой. Полная точность стоит похода в сеть на каждый запрос, и она здесь никому не нужна: договор переживёт несколько лишних процентов.
:::

::: explain
? Клиент жалуется: «Договор на тысячу, а отказ пришёл на 960-м запросе». Объясни ему и предложи, что изменить.
* разрешения выдают серверам пачками, часть лежит в карманах других серверов
* зачем так: иначе каждый запрос стоил бы похода в Redis
* пачку можно уменьшать, когда предел близко
* выдавать предел с запасом: в договоре 1 000, внутри 1 100
* отказ должен говорить, когда прийти снова
> Разрешения разложены по серверам пачками, и сорок штук остались в карманах тех серверов, куда вы больше не попали. Так мы не тратим на каждую проверку поход в сеть. Ошибка в вашу пользу или против вас это наш выбор, и против клиента ошибаться нельзя. Поэтому пачку уменьшим до пяти: в чужих карманах застрянет не больше 19 × 5 = 95. А внутри предел поставим 1 100, и этих девяноста пяти вам хватит с запасом. В ответе 429 уже есть `Retry-After`: через столько секунд откроется новое окно.
:::

# quiz | Квиз
::: quiz
? Чем хорош способ с двумя счётчиками?
+ Почти точен и держит на клиента всего два числа
- Совершенно точен, поэтому журнал больше не нужен
- Не требует общего хранилища между серверами
> Он предполагает, что прошлая минута была ровной. Обычно этого хватает.

? Почему отказ надо запоминать у себя до конца минуты?
- Чтобы клиент не увидел на одну и ту же минуту разные ответы от разных серверов
+ Иначе каждый запрос отказанного клиента идёт в Redis, а стучится он чаще всех
- В Redis отказ хранить нельзя: ключ с нулём он сразу удаляет
> Защита от потока не должна сама пропускать этот поток дальше.

? Сервер считает у себя и сверяется раз в секунду. От чего зависит, сколько лишнего он пропустит?
- От того, сколько всего клиентов и серверов
- От того, какой предел записан в договоре
+ От темпа клиента и времени между сверками
> За секунду до сверки каждый сервер видит только свою долю.

? Разрешения берут пачками. Куда ошибается такой ограничитель?
+ Может отказать раньше предела, но лишнего не выдаст
- Может выдать лишнее, но раньше предела не откажет
- Ошибается в обе стороны одинаково
> Все разрешения вышли из одного кошелька, больше предела их не бывает.

? Где лучше держать таблицу «клиент, его предел»?
- В Redis рядом со счётчиком, спрашивать при каждой проверке
+ В памяти каждого сервера, а изменения рассылать событием
- В настройках, менять выкаткой
> Договоры меняются редко, а читают их двести тысяч раз в секунду.
:::

# more | Куда копать дальше
::: sources
статья | англ | How we built rate limiting capable of scaling to millions of domains, Cloudflare | https://blog.cloudflare.com/counting-things-a-lot-of-different-things/ | Откуда взялся способ с двумя счётчиками и как измерили его ошибку.
статья | англ | Scaling your API with rate limiters, Stripe | https://stripe.com/blog/rate-limiters | Четыре разных ограничителя и зачем нужен каждый.
видео | англ | Design a Distributed Rate Limiter, Hello Interview | https://www.youtube.com/watch?v=MIJFyUPG4Z4 | Разбор на час, с вопросами собеседника.
видео | рус | Проектирование системы ограничения скорости, ByteByteGo | https://www.youtube.com/watch?v=YXkOdWBwqaA | Восемь минут, есть русская дорожка.
документация | рус | Ограничение частоты в ASP.NET Core | https://learn.microsoft.com/ru-ru/aspnet/core/performance/rate-limit | Готовые ограничители и их настройки.
:::
