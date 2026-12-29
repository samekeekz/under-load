title: SOLID и его цена
about: Пять букв знают все. Реже знают, когда они вредят: лишняя абстракция дороже копипасты.
min: 45
# case | Одно поле, девять файлов
Нужно показать в заказе номер ряда. Ты правишь `OrderController`, `IOrderService`, `OrderService`, `IOrderRepository`, `OrderRepository`, `OrderDto`, `OrderModel`, `OrderMapper` и тест, где всё это подменено. Код «по SOLID», ревью хвалят.

::: predict
? Что здесь пошло не так?
- Файлов мало, нужно разделить ещё
- Надо было взять AutoMapper: тогда поле прошло бы через слои само
+ Код разрезан по техническим слоям, а меняется он по задачам
> Хорошее деление измеряется просто: сколько мест правишь на одну просьбу бизнеса. Девять это много, даже если каждый файл прекрасен.
:::

SOLID отвечает на один вопрос: **как сделать, чтобы изменение осталось маленьким**. Если после разделения изменения стали больше, правило применили не туда.

# one | S: одна причина измениться
«Класс делает что-то одно» звучит красиво и ничего не объясняет. Полезнее так: **кто приходит с просьбой поменять этот код?** Бухгалтер просит другой налог, дизайнер другой вид чека. Две причины, два места.

::: task cs
Правило возврата перемешано с базой и часами, поэтому проверить его можно только с базой. Вынеси решение в чистый метод `Decide`: на входе данные, на выходе сумма возврата. `RefundAsync` пусть загрузит, спросит и сохранит. Правила: больше чем за 7 дней до концерта вся сумма, больше чем за сутки половина, иначе ноль.
--- start
public record Ticket(int Id, decimal Price, DateTime ConcertAt);

public class Refunds(Func<int, Task<Ticket>> load, Func<int, decimal, Task> save, TimeProvider time)
{
    public async Task<decimal> RefundAsync(int id)
    {
        var ticket = await load(id);
        var left = ticket.ConcertAt - time.GetUtcNow().UtcDateTime;
        decimal sum = 0;
        if (left.TotalDays > 7) sum = ticket.Price;
        else if (left.TotalDays > 1) sum = ticket.Price / 2;
        await save(id, sum);
        return sum;
    }

    public static decimal Decide(Ticket ticket, DateTime now) => throw new NotImplementedException();
}
--- solution
public record Ticket(int Id, decimal Price, DateTime ConcertAt);

public class Refunds(Func<int, Task<Ticket>> load, Func<int, decimal, Task> save, TimeProvider time)
{
    public async Task<decimal> RefundAsync(int id)
    {
        var ticket = await load(id);
        var sum = Decide(ticket, time.GetUtcNow().UtcDateTime);
        await save(id, sum);
        return sum;
    }

    // ни базы, ни часов: сто случаев проверяются за миллисекунду
    public static decimal Decide(Ticket ticket, DateTime now) => (ticket.ConcertAt - now).TotalDays switch
    {
        > 7 => ticket.Price,
        > 1 => ticket.Price / 2,
        _ => 0,
    };
}
--- tests
var show = new DateTime(2026, 5, 20, 19, 0, 0);
var wrong = new List<string>();
foreach (var (days, want) in new[] { (30.0, 1000m), (7.01, 1000m), (7.0, 500m), (3.0, 500m), (1.01, 500m), (1.0, 0m), (0.1, 0m), (-2.0, 0m) })
    if (Refunds.Decide(new(1, 1000, show), show.AddDays(-days)) is var got && got != want) wrong.Add($"за {days} дн. вернули {got}, а нужно {want}");
T.Check("правило верно на всех границах, без базы и часов", wrong.Count == 0, string.Join("; ", wrong));
decimal saved = -1; var clock = new Clock { Now = show.AddDays(-7) };
var service = new Refunds(id => Task.FromResult(new Ticket(id, 800, show)), (_, sum) => { saved = sum; return Task.CompletedTask; }, clock);
T.Equal("ровно за семь дней сервис возвращает половину", 400m, await service.RefundAsync(5));
T.Equal("и сохраняет её же", 400m, saved);
clock.Now = show.AddDays(-8);
T.Equal("за восемь дней возвращает всё: сервис смотрит на переданные часы", 800m, await service.RefundAsync(5));
class Clock : TimeProvider { public DateTime Now; public override DateTimeOffset GetUtcNow() => new(Now, TimeSpan.Zero); }
--- rules
yes | (=>|=|return|,|\()\s*(Refunds\.)?Decide\( | RefundAsync спрашивает Decide, а не считает сам
--- bad
public record Ticket(int Id, decimal Price, DateTime ConcertAt);
public class Refunds(Func<int, Task<Ticket>> load, Func<int, decimal, Task> save, TimeProvider time)
{
    public async Task<decimal> RefundAsync(int id)
    {
        var ticket = await load(id); var left = ticket.ConcertAt - time.GetUtcNow().UtcDateTime;
        var sum = left > TimeSpan.FromDays(7) ? ticket.Price : left > TimeSpan.FromDays(1) ? ticket.Price / 2 : 0;
        await save(id, sum);
        return sum;
    }
    public static decimal Decide(Ticket t, DateTime now) => (t.ConcertAt - now).TotalDays switch { > 7 => t.Price, > 1 => t.Price / 2, _ => 0 };
}
--- bad
public record Ticket(int Id, decimal Price, DateTime ConcertAt);
public class Refunds(Func<int, Task<Ticket>> load, Func<int, decimal, Task> save, TimeProvider time)
{
    public async Task<decimal> RefundAsync(int id) { var ticket = await load(id); var sum = Decide(ticket, DateTime.UtcNow); await save(id, sum); return sum; }
    public static decimal Decide(Ticket t, DateTime now) => (t.ConcertAt - now).TotalDays switch { > 7 => t.Price, > 1 => t.Price / 2, _ => 0 };
}
--- hint
Перенеси вычисление `left` и `sum` в `Decide`. Вместо часов используй параметр `now`.
:::

Приём называется «чистое ядро, грязные края». Решения без базы и времени внутри, загрузка и сохранение снаружи. Он даёт больше, чем десяток интерфейсов, и ни одного не требует.

# abstraction | Не та абстракция
Два похожих куска кода. Рука тянется объединить.

::: trace Как общий метод обрастает флагами
| Что случилось | Параметров | Кто боится трогать |
```cs
decimal Price(Ticket t)
decimal Price(Ticket t, bool student)
decimal Price(Ticket t, bool student, bool vipFee)
decimal Price(Ticket t, bool student, bool vipFee, bool skipTax = false)
decimal Price(Ticket t, bool student, bool vipFee, bool skipTax = false, PriceMode mode = PriceMode.Default)
```
@ 1 | объединили кассу и сайт | 1 | никто
Два одинаковых метода стали одним. Все довольны.
@ 2 | у кассы появилась студенческая скидка | 2 | никто
Сайту она не нужна. Он передаёт `false`.
@ 3,4 | сайту нужен VIP, партнёрам цена без налога | 4 | новички
Внутри уже четыре `if`, и не все сочетания имеют смысл.
? Что дешевле сделать сейчас?
- Добавить ещё параметр
- Вынести флаги в класс настроек, чтобы у метода остался один параметр
  > Флагов станет столько же, просто их не видно.
+ Вернуть код обратно в каждое место вызова и удалить там лишние ветки
> Звучит как шаг назад. Но станет видно, что общего почти не осталось: у каждого вызова своя формула из двух строк.
@ 5 | настройки цены | 5 | все
Метод никто не понимает целиком, и каждый добавляет своё сбоку.
:::

Одинаковый код сегодня не значит одинаковый завтра. Если куски меняются **по разным причинам**, это совпадение, а не повтор. Удобное правило: объединяй на третий раз, когда уже видно, что именно общее.

::: q
? Проверка ИИН написана в трёх местах одинаково. Объединять?
+ Да: правило одно, и меняет его один закон
- Нет: подождать, пока правила в них не разойдутся
> Здесь повторяется **знание**, а не буквы. Поменяется закон, и забытое место станет ошибкой.
:::

# open | O и L: добавлять, не ломая
**O**: новый вариант добавляют новым кодом, не переписывая старый. Способ оплаты, формат отчёта, канал уведомлений. Как это выглядит, увидишь в следующей главе.

**L**: наследник не должен удивлять того, кто работает с предком. Нарушение есть прямо в .NET:

::: run cs
IList<int> seats = new int[3];      // массив реализует IList<int>
Console.WriteLine($"мест: {seats.Count}");
try { seats.Add(4); }
catch (NotSupportedException e) { Console.WriteLine(e.Message); }
--- output
мест: 3
Collection was of a fixed size.
:::

Интерфейс обещал `Add`, а массив бросает исключение. Поэтому метод, которому надо только читать, должен просить `IReadOnlyList<int>`: честное обещание.

::: bug
? `FreeTicket` наследует `Ticket`. Где он подведёт?
```cs
public class Ticket(decimal price)
{
    public virtual decimal Refund() => price;
}
public class FreeTicket() : Ticket(0)
{
    public override decimal Refund() => throw new InvalidOperationException("Бесплатный");
}
```
= 7
* Что будет с методом, который возвращает деньги за весь заказ в цикле?
> Код, который умеет работать с любым `Ticket`, упадёт посреди заказа. Верный ответ бесплатного билета: `0`. Он и получился бы сам, если ничего не переопределять.
:::

# deps | I и D: чьё это обещание
**I**: проси только то, чем пользуешься. Интерфейс из двадцати четырёх методов заставляет тест подменять двадцать четыре.

**D**: важный код не зависит от деталей. Тонкость, которую забывают: **интерфейс принадлежит тому, кто его зовёт**. Заказам нужно «спиши деньги», и это они описывают `IPayments`. А не библиотека банка со своими сорока методами.

::: q
? Для чего здесь нужен интерфейс?
+ Отправка СМС через провайдера
- `OrderCalculator`, единственный класс с формулой
  > Подменять нечего: он считает одно и то же с базой и без.
+ Хранилище файлов: на сервере S3, в разработке папка
- `OrderDto`
> Интерфейс окупается, когда реализаций правда больше одной (заглушка сложной внешней системы тоже считается) или когда за ним чужой мир.
:::

::: explain
? На ревью просят завести `IPriceCalculator`, «чтобы было по SOLID». Реализация одна, и вторая не планируется. Что ответишь?
* интерфейс с одной реализацией ничего не развязывает
* цена: лишний файл, переход по коду упирается в интерфейс
* чистый расчёт в тестах подменять не нужно
* выделить интерфейс можно за минуту, когда появится второй вариант
* если за классом стоит сеть или время, ответ другой
> Интерфейс нужен там, где есть что заменить. Расчёт цены не ходит в сеть и всегда даёт один ответ, поэтому в тестах я позову его настоящим, и они станут честнее. Появится второй способ считать, и среда разработки выделит интерфейс за минуту. А пока он только мешает: нажал «перейти к определению» и попал в пустышку. Будь здесь обращение к банку, я бы согласился сразу.
:::

# quiz | Квиз
::: quiz
? По какому признаку делить класс?
+ По тому, кто и зачем просит его менять
- По числу строк
- По слоям: сервис, менеджер, хелпер
> Размер это симптом. Причина изменений это диагноз.

? Два куска кода совпали буква в букву. Это повтор?
+ Только если они выражают одно правило и меняются вместе
- Да, всегда: одинаковый код нужно держать в одном месте
- Нет, никогда
> Повторять буквы дёшево. Повторять знание опасно.

? Кому принадлежит интерфейс `IPayments`?
+ Коду заказов, который его вызывает
- Библиотеке банка
- Отдельному проекту `Interfaces`
> Тогда он описывает нужду, а не чужие возможности, и остаётся маленьким.

? Что из этого нарушает принцип подстановки?
+ Наследник бросает исключение там, где предок обещал результат
- Наследник добавил свой метод
- Наследник работает быстрее
> Удивление вызывающего и есть нарушение.

? Почему «чистое ядро» удобно тестировать?
+ Нужны только входные данные: ни базы, ни часов, ни заглушек
- Оно быстрее компилируется
- Его можно не тестировать: без базы и сети ошибиться в нём негде
> Сто случаев одной таблицей.
:::

# more | Куда копать дальше
::: sources
статья | англ | Kent C. Dodds, AHA Programming | https://kentcdodds.com/blog/aha-programming | «Избегай поспешных абстракций». Короткая и очень практичная.
статья | англ | Dan North, CUPID | https://dannorth.net/blog/cupid-for-joyful-coding/ | Автор BDD спорит с SOLID и предлагает замену. Хорошее топливо для размышлений.
видео | рус | Дмитрий Березницкий, «90 % разработчиков не понимают SOLID» | https://www.youtube.com/watch?v=ZhxEl8GFiu0 | Что отвечают на собеседованиях и что хотят услышать.
книга | англ | John Ousterhout, A Philosophy of Software Design | https://web.stanford.edu/~ouster/cgi-bin/book.php | Глубокие модули против мелких классов. Лучшая тонкая книга о сложности.
:::
