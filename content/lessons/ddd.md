title: DDD: агрегат и инвариант
about: Где живёт правило «не больше четырёх билетов», чтобы его нельзя было обойти. И почему большой агрегат убивает продажу.
min: 55
# case | Правило, которое живёт в трёх местах
«Не больше четырёх билетов в одни руки». Проверка есть в форме на сайте, в методе покупки и в методе обмена. А партнёры грузят заказы файлом, и там её забыли. Один человек унёс сорок билетов.

::: predict
? Где правило нельзя будет обойти?
- В контроллере: все запросы так или иначе проходят через него
- В проверке формы
+ В самом объекте заказа: по-другому билет в него не добавить
> Если список билетов открыт и любой код пишет `order.Tickets.Add(...)`, правило держится на памяти программистов.
:::

Правило, которое верно всегда, называют **инвариантом**. Объект, который отвечает за инвариант и меняется целиком, это [[aggregate|агрегат]].

::: task cs
Закрой обход. `Booking` держит не больше четырёх билетов, место не повторяется, после `Confirm` ничего не меняется, пустую бронь подтвердить нельзя. Нарушение: `InvalidOperationException`. Список наружу отдавай так, чтобы через него нельзя было ничего поменять.
--- start
public class Booking
{
    public List<int> Seats { get; set; } = [];
    public bool Confirmed { get; set; }

    public void Add(int seat)
    {
        if (Seats.Count >= 4) throw new InvalidOperationException("Не больше четырёх билетов");
        Seats.Add(seat);
    }

    public void Confirm() => Confirmed = true;
}
--- solution
public class Booking
{
    readonly List<int> seats = [];
    public IReadOnlyList<int> Seats => seats.AsReadOnly();
    public bool Confirmed { get; private set; }

    public void Add(int seat)
    {
        if (Confirmed) throw new InvalidOperationException("Бронь уже подтверждена");
        if (seats.Count >= 4) throw new InvalidOperationException("Не больше четырёх билетов");
        if (seats.Contains(seat)) throw new InvalidOperationException($"Место {seat} уже в брони");
        seats.Add(seat);
    }

    public void Confirm()
    {
        if (seats.Count == 0) throw new InvalidOperationException("Бронь пустая");
        Confirmed = true;
    }
}
--- tests
bool Refused(Action a) { try { a(); return false; } catch (InvalidOperationException) { return true; } }
var b = new Booking(); foreach (var s in new[] { 1, 2, 3 }) b.Add(s);
T.Check("повтор места отклонён", Refused(() => b.Add(2)), "место 2 продано дважды одному человеку");
try { b.Add(4); } catch (InvalidOperationException) { }   // если повтор места 2 прошёл, здесь уже нет места
T.Check("пятый билет отклонён", Refused(() => b.Add(5)));
var hole = "";
if (b.Seats is ICollection<int> { IsReadOnly: false } list) { list.Add(99); if (b.Seats.Count() > 4) hole = "через Seats добавлен пятый билет"; }
if (b.Seats is int[] cells) { int was = cells[0]; cells[0] = 99; if (b.Seats.First() == 99) hole = "через Seats место подменено на 99"; cells[0] = was; }
T.Check("в обход Add места не изменить", hole == "", hole);
var open = typeof(Booking).GetFields().Select(f => f.Name).ToArray();
T.Check("открытых полей нет", open.Length == 0, "открыто поле: " + string.Join(", ", open));
var setters = typeof(Booking).GetProperties().Where(p => p.SetMethod is { IsPublic: true }).Select(p => p.Name).ToArray();
T.Check("свойства снаружи не меняются", setters.Length == 0, "открыт set: " + string.Join(", ", setters));
T.Check("пустую бронь не подтвердить", Refused(() => new Booking().Confirm()));
b.Confirm();
T.Check("после подтверждения билет не добавить", Refused(() => { var c = new Booking(); c.Add(1); c.Confirm(); c.Add(2); }));
T.Equal("всё, что положено, на месте", "1,2,3,4", string.Join(",", b.Seats));
--- bad
public class Booking
{
    readonly List<int> seats = [];
    public IReadOnlyList<int> Seats => seats;
    public bool Confirmed { get; private set; }
    public void Add(int seat)
    {
        if (Confirmed || seats.Count >= 4 || seats.Contains(seat)) throw new InvalidOperationException();
        seats.Add(seat);
    }
    public void Confirm() { if (seats.Count == 0) throw new InvalidOperationException(); Confirmed = true; }
}
--- hint
Сам список спрячь в закрытое поле. Свойству `Confirmed` хватит `private set`.
--- hint
`IReadOnlyList<int> Seats => seats` не защищает: снаружи его можно привести обратно к `List<int>`. Верни `seats.AsReadOnly()`.
:::

EF Core умеет работать с закрытым полем. Коллекцию дочерних сущностей он найдёт по имени сам: свойство `Lines`, поле `lines`. А список чисел, как здесь, надо объявить явно: `b.PrimitiveCollection(x => x.Seats)`. Иначе он молча сохранит бронь без мест.

# value | Объекты-значения
`decimal price`, `string email`, `int userId`, `int concertId`. Перепутал два `int` местами, и компилятор молчит.

::: run cs
var a = new Money(100, "KZT");
var b = new Money(100, "KZT");
Console.WriteLine(a == b);
Console.WriteLine(a + b);
try { Console.WriteLine(a + new Money(5, "USD")); } catch (InvalidOperationException e) { Console.WriteLine(e.Message); }

readonly record struct Money(decimal Amount, string Currency)
{
    public static Money operator +(Money x, Money y) => x.Currency == y.Currency
        ? x with { Amount = x.Amount + y.Amount }
        : throw new InvalidOperationException($"Нельзя сложить {x.Currency} и {y.Currency}");
    public override string ToString() => $"{Amount} {Currency}";
}
--- output
True
200 KZT
Нельзя сложить KZT и USD
:::

Объект-значение сравнивают по содержимому, и менять его нельзя. Правило про валюты теперь одно на всю программу. Проверки ставят в конструктор: «валюта указана», «сумма не меньше нуля». Тогда неверного значения в программе просто нет. Оговорка одна: у `struct` всегда есть `default`, он создаётся мимо конструктора. Где это опасно, бери `record class`.

::: q
? Что из этого лучше сделать объектом-значением, а не сущностью?
+ Период: начало и конец
+ Адрес доставки в заказе
- Покупатель
- Билет с номером
> У сущности есть своя судьба: Алия сменила телефон и осталась Алией. Период с другим концом это просто другой период.
:::

# size | Какого размера агрегат
Есть соблазн: концерт со всеми десятью тысячами мест, один объект, все правила внутри. Проверим под нагрузкой. Сто человек покупают **разные** места, а сохранение идёт по номеру версии:

::: run cs
Console.WriteLine($"агрегат Концерт: {Sell(oneForAll: true)} попыток на 100 покупок");
Console.WriteLine($"агрегат Место:   {Sell(oneForAll: false)} попыток на 100 покупок");

// Каждый круг: все прочитали версию, подумали, попробовали сохранить. Проходит первый, чья версия не устарела.
static int Sell(bool oneForAll)
{
    var version = new Dictionary<int, int>(); int attempts = 0;
    var waiting = Enumerable.Range(1, 100).ToList();
    while (waiting.Count > 0)
    {
        var seen = waiting.Select(seat => (Seat: seat, Id: oneForAll ? 0 : seat, Version: version.GetValueOrDefault(oneForAll ? 0 : seat))).ToList();
        foreach (var x in seen)
        {
            attempts++;
            if (version.GetValueOrDefault(x.Id) != x.Version) continue;   // кто-то успел раньше, придётся заново
            version[x.Id] = x.Version + 1;
            waiting.Remove(x.Seat);
        }
    }
    return attempts;
}
--- output
агрегат Концерт: 5050 попыток на 100 покупок
агрегат Место:   100 попыток на 100 покупок
:::

Люди покупали разные места и ничем друг другу не мешали. Мешала граница: она сказала базе, что концерт меняется **целиком**.

::: q
? Как выбрать границу агрегата?
+ Внутри то, что обязано быть верным **в ту же секунду**
- Всё, что связано внешними ключами в одной базе данных
- Всё, что показывают на одной странице
> Не больше четырёх билетов в брони: проверяется сразу, бронь это агрегат. «Продано 8 312 из 10 000» на странице может отстать на секунду, значит, это не его забота.
:::

Отсюда три правила: агрегат маленький; на соседей ссылается **номером**, а не объектом; одна транзакция меняет один агрегат, остальных догоняют события.

::: bug
? Эта модель однажды загрузит в память полбазы. Какая строка?
```cs
public class Order
{
    public int Id { get; private set; }
    public User Buyer { get; private set; }
    public IReadOnlyList<OrderLine> Lines => lines;
    readonly List<OrderLine> lines = [];
}
```
= 4
* Что потянется за покупателем?
> У покупателя есть заказы, у заказов покупатель. Агрегату хватит `BuyerId`. Строки заказа, наоборот, внутри: без заказа они не живут.
:::

::: predict
? «Не больше четырёх билетов на человека на концерт», даже если броней несколько. Агрегат `Booking` это удержит?
- Да, правило уже внутри
+ Нет: он видит только себя
> Правило про **несколько** броней. Варианты: агрегат «Покупатель на концерте» с номером `(userId, concertId)`, замок на общую строку или ограничение в базе. Вспомни перекос записи из урока про изоляцию.
:::

# context | Слово «билет»
Продавцу билет это место и цена. Охраннику на входе это штрихкод и «уже проходил». Бухгалтеру это выручка и налог. Сделай один класс `Ticket` на всех, и получишь пятьдесят полей и страх его трогать.

**Ограниченный контекст** говорит: внутри одной части системы слово значит одно. У каждой своя модель, а между ними переводчик и номер билета.

::: order
? Как найти границы контекстов на живом проекте?
1. Собрать людей из разных отделов и попросить рассказать историю одного билета
2. Записать события: забронирован, оплачен, погашен, возвращён
3. Отметить, где одно слово начинает значить другое
4. Провести границы там, где меняется смысл и хозяин процесса
5. Договориться, какие события пересекают границу
> Это упражнение зовут Event Storming. Границы ищут по языку людей, а не по таблицам.
:::

::: explain
? Когда всё это лишнее?
* правил мало, приложение перекладывает формы в таблицы
* агрегаты ради чтения только мешают: для списков берут проекцию
* цена: больше классов, отображение в базу, обучение команды
* объекты-значения полезны почти всегда и стоят дёшево
* DDD это прежде всего разговор с людьми о словах, а не папка Domain
> Если система хранит анкеты и показывает их обратно, агрегаты ничего не охраняют. Я беру их там, где есть правило, которое дорого нарушить: деньги, места, лимиты. Читать через них тоже не стоит, для экрана хватит запроса. А вот объекты-значения и общий язык с заказчиком окупаются даже в маленьком проекте.
:::

# quiz | Квиз
::: quiz
? Что такое инвариант?
+ Правило, которое верно после каждого изменения
- Объект, который нельзя изменить после создания
- Значение по умолчанию
> Агрегат нужен, чтобы инвариант нельзя было обойти.

? Почему агрегат делают маленьким?
+ Он меняется целиком, и чужие покупки начинают конфликтовать
- Большой не влезет в одну строку таблицы, и базе придётся его делить
- Так быстрее компилируется
> Граница агрегата это граница конкуренции.

? Как заказ должен ссылаться на покупателя?
+ По номеру: `BuyerId`
- Объектом `User`
> За объектом потянется всё, что с ним связано.

? Чем объект-значение отличается от сущности?
+ Его сравнивают по содержимому, у него нет своей судьбы
- Он хранится в отдельной таблице и ссылается на хозяина по номеру
- Он всегда struct
> Две суммы по 100 тенге одинаковы. Два человека с одним именем нет.

? Один класс `Ticket` на продажи, вход и бухгалтерию. Что не так?
+ Одно слово значит разное, и класс растёт за всех троих
- Ничего: это повторное использование, одно понятие живёт в одном месте
> Каждому контексту своя модель, общий только номер.
:::

# more | Куда копать дальше
::: sources
видео | рус | Владимир Хориков на DotNext, «DDD: самое важное» | https://www.youtube.com/watch?v=JOy_SNK3qj4 | Лучший час на русском: что взять из DDD, а что выбросить. Примеры на C#.
статья | англ | Vaughn Vernon, Effective Aggregate Design | https://www.dddcommunity.org/library/vernon_2011/ | Три части о том, какого размера делать агрегат. Классика.
статья | англ | Владимир Хориков, Value Object: a better implementation | https://enterprisecraftsmanship.com/posts/value-object-better-implementation/ | Тонкости сравнения и хранения в EF.
видео | рус | DotNext, «Укрощаем DDD на практике» | https://www.youtube.com/watch?v=IvrgG2yu14I | Как идеи пережили встречу с настоящим проектом.
документация | рус | Microsoft: DDD и CQRS в микросервисе | https://learn.microsoft.com/ru-ru/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/ | Подробный разбор на учебном магазине с EF Core.
:::
