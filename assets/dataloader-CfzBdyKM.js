var e=`dataloader`,t=`N+1 и DataLoader`,n=`Каждый резолвер честно спрашивает своё. Вместе они кладут базу. Лечится это не хитрым SQL, а терпением в один ход.`,r=50,i=[{id:`case`,title:`Сто концертов, сто одно обращение`,blocks:[{kind:`text`,html:`<p>Афишу открыли на первой странице, и база стала тёплой. Запрос на вид невинный. Запусти его, потом включи <button type="button" class="term" data-term="dataloader">DataLoader</button> и запусти ещё раз.</p>`},{id:`run1`,kind:`run`,lang:`gql`,code:`{
  concerts(first: 100) {
    title
    hall { name }
  }
}`,toggles:[`loader`]},{kind:`text`,html:`<p>Залов всего три, а спросили про них сто раз. Это <strong>N+1</strong>: одно обращение за списком и по одному на каждый его элемент.</p><p>Замер на настоящем Hot Chocolate с Postgres на том же ноутбуке, пул из десяти соединений, двадцать клиентов разом:</p><div class="table"><table><thead><tr><th scope="col"></th><th scope="col">Обращений на страницу</th><th scope="col">Страниц в секунду</th><th scope="col">Обычное ожидание</th></tr></thead><tbody><tr><td>каждый резолвер сам</td><td>101</td><td>112</td><td>162 мс</td></tr><tr><td>DataLoader</td><td>2</td><td>3\xA0352</td><td>5 мс</td></tr></tbody></table></div><p>База рядом, сети почти нет. В облаке, где до базы миллисекунда, разрыв больше.</p>`},{id:`q1`,kind:`q`,q:{key:`1m9h1d2`,text:`Почему <code>Include</code> из EF Core здесь не спасает?`,options:[{ok:!0,text:`Резолвер списка не знает, спросит ли клиент про зал`},{ok:!1,text:`<code>Include</code> не работает с GraphQL`},{ok:!1,text:`<code>Include</code> умеет только один уровень, а клиент может спросить глубже`}],why:`Можно подгружать залы всегда, но тогда за них платят и те, кому нужны одни названия. А отзывы, авторы, заказы? Всё дерево заранее не подгрузишь.`}}]},{id:`turn`,title:`Подожди один ход`,blocks:[{kind:`text`,html:`<p>Резолверы одного уровня вызываются подряд, почти в один миг. Значит, можно не бежать в базу сразу, а записать номер и чуть подождать: вдруг соседям нужно то же.</p>`},{id:`trace1`,kind:`trace`,title:`Один ход DataLoader`,panes:[`Резолвер`,`Очередь ключей`,`База`],code:[`<span class="tok-keyword">public</span> <span class="tok-typeName">Task</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Hall</span><span class="tok-operator">?&gt;</span> <span class="tok-variableName tok-definition">GetHallAsync</span>([<span class="tok-variableName">Parent</span>] <span class="tok-variableName">Concert</span> <span class="tok-variableName">concert</span>, <span class="tok-variableName">HallByIdDataLoader</span> <span class="tok-variableName">halls</span>, <span class="tok-variableName">CancellationToken</span> <span class="tok-variableName">ct</span>) <span class="tok-operator">=&gt;</span>`,`    <span class="tok-variableName">halls</span>.<span class="tok-variableName">LoadAsync</span>(<span class="tok-variableName">concert</span>.<span class="tok-variableName">HallId</span>, <span class="tok-variableName">ct</span>);`],lang:`cs`,frames:[{lines:[2],values:[`концерт 1 просит зал 1`,`1`,`молчит`],say:`<p>Загрузчик не пошёл в базу. Он записал ключ и вернул задачу, которая завершится потом.</p>`},{lines:[2],values:[`концерт 2 просит зал 2`,`1, 2`,`молчит`],say:`<p>Задача уже заказана, второй раз заказывать не надо.</p>`},{lines:[2],values:[`концерт 3 просит зал 1`,`1, 2`,`молчит`],say:`<p>Ключ 1 уже в очереди. Концерт 3 получает ту же самую задачу, что и концерт 1.</p>`,q:{key:`168evg2`,text:`Сколько строк запросит база?`,answer:`2`,why:`Одинаковые ключи схлопнулись.`}},{lines:[],values:[`все ждут`,`пусто`,`<code>where id in (1, 2)</code>`],say:`<p>Резолверы уровня закончились, больше просить некому. Очередь уходит одним запросом.</p>`},{lines:[],values:[`каждый получил своё`,`пусто`,`ответила`],say:`<p>Ответ раздали по ключам. Резолверы и не заметили, что их объединили.</p>`}]},{id:`task1`,kind:`task`,lang:`gql`,text:`<p>Экран концерта: название, пять отзывов и имя автора каждого отзыва, для первых десяти концертов. Плюс название зала. Уложись в 4 обращения к базе. DataLoader здесь уже включён, тебе нужен только запрос.</p>`,start:`{
  concerts(first: 10) {
    title
  }
}`,solution:`{
  concerts(first: 10) {
    title
    hall { name }
    reviews(first: 5) {
      text
      author { name }
    }
  }
}`,check:{try:[{name:`Есть зал, отзыв и автор`,run:``,want:`Полночный джаз.*Филармония.*text.*author.*name`},{name:`Концертов десять`,run:``,want:`(title.*){10}`}],code:[[`yes`,`reviews\\s*\\(\\s*first:\\s*5\\s*\\)`,`Просишь по пять отзывов`]],max:4},with:{loader:!0},hints:[`<p>Глубина этого экрана три уровня: концерты, потом залы и отзывы, потом авторы.</p>`]}]},{id:`cs`,title:`Написать на C#`,blocks:[{kind:`text`,html:`<p>В Hot Chocolate достаточно написать один метод: список ключей на входе, словарь на выходе. Класс загрузчика создаст генератор кода.</p><pre class="code"><code><span class="tok-keyword">internal</span> <span class="tok-keyword">static</span> <span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">HallDataLoaders</span>
{
    [<span class="tok-variableName">DataLoader</span>]
    <span class="tok-keyword">public</span> <span class="tok-keyword">static</span> <span class="tok-keyword">async</span> <span class="tok-typeName">Task</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Dictionary</span><span class="tok-operator">&lt;</span><span class="tok-typeName">int</span>, <span class="tok-variableName">Hall</span><span class="tok-operator">&gt;&gt;</span> <span class="tok-variableName">GetHallByIdAsync</span>(
        <span class="tok-variableName">IReadOnlyList</span><span class="tok-operator">&lt;</span><span class="tok-typeName">int</span><span class="tok-operator">&gt;</span> <span class="tok-variableName">ids</span>, <span class="tok-variableName">TicketsDb</span> <span class="tok-variableName">db</span>, <span class="tok-variableName">CancellationToken</span> <span class="tok-variableName">ct</span>) <span class="tok-operator">=&gt;</span>
        <span class="tok-keyword">await</span> <span class="tok-variableName">db</span>.<span class="tok-variableName">Halls</span>.<span class="tok-variableName">Where</span>(<span class="tok-variableName">h</span> <span class="tok-operator">=&gt;</span> <span class="tok-variableName">ids</span>.<span class="tok-variableName">Contains</span>(<span class="tok-variableName">h</span>.<span class="tok-variableName">Id</span>)).<span class="tok-variableName">ToDictionaryAsync</span>(<span class="tok-variableName">h</span> <span class="tok-operator">=&gt;</span> <span class="tok-variableName">h</span>.<span class="tok-variableName">Id</span>, <span class="tok-variableName">ct</span>);
}</code></pre><p>Теперь собери сам механизм. Он маленький, а понимаешь после него всё остальное.</p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Допиши <code>Loader</code>. Планировщик <code>schedule</code> дан: он запомнит твою функцию и вызовет её, когда резолверы уровня закончатся.</p><ul><li>Первый ключ в очереди заказывает отправку. Следующие только встают в очередь.</li><li>Один и тот же ключ второй раз не спрашиваем: верни ту же задачу.</li><li>Ключа нет в ответе базы: <code>null</code>.</li><li>База упала: ошибку получает каждый, кто ждал. Никто не должен висеть вечно.</li><li>Резолверы могут звать <code>LoadAsync</code> из разных потоков.</li></ul>`,start:`public class Loader<TKey, TValue>(
    Func<IReadOnlyList<TKey>, Task<Dictionary<TKey, TValue>>> fetch,
    Action<Func<Task>> schedule)
    where TKey : notnull where TValue : class
{
    public async Task<TValue?> LoadAsync(TKey key)
    {
        var found = await fetch([key]);
        return found.GetValueOrDefault(key);
    }
}`,solution:`public class Loader<TKey, TValue>(
    Func<IReadOnlyList<TKey>, Task<Dictionary<TKey, TValue>>> fetch,
    Action<Func<Task>> schedule)
    where TKey : notnull where TValue : class
{
    readonly Dictionary<TKey, TaskCompletionSource<TValue?>> known = [];
    List<TKey> queue = [];

    public Task<TValue?> LoadAsync(TKey key)
    {
        lock (known)
        {
            if (known.TryGetValue(key, out var ready)) return ready.Task;
            var promise = new TaskCompletionSource<TValue?>(TaskCreationOptions.RunContinuationsAsynchronously);
            known.Add(key, promise);
            queue.Add(key);
            if (queue.Count == 1) schedule(SendAsync);
            return promise.Task;
        }
    }

    async Task SendAsync()
    {
        List<TKey> keys;
        lock (known) { keys = queue; queue = []; }
        try
        {
            var found = await fetch(keys);
            foreach (var key in keys) Promise(key).SetResult(found.GetValueOrDefault(key));
        }
        catch (Exception e)
        {
            foreach (var key in keys) Promise(key).TrySetException(e);
        }
    }

    TaskCompletionSource<TValue?> Promise(TKey key) { lock (known) return known[key]; }
}`,tests:`List<string> sql = []; List<Func<Task>> due = []; bool down = false;
Loader<int, string> New() { sql = []; due = []; return new(async keys => { lock (sql) sql.Add(string.Join(",", keys)); await Task.Yield(); if (down) throw new TimeoutException("база молчит"); return keys.Where(k => k < 100).ToDictionary(k => k, k => $"зал {k}"); }, f => { lock (due) due.Add(f); }); }
async Task Turn() { var now = due; due = []; foreach (var f in now) await f(); }
var l = New(); var a = l.LoadAsync(1); var b = l.LoadAsync(2); var c = l.LoadAsync(1);
T.Equal("до конца хода база молчит", 0, sql.Count);
T.Equal("отправку заказали один раз", 1, due.Count);
await Turn(); T.Equal("один запрос, без повторов", "1,2", string.Join(" и ", sql));
if (sql.Count == 1) T.Equal("каждый получил своё", "зал 1, зал 2, зал 1", string.Join(", ", await Task.WhenAll(a, b, c).WaitAsync(TimeSpan.FromSeconds(1))));
var again = l.LoadAsync(2); T.Check("второй раз тот же ключ не спрашиваем", due.Count == 0 && await again.WaitAsync(TimeSpan.FromSeconds(1)) == "зал 2", $"заказано отправок: {due.Count}");
var d = l.LoadAsync(3); var gone = l.LoadAsync(500); await Turn();
T.Equal("следующий ход, следующая пачка", "3,500", sql.LastOrDefault());
T.Equal("ключа нет в базе", null, await gone.WaitAsync(TimeSpan.FromSeconds(1)));
down = true; var x = l.LoadAsync(7); var y = l.LoadAsync(8); try { await Turn(); } catch (TimeoutException) { }
async Task<string> Fate(Task t) { try { await t.WaitAsync(TimeSpan.FromSeconds(1)); return "ответ"; } catch (TimeoutException e) { return e.Message; } catch (Exception e) { return e.GetType().Name; } }
T.Equal("ошибка дошла до всех", "база молчит, база молчит", $"{await Fate(x)}, {await Fate(y)}");
down = false; var p = New(); var all = await Task.Run(() => { var r = new Task<string?>[2000]; Parallel.For(0, 2000, new ParallelOptions { MaxDegreeOfParallelism = 4 }, i => r[i] = p.LoadAsync(i % 50)); return r; });
T.Equal("четыре потока сразу: отправка одна", 1, due.Count); await Turn();
T.Equal("ключей пятьдесят, без повторов", 50, sql.Count == 1 ? sql[0].Split(',').Distinct().Count() : -1);
T.Check("никто не завис", await Task.WhenAny(Task.WhenAll(all), Task.Delay(1000)) != null && all.All(t => t.IsCompletedSuccessfully), $"без ответа: {all.Count(t => !t.IsCompleted)}");`,hints:[`<p>Ответа ещё нет, а задачу вернуть надо сейчас. Для этого есть <code>TaskCompletionSource</code>: отдай <code>Task</code>, а результат положи потом.</p>`,`<p>Держи словарь «ключ, обещание» на всё время жизни загрузчика и отдельно список ключей, которые ещё не отправлены. Оба под одним замком.</p>`,`<p>Падение <code>fetch</code> нельзя пропустить: в <code>catch</code> пройди по ключам пачки и вызови <code>TrySetException</code>.</p>`]}]},{id:`traps`,title:`Четыре ловушки`,blocks:[{kind:`text`,html:`<p><strong>Первая: срок жизни.</strong> Загрузчик помнит всё, что прочитал. Внутри одного запроса это прекрасно, дольше уже нет.</p>`},{id:`q1`,kind:`q`,q:{key:`1wpf6p`,text:`Загрузчик зарегистрировали как singleton. Что пойдёт не так?`,options:[{ok:!0,text:`Люди увидят устаревшие данные`},{ok:!0,text:`Память будет расти, пока процесс жив`},{ok:!0,text:`Один увидит то, что загрузили с правами другого`},{ok:!1,text:`Ничего, так даже быстрее`}],why:`Загрузчик живёт один запрос GraphQL. Нужен общий кэш, ставь за ним Redis: у него есть срок и сброс.`}},{kind:`text`,html:`<p><strong>Вторая: загрузчик ждёт, а ты ждёшь его.</strong> Цикл с <code>await</code> внутри одного резолвера возвращает N+1 обратно.</p>`},{id:`bug1`,kind:`bug`,text:`Резолвер «залы любимых концертов». DataLoader есть, а обращений столько же, сколько концертов. Где причина?`,lang:`cs`,code:[`<span class="tok-keyword">public</span> <span class="tok-keyword">async</span> <span class="tok-typeName">Task</span><span class="tok-operator">&lt;</span><span class="tok-variableName">List</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Hall</span><span class="tok-operator">&gt;&gt;</span> <span class="tok-variableName tok-definition">GetFavoriteHallsAsync</span>([<span class="tok-variableName">Parent</span>] <span class="tok-variableName">User</span> <span class="tok-variableName">user</span>, <span class="tok-variableName">HallByIdDataLoader</span> <span class="tok-variableName">halls</span>, <span class="tok-variableName">CancellationToken</span> <span class="tok-variableName">ct</span>)`,`{`,`    <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">result</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span> <span class="tok-variableName">List</span><span class="tok-operator">&lt;</span><span class="tok-variableName">Hall</span><span class="tok-operator">&gt;</span>();`,`    <span class="tok-keyword">foreach</span> (<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">id</span> <span class="tok-keyword">in</span> <span class="tok-variableName">user</span>.<span class="tok-variableName">FavoriteHallIds</span>)`,`        <span class="tok-variableName">result</span>.<span class="tok-variableName">Add</span>((<span class="tok-keyword">await</span> <span class="tok-variableName">halls</span>.<span class="tok-variableName">LoadAsync</span>(<span class="tok-variableName">id</span>, <span class="tok-variableName">ct</span>))<span class="tok-operator">!</span>);`,`    <span class="tok-keyword">return</span> <span class="tok-variableName">result</span>;`,`}`],rows:[5],why:`<code>await</code> останавливает цикл на первом ключе. Второй попадёт в очередь, только когда первый вернулся из базы. Попроси все сразу: <code>await halls.LoadRequiredAsync(user.FavoriteHallIds, ct)</code>.`,hint:`Когда второй ключ попадёт в очередь?`},{kind:`text`,html:`<p><strong>Третья: списки.</strong> «Два последних заказа на каждый концерт» одним <code>in</code> не взять: <code>limit 2</code> относится ко всему ответу, а нужно по два на каждого.</p>`},{id:`task1`,kind:`task`,lang:`sql`,text:`<p>Для концертов 10, 20 и 30 достань по два самых свежих заказа одним запросом. Колонки: <code>concert_id</code>, <code>id</code>, <code>created_at</code>. Порядок: по концерту, внутри сначала свежие.</p>`,start:`select concert_id, id, created_at
from orders
where concert_id in (10, 20, 30)
order by concert_id, created_at desc
limit 2`,solution:`select concert_id, id, created_at
from (
  select concert_id, id, created_at,
         row_number() over (partition by concert_id order by created_at desc) as n
  from orders
  where concert_id in (10, 20, 30)
) ranked
where n <= 2
order by concert_id, created_at desc`,check:{code:[[`no`,`union`,`Без склейки трёх запросов: в жизни концертов будет сто`]],try:[{name:`По два заказа на каждый из трёх концертов`,sql:`with q as (@) select string_agg(concert_id || ':' || c, ' ' order by concert_id) from (select concert_id, count(*) c from q group by 1) x`,rows:`^10:2 20:2 30:2$`},{name:`Это самые свежие`,sql:`with q as (@) select count(*) from q where (select count(*) from orders o where o.concert_id = q.concert_id and o.created_at > q.created_at) < 2`,rows:`^6$`},{name:`Колонки ровно те и порядок верный: по концерту, внутри свежие сверху`,sql:`with q as (select row_number() over () as n, x.* from (@) x) select count(*) from q a join q b on b.n = a.n + 1 where (a.concert_id, b.created_at) <= (b.concert_id, a.created_at) and (select count(*) from json_object_keys((select row_to_json(q) from q limit 1))) = 4`,rows:`^5$`}]},hints:[`<p>Пронумеруй заказы внутри каждого концерта оконной функцией и оставь первые два.</p>`,`<p><code>row_number() over (partition by concert_id order by created_at desc)</code>. Условие на номер пиши снаружи, в подзапросе его ещё нет.</p>`]},{kind:`text`,html:`<p><strong>Четвёртая: права.</strong> Загрузчик складывает ключи разных полей в одну кучу. Проверяй права в резолвере или внутри запроса по текущему пользователю, а не «где-нибудь потом».</p>`},{id:`explain1`,kind:`explain`,text:`Почему DataLoader называют «пачка плюс кэш на один запрос»? Объясни, зачем ему каждая половина.`,points:[`пачка собирает ключи одного уровня в один запрос`,`кэш отдаёт ту же задачу на повторный ключ, даже на другом уровне`,`кэш живёт один запрос, чтобы не показать старое и чужое`,`без пачки N+1 остаётся, без кэша повторы на разных уровнях`],sample:`Пачка решает N+1: ключи копятся, пока вызываются резолверы уровня, и уходят одним запросом. Кэш решает повторы: если тот же пользователь встретился и автором отзыва, и владельцем заказа уровнем ниже, второй раз за ним не идут. Живёт это один запрос: дольше хранить нельзя, данные устареют и утекут к чужим.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`1qfe81d`,text:`Когда DataLoader отправляет пачку?`,options:[{ok:!0,text:`Когда резолверы текущего хода закончились`},{ok:!1,text:`Когда набралось сто ключей или прошла миллисекунда`},{ok:!1,text:`Раз в секунду`}],why:`Ждать дольше незачем: следующий уровень не начнётся, пока этот не готов.`},{key:`2cxmhc`,text:`Глубина запроса 4 уровня, на каждом одна таблица, пачки никто не дробит. Сколько обращений с DataLoader?`,answer:`4`,why:`По одному на уровень, сколько бы строк там ни было. Настоящий Hot Chocolate под нагрузкой иногда делит пачку на две, поэтому в тестах ставь предел с запасом: шесть обращений это норма, а семьдесят нет.`},{key:`219ecn`,text:`Сколько живёт кэш загрузчика?`,options:[{ok:!0,text:`Один запрос GraphQL`},{ok:!1,text:`Пока жив процесс`},{ok:!1,text:`Пять минут`}],why:`Общий кэш это другая вещь, у него свои правила сброса.`},{key:`zc3djo`,text:`Что вернуть, если для ключа ничего не нашлось?`,options:[{ok:!0,text:`<code>null</code> именно этому ключу`},{ok:!1,text:`Пустой ответ всей пачке`},{ok:!1,text:`Ошибку всем`}],why:`Остальные ключи не виноваты.`},{key:`fg52ih`,text:`Как взять по 5 отзывов на каждый концерт одним запросом?`,options:[{ok:!0,text:`<code>row_number()</code> по каждому концерту или <code>lateral</code>`},{ok:!1,text:`<code>limit 5</code> вместе с <code>where concert_id = any(…)</code>`},{ok:!1,text:`<code>distinct</code>`}],why:`<code>limit</code> режет весь ответ целиком.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`документация`,lang:`англ`,title:`Hot Chocolate, «DataLoader»`,url:`https://chillicream.com/docs/hotchocolate/fetching-data/batching/dataloader`,why:`Все виды загрузчиков на C#, включая списки и страницы.`},{type:`инструмент`,lang:`англ`,title:`graphql/dataloader`,url:`https://github.com/graphql/dataloader`,why:`Исходная идея от Facebook. Код короткий, прочти целиком.`},{type:`видео`,lang:`англ`,title:`Ben Awad, «GraphQL N+1 Problem»`,url:`https://www.youtube.com/watch?v=uCbFMZYQbxE`,why:`Шестнадцать минут: беда и починка на живом коде.`},{type:`документация`,lang:`англ`,title:`GraphQL, «Performance»`,url:`https://graphql.org/learn/performance/`,why:`Что ещё делают с медленными запросами.`}]}]}],a={id:e,title:t,about:n,min:50,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};