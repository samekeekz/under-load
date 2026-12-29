title: N+1 и DataLoader
about: Каждый резолвер честно спрашивает своё. Вместе они кладут базу. Лечится это не хитрым SQL, а терпением в один ход.
min: 50
# case | Сто концертов, сто одно обращение
Афишу открыли на первой странице, и база стала тёплой. Запрос на вид невинный. Запусти его, потом включи [[dataloader|DataLoader]] и запусти ещё раз.

::: run gql
{
  concerts(first: 100) {
    title
    hall { name }
  }
}
--- toggles
loader
--- match
обращений 101, волн 2
:::

Залов всего три, а спросили про них сто раз. Это **N+1**: одно обращение за списком и по одному на каждый его элемент.

Замер на настоящем Hot Chocolate с Postgres на том же ноутбуке, пул из десяти соединений, двадцать клиентов разом:

| | Обращений на страницу | Страниц в секунду | Обычное ожидание |
|---|---|---|---|
| каждый резолвер сам | 101 | 112 | 162 мс |
| DataLoader | 2 | 3 352 | 5 мс |

База рядом, сети почти нет. В облаке, где до базы миллисекунда, разрыв больше.

::: q
? Почему `Include` из EF Core здесь не спасает?
+ Резолвер списка не знает, спросит ли клиент про зал
- `Include` не работает с GraphQL
- `Include` умеет только один уровень, а клиент может спросить глубже
> Можно подгружать залы всегда, но тогда за них платят и те, кому нужны одни названия. А отзывы, авторы, заказы? Всё дерево заранее не подгрузишь.
:::

# turn | Подожди один ход
Резолверы одного уровня вызываются подряд, почти в один миг. Значит, можно не бежать в базу сразу, а записать номер и чуть подождать: вдруг соседям нужно то же.

::: trace Один ход DataLoader
| Резолвер | Очередь ключей | База |
```cs
public Task<Hall?> GetHallAsync([Parent] Concert concert, HallByIdDataLoader halls, CancellationToken ct) =>
    halls.LoadAsync(concert.HallId, ct);
```
@ 2 | концерт 1 просит зал 1 | 1 | молчит
Загрузчик не пошёл в базу. Он записал ключ и вернул задачу, которая завершится потом.
@ 2 | концерт 2 просит зал 2 | 1, 2 | молчит
Задача уже заказана, второй раз заказывать не надо.
@ 2 | концерт 3 просит зал 1 | 1, 2 | молчит
Ключ 1 уже в очереди. Концерт 3 получает ту же самую задачу, что и концерт 1.
? Сколько строк запросит база?
= 2
> Одинаковые ключи схлопнулись.
@ - | все ждут | пусто | `where id in (1, 2)`
Резолверы уровня закончились, больше просить некому. Очередь уходит одним запросом.
@ - | каждый получил своё | пусто | ответила
Ответ раздали по ключам. Резолверы и не заметили, что их объединили.
:::

::: task gql
Экран концерта: название, пять отзывов и имя автора каждого отзыва, для первых десяти концертов. Плюс название зала. Уложись в 4 обращения к базе. DataLoader здесь уже включён, тебе нужен только запрос.
--- start
{
  concerts(first: 10) {
    title
  }
}
--- solution
{
  concerts(first: 10) {
    title
    hall { name }
    reviews(first: 5) {
      text
      author { name }
    }
  }
}
--- with
{ "loader": true }
--- check
max 4
yes | reviews\s*\(\s*first:\s*5\s*\) | Просишь по пять отзывов
# Есть зал, отзыв и автор
= Полночный джаз.*Филармония.*text.*author.*name
# Концертов десять
= (title.*){10}
--- bad
{ concerts(first: 10) { title hall { name } reviews(first: 5) { text author { name orders { id } } } } }
--- hint
Глубина этого экрана три уровня: концерты, потом залы и отзывы, потом авторы.
:::

# cs | Написать на C#
В Hot Chocolate достаточно написать один метод: список ключей на входе, словарь на выходе. Класс загрузчика создаст генератор кода.

```cs
internal static class HallDataLoaders
{
    [DataLoader]
    public static async Task<Dictionary<int, Hall>> GetHallByIdAsync(
        IReadOnlyList<int> ids, TicketsDb db, CancellationToken ct) =>
        await db.Halls.Where(h => ids.Contains(h.Id)).ToDictionaryAsync(h => h.Id, ct);
}
```

Теперь собери сам механизм. Он маленький, а понимаешь после него всё остальное.

::: task cs
Допиши `Loader`. Планировщик `schedule` дан: он запомнит твою функцию и вызовет её, когда резолверы уровня закончатся.

- Первый ключ в очереди заказывает отправку. Следующие только встают в очередь.
- Один и тот же ключ второй раз не спрашиваем: верни ту же задачу.
- Ключа нет в ответе базы: `null`.
- База упала: ошибку получает каждый, кто ждал. Никто не должен висеть вечно.
- Резолверы могут звать `LoadAsync` из разных потоков.
--- start
public class Loader<TKey, TValue>(
    Func<IReadOnlyList<TKey>, Task<Dictionary<TKey, TValue>>> fetch,
    Action<Func<Task>> schedule)
    where TKey : notnull where TValue : class
{
    public async Task<TValue?> LoadAsync(TKey key)
    {
        var found = await fetch([key]);
        return found.GetValueOrDefault(key);
    }
}
--- solution
public class Loader<TKey, TValue>(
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
}
--- tests
List<string> sql = []; List<Func<Task>> due = []; bool down = false;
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
T.Check("никто не завис", await Task.WhenAny(Task.WhenAll(all), Task.Delay(1000)) != null && all.All(t => t.IsCompletedSuccessfully), $"без ответа: {all.Count(t => !t.IsCompleted)}");
--- bad
public class Loader<TKey, TValue>(Func<IReadOnlyList<TKey>, Task<Dictionary<TKey, TValue>>> fetch, Action<Func<Task>> schedule) where TKey : notnull where TValue : class
{
    readonly Dictionary<TKey, TaskCompletionSource<TValue?>> known = []; List<TKey> queue = [];
    public Task<TValue?> LoadAsync(TKey key)
    {
        lock (known)
        {
            if (known.TryGetValue(key, out var ready)) return ready.Task;
            var p = new TaskCompletionSource<TValue?>(); known.Add(key, p); queue.Add(key); if (queue.Count == 1) schedule(SendAsync); return p.Task;
        }
    }
    async Task SendAsync() { List<TKey> keys; lock (known) { keys = queue; queue = []; } var found = await fetch(keys); foreach (var k in keys) known[k].SetResult(found.GetValueOrDefault(k)); }
}
--- bad
public class Loader<TKey, TValue>(Func<IReadOnlyList<TKey>, Task<Dictionary<TKey, TValue>>> fetch, Action<Func<Task>> schedule) where TKey : notnull where TValue : class
{
    List<(TKey Key, TaskCompletionSource<TValue?> P)> queue = [];
    public Task<TValue?> LoadAsync(TKey key)
    {
        lock (this) { var p = new TaskCompletionSource<TValue?>(); queue.Add((key, p)); if (queue.Count == 1) schedule(SendAsync); return p.Task; }
    }
    async Task SendAsync() { List<(TKey Key, TaskCompletionSource<TValue?> P)> q; lock (this) { q = queue; queue = []; } try { var found = await fetch([.. q.Select(x => x.Key).Distinct()]); foreach (var x in q) x.P.SetResult(found.GetValueOrDefault(x.Key)); } catch (Exception e) { foreach (var x in q) x.P.TrySetException(e); } }
}
--- hint
Ответа ещё нет, а задачу вернуть надо сейчас. Для этого есть `TaskCompletionSource`: отдай `Task`, а результат положи потом.
--- hint
Держи словарь «ключ, обещание» на всё время жизни загрузчика и отдельно список ключей, которые ещё не отправлены. Оба под одним замком.
--- hint
Падение `fetch` нельзя пропустить: в `catch` пройди по ключам пачки и вызови `TrySetException`.
:::

# traps | Четыре ловушки
**Первая: срок жизни.** Загрузчик помнит всё, что прочитал. Внутри одного запроса это прекрасно, дольше уже нет.

::: q
? Загрузчик зарегистрировали как singleton. Что пойдёт не так?
+ Люди увидят устаревшие данные
+ Память будет расти, пока процесс жив
+ Один увидит то, что загрузили с правами другого
- Ничего, так даже быстрее
> Загрузчик живёт один запрос GraphQL. Нужен общий кэш, ставь за ним Redis: у него есть срок и сброс.
:::

**Вторая: загрузчик ждёт, а ты ждёшь его.** Цикл с `await` внутри одного резолвера возвращает N+1 обратно.

::: bug
? Резолвер «залы любимых концертов». DataLoader есть, а обращений столько же, сколько концертов. Где причина?
```cs
public async Task<List<Hall>> GetFavoriteHallsAsync([Parent] User user, HallByIdDataLoader halls, CancellationToken ct)
{
    var result = new List<Hall>();
    foreach (var id in user.FavoriteHallIds)
        result.Add((await halls.LoadAsync(id, ct))!);
    return result;
}
```
= 5
* Когда второй ключ попадёт в очередь?
> `await` останавливает цикл на первом ключе. Второй попадёт в очередь, только когда первый вернулся из базы. Попроси все сразу: `await halls.LoadRequiredAsync(user.FavoriteHallIds, ct)`.
:::

**Третья: списки.** «Два последних заказа на каждый концерт» одним `in` не взять: `limit 2` относится ко всему ответу, а нужно по два на каждого.

::: task sql
Для концертов 10, 20 и 30 достань по два самых свежих заказа одним запросом. Колонки: `concert_id`, `id`, `created_at`. Порядок: по концерту, внутри сначала свежие.
--- start
select concert_id, id, created_at
from orders
where concert_id in (10, 20, 30)
order by concert_id, created_at desc
limit 2
--- solution
select concert_id, id, created_at
from (
  select concert_id, id, created_at,
         row_number() over (partition by concert_id order by created_at desc) as n
  from orders
  where concert_id in (10, 20, 30)
) ranked
where n <= 2
order by concert_id, created_at desc
--- check
{"code":[["no","union","Без склейки трёх запросов: в жизни концертов будет сто"]],"try":[{"name":"По два заказа на каждый из трёх концертов","sql":"with q as (@) select string_agg(concert_id || ':' || c, ' ' order by concert_id) from (select concert_id, count(*) c from q group by 1) x","rows":"^10:2 20:2 30:2$"},{"name":"Это самые свежие","sql":"with q as (@) select count(*) from q where (select count(*) from orders o where o.concert_id = q.concert_id and o.created_at > q.created_at) < 2","rows":"^6$"},{"name":"Колонки ровно те и порядок верный: по концерту, внутри свежие сверху","sql":"with q as (select row_number() over () as n, x.* from (@) x) select count(*) from q a join q b on b.n = a.n + 1 where (a.concert_id, b.created_at) <= (b.concert_id, a.created_at) and (select count(*) from json_object_keys((select row_to_json(q) from q limit 1))) = 4","rows":"^5$"}]}
--- bad
select distinct on (concert_id) concert_id, id, created_at from orders where concert_id in (10, 20, 30) order by concert_id, created_at desc
--- bad
select concert_id, id, created_at from (select concert_id, id, created_at, row_number() over (partition by concert_id order by created_at desc) as n from orders where concert_id in (10, 20, 30)) r where n <= 2 order by created_at, id
--- bad
select * from (select concert_id, id, created_at, row_number() over (partition by concert_id order by created_at desc) as n from orders where concert_id in (10, 20, 30)) r where n <= 2 order by concert_id, created_at desc
--- hint
Пронумеруй заказы внутри каждого концерта оконной функцией и оставь первые два.
--- hint
`row_number() over (partition by concert_id order by created_at desc)`. Условие на номер пиши снаружи, в подзапросе его ещё нет.
:::

**Четвёртая: права.** Загрузчик складывает ключи разных полей в одну кучу. Проверяй права в резолвере или внутри запроса по текущему пользователю, а не «где-нибудь потом».

::: explain
? Почему DataLoader называют «пачка плюс кэш на один запрос»? Объясни, зачем ему каждая половина.
* пачка собирает ключи одного уровня в один запрос
* кэш отдаёт ту же задачу на повторный ключ, даже на другом уровне
* кэш живёт один запрос, чтобы не показать старое и чужое
* без пачки N+1 остаётся, без кэша повторы на разных уровнях
> Пачка решает N+1: ключи копятся, пока вызываются резолверы уровня, и уходят одним запросом. Кэш решает повторы: если тот же пользователь встретился и автором отзыва, и владельцем заказа уровнем ниже, второй раз за ним не идут. Живёт это один запрос: дольше хранить нельзя, данные устареют и утекут к чужим.
:::

# quiz | Квиз
::: quiz
? Когда DataLoader отправляет пачку?
+ Когда резолверы текущего хода закончились
- Когда набралось сто ключей или прошла миллисекунда
- Раз в секунду
> Ждать дольше незачем: следующий уровень не начнётся, пока этот не готов.

? Глубина запроса 4 уровня, на каждом одна таблица, пачки никто не дробит. Сколько обращений с DataLoader?
= 4
> По одному на уровень, сколько бы строк там ни было. Настоящий Hot Chocolate под нагрузкой иногда делит пачку на две, поэтому в тестах ставь предел с запасом: шесть обращений это норма, а семьдесят нет.

? Сколько живёт кэш загрузчика?
+ Один запрос GraphQL
- Пока жив процесс
- Пять минут
> Общий кэш это другая вещь, у него свои правила сброса.

? Что вернуть, если для ключа ничего не нашлось?
+ `null` именно этому ключу
- Пустой ответ всей пачке
- Ошибку всем
> Остальные ключи не виноваты.

? Как взять по 5 отзывов на каждый концерт одним запросом?
+ `row_number()` по каждому концерту или `lateral`
- `limit 5` вместе с `where concert_id = any(…)`
- `distinct`
> `limit` режет весь ответ целиком.
:::

# more | Куда копать дальше
::: sources
документация | англ | Hot Chocolate, «DataLoader» | https://chillicream.com/docs/hotchocolate/fetching-data/batching/dataloader | Все виды загрузчиков на C#, включая списки и страницы.
инструмент | англ | graphql/dataloader | https://github.com/graphql/dataloader | Исходная идея от Facebook. Код короткий, прочти целиком.
видео | англ | Ben Awad, «GraphQL N+1 Problem» | https://www.youtube.com/watch?v=uCbFMZYQbxE | Шестнадцать минут: беда и починка на живом коде.
документация | англ | GraphQL, «Performance» | https://graphql.org/learn/performance/ | Что ещё делают с медленными запросами.
:::
