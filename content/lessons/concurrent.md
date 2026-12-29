title: Interlocked и потокобезопасные коллекции
about: Когда замок не нужен, почему ConcurrentDictionary не спасает от гонки и как читать общие данные вообще без ожидания.
min: 45
# dict | Словарь, который «потокобезопасный»
Продажи по залам считают в `ConcurrentDictionary`. Название обещает безопасность. Четыре потока, каждый прибавляет сто тысяч раз.

::: predict
? Сколько покажет счётчик?
```cs
var sold = new ConcurrentDictionary<string, int> { ["A"] = 0 };
// в каждом из четырёх потоков:
for (int i = 0; i < 100_000; i++) sold["A"]++;
```
- 400 000: словарь потокобезопасный
  > Он защищает себя от поломки, а не твою операцию от разрыва.
+ Меньше 400 000
- Исключение
  > Исключением грозит обычный `Dictionary`, когда из разных потоков в него добавляют новые ключи.
> `sold["A"]++` это два обращения к словарю: прочитать и записать. Каждое безопасно, а между ними успевает другой поток.
:::

::: run cs
var sold = new ConcurrentDictionary<string, int> { ["A"] = 0, ["B"] = 0 };
var threads = Enumerable.Range(0, 4).Select(_ => new Thread(() =>
{
    for (int i = 0; i < 100_000; i++)
    {
        sold["A"]++;                                   // прочитал, потом записал
        sold.AddOrUpdate("B", 1, (_, old) => old + 1); // одна неделимая операция
    }
})).ToArray();
foreach (var t in threads) t.Start();
foreach (var t in threads) t.Join();
Console.WriteLine($"A: {sold["A"]:N0}, B: {sold["B"]:N0}");
--- match
^A: [123]?\d{0,2},?\d{3}, B: 400,000$
:::

Правило для любой потокобезопасной коллекции: **безопасен один вызов, а не два подряд**. Нужна пара «проверил и сделал»? Ищи метод, который делает её целиком: `TryAdd`, `TryRemove`, `TryUpdate`, `AddOrUpdate`, `GetOrAdd`.

::: note А что с обычным Dictionary
Если писать в него из нескольких потоков, он ломается по-настоящему. .NET часто это замечает и бросает `InvalidOperationException: … corrupted its state`. Часто, но не всегда: иногда элементы просто пропадают.
:::

# cas | Сравни и замени
Внутри `AddOrUpdate` нет волшебства. Там цикл: прочитал старое, посчитал новое, записал **только если старое не изменилось**. Словарь делает эту проверку под маленьким замком на часть ключей. Ту же идею умеет сам процессор, без всякого замка. Она называется [[cas|CAS]], в .NET это `Interlocked.CompareExchange`.

::: sim interleave {"program":"cas","goal":"sold = 2"}
Попробуй потерять прибавку. Дай обоим потокам прочитать `sold`, а потом пусть оба пишут.
:::

Потерять не выйдет: проигравший видит, что число уже другое, и повторяет с новым.

::: task cs
Веди рекорд: самую большую сумму заказа. `Offer` вызывают из многих потоков. Замки не используй, хватит `CompareExchange`.
--- start
public class Record
{
    private long best;
    public long Best => Interlocked.Read(ref best);

    public void Offer(long amount)
    {
        if (amount > best) best = amount;
    }
}
--- solution
public class Record
{
    private long best;
    public long Best => Interlocked.Read(ref best);

    public void Offer(long amount)
    {
        long seen = Interlocked.Read(ref best);
        while (amount > seen)
        {
            long now = Interlocked.CompareExchange(ref best, amount, seen);
            if (now == seen) return;   // записали мы
            seen = now;                // кто-то успел раньше, сверяемся с его числом
        }
    }
}
--- tests
int wrong = 0;
for (int round = 0; round < 1500; round++)
{
    var record = new Record();
    using var gate = new Barrier(4);
    await Task.WhenAll(Enumerable.Range(0, 4).Select(n => Task.Run(() =>
    {
        gate.SignalAndWait();
        for (int i = 0; i < 60; i++) record.Offer(i * 4 + n);
    })));
    if (record.Best != 239) wrong++;
}
T.Check("1 500 гонок за рекорд, побеждает самый большой", wrong == 0, $"рекорд потерян в {wrong}");
var one = new Record(); one.Offer(10); one.Offer(3);
T.Equal("Меньшая сумма рекорд не портит", 10L, one.Best);
--- rules
no | \b(lock|Lock|Monitor|Mutex|SemaphoreSlim)\b | Без замков
yes | \bCompareExchange\b | Запись через CompareExchange
yes | \b(while|for|do|goto)\b | Не вышло записать: пробуем снова
--- bad
public class Record
{
    private long best;
    public long Best => Interlocked.Read(ref best);

    public void Offer(long amount)
    {
        long seen = Interlocked.Read(ref best);
        if (amount > seen) Interlocked.CompareExchange(ref best, amount, seen);
    }
}
--- hint
Прочитай текущий рекорд в переменную `seen`. Пока твоя сумма больше, пробуй заменить именно `seen`.
--- hint
`CompareExchange(ref best, amount, seen)` вернёт то, что лежало на самом деле. Равно `seen`: записал ты. Нет: возьми вернувшееся число и проверь снова.
:::

# getoradd | Двойная загрузка
Кэш залов: первый запрос грузит зал из базы, остальные берут готовый.

::: predict
? Восемь потоков одновременно вызвали `cache.GetOrAdd(1, id => LoadFromDb(id))`. Сколько раз выполнится `LoadFromDb`?
- Ровно один
  > В словарь попадёт одно значение, но загрузить его могут несколько раз.
+ От одного до восьми
- Ни разу, пока зал не прочитают
> Фабрика выполняется **без** внутреннего замка: чужой код под своим замком словарь не держит. Кто не успел положить, тот выбросит свой результат. Замер на моей машине: до восьми загрузок из восьми.
:::

Для дешёвой фабрики это не важно. Для запроса на две секунды это восемь запросов вместо одного. Приём: класть в словарь не результат, а **обещание** его получить.

::: task cs
Сделай так, чтобы каждый зал грузился ровно один раз, даже если его просят одновременно. Разные залы не должны ждать друг друга.
--- start
public class HallCache(Func<int, string> load)
{
    private readonly ConcurrentDictionary<int, string> cache = new();

    public string Get(int id) => cache.GetOrAdd(id, load);
}
--- solution
public class HallCache(Func<int, string> load)
{
    private readonly ConcurrentDictionary<int, Lazy<string>> cache = new();

    // лишний Lazy создать дёшево: загрузку запустит только тот, что попал в словарь
    public string Get(int id) => cache.GetOrAdd(id, key => new Lazy<string>(() => load(key))).Value;
}
--- tests
int calls = 0;
var cache = new HallCache(id => { Interlocked.Increment(ref calls); Thread.Sleep(20); return "зал " + id; });
var got = new ConcurrentBag<string>();
using (var gate = new Barrier(4))
{
    var threads = Enumerable.Range(0, 4).Select(_ => new Thread(() => { gate.SignalAndWait(); got.Add(cache.Get(7)); })).ToArray();
    foreach (var t in threads) t.Start();
    foreach (var t in threads) t.Join();
}
T.Equal("Четыре потока просят один зал: загрузка одна", 1, calls);
T.Check("Все получили зал 7", got.Count == 4 && got.All(x => x == "зал 7"));
var clock = Stopwatch.StartNew();
var slow = new HallCache(id => { Thread.Sleep(150); return "" + id; });
var two = Enumerable.Range(0, 3).Select(i => new Thread(() => slow.Get(i))).ToArray();
foreach (var t in two) t.Start();
foreach (var t in two) t.Join();
T.Check("Разные залы грузятся одновременно", clock.ElapsedMilliseconds < 380, $"ушло {clock.ElapsedMilliseconds} мс вместо 150");
--- hint
`Lazy<T>` выполняет свою функцию один раз, даже если `Value` просят из многих потоков.
--- hint
Поменяй тип словаря на `ConcurrentDictionary<int, Lazy<string>>`, а в `Get` верни `.Value`.
:::

Для асинхронной загрузки в словарь кладут `Lazy<Task<T>>`. Не забудь случай, когда загрузка упала: и `Lazy`, и `Task` запомнят ошибку, и её будут получать все. Упавшее надо удалять из словаря.

# snapshot | Читать, не ожидая
Настройки читают миллион раз, а меняют раз в час. Замок здесь лишний: сделай данные неизменяемыми и **заменяй ссылку целиком**.

```cs
private volatile FrozenDictionary<string, decimal> prices = Load();

public decimal Price(string zone) => prices[zone];   // никого не ждёт
public void Reload() => prices = Load();             // читатели увидят старое или новое, но не смесь
```

Сколько наносекунд поток тратит на одно чтение по строковому ключу, когда читают четверо сразу. Замер на M2:

| Как читаем | 10 ключей | 1000 ключей |
|---|---|---|
| `Dictionary`, который никто не меняет | 13 | 10 |
| `FrozenDictionary` | 12 | 15 |
| `ConcurrentDictionary` | 13 | 14 |
| `ImmutableDictionary` | 10 | 25–37 |
| `Dictionary` под `lock` | 115–175 | 150 |

Без замка разница невелика и зависит от ключей, так что измеряй на своих. Замок же на чтение обходится в десять раз дороже всего остального: читатели стоят в очереди друг за другом, хотя никто ничего не меняет.

::: bug
? Снимок настроек. Читатель иногда видит новый налог со старой комиссией. Где ошибка?
```cs
private volatile Settings current = Load();

public decimal Total(decimal price)
{
    var tax = current.Tax;
    var fee = current.Fee;
    return price * tax + fee;
}
```
= 6
* Сколько раз метод читает поле `current`?
> Между двумя чтениями поле могли заменить. Возьми снимок один раз: `var s = current;` и дальше работай с `s`. Неизменяемость защищает внутренность объекта, а не два обращения к полю.
:::

# price | Цена спора
Что быстрее: `lock` или `Interlocked`? Зависит от того, спорят ли за него.

Сколько поток тратит на одно прибавление:

| | Он один | Их четверо |
|---|---|---|
| `lock (object)` | 9 нс | 80 нс |
| `System.Threading.Lock` | 10 нс | 65 нс |
| `Interlocked.Increment` | 4 нс | 100 нс |

Под спором плохи все, и `Interlocked` не спасает. Дорога не команда, а то, что ядра отбирают друг у друга одну и ту же строку кэша. Поэтому лучшее решение для горячего счётчика: **не делить его**. Свой счётчик у каждого потока, сумма при чтении.

::: predict
? Четыре потока пишут каждый в свою ячейку массива `long[4]`. Общих данных нет. Как быстро по сравнению с ячейками, разнесёнными далеко друг от друга?
- Одинаково
  > Для программы ячейки разные, а для процессора это один кусок памяти.
+ В несколько раз медленнее
- Быстрее: данные рядом
  > Рядом хорошо для одного потока. Для четырёх пишущих это беда.
> Процессор обменивается памятью не числами, а строками кэша по 64 байта, на M2 по 128. Четыре `long` лежат в одной строке, и ядра отбирают её друг у друга. Замер: 25 нс на запись против 2,6 нс. Это [[false-sharing|ложное разделение]].
:::

# which | Какую коллекцию взять
| Задача | Коллекция |
|---|---|
| Кэш по ключу | `ConcurrentDictionary`, для дорогой загрузки с `Lazy` |
| Передать работу другому потоку | `Channel<T>`, глава «SemaphoreSlim, Channel, Parallel» |
| Простая очередь без ожидания | `ConcurrentQueue<T>` |
| Читают всегда, меняют редко | `FrozenDictionary` и замена ссылки |
| Нужны два согласованных поля | обычный `lock` |

::: q
? Лимит: не больше 100 зрителей в комнате. Код: `if (room.Count < 100) room.TryAdd(id, user);`, `room` это `ConcurrentDictionary`. Верно ли он держит лимит?
+ Нет: между `Count` и `TryAdd` войдут другие
- Да, оба вызова потокобезопасны
  > Каждый да, вместе нет.
- Да, если заменить `TryAdd` на `AddOrUpdate`
  > Проверка всё равно останется отдельной.
> Условие охватывает всю коллекцию, а не один ключ. Нужен `lock` или отдельный счётчик с `CompareExchange`.
:::

::: explain
? Коллега заменил все `Dictionary` на `ConcurrentDictionary` и говорит: «Теперь гонок нет». Объясни, что он получил, а что нет.
* словарь больше не сломается сам
* каждый отдельный вызов неделим
* два вызова подряд по-прежнему можно разорвать
* фабрика в `GetOrAdd` может выполниться несколько раз
* для правила из нескольких действий нужен `lock` или метод, который делает всё сразу
> Теперь словарь не развалится и ни один отдельный вызов не увидит полуготового состояния. Но «прочитал и записал» или «проверил и добавил» остаются двумя вызовами, и между ними помещается чужой. Такие места надо переписать на `AddOrUpdate`, `TryUpdate` или закрыть замком. И дорогую загрузку в `GetOrAdd` стоит завернуть в `Lazy`, иначе она выполнится несколько раз.
:::

# quiz | Квиз
::: quiz
? Что вернёт `Interlocked.CompareExchange(ref x, 10, 5)`, если в `x` лежит 7?
+ 7, и `x` не изменится
- 5
- 10, и `x` станет 10
> Метод всегда возвращает то, что лежало. Замена произойдёт, только если лежало 5.

? Почему CAS пишут в цикле?
+ Другой поток мог изменить значение, и надо пересчитать от нового
- Чтобы дать другим ядрам время закончить свою запись и не мешать им
- `CompareExchange` иногда бросает исключение
> Проиграл гонку: прочитал свежее, посчитал заново, попробовал ещё раз.

? Какие вызовы `ConcurrentDictionary` неделимы сами по себе?
+ `TryAdd`
+ `AddOrUpdate` в части записи
- `ContainsKey`, а затем `Add`
- `d[key] = d[key] + 1`
> У `AddOrUpdate` функция пересчёта может выполниться несколько раз, поэтому в ней нельзя отправлять письма. Но записан будет верный результат.

? Настройки меняют раз в час, читают постоянно. Что взять?
+ Неизменяемый словарь и замену ссылки
- `lock` на каждое чтение
- `ConcurrentDictionary` с удалением и добавлением по ключу
  > Читатель увидит смесь старых и новых настроек.
> Читатели ничего не ждут и всегда видят цельный снимок.

? Счётчики четырёх потоков лежат рядом в массиве, и это медленно. Почему?
+ Они в одной строке кэша, и ядра отбирают её друг у друга
- Массив в .NET проверяет границы под общим замком, и потоки ждут его
- Сборщик мусора мешает
> Разнеси ячейки хотя бы на 128 байт или держи счётчик в локальной переменной и записывай один раз в конце.

? `Lazy<Task<Hall>>` лежит в кэше, загрузка упала. Что получат следующие запросы?
+ Ту же ошибку, пока запись не удалят
- Новую попытку загрузки
- `null`
> `Task` хранит свой результат навсегда, включая ошибку. После неудачи запись надо убирать из словаря.
:::

# more | Куда копать дальше
::: sources
документация | рус | Microsoft: потокобезопасные коллекции | https://learn.microsoft.com/ru-ru/dotnet/standard/collections/thread-safe/ | Полный список и таблица, какую когда брать.
видео | рус | Дмитрий Иванов, «Многопоточные структуры данных в .NET: как это работает?» | https://www.youtube.com/watch?v=fQhz2iHmwV8 | Доклад DotNext: устройство `ConcurrentDictionary` и его соседей изнутри.
видео | рус | Антон Нечуговских, «Как мы написали свой lock-free dictionary» | https://www.youtube.com/watch?v=Vs7qp8FNURo | Зачем это понадобилось на практике и сколько в этом боли.
книга | англ | Joseph Albahari, Threading in C# | https://www.albahari.com/threading/ | Четвёртая часть про `Interlocked`, `volatile` и структуры без замков.
статья | рус | «Инструменты для работы с многопоточностью и асинхронностью» | https://habr.com/ru/articles/452094/ | Обзор всех средств .NET в одном месте, удобно для повторения.
:::
