var e=`threads`,t=`Поток, пул и цена переключения`,n=`Сколько потоков нужно сервису, сколько стоит лишний и почему в .NET их почти никогда не создают руками.`,r=45,i=[{id:`thousand`,title:`Тысяча потоков`,blocks:[{kind:`text`,html:`<p>Надо пересчитать цены на 200\xA0000 билетов. Работа чистая: только процессор, без базы и сети. Идея простая: чем больше потоков, тем быстрее.</p>`},{id:`predict1`,kind:`predict`,q:{key:`8jm6g9`,text:`На машине 10 ядер. Одна и та же работа на одном потоке занимает 753 мс, на восьми 109 мс. Сколько займёт на тысяче потоков?`,options:[{ok:!1,text:`Около 1 мс: работа поделится на тысячу`,why:`Делить можно, но считать одновременно могут только 10 ядер.`},{ok:!0,text:`Примерно столько же, сколько на восьми`},{ok:!1,text:`В десятки раз дольше: потоки замучают систему`,why:`Так часто пишут, но для долгой чистой работы это неправда. Замер ниже.`}],why:`Я замерил на своём MacBook: 1 поток 753 мс, 2 потока 386, 4 потока 195, 8 потоков 109, 16 потоков 111, 1\xA0000 потоков 108, 4\xA0000 потоков 239. После числа ядер ускорение кончается. Хуже становится, только когда потоков тысячи.`}},{kind:`text`,html:`<p>Повтори у себя, прямо здесь.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`static long Work(int n) { long x = 1; for (int i = 0; i < n; i++) x = x * 31 + i; return x; }

Console.WriteLine($"Ядер: {Environment.ProcessorCount}");
foreach (int count in new[] { 1, 2, 4, 8, 16 })
{
    var clock = Stopwatch.StartNew();
    var threads = Enumerable.Range(0, count)
        .Select(_ => new Thread(() => GC.KeepAlive(Work(80_000_000 / count))))
        .ToArray();
    foreach (var t in threads) t.Start();
    foreach (var t in threads) t.Join();
    Console.WriteLine($"{count,2} потоков: {clock.ElapsedMilliseconds} мс");
}`},{kind:`text`,html:`<p>Ядро выполняет один поток в каждый момент. Остальные готовые потоки стоят в очереди, и планировщик операционной системы меняет их местами.</p>`}]},{id:`cost`,title:`Три цены потока`,blocks:[{kind:`text`,html:`<p><strong>Создание.</strong> Поток надо попросить у операционной системы. Я создал и дождался тысячу пустых потоков за 40–57 мс, то есть около 50 мкс на каждый. Тысяча таких же задач в <button type="button" class="term" data-term="thread-pool">пуле</button> заняла меньше 2 мс, а на втором заходе четверть миллисекунды.</p><p><strong>Память.</strong> Под стек каждого потока резервируется место: в Windows обычно 1–1,5 МБ, в Linux обычно 8 МБ. Это адреса, а не занятая память, но тысячи стеков всё равно заметны.</p><p><strong><span class="glue"><span class="glue"><button type="button" class="term" data-term="context-switch">Переключение</button>.</span></span></strong> Чтобы разбудить другой поток через операционную систему, у меня уходило около 3,3 мкс. За это время процессор выполняет тысячи команд. Вдобавок новый поток приходит к чужому кэшу и первое время читает из медленной памяти.</p>`},{id:`q1`,kind:`q`,q:{key:`1b6s37l`,text:`Сервис переключает потоки 100\xA0000 раз в секунду, каждое переключение стоит 3,3 мкс. Сколько процентов одного ядра уходит впустую?`,answer:`33 ±2`,why:`100\xA0000 × 3,3 мкс = 330\xA0000 мкс = 0,33 секунды из каждой секунды. Треть ядра занята тем, что меняет одних работников на других.`}}]},{id:`wait`,title:`Потоки, которые ждут`,blocks:[{kind:`text`,html:`<p>Настоящий запрос почти не считает. Он 2 мс работает и 38 мс ждёт базу. Пока один поток ждёт, ядро может вести другого. Тогда потоков надо больше, чем ядер, и это число можно посчитать.</p>`},{id:`sim1`,kind:`sim`,name:`cores`,params:{},goal:`<p>Найди наименьшее число потоков, которое полностью займёт 8 ядер, для <strong>всех трёх</strong> видов работы.</p>`},{kind:`text`,html:`<p>Формула, которую ты нащупал:</p><p><strong>потоков = ядер × (1 + ожидание / счёт)</strong></p>`},{id:`q1`,kind:`q`,q:{key:`l53djo`,text:`16 ядер. Запрос считает 5 мс и ждёт внешний сервис 95 мс. Сколько потоков займут все ядра?`,answer:`320 ±2%`,why:`16 × (1 + 95 / 5) = 16 × 20 = 320. И все 320 потоков нужны только затем, чтобы стоять и ждать.`}},{kind:`text`,html:`<p>Для чужого сервиса с ответом в 200 мс потоков нужно 1\xA0600. Это и есть тупик подхода «один запрос, один поток». Выход: <strong>не держать поток, пока ждёшь</strong>. За него отвечает <code>await</code>, ему посвящена отдельная глава.</p>`}]},{id:`pool`,title:`Пул потоков`,blocks:[{kind:`text`,html:`<p>Раз создавать дорого, потоки берут из <span class="glue"><button type="button" class="term" data-term="thread-pool">пула</button>.</span> Ты отдаёшь работу, а свободный поток её забирает.</p><ul><li>Пока потоков меньше, чем ядер, пул создаёт новый сразу, как только появилась работа. Эта граница: <code>ThreadPool.GetMinThreads</code>.</li><li>Дальше пул добавляет новые, но нарочно медленно, чтобы не наплодить лишних.</li><li>У каждого потока своя маленькая очередь, а кроме них есть одна общая. Освободившийся поток сначала смотрит в свою, потом в общую, потом <strong>ворует</strong> у соседей.</li></ul>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var ids = new ConcurrentDictionary<int, int>();
await Task.WhenAll(Enumerable.Range(0, 1000).Select(_ => Task.Run(() =>
    ids.AddOrUpdate(Environment.CurrentManagedThreadId, 1, (_, n) => n + 1))));

Console.WriteLine($"Задач 1000, потоков понадобилось {ids.Count}");`},{id:`bug1`,kind:`bug`,text:`Программа должна напечатать номера от 0 до 4 в любом порядке, а печатает, например, <code>5 5 5 5 5</code>. В какой строке ошибка?`,lang:`cs`,code:[`<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">threads</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span> <span class="tok-variableName">List</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Thread</span><span class="tok-operator">&gt;</span>();`,`<span class="tok-keyword">for</span> (<span class="tok-typeName">int</span> <span class="tok-variableName">i</span> <span class="tok-operator">=</span> <span class="tok-number">0</span>; <span class="tok-variableName">i</span> <span class="tok-operator">&lt;</span> <span class="tok-number">5</span>; <span class="tok-variableName">i</span><span class="tok-operator">++</span>)`,`{`,`    <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">t</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span> <span class="tok-variableName">Thread</span>(() <span class="tok-operator">=&gt;</span> <span class="tok-variableName">Console</span>.<span class="tok-variableName">Write</span>(<span class="tok-variableName">i</span> <span class="tok-operator">+</span> <span class="tok-string">&quot; &quot;</span>));`,`    <span class="tok-variableName">threads</span>.<span class="tok-variableName">Add</span>(<span class="tok-variableName">t</span>);`,`}`,`<span class="tok-keyword">foreach</span> (<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">t</span> <span class="tok-keyword">in</span> <span class="tok-variableName">threads</span>) <span class="tok-variableName">t</span>.<span class="tok-variableName">Start</span>();`],rows:[4],why:`У цикла <code>for</code> переменная <code>i</code> одна на все повторы. К запуску потоков она уже равна 5. Скопируй её внутрь цикла: <code>int number = i;</code>. У <code>foreach</code> переменная каждый раз новая, там так делать не надо.`,hint:`Лямбда запоминает переменную, а не её значение. Какую переменную видят все пять потоков?`}]},{id:`own`,title:`Собери пул сам`,blocks:[{kind:`text`,html:`<p>Пул это очередь и несколько потоков, которые крутятся вокруг неё. Пока не напишешь сам, он кажется волшебством.</p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Допиши <code>MiniPool</code>. Конструктор запускает <code>size</code> потоков, <code>Run</code> кладёт работу в очередь, <code>Dispose</code> ждёт, пока выполнится <strong>всё</strong>, что уже положили, и завершает потоки.</p>`,start:`public class MiniPool : IDisposable
{
    private readonly BlockingCollection<Action> queue = new();
    private readonly Thread[] threads;

    public MiniPool(int size)
    {
        threads = Enumerable.Range(0, size)
            .Select(_ => new Thread(Loop) { IsBackground = true })
            .ToArray();
        foreach (var t in threads) t.Start();
    }

    private void Loop()
    {
        // бери работу из очереди, пока она не закончится
    }

    public void Run(Action work) => work();

    public void Dispose()
    {
        // больше работы не будет: дождись потоков
    }
}`,solution:`public class MiniPool : IDisposable
{
    private readonly BlockingCollection<Action> queue = new();
    private readonly Thread[] threads;

    public MiniPool(int size)
    {
        threads = Enumerable.Range(0, size)
            .Select(_ => new Thread(Loop) { IsBackground = true })
            .ToArray();
        foreach (var t in threads) t.Start();
    }

    private void Loop()
    {
        // засыпает на пустой очереди, выходит после CompleteAdding
        foreach (var work in queue.GetConsumingEnumerable()) work();
    }

    public void Run(Action work) => queue.Add(work);

    public void Dispose()
    {
        queue.CompleteAdding();
        foreach (var t in threads) t.Join();
        queue.Dispose();
    }
}`,tests:`var ids = new ConcurrentDictionary<int, bool>();
int done = 0, together = 0, peak = 0;
var pool = new MiniPool(3);
for (int i = 0; i < 60; i++) pool.Run(() =>
{
    int now = Interlocked.Increment(ref together);
    int seen; while ((seen = Volatile.Read(ref peak)) < now) Interlocked.CompareExchange(ref peak, now, seen);
    ids[Environment.CurrentManagedThreadId] = true;
    Thread.Sleep(2);
    Interlocked.Decrement(ref together);
    Interlocked.Increment(ref done);
});
int mine = Environment.CurrentManagedThreadId;
pool.Dispose();
T.Equal("Dispose дождался всей работы", 60, done);
T.Check("Работали потоки пула, а не вызывающий", !ids.ContainsKey(mine), "Run выполнил работу в вызывающем потоке");
T.Check("Потоков не больше трёх", ids.Count <= 3, $"потоков {ids.Count}");
T.Check("Работа шла параллельно", peak > 1, $"одновременно работало {peak}");`,hints:[`<p>У <code>BlockingCollection</code> есть <code>GetConsumingEnumerable()</code>: <code>foreach</code> по нему ждёт новую работу и заканчивается, когда очередь закрыли.</p>`,`<p>Закрывает очередь <code>queue.CompleteAdding()</code>. После него потоки доделают остаток и выйдут из цикла, останется вызвать <code>Join</code> у каждого.</p>`]},{kind:`text`,html:`<p>Настоящий пул отличается тремя вещами: сам подбирает число потоков, ворует работу между очередями и умеет принимать продолжения после <code>await</code>.</p>`}]},{id:`choose`,title:`Что выбирать`,blocks:[{kind:`text`,html:`<div class="table"><table><thead><tr><th scope="col">Работа</th><th scope="col">Бери</th><th scope="col">Почему</th></tr></thead><tbody><tr><td>Запрос в базу, HTTP, файл</td><td><code>await</code></td><td>поток на время ожидания свободен</td></tr><tr><td>Тяжёлый счёт в сервисе</td><td><code>Parallel</code> или <code>Task.Run</code> с ограничением</td><td>занять ядра, но не все</td></tr><tr><td>Счёт в окне приложения</td><td><code>Task.Run</code></td><td>чтобы окно не застыло</td></tr><tr><td>Вечный цикл без <code>await</code> внутри</td><td><code>new Thread</code> или <code>TaskCreationOptions.LongRunning</code></td><td>не отнимать поток у пула</td></tr><tr><td>Простая последовательная работа</td><td>ничего</td><td>один поток быстрее всех договорённостей</td></tr></tbody></table></div>`},{id:`q1`,kind:`q`,q:{key:`1l9y68k`,text:`Обработчик HTTP-запроса целиком обёрнут в <code>await Task.Run(() =&gt; Handle())</code>. Что это дало серверу?`,options:[{ok:!1,text:`Запросов в секунду станет больше`,why:`Работа та же самая, и поток занят той же самой.`},{ok:!0,text:`Ничего: один поток пула освободился, другой занялся`},{ok:!1,text:`Запрос теперь асинхронный и не блокирует потоки`,why:`Синхронный код внутри <code>Task.Run</code> по-прежнему занимает поток целиком, просто другой.`}],why:`Обработчик ASP.NET Core и так идёт в потоке пула. <code>Task.Run</code> добавил переключение и ничего не ускорил. Это полезно в окне приложения, где есть один особенный поток, но не на сервере.`}},{id:`explain1`,kind:`explain`,text:`На собеседовании спрашивают: «Почему бы не создать по потоку на каждого из десяти тысяч покупателей?» Ответь.`,points:[`одновременно считают только столько потоков, сколько ядер`,`поток стоит памяти под стек и времени на создание`,`переключения через операционную систему стоят микросекунды и портят кэш`,`почти всё время запрос ждёт, и поток на это время можно отпустить через <code>await</code>`],sample:`Ядер, скажем, шестнадцать, и больше шестнадцати потоков одновременно не посчитают. Остальные будут ждать: кто ядро, кто базу. Каждый при этом держит стек, а переключения между ними едят процессор. Запрос почти всё время ждёт ввода-вывода, поэтому выгоднее отпустить поток на время ожидания. Тогда десяти тысячам покупателей хватит нескольких десятков потоков.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`18ypbd6`,text:`Чистый счёт на 8 ядрах. Сколько потоков дадут почти всё возможное ускорение?`,options:[{ok:!0,text:`8`},{ok:!1,text:`80`},{ok:!1,text:`800`}],why:`Ждать нечего, поэтому по формуле 8 × (1 + 0) = 8.`},{key:`idsi0j`,text:`Что делает пул, когда работы больше, чем свободных потоков?`,options:[{ok:!0,text:`Держит её в очереди и понемногу добавляет потоки`},{ok:!1,text:`Сразу создаёт поток на каждую работу`},{ok:!1,text:`Бросает исключение`}],why:`Рост нарочно медленный. Если все потоки заняты ожиданием, это превращается в беду, о ней глава «Голодание пула».`},{key:`15qa4z5`,text:`Когда <code>new Thread</code> оправдан?`,options:[{ok:!0,text:`Для цикла, который живёт столько же, сколько программа`},{ok:!1,text:`Для каждого запроса в базу`},{ok:!1,text:`Для короткой задачи на 10 мкс`,why:`Создание потока обойдётся дороже самой задачи.`}],why:`Долгий цикл в потоке пула навсегда отнимает его у остальных.`},{key:`1fovv5b`,text:`Что из этого входит в цену переключения потоков?`,options:[{ok:!0,text:`Время операционной системы на смену потока`},{ok:!0,text:`Холодный кэш процессора после смены`},{ok:!1,text:`Копирование всей памяти процесса`,why:`Память у потоков общая, её не копируют.`}],why:`Прямые микросекунды видны сразу, холодный кэш заметен только по замедлению работы.`},{key:`1o2d87x`,text:`Запрос считает 4 мс и ждёт 36 мс. Ядер 4. Сколько потоков займут их полностью?`,answer:`40`,why:`4 × (1 + 36 / 4) = 4 × 10 = 40.`},{key:`lpl5nr`,text:`Поток пула попросили сделать <code>Thread.Sleep(10_000)</code>. Чем это плохо?`,options:[{ok:!0,text:`Десять секунд поток занят и никому не поможет`},{ok:!1,text:`Остальные потоки тоже уснут, пока не проснётся этот`},{ok:!1,text:`Остальные потоки тоже уснут`}],why:`Спящий поток не тратит процессор, но место в пуле занимает. Нужна пауза: <code>await Task.Delay</code>.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`документация`,lang:`рус`,title:`Microsoft: Управляемый пул потоков`,url:`https://learn.microsoft.com/ru-ru/dotnet/standard/threading/the-managed-thread-pool`,why:`Официально о том, как пул растёт и когда свой поток всё-таки нужен.`},{type:`статья`,lang:`рус`,title:`«О Thread и ThreadPool в .NET подробно»`,url:`https://habr.com/ru/articles/654101/`,why:`Очереди, воровство работы и подбор числа потоков изнутри.`},{type:`книга`,lang:`англ`,title:`Joseph Albahari, Threading in C#`,url:`https://www.albahari.com/threading/`,why:`Бесплатная книга целиком о потоках в C#. Первая часть как раз про эту главу.`},{type:`видео`,lang:`рус`,title:`Станислав Сидристый, «Тонкие настройки стандартного ThreadPool»`,url:`https://www.youtube.com/watch?v=zeWhoFWGWKo`,why:`Доклад DotNext о том, как пул решает добавить поток. Сложный, но лучший по теме.`},{type:`видео`,lang:`англ`,title:`Deep .NET: Let's Talk Parallel Programming`,url:`https://www.youtube.com/watch?v=18w4QOWGJso`,why:`Стивен Тауб, один из авторов этой части .NET, пишет параллельный код вживую.`}]}]}],a={id:e,title:t,about:n,min:45,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};