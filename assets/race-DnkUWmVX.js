var e=`race`,t=`Гонка, атомарность, модель памяти`,n=`Почему sold++ теряет продажи, что именно делают ядра процессора и чем это чинят.`,r=50,i=[{id:`lost`,title:`Куда делся миллион билетов`,blocks:[{kind:`text`,html:`<p>Продажа открылась. Четыре потока считают проданные билеты, каждый прибавляет единицу ровно миллион раз. Счётчик общий.</p>`},{id:`predict1`,kind:`predict`,q:{key:`oog8rt`,text:`Что напечатает программа?`,code:`<pre class="code"><code><span class="tok-typeName">int</span> <span class="tok-variableName">sold</span> <span class="tok-operator">=</span> <span class="tok-number">0</span>;
<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">threads</span> <span class="tok-operator">=</span> <span class="tok-variableName">Enumerable</span>.<span class="tok-variableName">Range</span>(<span class="tok-number">0</span>, <span class="tok-number">4</span>)
    .<span class="tok-variableName">Select</span>(<span class="tok-variableName">_</span> <span class="tok-operator">=&gt;</span> <span class="tok-keyword">new</span> <span class="tok-variableName">Thread</span>(() <span class="tok-operator">=&gt;</span>
    {
        <span class="tok-keyword">for</span> (<span class="tok-typeName">int</span> <span class="tok-variableName">i</span> <span class="tok-operator">=</span> <span class="tok-number">0</span>; <span class="tok-variableName">i</span> <span class="tok-operator">&lt;</span> <span class="tok-number">1</span><span class="tok-variableName">_000_000</span>; <span class="tok-variableName">i</span><span class="tok-operator">++</span>) <span class="tok-variableName">sold</span><span class="tok-operator">++</span>;
    }))
    .<span class="tok-variableName">ToArray</span>();

<span class="tok-keyword">foreach</span> (<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">t</span> <span class="tok-keyword">in</span> <span class="tok-variableName">threads</span>) <span class="tok-variableName">t</span>.<span class="tok-variableName">Start</span>();
<span class="tok-keyword">foreach</span> (<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">t</span> <span class="tok-keyword">in</span> <span class="tok-variableName">threads</span>) <span class="tok-variableName">t</span>.<span class="tok-variableName">Join</span>();
<span class="tok-variableName">Console</span>.<span class="tok-variableName">WriteLine</span>(<span class="tok-variableName">sold</span>);</code></pre>`,options:[{ok:!1,text:`4\xA0000\xA0000`,why:`Так было бы, если бы <code>sold++</code> выполнялось целиком. Но это три действия, и между ними успевают другие потоки.`},{ok:!0,text:`Меньше 4\xA0000\xA0000, каждый раз по-разному`},{ok:!1,text:`Больше 4\xA0000\xA0000`,why:`Лишнему взяться неоткуда: каждый поток прибавляет только своё. А вот пропасть прибавка может.`},{ok:!1,text:`Программа упадёт с исключением`,why:`В этом и беда гонки: ни ошибки, ни предупреждения. Просто неверное число.`}],why:`Пропадут сотни тысяч прибавлений, а то и больше миллиона, каждый раз другое число. Ошибки не будет, в логах тихо. Запусти код ниже несколько раз и посмотри на разброс.`}},{id:`run1`,kind:`run`,lang:`cs`,code:`int sold = 0;
var threads = Enumerable.Range(0, 4)
    .Select(_ => new Thread(() =>
    {
        for (int i = 0; i < 1_000_000; i++) sold++;
    }))
    .ToArray();

foreach (var t in threads) t.Start();
foreach (var t in threads) t.Join();
Console.WriteLine($"Продано {sold:N0}, потеряно {4_000_000 - sold:N0}");`},{kind:`text`,html:`<p>Потоки здесь настоящие, прямо на этой странице. Если вдруг увидишь «потеряно 0», запусти ещё раз: потоки просто не успели встретиться. Поставь вместо миллиона тысячу: потери, скорее всего, исчезнут. Поэтому <button type="button" class="term" data-term="race">гонка</button> проходит тесты и ломается в день продаж.</p>`}]},{id:`three`,title:`Одна строка, три действия`,blocks:[{kind:`text`,html:`<p>Для процессора <code>sold++</code> выглядит так:</p><ol><li>прочитать <code>sold</code> из памяти в регистр;</li><li>прибавить к регистру единицу;</li><li>записать регистр обратно.</li></ol><p>Регистр у каждого потока свой, память общая. Дальше всё решает порядок.</p>`},{id:`sim1`,kind:`sim`,name:`interleave`,params:{program:`counter`,goal:`sold = 1`},goal:`<p>Оба потока прибавляют по единице, должно получиться 2. Подбери такой порядок шагов, чтобы получилась <strong>1</strong>.</p>`},{kind:`text`,html:`<p>Второй поток прочитал старое значение и записал поверх чужого. Это <span class="glue"><button type="button" class="term" data-term="lost-update">потерянное обновление</button>.</span> Нажми «Перебрать все порядки»: из 20 возможных верный итог дают только 2.</p>`},{id:`q1`,kind:`q`,q:{key:`1b0xafh`,text:`Два потока, каждый делает <code>sold++</code> по 5 раз, начинали с нуля. Какое <strong>наименьшее</strong> число может остаться в <code>sold</code>?`,options:[{ok:!1,text:`5`,why:`Так будет, если каждая прибавка одного потока сотрёт прибавку другого. Можно потерять ещё больше.`},{ok:!0,text:`2`},{ok:!1,text:`1`,why:`Почти. Чтобы записать 1 последним, поток должен был прочитать 0, но это его первая прибавка, а у него их пять.`},{ok:!1,text:`0`,why:`Любая запись кладёт в память хотя бы 1.`}],why:`Поток А читает 0 и засыпает. Б делает четыре прибавки. А просыпается и пишет 1. Б читает эту 1 для пятой прибавки и засыпает. А спокойно доделывает свои четыре. Б просыпается и пишет 2. Потеряно восемь прибавок из десяти.`}}]},{id:`seat`,title:`Два билета на одно место`,blocks:[{kind:`text`,html:`<p>Счётчик можно пересчитать. Хуже, когда по устаревшему значению принимают решение. Остался один билет:</p><pre class="code"><code><span class="tok-keyword">if</span> (<span class="tok-variableName">free</span> <span class="tok-operator">&gt;</span> <span class="tok-number">0</span>)
{
    <span class="tok-variableName">free</span> <span class="tok-operator">-=</span> <span class="tok-number">1</span>;
    <span class="tok-variableName">sold</span> <span class="tok-operator">+=</span> <span class="tok-number">1</span>;
}</code></pre>`},{id:`sim1`,kind:`sim`,name:`interleave`,params:{program:`seat`,goal:`продано 2, осталось -1`},goal:`<p>Продай одно место дважды. Каждый шаг здесь неделимый, <code>free -= 1</code> и <code>sold += 1</code> сами по себе не теряются. Этого всё равно мало.</p>`},{kind:`text`,html:`<p>Поток проверил, место было. Пока он шёл к следующей строке, место ушло. Это называется <span class="glue"><button type="button" class="term" data-term="check-then-act">«проверил, потом сделал»</button>,</span> и <button type="button" class="term" data-term="atomic">атомарность</button> отдельных строк тут не спасает: неделимой должна быть <strong>вся пара</strong> «проверка и действие».</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`// 100 мест, 4 потока. Повторяем продажу 200 раз и ищем худший случай.
int worst = 0;
for (int round = 0; round < 200; round++)
{
    int free = 100, sold = 0;
    using var gate = new Barrier(4);          // чтобы все стартовали разом
    var threads = Enumerable.Range(0, 4).Select(_ => new Thread(() =>
    {
        gate.SignalAndWait();
        for (int i = 0; i < 100; i++)
            if (free > 0)
            {
                free--;
                Interlocked.Increment(ref sold);
            }
    })).ToArray();
    foreach (var t in threads) t.Start();
    foreach (var t in threads) t.Join();
    worst = Math.Max(worst, sold);
}
Console.WriteLine($"Мест 100, продано в худшем случае {worst}");`},{id:`bug1`,kind:`bug`,text:`Кэш залов. Коллекция потокобезопасная, а зал всё равно загружают из базы по два раза. На какой строке решение принимается по значению, которое уже могло устареть?`,lang:`cs`,code:[`<span class="tok-keyword">static</span> <span class="tok-keyword">readonly</span> <span class="tok-variableName">ConcurrentDictionary</span><span class="tok-operator">&lt;</span><span class="tok-typeName">int</span>, <span class="tok-variableName">Hall</span><span class="tok-operator">&gt;</span> <span class="tok-variableName">cache</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span>();`,``,`<span class="tok-keyword">static</span> <span class="tok-variableName">Hall</span> <span class="tok-variableName tok-definition">GetHall</span>(<span class="tok-typeName">int</span> <span class="tok-variableName">id</span>)`,`{`,`    <span class="tok-keyword">if</span> (<span class="tok-operator">!</span><span class="tok-variableName">cache</span>.<span class="tok-variableName">ContainsKey</span>(<span class="tok-variableName">id</span>))`,`    {`,`        <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">hall</span> <span class="tok-operator">=</span> <span class="tok-variableName">LoadFromDb</span>(<span class="tok-variableName">id</span>);`,`        <span class="tok-variableName">cache</span>[<span class="tok-variableName">id</span>] <span class="tok-operator">=</span> <span class="tok-variableName">hall</span>;`,`    }`,`    <span class="tok-keyword">return</span> <span class="tok-variableName">cache</span>[<span class="tok-variableName">id</span>];`,`}`],rows:[5],why:`Каждый вызов словаря безопасен сам по себе, но между <code>ContainsKey</code> и записью проходит целый запрос к базе. Второй поток за это время тоже увидит, что ключа нет. Лекарство: <code>cache.GetOrAdd(id, LoadFromDb)</code>. Оно хранит одно значение, но загрузку при гонке всё ещё может вызвать дважды. Если и это дорого, в словарь кладут <code>Lazy&lt;Hall&gt;</code>.`,hint:`Представь, что между двумя строками вклинился другой поток.`}]},{id:`fix`,title:`Три способа починить`,blocks:[{kind:`text`,html:`<p><strong>1. <code>Interlocked</code></strong>\xA0— одна неделимая команда процессора над одной переменной. Годится для счётчиков.</p><pre class="code"><code><span class="tok-variableName">Interlocked</span>.<span class="tok-variableName">Increment</span>(<span class="tok-keyword">ref</span> <span class="tok-variableName">sold</span>);</code></pre><p><strong>2. <code>lock</code></strong>\xA0— <span class="glue"><button type="button" class="term" data-term="critical-section">критическая секция</button>:</span> внутрь пускают по одному. Годится, когда надо защитить несколько переменных или пару «проверка и действие».</p><pre class="code"><code><span class="tok-keyword">lock</span> (<span class="tok-variableName">gate</span>)
{
    <span class="tok-keyword">if</span> (<span class="tok-variableName">free</span> <span class="tok-operator">&gt;</span> <span class="tok-number">0</span>) { <span class="tok-variableName">free</span><span class="tok-operator">--</span>; <span class="tok-variableName">sold</span><span class="tok-operator">++</span>; }
}</code></pre><p><strong>3. <button type="button" class="term" data-term="cas">CompareExchange</button></strong>\xA0— «запиши, только если никто не успел раньше». Если успел, попробуй ещё раз с новым значением.</p><pre class="code"><code><span class="tok-typeName">int</span> <span class="tok-variableName">seen</span> <span class="tok-operator">=</span> <span class="tok-variableName">Volatile</span>.<span class="tok-variableName">Read</span>(<span class="tok-keyword">ref</span> <span class="tok-variableName">free</span>);
<span class="tok-keyword">while</span> (<span class="tok-variableName">seen</span> <span class="tok-operator">&gt;</span> <span class="tok-number">0</span>)
{
    <span class="tok-typeName">int</span> <span class="tok-variableName">now</span> <span class="tok-operator">=</span> <span class="tok-variableName">Interlocked</span>.<span class="tok-variableName">CompareExchange</span>(<span class="tok-keyword">ref</span> <span class="tok-variableName">free</span>, <span class="tok-variableName">seen</span> <span class="tok-operator">-</span> <span class="tok-number">1</span>, <span class="tok-variableName">seen</span>);
    <span class="tok-keyword">if</span> (<span class="tok-variableName">now</span> <span class="tok-operator">==</span> <span class="tok-variableName">seen</span>) <span class="tok-keyword">return</span> <span class="tok-atom">true</span>;   <span class="tok-comment">// записали мы</span>
    <span class="tok-variableName">seen</span> <span class="tok-operator">=</span> <span class="tok-variableName">now</span>;                     <span class="tok-comment">// кто-то успел, берём свежее</span>
}
<span class="tok-keyword">return</span> <span class="tok-atom">false</span>;</code></pre>`},{id:`sim1`,kind:`sim`,name:`interleave`,params:{program:`seat-lock`},goal:``},{kind:`text`,html:`<p>Попробуй продать лишний билет теперь. Пока один поток внутри, у второго кнопка заблокирована.</p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Почини кассу. <code>TryBuy</code> вызывают из многих потоков сразу. Продать можно не больше мест, чем есть, и после распродажи <code>Sold + Free</code> равно числу мест.</p>`,start:`public class BoxOffice(int seats)
{
    private int free = seats;
    private int sold;

    public int Free => free;
    public int Sold => sold;

    public bool TryBuy()
    {
        if (free <= 0) return false;
        free--;
        sold++;
        return true;
    }
}`,solution:`public class BoxOffice(int seats)
{
    private readonly object gate = new();
    private int free = seats;
    private int sold;

    public int Free { get { lock (gate) return free; } }
    public int Sold { get { lock (gate) return sold; } }

    public bool TryBuy()
    {
        lock (gate)
        {
            if (free <= 0) return false;
            free--;
            sold++;
            return true;
        }
    }
}`,tests:`var one = new BoxOffice(1);
T.Check("Последнее место продаётся", one.TryBuy());
T.Check("Второй раз его не продать", !one.TryBuy());

int over = 0, wrong = 0, answers = 0;
for (int round = 0; round < 300; round++)
{
    var office = new BoxOffice(100);
    int yes = 0;
    using var start = new Barrier(4);
    var threads = Enumerable.Range(0, 4).Select(_ => new Thread(() =>
    {
        start.SignalAndWait();
        for (int i = 0; i < 100; i++) if (office.TryBuy()) Interlocked.Increment(ref yes);
    })).ToArray();
    foreach (var t in threads) t.Start();
    foreach (var t in threads) t.Join();
    if (yes > 100) over++;
    if (office.Sold != 100 || office.Free != 0) wrong++;
    if (yes != 100) answers++;
}
T.Check("300 распродаж в 4 потока без лишних билетов", over == 0, $"лишнее продано в {over} распродажах");
T.Check("Sold и Free сходятся с числом мест", wrong == 0, $"не сошлось в {wrong} распродажах");
T.Check("Ровно 100 покупателей услышали «да»", answers == 0, $"не так в {answers} распродажах");`,hints:[`<p>Неделимыми должны быть все три действия сразу: проверка <code>free</code>, списание и прибавка к <code>sold</code>.</p>`,`<p>Заведи <code>private readonly object gate = new();</code> и оберни тело метода в <code>lock (gate)</code>. Проверить <code>free</code>, а потом отдельно вызвать <code>Interlocked</code> не поможет: между ними останется щель.</p>`]},{id:`note1`,kind:`note`,title:`Почему здесь object, а не Lock`,text:`<p>В .NET 9 появился тип <code>System.Threading.Lock</code>, и в новом коде на сервере бери его: <code>private readonly Lock gate = new();</code>. На этой странице он подменён таким же по смыслу поверх <code>Monitor</code>: в браузерной сборке .NET 10 настоящий <code>Lock</code> зависает, когда за него спорят потоки.</p>`}]},{id:`see`,title:`Поток, который не видит`,blocks:[{kind:`text`,html:`<p>Гонка бывает и без потерянных записей. Главный поток просит кассу остановиться:</p><pre class="code"><code><span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">Desk</span>
{
    <span class="tok-keyword">public</span> <span class="tok-typeName">bool</span> <span class="tok-variableName">stop</span>;
    <span class="tok-keyword">public</span> <span class="tok-keyword">void</span> <span class="tok-variableName">Work</span>()
    {
        <span class="tok-typeName">int</span> <span class="tok-variableName">served</span> <span class="tok-operator">=</span> <span class="tok-number">0</span>;
        <span class="tok-keyword">while</span> (<span class="tok-operator">!</span><span class="tok-variableName">stop</span>) <span class="tok-variableName">served</span><span class="tok-operator">++</span>;
    }
}</code></pre>`},{id:`predict1`,kind:`predict`,q:{key:`1xhttc0`,text:`Сборка Release, обычный сервер. Через секунду другой поток пишет <code>stop = true</code>. Что будет с <code>Work</code>?`,options:[{ok:!1,text:`Закончится сразу, как только увидит новое значение`,why:`Так кажется по тексту программы. Но выполняется не текст, а то, что из него собрал JIT.`},{ok:!0,text:`Может не закончиться никогда`},{ok:!1,text:`Упадёт с исключением`,why:`Гонка исключений не бросает.`}],why:`Я запускал этот код на MacBook с M2 и .NET 10: поток так и не остановился. С <code>volatile bool stop</code> закончился сразу.`}},{kind:`text`,html:`<p><button type="button" class="term" data-term="jit">JIT</button> видит цикл, в котором <code>stop</code> никто не меняет, и читает его один раз: дальше поток крутится по значению в регистре. По <button type="button" class="term" data-term="memory-model">модели памяти</button> он в своём праве, ведь ты не сказал, что переменную меняют снаружи.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`// В браузере .NET собирает код проще и лишнего не выкидывает, поэтому тут цикл закончится.
// Чтобы увидеть зависание, сохрани этот файл как see.cs и запусти у себя: dotnet run -c Release see.cs
var desk = new Desk();
var thread = new Thread(desk.Work) { IsBackground = true };
thread.Start();
Thread.Sleep(300);
desk.stop = true;
Console.WriteLine(thread.Join(2000) ? "Остановился" : "Завис: поток не видит stop");

class Desk
{
    public bool stop;
    public void Work() { int served = 0; while (!stop) served++; }
}`},{kind:`text`,html:`<p>Чем чинить:</p><ul><li><code>CancellationToken</code>\xA0— обычный выбор в приложении: внутри уже всё правильно, и его понимают библиотеки;</li><li><code>volatile bool</code> или <code>Volatile.Read</code>\xA0— если нужен именно флаг;</li><li><code>lock</code> вокруг чтения и записи\xA0— если рядом есть другие данные.</li></ul>`},{id:`q1`,kind:`q`,q:{key:`ignyz9`,text:`Поле объявили как <code>volatile int sold</code>. Пропадут ли теперь прибавки в <code>sold++</code> из четырёх потоков?`,options:[{ok:!0,text:`Да, пропадут`},{ok:!1,text:`Нет, volatile делает операцию неделимой`,why:`<code>volatile</code> заставляет каждый раз обращаться к памяти и ограничивает перестановки, но три действия остаются тремя.`}],why:`<code>volatile</code> не даёт компилятору спрятать переменную в регистр и запрещает часть перестановок. Прочитать, прибавить и записать всё равно остаются тремя шагами, между которыми успевает другой поток.`}}]},{id:`order`,title:`Процессор переставляет команды`,blocks:[{kind:`text`,html:`<p>Последний слой. Два потока, четыре строки, все переменные сначала нули:</p><div class="table"><table><thead><tr><th scope="col">Поток А</th><th scope="col">Поток Б</th></tr></thead><tbody><tr><td><code>x = 1</code></td><td><code>y = 1</code></td></tr><tr><td><code>r1 = y</code></td><td><code>r2 = x</code></td></tr></tbody></table></div><p>Кто-то из двоих начал первым, значит, хотя бы один должен увидеть единицу. Так?</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`int x = 0, y = 0, r1 = 0, r2 = 0, both = 0;
const int runs = 100_000;
using var meet = new Barrier(2);

void A()
{
    for (int i = 0; i < runs; i++)
    {
        meet.SignalAndWait();
        x = 1; r1 = y;
        meet.SignalAndWait();
        if (r1 == 0 && r2 == 0) both++;   // оба не увидели чужую запись
        x = 0; y = 0;
        meet.SignalAndWait();
    }
}
void B()
{
    for (int i = 0; i < runs; i++)
    {
        meet.SignalAndWait();
        y = 1; r2 = x;
        meet.SignalAndWait();
        meet.SignalAndWait();
    }
}
var a = new Thread(A); var b = new Thread(B);
a.Start(); b.Start(); a.Join(); b.Join();
Console.WriteLine($"Оба прочитали 0: {both:N0} раз из {runs:N0}");`},{kind:`text`,html:`<p>Оба увидели ноль, и не раз. Запись сначала попадает в <button type="button" class="term" data-term="store-buffer">буфер записи</button> своего ядра, а чтение её не ждёт. Чужое ядро в этот миг ещё видит старое.</p>`},{id:`sim1`,kind:`sim`,name:`interleave`,params:{programs:[`store`,`store-fence`],goal:`r1 = 0, r2 = 0`},goal:`<p>Добейся, чтобы оба потока прочитали <strong>0</strong>. Запись попадает в буфер, и ты сам решаешь, когда он дойдёт до памяти. Потом переключись на вариант с барьером и попробуй ещё раз.</p>`},{kind:`text`,html:`<p><button type="button" class="term" data-term="barrier">Барьер</button> заставляет дождаться, пока буфер опустеет. Руками его почти никогда не пишут: <code>lock</code> и <code>Interlocked</code> ставят нужные барьеры сами. Отсюда правило, которого почти всегда хватает: <strong>общие изменяемые данные трогай только под одним и тем же <code>lock</code></strong>, и о буферах думать не придётся.</p>`},{id:`q1`,kind:`q`,q:{key:`19mw6ge`,text:`Где <code>lock</code> защитит общий словарь?`,options:[{ok:!1,text:`<code>lock</code> стоит на записи, а чтение идёт без него: оно же ничего не меняет`,why:`Читатель попадёт в середину перестройки словаря: не найдёт ключ, который там есть, или получит исключение. В старом .NET Framework мог и зациклиться.`},{ok:!1,text:`На запись свой <code>lock</code>, на чтение свой, на разных объектах`,why:`Разные замки друг о друге не знают: войти смогут оба сразу.`},{ok:!0,text:`Один и тот же объект <code>gate</code> на каждом чтении и каждой записи`}],why:`Замок защищает не данные, а договорённость. Работает она, только если её соблюдают все и на одном объекте.`}}]},{id:`scale`,title:`Когда замок не поможет`,blocks:[{kind:`text`,html:`<p>Кассу починили. Продажа растёт, запускаем три копии сервиса. У каждой своя память, свой <code>gate</code> и свой <code>free = 100</code>.</p>`},{id:`q1`,kind:`q`,q:{key:`hqzqxj`,text:`Билетов 100, копий сервиса три, в каждой касса с <code>lock</code>. Сколько билетов продадим в худшем случае?`,answer:`300`,why:`Замок живёт внутри одного процесса. Три процесса честно продадут по сто. Правду о местах должно хранить общее место: база с условием в самом UPDATE, уникальный индекс на место или блокировка строки. Об этом глава «Блокировки, SKIP LOCKED, deadlock».`}},{kind:`text`,html:`<p>Ту же пару «проверка и действие» база умеет делать одной командой:</p><pre class="code"><code><span class="tok-keyword">update</span> concerts <span class="tok-keyword">set</span> <span class="tok-keyword">free</span> <span class="tok-operator">=</span> <span class="tok-keyword">free</span> <span class="tok-operator">-</span> <span class="tok-number">1</span>
<span class="tok-keyword">where</span> <span class="tok-keyword">id</span> <span class="tok-operator">=</span> <span class="tok-number">7</span> <span class="tok-keyword">and</span> <span class="tok-keyword">free</span> <span class="tok-operator">&gt;</span> <span class="tok-number">0</span><span class="tok-punctuation">;</span>
<span class="tok-comment">-- изменена 1 строка: место твоё, 0 строк: мест нет</span></code></pre><p><strong>Что выбирать:</strong></p><div class="table"><table><thead><tr><th scope="col">Ситуация</th><th scope="col">Бери</th></tr></thead><tbody><tr><td>Один счётчик в памяти</td><td><code>Interlocked</code></td></tr><tr><td>Несколько полей или проверка с действием</td><td><code>lock</code></td></tr><tr><td>Кэш по ключу</td><td><code>ConcurrentDictionary.GetOrAdd</code></td></tr><tr><td>Внутри есть <code>await</code></td><td><code>SemaphoreSlim</code>: <code>lock</code> с <code>await</code> не собирается</td></tr><tr><td>Несколько копий сервиса</td><td>база или другой общий арбитр</td></tr><tr><td>Можно не делить данные</td><td>не дели: свой счётчик на поток, сумма в конце</td></tr></tbody></table></div>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Последняя строка таблицы часто лучшая. Посчитай выручку в четырёх потоках без замков и <code>Interlocked</code>: каждый поток пишет свою сумму в свою ячейку, а складывает ячейки один поток, после <code>Join</code>. Метод должен возвращать точный итог.</p>`,start:`public static class Revenue
{
    public static long Sum(int[] prices, int workers)
    {
        long total = 0;
        var threads = Enumerable.Range(0, workers).Select(w => new Thread(() =>
        {
            for (int i = w; i < prices.Length; i += workers) total += prices[i];
        })).ToArray();
        foreach (var t in threads) t.Start();
        foreach (var t in threads) t.Join();
        return total;
    }
}`,solution:`public static class Revenue
{
    public static long Sum(int[] prices, int workers)
    {
        var parts = new long[workers];
        var threads = Enumerable.Range(0, workers).Select(w => new Thread(() =>
        {
            long mine = 0;                                   // видит только этот поток
            for (int i = w; i < prices.Length; i += workers) mine += prices[i];
            parts[w] = mine;                                 // одна запись в свою ячейку
        })).ToArray();
        foreach (var t in threads) t.Start();
        foreach (var t in threads) t.Join();                 // Join: все записи уже видны
        return parts.Sum();
    }
}`,tests:`var prices = Enumerable.Range(1, 1_000_000).Select(i => i % 97 + 1).ToArray();
long expected = prices.Sum(p => (long)p);
int bad = 0;
for (int i = 0; i < 15; i++) if (Revenue.Sum(prices, 4) != expected) bad++;
T.Check("15 подсчётов в 4 потока точны", bad == 0, $"неверных {bad}");
T.Equal("Один поток", expected, Revenue.Sum(prices, 1));
T.Equal("Потоков больше, чем цен", 6L, Revenue.Sum([1, 2, 3], 8));
T.Equal("Пустой список", 0L, Revenue.Sum([], 4));`,rules:[{want:!0,re:`\\b(Thread|Task|Parallel)\\b`,name:`Считают несколько потоков`},{want:!1,re:`\\b(lock|Lock|Interlocked|Monitor|Mutex|SemaphoreSlim)\\b`,name:`Ни замков, ни Interlocked`},{want:!1,re:`\\btotal\\s*(\\+=|=\\s*total\\b)[\\s\\S]*\\.Join\\(`,name:`Потоки не прибавляют к общей total`}],hints:[`<p>Заведи внутри потока локальную переменную <code>long mine</code> и прибавляй к ней. Другие потоки её не видят.</p>`,`<p>Куда сложить итог потока? В массив <code>long[workers]</code>, каждый пишет только в свою ячейку <code>parts[w]</code>. После <code>Join</code> сложи ячейки.</p>`]},{kind:`text`,html:`<p>Прибавить <code>mine</code> к общей <code>total</code> в конце каждого потока тоже нельзя: это та же гонка, только окно меньше. Тест её почти всегда пропустит, поэтому здесь её ищет правило по коду. В жизни такую находят на ревью или в день продаж.</p>`}]},{id:`say`,title:`Объясни и закрепи`,blocks:[{id:`explain1`,kind:`explain`,text:`Коллега говорит: «<code>sold++</code> это одна строка, что там может сломаться?» Объясни ему и предложи исправление.`,points:[`<code>sold++</code> это три действия: прочитать, прибавить, записать`,`другой поток успевает между чтением и записью, и одна прибавка пропадает`,`ошибки в логах не будет, потери зависят от нагрузки`,`исправление: <code>Interlocked.Increment</code> для счётчика, <code>lock</code> если рядом проверка или другие поля`,`при нескольких копиях сервиса нужен общий арбитр, например база`],sample:`Процессор сначала читает <code>sold</code> к себе, потом прибавляет, потом пишет обратно. Если второй поток прочитал то же число до моей записи, мы оба запишем одно и то же, и одна продажа пропадёт. Тесты это обычно не ловят, нужна нагрузка. Для одного счётчика хватит <code>Interlocked.Increment</code>. Если надо ещё и проверить остаток, берём <code>lock</code> на всю пару. А когда копий сервиса несколько, решать должна база.`},{id:`order1`,kind:`order`,text:`Расставь шаги, при которых два потока продают последнее место дважды.`,items:[`Поток А проверяет: <code>free</code> равно 1, можно продавать`,`Поток Б проверяет: <code>free</code> всё ещё 1, можно продавать`,`Поток А списывает место, <code>free</code> становится 0, и отвечает «билет ваш»`,`Поток Б списывает место, <code>free</code> становится -1, и отвечает «билет ваш»`],why:`Всё решилось на втором шаге: Б проверил до того, как А списал. Дальше оба действуют честно по устаревшему знанию.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`100ndlj`,text:`Какие из этих действий над общим полем <code>int count</code> неделимы?`,options:[{ok:!0,text:`<code>count = 5</code>`},{ok:!0,text:`<code>int x = count</code>`},{ok:!0,text:`<code>Interlocked.Add(ref count, 2)</code>`},{ok:!1,text:`<code>count += 2</code>`},{ok:!1,text:`<code>count++</code>`}],why:`Простое чтение и простая запись <code>int</code> неделимы. Всё, что читает, меняет и пишет обратно, распадается на три шага, если это не <code>Interlocked</code>.`},{key:`y8drvf`,text:`В потокобезопасном <code>ConcurrentDictionary</code> считают продажи: <code>d[id] = d[id] + 1</code>. Потерь не будет?`,options:[{ok:!1,text:`Не будет, словарь потокобезопасный`,why:`Безопасны чтение и запись по отдельности. Между ними щель.`},{ok:!0,text:`Будут`}],why:`Это чтение и запись, два отдельных вызова. Нужен <code>d.AddOrUpdate(id, 1, (_, n) =&gt; n + 1)</code>.`},{key:`1tcf9r2`,text:`Что делает <code>Interlocked.CompareExchange(ref free, 4, 5)</code>, если в <code>free</code> сейчас 3?`,options:[{ok:!0,text:`Ничего не пишет и возвращает 3`},{ok:!1,text:`Пишет 4 и возвращает 5`},{ok:!1,text:`Пишет 4 и возвращает 3`},{ok:!1,text:`Бросает исключение`}],why:`Порядок аргументов: куда, что записать, что там ожидаем. Ожидали 5, там 3, значит, запись не происходит. Вернулось то, что лежало на самом деле.`},{key:`1taedyv`,text:`Почему компилятор C# запрещает <code>await</code> внутри <code>lock</code>?`,options:[{ok:!1,text:`Это слишком медленно: остальные потоки простоят всё время, пока идёт запрос к базе`,why:`Дело не в скорости: запрет про корректность.`},{ok:!0,text:`Продолжение может прийти в другой поток, а отпустить замок обязан тот, кто его взял`},{ok:!1,text:`<code>await</code> сам ставит <code>lock</code>`}],why:`У <code>lock</code> владелец это поток. После <code>await</code> код часто продолжает другой. Для ожидания внутри секции берут <code>SemaphoreSlim</code>: у него владельца нет.`},{key:`1js7g59`,text:`Сервис запущен в четырёх копиях, в каждой общий счётчик под <code>lock</code>. Что он защищает?`,options:[{ok:!0,text:`Только потоки своей копии`},{ok:!1,text:`Все четыре копии: замок виден всей операционной системе`},{ok:!1,text:`Ничего`,why:`Внутри своего процесса замок работает как надо.`}],why:`<code>lock</code> это объект в памяти одного процесса. Между процессами нужен общий арбитр: база, Redis с оговорками, очередь.`},{key:`1xnyp7o`,text:`Флаг <code>bool stop</code> без <code>volatile</code> читают в пустом цикле. Почему цикл может не закончиться?`,options:[{ok:!1,text:`Запись <code>bool</code> не атомарна, и читатель видит половину значения`,why:`Атомарна: половину <code>bool</code> увидеть нельзя.`},{ok:!0,text:`JIT может прочитать флаг один раз и держать его в регистре`},{ok:!1,text:`Поток заснул`}],why:`Компилятор имеет право считать, что переменную никто больше не меняет, пока ты не сказал обратного через <code>volatile</code>, <code>lock</code> или <code>CancellationToken</code>.`},{key:`fld44q`,text:`Тест на гонку прошёл 1000 раз подряд. Какой вывод верен?`,options:[{ok:!1,text:`Гонки нет: тысяча прогонов это достаточная выборка для такого кода`,why:`Гонка зависит от расписания потоков. На другом процессоре или под нагрузкой порядок будет другим.`},{ok:!0,text:`Доказано только то, что в этих условиях она не проявилась`},{ok:!1,text:`Гонка есть, но редкая`,why:`Этого тест тоже не доказал.`}],why:`Тест может показать, что гонка есть, но не что её нет. Доказывает отсутствие рассуждение: какие данные общие и каким одним замком закрыты все обращения.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`документация`,lang:`рус`,title:`Рекомендации по управляемой потоковой обработке`,url:`https://learn.microsoft.com/ru-ru/dotnet/standard/threading/managed-threading-best-practices`,why:`Короткий список правил от авторов .NET: на чём брать замок и чего не делать.`},{type:`документация`,lang:`англ`,title:`Модель памяти .NET`,url:`https://github.com/dotnet/runtime/blob/main/docs/design/specs/Memory-model.md`,why:`Первоисточник: какие перестановки разрешены. Открой, когда захочется точности.`},{type:`статья`,lang:`англ`,title:`Memory Reordering Caught in the Act`,url:`https://preshing.com/20120515/memory-reordering-caught-in-the-act/`,why:`Тот самый опыт с двумя нулями, разобранный до команд процессора.`},{type:`статья`,lang:`англ`,title:`The C# Memory Model in Theory and Practice`,url:`https://learn.microsoft.com/en-us/archive/msdn-magazine/2012/december/csharp-the-csharp-memory-model-in-theory-and-practice`,why:"Примеры на C#, где код ломается без `volatile`. Статья старая, но примеры живы."},{type:`книга`,lang:`англ`,title:`Threading in C#, Джозеф Албахари`,url:`https://www.albahari.com/threading/`,why:`Бесплатная книга на сайте автора. Для этой главы хватит частей 2 и 4.`},{type:`видео`,lang:`рус`,title:`Алексей Фёдоров, «Синхронизация без блокировок и СМС»`,url:`https://www.youtube.com/watch?v=qKTREnERaec`,why:`Про CAS и структуры без замков. Примеры на Java, идеи те же.`},{type:`видео`,lang:`англ`,title:`Race Conditions in C#: Interlocked and Atomic Operations`,url:`https://www.youtube.com/watch?v=K_ZfivBW9Cg`,why:`Та же тема на C#, если удобнее смотреть, чем читать.`},{type:`видео`,lang:`англ`,title:`Herb Sutter, atomic Weapons`,url:`https://www.youtube.com/watch?v=A8eCGOqgvH4`,why:`Лекция для глубины: зачем вообще нужны модели памяти. Про C++, но объясняет железо.`}]}]}],a={id:e,title:t,about:n,min:50,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};