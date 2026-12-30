var e=`locks`,t=`lock и взаимная блокировка`,n=`Два покупателя ждут друг друга вечно. Почему это случается, как сделать невозможным и как найти в работающем сервисе.`,r=45,i=[{id:`hang`,title:`Обмен билетами`,blocks:[{kind:`text`,html:`<p>Аня и Боря меняются билетами. Перевод трогает два кошелька, значит, под замком должны быть оба.</p><pre class="code"><code><span class="tok-keyword">void</span> <span class="tok-variableName">Transfer</span>(<span class="tok-variableName">Wallet</span> <span class="tok-keyword">from</span>, <span class="tok-variableName">Wallet</span> <span class="tok-variableName">to</span>)
{
    <span class="tok-keyword">lock</span> (<span class="tok-keyword">from</span>)
        <span class="tok-keyword">lock</span> (<span class="tok-variableName">to</span>) { <span class="tok-keyword">from</span>.<span class="tok-variableName">Tickets</span><span class="tok-operator">--</span>; <span class="tok-variableName">to</span>.<span class="tok-variableName">Tickets</span><span class="tok-operator">++</span>; }
}</code></pre>`},{id:`predict1`,kind:`predict`,q:{key:`futv6r`,text:`Одновременно вызвали <code>Transfer(anna, boris)</code> и <code>Transfer(boris, anna)</code>. Гонки быть не может, всё под замком. Что бывает иногда?`,options:[{ok:!1,text:`Билет теряется: оба потока прочитали старое число`,why:`Нет: оба поля меняются, только когда у потока есть оба замка.`},{ok:!1,text:`Исключение от второго <code>lock</code>`,why:`<code>lock</code> никогда не бросает исключение из-за того, что занято. Он ждёт.`},{ok:!0,text:`Оба вызова не заканчиваются никогда`}],why:`Первый поток взял Аню и ждёт Борю. Второй взял Борю и ждёт Аню. Ждать можно вечно: никто не отпустит своё, пока не получит чужое.`}},{kind:`text`,html:`<p>Запусти. Через 10 секунд страница сама остановит программу.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var anna = new Wallet(); var boris = new Wallet();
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
class Wallet { public int Tickets = 5; }`,hang:!0},{kind:`text`,html:`<p>Это <span class="glue"><button type="button" class="term" data-term="deadlock">взаимная блокировка</button>.</span> Процессор простаивает, исключений нет, в логах тихо. Просто два запроса не отвечают, а за ними все, кому нужны те же кошельки.</p>`}]},{id:`sim`,title:`Собери её руками`,blocks:[{id:`sim1`,kind:`sim`,name:`interleave`,params:{programs:[`swap`,`swap-sorted`],goal:`взаимная блокировка`},goal:`<p>Доведи два перевода до взаимной блокировки. Потом переключись на второй вариант и попробуй ещё раз.</p>`},{kind:`text`,html:`<p>Во втором варианте оба сначала берут замок с меньшим номером. Кто взял первый замок, тот спокойно возьмёт и второй: соперник ещё стоит в самом начале.</p><p>Для блокировки нужны четыре условия сразу:</p><ol><li>замок держит только один;</li><li>держа один замок, поток просит другой;</li><li>отобрать замок нельзя;</li><li>ожидание замкнулось в круг.</li></ol><p>Убери любое, и блокировка невозможна. На практике убирают четвёртое: <strong>все берут замки в одном порядке</strong>.</p>`},{id:`q1`,kind:`q`,q:{key:`1ycr97x`,text:`Какие изменения сделают взаимную блокировку невозможной?`,options:[{ok:!0,text:`Один общий замок на все кошельки`,why:`Круг из одного замка не собрать. Но и переводы пойдут по одному.`},{ok:!0,text:`Брать замки по возрастанию номера кошелька`},{ok:!1,text:`Поменять местами два <code>lock</code> в <code>Transfer</code>`,why:`Порядок по-прежнему зависит от аргументов: круг просто развернётся.`},{ok:!1,text:`Заменить <code>lock</code> на <code>System.Threading.Lock</code>`,why:`Замок другой, ожидание по кругу то же самое.`}],why:`Важно не какой замок, а чтобы порядок был один для всех вызовов.`}}]},{id:`order`,title:`Почини перевод`,blocks:[{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Сделай <code>Transfer</code> безопасным. Он не должен терять билеты, зависать и уводить кошелёк в минус. Если билетов не хватает, верни <code>false</code> и ничего не меняй.</p>`,start:`public class Wallet(int id, int tickets)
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
}`,solution:`public class Wallet(int id, int tickets)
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
}`,tests:`var wallets = Enumerable.Range(1, 4).Select(i => new Wallet(i, 1000)).ToArray();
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
T.Equal("Билетов полно: ни одного отказа", 0, refused);`,hints:[`<p>У кошельков есть <code>Id</code>. Пусть первым всегда берётся замок того, у кого номер меньше.</p>`,`<p>Отсортируй до замков: <code>var (first, second) = from.Id &lt; to.Id ? (from, to) : (to, from);</code>. Внутри работай с <code>from</code> и <code>to</code>, как раньше.</p>`]},{kind:`text`,html:`<p>А если перевести самому себе? <code>lock</code> в .NET <span class="glue"><button type="button" class="term" data-term="reentrant">повторно входимый</button>:</span> поток, который уже держит замок, войдёт в него ещё раз. Поэтому <code>Transfer(a, a, 1)</code> не зависнет. У <code>SemaphoreSlim</code> этого нет, там поток заблокирует сам себя.</p>`}]},{id:`timeout`,title:`Когда порядок не навести`,blocks:[{kind:`text`,html:`<p>Иногда замки берёт чужой код, и договориться о порядке нельзя. Тогда ждут не вечно, а с пределом:</p><pre class="code"><code><span class="tok-keyword">if</span> (<span class="tok-operator">!</span><span class="tok-variableName">Monitor</span>.<span class="tok-variableName">TryEnter</span>(<span class="tok-variableName">gate</span>, <span class="tok-typeName">TimeSpan</span>.<span class="tok-variableName">FromMilliseconds</span>(<span class="tok-number">200</span>))) <span class="tok-keyword">return</span> <span class="tok-variableName">Busy</span>();
<span class="tok-keyword">try</span> { <span class="tok-variableName">…</span> } <span class="tok-keyword">finally</span> { <span class="tok-variableName">Monitor</span>.<span class="tok-variableName">Exit</span>(<span class="tok-variableName">gate</span>); }</code></pre><p>Это не лечение, а предохранитель: вместо вечного зависания получится ошибка, которую видно.</p>`},{id:`q1`,kind:`q`,q:{key:`t8epxl`,text:`Оба потока ждут замок 200 мс, не дождавшись, отпускают своё и сразу пробуют снова. Что может пойти не так?`,options:[{ok:!0,text:`Они будут уступать друг другу синхронно и так и не продвинутся`},{ok:!1,text:`Взаимная блокировка вернётся навсегда: <code>TryEnter</code> её только откладывает`,why:`Навсегда нет: каждый отпускает своё.`},{ok:!1,text:`Замок останется занятым`}],why:`Это «живая» блокировка (livelock): все бегают, работа стоит. Как в узком коридоре, где двое шагают в одну сторону. Лечится случайной паузой перед повтором.`}}]},{id:`object`,title:`На чём стоит замок`,blocks:[{kind:`text`,html:`<p>Замок работает, только пока никто посторонний не взял его же. Поэтому объект для <code>lock</code> должен быть <strong>закрытым, неизменным и своим</strong>.</p>`},{id:`bug1`,kind:`bug`,text:`Класс считает продажи. Одна строка делает замок бесполезным. Какая?`,lang:`cs`,code:[`<span class="tok-keyword">public</span> <span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">Counter</span>`,`{`,`    <span class="tok-keyword">private</span> <span class="tok-typeName">object</span> <span class="tok-variableName">gate</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span>();`,`    <span class="tok-keyword">private</span> <span class="tok-typeName">int</span> <span class="tok-variableName">sold</span>;`,`    <span class="tok-keyword">public</span> <span class="tok-keyword">void</span> <span class="tok-variableName">Reset</span>()`,`    {`,`        <span class="tok-keyword">lock</span> (<span class="tok-variableName">gate</span>) { <span class="tok-variableName">sold</span> <span class="tok-operator">=</span> <span class="tok-number">0</span>; <span class="tok-variableName">gate</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span> <span class="tok-typeName">object</span>(); }`,`    }`,`    <span class="tok-keyword">public</span> <span class="tok-keyword">void</span> <span class="tok-variableName">Add</span>() { <span class="tok-keyword">lock</span> (<span class="tok-variableName">gate</span>) <span class="tok-variableName">sold</span><span class="tok-operator">++</span>; }`,`}`],rows:[7],why:`После <code>Reset</code> новый поток берёт новый объект, а старый ещё держит прежний. Оба внутри. Поле с замком делай <code>readonly</code>, тогда такую строку не пропустит компилятор.`,hint:`Два потока должны спорить за один и тот же объект. Всегда ли он один и тот же?`},{kind:`text`,html:`<p>Чего не берут замком:</p><ul><li><code>this</code> и <code>typeof(X)</code>: к ним есть доступ у чужого кода, и он может взять тот же замок по своим делам;</li><li>строку: одинаковые строки в программе могут оказаться одним объектом, и два разных места внезапно спорят друг с другом;</li><li>число: при упаковке каждый раз получается новый объект.</li></ul>`}]},{id:`long`,title:`Сколько держать`,blocks:[{kind:`text`,html:`<p>Пока ты внутри, остальные стоят. Держи замок только на время работы с общими данными.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var gate = new object(); int sold = 0;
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
Console.WriteLine($"Печать снаружи:      {Measure(false)} мс");`},{kind:`text`,html:`<p>Четыре потока под одним замком работают как один. Отсюда правила:</p><ul><li>внутри замка не ходи в базу, сеть и файлы;</li><li>не вызывай чужой код: событие, делегат, виртуальный метод. Ты не знаешь, какие замки он возьмёт;</li><li><code>await</code> внутри <code>lock</code> не соберётся. Замок принадлежит потоку, а продолжение может прийти в другом.</li></ul>`},{id:`note1`,kind:`note`,title:`Читают часто, пишут редко`,text:`<p><code>ReaderWriterLockSlim</code> пускает читателей вместе, а писателя одного. Звучит заманчиво, но сам он дороже обычного <code>lock</code> и окупается, только если чтение под замком долгое. Для короткого чтения чаще выгоднее неизменяемый снимок: построил новый словарь и заменил ссылку. О нём следующая глава.</p>`}]},{id:`find`,title:`Найти в работающем сервисе`,blocks:[{kind:`text`,html:`<p>Признаки: часть запросов висит без ошибок, процессор спокоен, перезапуск «лечит».</p>`},{id:`order1`,kind:`order`,text:`Сервис завис в проде. Расставь шаги.`,items:[`Снять улики: <code>dotnet-stack report -p &lt;pid&gt;</code> и дамп <code>dotnet-dump collect -p &lt;pid&gt;</code>`,`Перезапустить сервис, чтобы люди могли работать`,`Найти в стеках потоки, которые стоят в <code>Monitor.Enter</code> или <code>Lock.EnterScope</code>`,`По коду в стеке понять, какой замок каждый уже взял, а какой ждёт`,`Найти круг: А ждёт Б, Б ждёт А`,`Ввести один порядок замков и тест на встречные вызовы`],why:`Улики раньше перезапуска: после него стеков уже не будет. А разбирать можно спокойно, когда люди снова работают. В дампе помогает команда <code>syncblk</code>: она показывает владельцев замков, но только взятых на обычном <code>object</code>. Замки <code>System.Threading.Lock</code> она не видит.`},{id:`explain1`,kind:`explain`,text:`Коллега чинит взаимную блокировку так: «Поставлю <code>Monitor.TryEnter</code> с таймаутом, и хватит». Что скажешь?`,points:[`таймаут не убирает причину, круг ожидания всё ещё возможен`,`вызов всё равно закончится ошибкой, и её надо уметь обработать`,`причина уходит, когда все берут замки в одном порядке или замок один`,`таймаут хорош как предохранитель и чтобы увидеть проблему в логах`],sample:`Таймаут превратит вечное зависание в ошибку через 200 мс. Это лучше, но перевод всё равно не прошёл. Причина в том, что два вызова берут замки в разном порядке. Отсортируй кошельки по номеру, и круг не сложится. <code>TryEnter</code> оставь там, где порядок чужого кода не контролируешь, и пиши в лог, когда он сработал.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`psw1vh`,text:`Что нужно, чтобы взаимная блокировка стала невозможной?`,options:[{ok:!0,text:`Чтобы все потоки брали замки в одном и том же порядке`},{ok:!1,text:`Чтобы у каждого объекта был свой замок, а не один на всех`},{ok:!1,text:`Чтобы потоков было меньше, чем ядер`,why:`Двух потоков достаточно, ядер может быть сто.`}],why:`Один порядок разрывает круг ожидания.`},{key:`1o93fdp`,text:`Поток держит <code>lock (gate)</code> и вызывает метод, внутри которого тоже <code>lock (gate)</code>. Что будет?`,options:[{ok:!0,text:`Войдёт: тот же поток может взять свой замок ещё раз`},{ok:!1,text:`Зависнет навсегда`,why:`Так поведёт себя <code>SemaphoreSlim</code>, но не <code>lock</code>.`},{ok:!1,text:`Исключение`}],why:`Замок помнит владельца и считает входы. Отпустит он его, когда поток выйдет столько же раз.`},{key:`lkku9d`,text:`Почему нельзя <code>lock (this)</code>?`,options:[{ok:!0,text:`Тот же объект может взять замком чужой код снаружи`},{ok:!1,text:`<code>this</code> меняется при каждом вызове`},{ok:!1,text:`Компилятор запрещает это во всех классах, кроме <code>sealed</code>`}],why:`Снаружи о твоём замке не знают и могут держать его сколько угодно. Закрытое поле никто чужой не возьмёт.`},{key:`hryjjz`,text:`Внутри <code>lock</code> вызывают <code>OnSold?.Invoke()</code>. Чем это опасно?`,options:[{ok:!0,text:`Подписчик может взять свой замок и замкнуть круг`},{ok:!0,text:`Подписчик может работать долго, и все будут ждать`},{ok:!1,text:`Событие не сработает`}],why:`Чужой код под твоим замком непредсказуем. Скопируй нужное, выйди из замка и только потом зови подписчиков.`},{key:`pz63j8`,text:`Сервис завис, процессор на нуле. Что делать первым?`,options:[{ok:!0,text:`Снять стеки потоков`},{ok:!1,text:`Перезапустить`,why:`После перезапуска доказательств не останется, а через неделю всё повторится.`},{ok:!1,text:`Добавить серверов`}],why:`<code>dotnet-stack</code> снимает стеки работающего процесса за секунды.`},{key:`1hf5pyb`,text:`Замки взяты в порядке: заказ 5, потом заказ 9. В другом месте: заказ 9, потом заказ 5. Как исправить дешевле всего?`,options:[{ok:!0,text:`Сортировать номера и брать по возрастанию`},{ok:!1,text:`Сделать замки статическими`},{ok:!1,text:`Увеличить таймаут запроса`}],why:`Тот же приём работает и в базе данных: обновляй строки по возрастанию ключа.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`документация`,lang:`рус`,title:`Microsoft: инструкция lock`,url:`https://learn.microsoft.com/ru-ru/dotnet/csharp/language-reference/statements/lock`,why:"Что брать замком и чем новый тип `Lock` отличается от `object`."},{type:`документация`,lang:`англ`,title:`Microsoft: Managed Threading Best Practices`,url:`https://learn.microsoft.com/en-us/dotnet/standard/threading/managed-threading-best-practices`,why:"Короткий список правил от авторов платформы, включая `TryEnter`."},{type:`документация`,lang:`англ`,title:`Microsoft: Debug a deadlock`,url:`https://learn.microsoft.com/en-us/dotnet/core/diagnostics/debug-deadlock`,why:"Учебный разбор зависшего приложения через `dotnet-dump`. Повтори его руками."},{type:`книга`,lang:`англ`,title:`Joseph Albahari, Threading in C#, часть 2`,url:`https://www.albahari.com/threading/part2.aspx`,why:`Замки, взаимная блокировка и цена каждого вида синхронизации.`},{type:`видео`,lang:`рус`,title:`Alexey Pashchenko, «Как устроить Deadlock, а затем уйти от взаимной блокировки навсегда»`,url:`https://www.youtube.com/watch?v=tO316T146ak`,why:`Тринадцать минут на ту же тему другими словами.`},{type:`инструмент`,lang:`англ`,title:`dotnet-stack`,url:`https://learn.microsoft.com/en-us/dotnet/core/diagnostics/dotnet-stack`,why:`Стеки всех потоков живого процесса одной командой. Поставь заранее.`}]}]}],a={id:e,title:t,about:n,min:45,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};