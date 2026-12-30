var e=`ddd`,t=`DDD: агрегат и инвариант`,n=`Где живёт правило «не больше четырёх билетов», чтобы его нельзя было обойти. И почему большой агрегат убивает продажу.`,r=55,i=[{id:`case`,title:`Правило, которое живёт в трёх местах`,blocks:[{kind:`text`,html:`<p>«Не больше четырёх билетов в одни руки». Проверка есть в форме на сайте, в методе покупки и в методе обмена. А партнёры грузят заказы файлом, и там её забыли. Один человек унёс сорок билетов.</p>`},{id:`predict1`,kind:`predict`,q:{key:`kjb146`,text:`Где правило нельзя будет обойти?`,options:[{ok:!1,text:`В контроллере: все запросы так или иначе проходят через него`},{ok:!1,text:`В проверке формы`},{ok:!0,text:`В самом объекте заказа: по-другому билет в него не добавить`}],why:`Если список билетов открыт и любой код пишет <code>order.Tickets.Add(...)</code>, правило держится на памяти программистов.`}},{kind:`text`,html:`<p>Правило, которое верно всегда, называют <strong>инвариантом</strong>. Объект, который отвечает за инвариант и меняется целиком, это <span class="glue"><button type="button" class="term" data-term="aggregate">агрегат</button>.</span></p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Закрой обход. <code>Booking</code> держит не больше четырёх билетов, место не повторяется, после <code>Confirm</code> ничего не меняется, пустую бронь подтвердить нельзя. Нарушение: <code>InvalidOperationException</code>. Список наружу отдавай так, чтобы через него нельзя было ничего поменять.</p>`,start:`public class Booking
{
    public List<int> Seats { get; set; } = [];
    public bool Confirmed { get; set; }

    public void Add(int seat)
    {
        if (Seats.Count >= 4) throw new InvalidOperationException("Не больше четырёх билетов");
        Seats.Add(seat);
    }

    public void Confirm() => Confirmed = true;
}`,solution:`public class Booking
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
}`,tests:`bool Refused(Action a) { try { a(); return false; } catch (InvalidOperationException) { return true; } }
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
T.Equal("всё, что положено, на месте", "1,2,3,4", string.Join(",", b.Seats));`,hints:[`<p>Сам список спрячь в закрытое поле. Свойству <code>Confirmed</code> хватит <code>private set</code>.</p>`,`<p><code>IReadOnlyList&lt;int&gt; Seats =&gt; seats</code> не защищает: снаружи его можно привести обратно к <code>List&lt;int&gt;</code>. Верни <code>seats.AsReadOnly()</code>.</p>`]},{kind:`text`,html:`<p>EF Core умеет работать с закрытым полем. Коллекцию дочерних сущностей он найдёт по имени сам: свойство <code>Lines</code>, поле <code>lines</code>. А список чисел, как здесь, надо объявить явно: <code>b.PrimitiveCollection(x =&gt; x.Seats)</code>. Иначе он молча сохранит бронь без мест.</p>`}]},{id:`value`,title:`Объекты-значения`,blocks:[{kind:`text`,html:`<p><code>decimal price</code>, <code>string email</code>, <code>int userId</code>, <code>int concertId</code>. Перепутал два <code>int</code> местами, и компилятор молчит.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var a = new Money(100, "KZT");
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
}`},{kind:`text`,html:`<p>Объект-значение сравнивают по содержимому, и менять его нельзя. Правило про валюты теперь одно на всю программу. Проверки ставят в конструктор: «валюта указана», «сумма не меньше нуля». Тогда неверного значения в программе просто нет. Оговорка одна: у <code>struct</code> всегда есть <code>default</code>, он создаётся мимо конструктора. Где это опасно, бери <code>record class</code>.</p>`},{id:`q1`,kind:`q`,q:{key:`1vsa3gr`,text:`Что из этого лучше сделать объектом-значением, а не сущностью?`,options:[{ok:!0,text:`Период: начало и конец`},{ok:!0,text:`Адрес доставки в заказе`},{ok:!1,text:`Покупатель`},{ok:!1,text:`Билет с номером`}],why:`У сущности есть своя судьба: Алия сменила телефон и осталась Алией. Период с другим концом это просто другой период.`}}]},{id:`size`,title:`Какого размера агрегат`,blocks:[{kind:`text`,html:`<p>Есть соблазн: концерт со всеми десятью тысячами мест, один объект, все правила внутри. Проверим под нагрузкой. Сто человек покупают <strong>разные</strong> места, а сохранение идёт по номеру версии:</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`Console.WriteLine($"агрегат Концерт: {Sell(oneForAll: true)} попыток на 100 покупок");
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
}`},{kind:`text`,html:`<p>Люди покупали разные места и ничем друг другу не мешали. Мешала граница: она сказала базе, что концерт меняется <strong>целиком</strong>.</p>`},{id:`q1`,kind:`q`,q:{key:`gr1y5i`,text:`Как выбрать границу агрегата?`,options:[{ok:!0,text:`Внутри то, что обязано быть верным <strong>в ту же секунду</strong>`},{ok:!1,text:`Всё, что связано внешними ключами в одной базе данных`},{ok:!1,text:`Всё, что показывают на одной странице`}],why:`Не больше четырёх билетов в брони: проверяется сразу, бронь это агрегат. «Продано 8\xA0312 из 10\xA0000» на странице может отстать на секунду, значит, это не его забота.`}},{kind:`text`,html:`<p>Отсюда три правила: агрегат маленький; на соседей ссылается <strong>номером</strong>, а не объектом; одна транзакция меняет один агрегат, остальных догоняют события.</p>`},{id:`bug1`,kind:`bug`,text:`Эта модель однажды загрузит в память полбазы. Какая строка?`,lang:`cs`,code:[`<span class="tok-keyword">public</span> <span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">Order</span>`,`{`,`    <span class="tok-keyword">public</span> <span class="tok-typeName">int</span> <span class="tok-variableName">Id</span> { <span class="tok-keyword">get</span>; <span class="tok-keyword">private</span> <span class="tok-keyword">set</span>; }`,`    <span class="tok-keyword">public</span> <span class="tok-variableName">User</span> <span class="tok-variableName">Buyer</span> { <span class="tok-keyword">get</span>; <span class="tok-keyword">private</span> <span class="tok-keyword">set</span>; }`,`    <span class="tok-keyword">public</span> <span class="tok-variableName">IReadOnlyList</span><span class="tok-operator">&lt;</span><span class="tok-variableName">OrderLine</span><span class="tok-operator">&gt;</span> <span class="tok-variableName">Lines</span> <span class="tok-operator">=&gt;</span> <span class="tok-variableName">lines</span>;`,`    <span class="tok-keyword">readonly</span> <span class="tok-variableName">List</span><span class="tok-operator">&lt;</span><span class="tok-variableName">OrderLine</span><span class="tok-operator">&gt;</span> <span class="tok-variableName">lines</span> <span class="tok-operator">=</span> [];`,`}`],rows:[4],why:`У покупателя есть заказы, у заказов покупатель. Агрегату хватит <code>BuyerId</code>. Строки заказа, наоборот, внутри: без заказа они не живут.`,hint:`Что потянется за покупателем?`},{id:`predict1`,kind:`predict`,q:{key:`e1s99c`,text:`«Не больше четырёх билетов на человека на концерт», даже если броней несколько. Агрегат <code>Booking</code> это удержит?`,options:[{ok:!1,text:`Да, правило уже внутри`},{ok:!0,text:`Нет: он видит только себя`}],why:`Правило про <strong>несколько</strong> броней. Варианты: агрегат «Покупатель на концерте» с номером <code>(userId, concertId)</code>, замок на общую строку или ограничение в базе. Вспомни перекос записи из урока про изоляцию.`}}]},{id:`context`,title:`Слово «билет»`,blocks:[{kind:`text`,html:`<p>Продавцу билет это место и цена. Охраннику на входе это штрихкод и «уже проходил». Бухгалтеру это выручка и налог. Сделай один класс <code>Ticket</code> на всех, и получишь пятьдесят полей и страх его трогать.</p><p><strong>Ограниченный контекст</strong> говорит: внутри одной части системы слово значит одно. У каждой своя модель, а между ними переводчик и номер билета.</p>`},{id:`order1`,kind:`order`,text:`Как найти границы контекстов на живом проекте?`,items:[`Собрать людей из разных отделов и попросить рассказать историю одного билета`,`Записать события: забронирован, оплачен, погашен, возвращён`,`Отметить, где одно слово начинает значить другое`,`Провести границы там, где меняется смысл и хозяин процесса`,`Договориться, какие события пересекают границу`],why:`Это упражнение зовут Event Storming. Границы ищут по языку людей, а не по таблицам.`},{id:`explain1`,kind:`explain`,text:`Когда всё это лишнее?`,points:[`правил мало, приложение перекладывает формы в таблицы`,`агрегаты ради чтения только мешают: для списков берут проекцию`,`цена: больше классов, отображение в базу, обучение команды`,`объекты-значения полезны почти всегда и стоят дёшево`,`DDD это прежде всего разговор с людьми о словах, а не папка Domain`],sample:`Если система хранит анкеты и показывает их обратно, агрегаты ничего не охраняют. Я беру их там, где есть правило, которое дорого нарушить: деньги, места, лимиты. Читать через них тоже не стоит, для экрана хватит запроса. А вот объекты-значения и общий язык с заказчиком окупаются даже в маленьком проекте.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`1hoe50m`,text:`Что такое инвариант?`,options:[{ok:!0,text:`Правило, которое верно после каждого изменения`},{ok:!1,text:`Объект, который нельзя изменить после создания`},{ok:!1,text:`Значение по умолчанию`}],why:`Агрегат нужен, чтобы инвариант нельзя было обойти.`},{key:`hgefp8`,text:`Почему агрегат делают маленьким?`,options:[{ok:!0,text:`Он меняется целиком, и чужие покупки начинают конфликтовать`},{ok:!1,text:`Большой не влезет в одну строку таблицы, и базе придётся его делить`},{ok:!1,text:`Так быстрее компилируется`}],why:`Граница агрегата это граница конкуренции.`},{key:`arsepe`,text:`Как заказ должен ссылаться на покупателя?`,options:[{ok:!0,text:`По номеру: <code>BuyerId</code>`},{ok:!1,text:`Объектом <code>User</code>`}],why:`За объектом потянется всё, что с ним связано.`},{key:`1xkowkf`,text:`Чем объект-значение отличается от сущности?`,options:[{ok:!0,text:`Его сравнивают по содержимому, у него нет своей судьбы`},{ok:!1,text:`Он хранится в отдельной таблице и ссылается на хозяина по номеру`},{ok:!1,text:`Он всегда struct`}],why:`Две суммы по 100 тенге одинаковы. Два человека с одним именем нет.`},{key:`mtdz90`,text:`Один класс <code>Ticket</code> на продажи, вход и бухгалтерию. Что не так?`,options:[{ok:!0,text:`Одно слово значит разное, и класс растёт за всех троих`},{ok:!1,text:`Ничего: это повторное использование, одно понятие живёт в одном месте`}],why:`Каждому контексту своя модель, общий только номер.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`видео`,lang:`рус`,title:`Владимир Хориков на DotNext, «DDD: самое важное»`,url:`https://www.youtube.com/watch?v=JOy_SNK3qj4`,why:`Лучший час на русском: что взять из DDD, а что выбросить. Примеры на C#.`},{type:`статья`,lang:`англ`,title:`Vaughn Vernon, Effective Aggregate Design`,url:`https://www.dddcommunity.org/library/vernon_2011/`,why:`Три части о том, какого размера делать агрегат. Классика.`},{type:`статья`,lang:`англ`,title:`Владимир Хориков, Value Object: a better implementation`,url:`https://enterprisecraftsmanship.com/posts/value-object-better-implementation/`,why:`Тонкости сравнения и хранения в EF.`},{type:`видео`,lang:`рус`,title:`DotNext, «Укрощаем DDD на практике»`,url:`https://www.youtube.com/watch?v=IvrgG2yu14I`,why:`Как идеи пережили встречу с настоящим проектом.`},{type:`документация`,lang:`рус`,title:`Microsoft: DDD и CQRS в микросервисе`,url:`https://learn.microsoft.com/ru-ru/dotnet/architecture/microservices/microservice-ddd-cqrs-patterns/`,why:`Подробный разбор на учебном магазине с EF Core.`}]}]}],a={id:`ddd`,title:t,about:n,min:55,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};