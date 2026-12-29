title: Уведомления
about: Код входа, чек и реклама уходят через одни и те же двери. Для одного страшно опоздать, для другого повториться, для третьего потеряться.
min: 50
# ask | Требования
Маркетплейс шлёт три вида уведомлений:

| Что | Куда | Чего боимся |
|---|---|---|
| Код входа | SMS | опоздал на минуту, и человек ушёл |
| «Заказ оплачен», «Курьер едет» | пуш и почта | потерялось, и человек звонит в поддержку |
| «Скидки до вечера», пять миллионов человек | пуш и почта | пришло дважды, и человек отписался |

Рассылка должна уйти за час. Поставщик SMS принимает сто штук в секунду, поставщик пушей десять тысяч.

::: q
? С какой скоростью надо отправлять рассылку, чтобы уложиться в час? Штук в секунду.
= 1390 ±100
> 5 000 000 : 3 600 ≈ 1 390. Поставщику пушей это нипочём.
:::

::: q
? Маркетолог предлагает послать ту же рассылку по SMS. Сколько часов она займёт?
= 13,9 ±0.5
* Поставщик принимает сто в секунду.
> 50 000 секунд, почти четырнадцать часов. И всё это время коды входа стоят в той же очереди. Чужой предел тоже часть твоей схемы.
:::

# once | Ни одного дважды, ни одного потерянного
::: trace Обработчик отправляет SMS и в какой-то момент умирает
| В нашей таблице | У поставщика | Что получит человек |
```text
1  взять задание, state = 'sending'
2  вызвать поставщика
3  получить ответ «принято»
4  state = 'sent'
```
@ 1 | sending | ничего | пока ничего
Умер здесь: сообщение не ушло. Повтор безопасен и даже необходим.
@ 2 | sending | принято | SMS
Умер здесь: сообщение ушло. Повтор отправит второе.
? Обработчик перезапустился и видит в таблице `sending`. Ушла SMS или нет?
+ По нашей таблице не узнать: оба случая выглядят в ней одинаково
- Ушла: `sending` ставят в тот момент, когда поставщик её принял
- Не ушла: об ушедшей в таблице всегда успевает появиться `sent`
> Между вызовом чужой системы и записью в свою всегда есть щель. Закрыть её нельзя, можно только решить, что делать, когда в неё попал.
@ 3 | sending | принято | SMS
Ответ у нас в памяти, но память пропадёт вместе с процессом.
@ 4 | sent | принято | SMS
Теперь повтора не будет.
:::

Что с этим делают:

1. Поставщик принимает **ключ**: шлём один и тот же ключ, повтор он отбросит сам. У хороших поставщиков это есть, у многих SMS-шлюзов нет.
2. Поставщика можно **спросить**: «принимал сообщение 7a1?» Тогда щель закрывается вопросом.
3. Не умеет ни того ни другого: решаем по виду сообщения.

::: q
? Поставщик без ключа и без справки. Обработчик нашёл задание в состоянии `sending`. Отметь верные решения.
+ Код входа: отправить ещё раз
+ Реклама: не отправлять
- Код входа: не отправлять, второй код запутает человека
- Реклама: отправить ещё раз, иначе потеряем покупателя
> Два одинаковых кода никому не мешают, а без кода не войти. С рекламой наоборот. Код при этом шлём **тот же самый**, не новый.
:::

::: q
? Событие «заказ 512 оплачен» пришло из Kafka второй раз. По чему понять, что пуш уже ставили в очередь?
+ Уникальный ключ: событие, человек, канал
- Уникальный ключ: человек и текст сообщения
- Время: два пуша за минуту значит повтор
> Текст «Курьер едет» законно приходит дважды, по двум разным заказам. А одно событие одному человеку в один канал уходит один раз: `insert … on conflict do nothing`.
:::

# calm | Пятьдесят звонков в кармане
Товар выложили, и за минуту его оценили пятьдесят человек. Пятьдесят пушей это повод отключить уведомления навсегда. Первый показываем сразу, остальные копим: «и ещё 49».

::: task cs
Напиши накопитель. `send(кому, о чём, сколько)` отправляет пуш, `Tick()` зовут раз в секунду.

- Первое событие отправь сразу, `сколько = 1`. С него начинается окно длиной `window`.
- События внутри окна копи молча.
- Окно кончилось, и что-то накопилось: отправь одним пушем и начни новое окно.
- Окно кончилось, и не накопилось ничего: забудь о нём. `Open` показывает, сколько окон помним, память не должна расти.
- Человек и тема вместе дают отдельное окно. Вызывают из разных потоков.
- `send` бывает долгим и сам может добавить событие. Не держи замок, пока он работает.
--- start
public class Calm(TimeSpan window, TimeProvider clock, Action<string, string, int> send)
{
    public int Open => 0;

    public void Add(string user, string topic) => send(user, topic, 1);

    public void Tick() { }
}
--- solution
public class Calm(TimeSpan window, TimeProvider clock, Action<string, string, int> send)
{
    readonly Dictionary<(string User, string Topic), (DateTimeOffset Until, int Count)> open = [];

    public int Open { get { lock (open) return open.Count; } }

    public void Add(string user, string topic)
    {
        lock (open)
        {
            if (open.TryGetValue((user, topic), out var w)) { open[(user, topic)] = (w.Until, w.Count + 1); return; }
            open[(user, topic)] = (clock.GetUtcNow() + window, 0);
        }
        send(user, topic, 1);
    }

    public void Tick()
    {
        var now = clock.GetUtcNow();
        var ready = new List<(string User, string Topic, int Count)>();
        lock (open)
            foreach (var (key, w) in open.ToList())
            {
                if (now < w.Until) continue;
                if (w.Count == 0) { open.Remove(key); continue; }
                open[key] = (now + window, 0);
                ready.Add((key.User, key.Topic, w.Count));
            }
        foreach (var (user, topic, count) in ready) send(user, topic, count);
    }
}
--- tests
var clock = new Hands(); var log = new List<string>(); void Send(string who, string what, int n) { lock (log) log.Add($"{who}/{what}×{n}"); } string Log() { lock (log) { var s = string.Join(" ", log); log.Clear(); return s; } }
var c = new Calm(TimeSpan.FromMinutes(10), clock, Send);
c.Add("Аня", "лайки"); T.Equal("первое сразу", "Аня/лайки×1", Log()); for (int i = 0; i < 49; i++) c.Add("Аня", "лайки"); c.Tick(); T.Equal("остальные молчат", "", Log());
c.Add("Аня", "заказ"); c.Add("Боря", "лайки"); T.Equal("другая тема и другой человек отдельно", "Аня/заказ×1 Боря/лайки×1", Log());
clock.Move(599); c.Tick(); T.Equal("окно ещё идёт", "", Log()); clock.Move(2); c.Tick(); T.Equal("накопленное одним пушем", "Аня/лайки×49", Log()); T.Equal("пустые окна забыты", 1, c.Open);
c.Add("Аня", "лайки"); T.Equal("после сводки идёт новое окно", "", Log()); clock.Move(601); c.Tick(); T.Equal("и своя сводка", "Аня/лайки×1", Log()); clock.Move(601); c.Tick(); T.Equal("тихо, помнить нечего", 0, c.Open); T.Equal("пустых пушей нет", "", Log());
c.Add("Аня", "лайки"); T.Equal("потом снова сразу", "Аня/лайки×1", Log());
var many = new Calm(TimeSpan.FromMinutes(10), clock, Send); await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(() => { for (int i = 0; i < 500; i++) many.Add("Вера", "лайки"); }))); clock.Move(601); many.Tick(); T.Equal("четыре тысячи событий из восьми потоков", "Вера/лайки×1 Вера/лайки×3999", Log());
var gate = new ManualResetEventSlim(); var slow = new Calm(TimeSpan.FromMinutes(10), clock, (who, _, _) => { if (who == "долгий") gate.Wait(4000); }); var stuck = Task.Run(() => slow.Add("долгий", "т")); await Task.Delay(100); var quick = Task.Run(() => slow.Add("быстрый", "т")); bool free = await Task.WhenAny(quick, Task.Delay(1500)) == quick; gate.Set(); await stuck; T.Check("долгая отправка не держит остальных", free, "пока один пуш отправлялся, другой человек стоял за замком");
var gate2 = new ManualResetEventSlim(); bool block = false; var sum = new Calm(TimeSpan.FromMinutes(10), clock, (who, _, _) => { if (block && who == "долгий") gate2.Wait(4000); }); sum.Add("долгий", "т"); sum.Add("долгий", "т"); block = true; clock.Move(601); var tick = Task.Run(sum.Tick); await Task.Delay(100); var other = Task.Run(() => sum.Add("быстрый", "т")); bool open2 = await Task.WhenAny(other, Task.Delay(1500)) == other; gate2.Set(); await tick; T.Check("и долгая сводка из Tick тоже", open2, "Tick отправлял под замком, и новое событие ждало");
class Hands : TimeProvider { DateTimeOffset now = new(2026, 12, 30, 12, 0, 0, TimeSpan.Zero); public override DateTimeOffset GetUtcNow() => now; public void Move(double s) => now += TimeSpan.FromSeconds(s); }
--- bad
public class Calm(TimeSpan window, TimeProvider clock, Action<string, string, int> send)
{
    readonly Dictionary<(string, string), (DateTimeOffset Until, int Count)> open = [];
    public int Open { get { lock (open) return open.Count; } }
    public void Add(string user, string topic)
    {
        lock (open)
        {
            if (open.TryGetValue((user, topic), out var w)) { open[(user, topic)] = (w.Until, w.Count + 1); return; }
            open[(user, topic)] = (clock.GetUtcNow() + window, 0); send(user, topic, 1);
        }
    }
    public void Tick() { lock (open) foreach (var (k, w) in open.ToList()) if (clock.GetUtcNow() >= w.Until) { open.Remove(k); if (w.Count > 0) send(k.Item1, k.Item2, w.Count); } }
}
--- bad
public class Calm(TimeSpan window, TimeProvider clock, Action<string, string, int> send)
{
    readonly ConcurrentDictionary<(string, string), (DateTimeOffset Until, int Count)> open = new();
    public int Open => open.Count;
    public void Add(string user, string topic)
    {
        if (open.TryGetValue((user, topic), out var w)) { open[(user, topic)] = (w.Until, w.Count + 1); return; }
        open[(user, topic)] = (clock.GetUtcNow() + window, 0); send(user, topic, 1);
    }
    public void Tick() { foreach (var (k, w) in open) if (clock.GetUtcNow() >= w.Until) { open[k] = (clock.GetUtcNow() + window, 0); if (w.Count > 0) send(k.Item1, k.Item2, w.Count); } }
}
--- bad
public class Calm(TimeSpan window, TimeProvider clock, Action<string, string, int> send)
{
    readonly Dictionary<(string User, string Topic), (DateTimeOffset Until, int Count)> open = [];
    public int Open { get { lock (open) return open.Count; } }
    public void Add(string user, string topic)
    {
        lock (open)
        {
            if (open.TryGetValue((user, topic), out var w)) { open[(user, topic)] = (w.Until, w.Count + 1); return; }
            open[(user, topic)] = (clock.GetUtcNow() + window, 0);
        }
        send(user, topic, 1);
    }
    public void Tick()
    {
        var now = clock.GetUtcNow();
        lock (open)
            foreach (var (key, w) in open.ToList())
            {
                if (now < w.Until) continue;
                if (w.Count == 0) { open.Remove(key); continue; }
                open[key] = (now + window, 0);
                send(key.User, key.Topic, w.Count);   // под замком
            }
    }
}
--- hint
На каждую пару «человек, тема» храни, когда кончится окно и сколько накопилось.
--- hint
В `Tick` сначала под замком собери список, что отправлять, а отправляй уже после него.
:::

# scheme | Собери и сломай
::: design Уведомления
node app 0,1 | Сервисы | заказы, вход
node make 1,1 | Сборщик | кому и что
node sent 1,2 | Postgres | что отправлено
node prefs 1,0 | Настройки | отписки, ночь
node one 2,1 | Очередь | на всех | queue=one
node hot 2,2 | Срочные | коды | queue=kinds
node warm 2,1 | Обычные | заказы | queue=kinds
node cold 2,0 | Рассылки | скидки | queue=kinds
node sms 3,2 | SMS | 100 в секунду
node push 3,1 | Пуши
node mail 3,0 | Почта
wire app ~> make | события
wire make > sent
wire make > prefs | | check=early
wire make ~> one | | queue=one
wire one > sms | | queue=one
wire one > push | | queue=one
wire one > mail | | queue=one
wire make ~> hot | | queue=kinds
wire make ~> warm | | queue=kinds
wire make ~> cold | | queue=kinds
wire hot > sms | | queue=kinds
wire warm > push | | queue=kinds
wire cold > mail | | queue=kinds
wire one > prefs | | check=late, queue=one
wire cold > prefs | | check=late, queue=kinds
choice queue | Сколько очередей
- one | Одна общая: кто раньше встал, тот раньше ушёл
- kinds | Своя для кодов, для заказов и для рассылок
choice mark | Когда отметить «отправлено», если поставщик не знает ключей
- before | Всегда до вызова: дважды не уйдёт никогда
- after | Всегда после ответа: не потеряется никогда
- kind | Рассылки до вызова, коды и заказы после
choice check | Когда смотрим, не отписался ли человек
- early | Когда ставим в очередь: лишнее в неё даже не попадёт
- late | Прямо перед отправкой
choice down | Поставщик SMS перестал отвечать
- forever | Повторяем, пока не примет
- drop | Одна ошибка, и сообщение выброшено
- other | Повторы с паузой, но не дольше срока жизни кода, потом другой поставщик
case Идёт рассылка на пять миллионов, и человек просит код входа
no | queue=one | Перед кодом стоят три миллиона скидок. Он придёт через сорок минут, когда уже никому не нужен.
yes | queue=kinds | В очереди срочных никого. Код ушёл сразу.
case Обработчик рассылки умер между отправкой и отметкой
no | mark=after | Пачка в тысячу человек получила скидки дважды. Кто-то отписался.
yes | * | Отметка уже стояла. Кто-то, может быть, не получил скидку, и это терпимо.
case Обработчик кодов умер между отметкой и отправкой
no | mark=before | Числится отправленным, а не ушёл. Человек ждёт код, которого не будет.
yes | * | Отметки нет, значит, отправим снова. В худшем случае придут два одинаковых кода.
case Человек отписался, пока рассылка стояла в очереди
no | check=early | Отписался в 12:00, а в 12:40 получил ещё одну рекламу. По закону это нарушение.
yes | check=late | Перед отправкой посмотрели ещё раз и молча пропустили.
case Поставщик SMS лежит двадцать минут
no | down=forever | Очередь копилась двадцать минут. Он ожил, и на людей посыпались коды, которые давно истекли.
no | down=drop | Никто не вошёл двадцать минут, хотя второй поставщик всё это время работал.
yes | down=other | Тридцать секунд попыток, предохранитель разомкнулся, коды пошли через запасного.
> Одно слово «уведомление» прятало три разные системы: с разной срочностью, разной ценой потери и разной ценой повтора.
:::

::: explain
? Директор спрашивает: «Почему нельзя просто гарантировать, что каждое сообщение придёт ровно один раз?» Ответь без терминов.
* поставщик чужой, у нас нет с ним общей записи
* между «отправил» и «записал, что отправил» можно упасть
* тогда мы не знаем, ушло ли
* остаётся выбрать, что хуже: повтор или потеря
* если поставщик помнит номера сообщений, повтор безвреден
> Представь, что опускаешь письмо в ящик и потом ставишь галочку в тетради. Если между этими двумя делами тебе стало плохо, утром ты смотришь в тетрадь без галочки и не знаешь, опустил ли письмо. Отправишь снова, может прийти два. Не отправишь, может не прийти ни одного. Для кода входа мы выбираем два, для рекламы ни одного. А если почта сама умеет узнавать письма по номеру, второе она выбросит, и тогда всё хорошо.
:::

# quiz | Квиз
::: quiz
? Почему кодам входа нужна отдельная очередь?
+ Иначе срочное ждёт, пока уйдёт несрочное, которое встало раньше
- Коды короче, и отправлять их вместе с рассылками неудобно
- В одной очереди нельзя хранить сообщения для двух поставщиков
> Очередь честная: кто раньше встал. Срочность она не понимает.

? В таблице `sending`, обработчик новый. Что известно точно?
- Сообщение ушло, осталось только поставить отметку
- Сообщение не ушло, его надо отправить
+ Только то, что кто-то начинал отправку
> Дальше либо спрашиваем поставщика, либо решаем по виду сообщения.

? Код входа шлём повторно. Какой код кладём в SMS?
+ Тот же самый, пока он жив
- Новый, а прежний отключаем
- Новый, и оба остаются рабочими
> Человек введёт тот, что увидел первым. Если его отключили, вход сломан, хотя SMS дошла.

? Где проверять тихие часы и отписку?
- При постановке в очередь, чтобы не хранить и не читать лишнего
+ Перед самой отправкой, а при постановке можно дополнительно
- В приложении на телефоне: оно лучше знает и часы, и настройки
> Пока сообщение стояло в очереди, настройка могла измениться.

? Два события «Курьер едет» одному человеку. Это повтор?
+ Зависит от номера события: у разных заказов они разные
- Да: одинаковый текст одному человеку за короткое время
- Нет: настоящие повторы отсекает сама Kafka по ключу
> Повтор это одно и то же событие, а не один и тот же текст.
:::

# more | Куда копать дальше
::: sources
видео | рус | Проектируем систему уведомлений, Матвей Попов | https://www.youtube.com/watch?v=NdWt_Y9eh-c | Час у доски на русском.
видео | англ | Design a Scalable Notification System, Irtiza Hafiz | https://www.youtube.com/watch?v=OP-qawt-A3Y | Понятная схема и разговор о пределах поставщиков.
документация | англ | Sending notification requests to APNs, Apple | https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns | Найди `apns-collapse-id`: телефон сам заменит старый пуш новым.
документация | англ | Best practices when sending FCM messages at scale | https://firebase.google.com/docs/cloud-messaging/scale-fcm | Почему нельзя выпалить миллион пушей ровно в 12:00.
статья | англ | Designing robust and predictable APIs with idempotency, Stripe | https://stripe.com/blog/idempotency | Как устроен хороший поставщик, который узнаёт повтор по ключу.
:::
