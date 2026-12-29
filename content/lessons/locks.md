title: lock и взаимная блокировка
about: Два покупателя ждут друг друга вечно. Почему это случается, как сделать невозможным и как найти в работающем сервисе.
min: 45
# hang | Обмен билетами
Аня и Боря меняются билетами. Перевод трогает два кошелька, значит, под замком должны быть оба.

```cs
void Transfer(Wallet from, Wallet to)
{
    lock (from)
        lock (to) { from.Tickets--; to.Tickets++; }
}
```

::: predict
? Одновременно вызвали `Transfer(anna, boris)` и `Transfer(boris, anna)`. Гонки быть не может, всё под замком. Что бывает иногда?
- Билет теряется: оба потока прочитали старое число
  > Нет: оба поля меняются, только когда у потока есть оба замка.
- Исключение от второго `lock`
  > `lock` никогда не бросает исключение из-за того, что занято. Он ждёт.
+ Оба вызова не заканчиваются никогда
> Первый поток взял Аню и ждёт Борю. Второй взял Борю и ждёт Аню. Ждать можно вечно: никто не отпустит своё, пока не получит чужое.
:::

Запусти. Через 10 секунд страница сама остановит программу.

::: run cs
var anna = new Wallet(); var boris = new Wallet();
using var both = new Barrier(2);   // чтобы встреча случилась сразу, а не раз в месяц

var t1 = new Thread(() => Transfer(anna, boris));
var t2 = new Thread(() => Transfer(boris, anna));
t1.Start(); t2.Start();
Console.WriteLine("Переводим...");
t1.Join(); t2.Join();
Console.WriteLine("Готово");

void Transfer(Wallet from, Wallet to)
{
    lock (from)
    {
        both.SignalAndWait();
        lock (to) { from.Tickets--; to.Tickets++; }
    }
}
class Wallet { public int Tickets = 5; }
--- hang
:::

Это [[deadlock|взаимная блокировка]]. Процессор простаивает, исключений нет, в логах тихо. Просто два запроса не отвечают, а за ними все, кому нужны те же кошельки.

# sim | Собери её руками
::: sim interleave {"programs":["swap","swap-sorted"],"goal":"взаимная блокировка"}
Доведи два перевода до взаимной блокировки. Потом переключись на второй вариант и попробуй ещё раз.
:::

Во втором варианте оба сначала берут замок с меньшим номером. Кто взял первый замок, тот спокойно возьмёт и второй: соперник ещё стоит в самом начале.

Для блокировки нужны четыре условия сразу:

1. замок держит только один;
2. держа один замок, поток просит другой;
3. отобрать замок нельзя;
4. ожидание замкнулось в круг.

Убери любое, и блокировка невозможна. На практике убирают четвёртое: **все берут замки в одном порядке**.

::: q
? Какие изменения сделают взаимную блокировку невозможной?
+ Один общий замок на все кошельки
  > Круг из одного замка не собрать. Но и переводы пойдут по одному.
+ Брать замки по возрастанию номера кошелька
- Поменять местами два `lock` в `Transfer`
  > Порядок по-прежнему зависит от аргументов: круг просто развернётся.
- Заменить `lock` на `System.Threading.Lock`
  > Замок другой, ожидание по кругу то же самое.
> Важно не какой замок, а чтобы порядок был один для всех вызовов.
:::

# order | Почини перевод
::: task cs
Сделай `Transfer` безопасным. Он не должен терять билеты, зависать и уводить кошелёк в минус. Если билетов не хватает, верни `false` и ничего не меняй.
--- start
public class Wallet(int id, int tickets)
{
    public int Id { get; } = id;
    public int Tickets { get; set; } = tickets;
}

public static class Exchange
{
    public static bool Transfer(Wallet from, Wallet to, int count)
    {
        lock (from)
        lock (to)
        {
            if (from.Tickets < count) return false;
            from.Tickets -= count;
            to.Tickets += count;
            return true;
        }
    }
}
--- solution
public class Wallet(int id, int tickets)
{
    public int Id { get; } = id;
    public int Tickets { get; set; } = tickets;
}

public static class Exchange
{
    public static bool Transfer(Wallet from, Wallet to, int count)
    {
        // порядок не зависит от того, кто кому переводит
        var (first, second) = from.Id < to.Id ? (from, to) : (to, from);
        lock (first)
        lock (second)
        {
            if (from.Tickets < count) return false;
            from.Tickets -= count;
            to.Tickets += count;
            return true;
        }
    }
}
--- tests
var wallets = Enumerable.Range(1, 4).Select(i => new Wallet(i, 1000)).ToArray();
int negative = 0;
var threads = Enumerable.Range(0, 4).Select(n => new Thread(() =>
{
    var random = new Random(n);
    for (int i = 0; i < 40_000; i++)
    {
        int a = random.Next(4), b = random.Next(4);
        if (a == b) continue;
        Exchange.Transfer(wallets[a], wallets[b], random.Next(1, 40));
        if (wallets[a].Tickets < 0) Interlocked.Increment(ref negative);
    }
})).ToArray();
foreach (var t in threads) t.Start();
foreach (var t in threads) t.Join();
T.Check("160 000 встречных переводов дошли до конца", true);
T.Equal("Билеты не потерялись", 4000, wallets.Sum(w => w.Tickets));
T.Equal("Никто не ушёл в минус", 0, negative);
T.Equal("Не хватает билетов: отказ", false, Exchange.Transfer(new Wallet(10, 1), new Wallet(11, 0), 5));
var (giver, taker) = (new Wallet(10, 5), new Wallet(11, 0));
T.Check("Билетов хватает: перевод прошёл", Exchange.Transfer(giver, taker, 3) && giver.Tickets == 2 && taker.Tickets == 3, $"стало {giver.Tickets} и {taker.Tickets}");
var (left, right) = (new Wallet(1, 1_000_000), new Wallet(2, 1_000_000)); int refused = 0;
var pair = Enumerable.Range(0, 4).Select(n => new Thread(() => { for (int i = 0; i < 20_000; i++) if (!(n % 2 == 0 ? Exchange.Transfer(left, right, 1) : Exchange.Transfer(right, left, 1))) Interlocked.Increment(ref refused); })).ToArray();
foreach (var t in pair) t.Start();
foreach (var t in pair) t.Join();
T.Equal("Билетов полно: ни одного отказа", 0, refused);
--- bad
public class Wallet(int id, int tickets)
{
    public int Id { get; } = id;
    public int Tickets { get; set; } = tickets;
}

public static class Exchange
{
    public static bool Transfer(Wallet from, Wallet to, int count) => false;
}
--- bad
public class Wallet(int id, int tickets)
{
    public int Id { get; } = id;
    public int Tickets { get; set; } = tickets;
}

public static class Exchange
{
    public static bool Transfer(Wallet from, Wallet to, int count)
    {
        lock (from)
        {
            if (!Monitor.TryEnter(to)) return false;
            try
            {
                if (from.Tickets < count) return false;
                from.Tickets -= count;
                to.Tickets += count;
                return true;
            }
            finally { Monitor.Exit(to); }
        }
    }
}
--- hint
У кошельков есть `Id`. Пусть первым всегда берётся замок того, у кого номер меньше.
--- hint
Отсортируй до замков: `var (first, second) = from.Id < to.Id ? (from, to) : (to, from);`. Внутри работай с `from` и `to`, как раньше.
:::

А если перевести самому себе? `lock` в .NET [[reentrant|повторно входимый]]: поток, который уже держит замок, войдёт в него ещё раз. Поэтому `Transfer(a, a, 1)` не зависнет. У `SemaphoreSlim` этого нет, там поток заблокирует сам себя.

# timeout | Когда порядок не навести
Иногда замки берёт чужой код, и договориться о порядке нельзя. Тогда ждут не вечно, а с пределом:

```cs
if (!Monitor.TryEnter(gate, TimeSpan.FromMilliseconds(200))) return Busy();
try { … } finally { Monitor.Exit(gate); }
```

Это не лечение, а предохранитель: вместо вечного зависания получится ошибка, которую видно.

::: q
? Оба потока ждут замок 200 мс, не дождавшись, отпускают своё и сразу пробуют снова. Что может пойти не так?
+ Они будут уступать друг другу синхронно и так и не продвинутся
- Взаимная блокировка вернётся навсегда: `TryEnter` её только откладывает
  > Навсегда нет: каждый отпускает своё.
- Замок останется занятым
> Это «живая» блокировка (livelock): все бегают, работа стоит. Как в узком коридоре, где двое шагают в одну сторону. Лечится случайной паузой перед повтором.
:::

# object | На чём стоит замок
Замок работает, только пока никто посторонний не взял его же. Поэтому объект для `lock` должен быть **закрытым, неизменным и своим**.

::: bug
? Класс считает продажи. Одна строка делает замок бесполезным. Какая?
```cs
public class Counter
{
    private object gate = new();
    private int sold;
    public void Reset()
    {
        lock (gate) { sold = 0; gate = new object(); }
    }
    public void Add() { lock (gate) sold++; }
}
```
= 7
* Два потока должны спорить за один и тот же объект. Всегда ли он один и тот же?
> После `Reset` новый поток берёт новый объект, а старый ещё держит прежний. Оба внутри. Поле с замком делай `readonly`, тогда такую строку не пропустит компилятор.
:::

Чего не берут замком:

- `this` и `typeof(X)`: к ним есть доступ у чужого кода, и он может взять тот же замок по своим делам;
- строку: одинаковые строки в программе могут оказаться одним объектом, и два разных места внезапно спорят друг с другом;
- число: при упаковке каждый раз получается новый объект.

# long | Сколько держать
Пока ты внутри, остальные стоят. Держи замок только на время работы с общими данными.

::: run cs
var gate = new object(); int sold = 0;
long Measure(bool inside)
{
    var clock = Stopwatch.StartNew();
    var threads = Enumerable.Range(0, 4).Select(_ => new Thread(() =>
    {
        for (int i = 0; i < 25; i++)
        {
            if (inside) lock (gate) { Thread.Sleep(2); sold++; }       // печатаем билет под замком
            else { Thread.Sleep(2); lock (gate) sold++; }              // печатаем до замка
        }
    })).ToArray();
    foreach (var t in threads) t.Start();
    foreach (var t in threads) t.Join();
    return clock.ElapsedMilliseconds;
}
Console.WriteLine($"Печать внутри замка: {Measure(true)} мс");
Console.WriteLine($"Печать снаружи:      {Measure(false)} мс");
--- match
^Печать внутри замка: \d+ мс\nПечать снаружи: +\d+ мс$
:::

Четыре потока под одним замком работают как один. Отсюда правила:

- внутри замка не ходи в базу, сеть и файлы;
- не вызывай чужой код: событие, делегат, виртуальный метод. Ты не знаешь, какие замки он возьмёт;
- `await` внутри `lock` не соберётся. Замок принадлежит потоку, а продолжение может прийти в другом.

::: note Читают часто, пишут редко
`ReaderWriterLockSlim` пускает читателей вместе, а писателя одного. Звучит заманчиво, но сам он дороже обычного `lock` и окупается, только если чтение под замком долгое. Для короткого чтения чаще выгоднее неизменяемый снимок: построил новый словарь и заменил ссылку. О нём следующая глава.
:::

# find | Найти в работающем сервисе
Признаки: часть запросов висит без ошибок, процессор спокоен, перезапуск «лечит».

::: order
? Сервис завис в проде. Расставь шаги.
1. Снять улики: `dotnet-stack report -p <pid>` и дамп `dotnet-dump collect -p <pid>`
2. Перезапустить сервис, чтобы люди могли работать
3. Найти в стеках потоки, которые стоят в `Monitor.Enter` или `Lock.EnterScope`
4. По коду в стеке понять, какой замок каждый уже взял, а какой ждёт
5. Найти круг: А ждёт Б, Б ждёт А
6. Ввести один порядок замков и тест на встречные вызовы
> Улики раньше перезапуска: после него стеков уже не будет. А разбирать можно спокойно, когда люди снова работают. В дампе помогает команда `syncblk`: она показывает владельцев замков, но только взятых на обычном `object`. Замки `System.Threading.Lock` она не видит.
:::

::: explain
? Коллега чинит взаимную блокировку так: «Поставлю `Monitor.TryEnter` с таймаутом, и хватит». Что скажешь?
* таймаут не убирает причину, круг ожидания всё ещё возможен
* вызов всё равно закончится ошибкой, и её надо уметь обработать
* причина уходит, когда все берут замки в одном порядке или замок один
* таймаут хорош как предохранитель и чтобы увидеть проблему в логах
> Таймаут превратит вечное зависание в ошибку через 200 мс. Это лучше, но перевод всё равно не прошёл. Причина в том, что два вызова берут замки в разном порядке. Отсортируй кошельки по номеру, и круг не сложится. `TryEnter` оставь там, где порядок чужого кода не контролируешь, и пиши в лог, когда он сработал.
:::

# quiz | Квиз
::: quiz
? Что нужно, чтобы взаимная блокировка стала невозможной?
+ Чтобы все потоки брали замки в одном и том же порядке
- Чтобы у каждого объекта был свой замок, а не один на всех
- Чтобы потоков было меньше, чем ядер
  > Двух потоков достаточно, ядер может быть сто.
> Один порядок разрывает круг ожидания.

? Поток держит `lock (gate)` и вызывает метод, внутри которого тоже `lock (gate)`. Что будет?
+ Войдёт: тот же поток может взять свой замок ещё раз
- Зависнет навсегда
  > Так поведёт себя `SemaphoreSlim`, но не `lock`.
- Исключение
> Замок помнит владельца и считает входы. Отпустит он его, когда поток выйдет столько же раз.

? Почему нельзя `lock (this)`?
+ Тот же объект может взять замком чужой код снаружи
- `this` меняется при каждом вызове
- Компилятор запрещает это во всех классах, кроме `sealed`
> Снаружи о твоём замке не знают и могут держать его сколько угодно. Закрытое поле никто чужой не возьмёт.

? Внутри `lock` вызывают `OnSold?.Invoke()`. Чем это опасно?
+ Подписчик может взять свой замок и замкнуть круг
+ Подписчик может работать долго, и все будут ждать
- Событие не сработает
> Чужой код под твоим замком непредсказуем. Скопируй нужное, выйди из замка и только потом зови подписчиков.

? Сервис завис, процессор на нуле. Что делать первым?
+ Снять стеки потоков
- Перезапустить
  > После перезапуска доказательств не останется, а через неделю всё повторится.
- Добавить серверов
> `dotnet-stack` снимает стеки работающего процесса за секунды.

? Замки взяты в порядке: заказ 5, потом заказ 9. В другом месте: заказ 9, потом заказ 5. Как исправить дешевле всего?
+ Сортировать номера и брать по возрастанию
- Сделать замки статическими
- Увеличить таймаут запроса
> Тот же приём работает и в базе данных: обновляй строки по возрастанию ключа.
:::

# more | Куда копать дальше
::: sources
документация | рус | Microsoft: инструкция lock | https://learn.microsoft.com/ru-ru/dotnet/csharp/language-reference/statements/lock | Что брать замком и чем новый тип `Lock` отличается от `object`.
документация | англ | Microsoft: Managed Threading Best Practices | https://learn.microsoft.com/en-us/dotnet/standard/threading/managed-threading-best-practices | Короткий список правил от авторов платформы, включая `TryEnter`.
документация | англ | Microsoft: Debug a deadlock | https://learn.microsoft.com/en-us/dotnet/core/diagnostics/debug-deadlock | Учебный разбор зависшего приложения через `dotnet-dump`. Повтори его руками.
книга | англ | Joseph Albahari, Threading in C#, часть 2 | https://www.albahari.com/threading/part2.aspx | Замки, взаимная блокировка и цена каждого вида синхронизации.
видео | рус | Alexey Pashchenko, «Как устроить Deadlock, а затем уйти от взаимной блокировки навсегда» | https://www.youtube.com/watch?v=tO316T146ak | Тринадцать минут на ту же тему другими словами.
инструмент | англ | dotnet-stack | https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-stack | Стеки всех потоков живого процесса одной командой. Поставь заранее.
:::
