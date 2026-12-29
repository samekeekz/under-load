using StackExchange.Redis;
using UnderLoad;

public class HallCacheTests : IAsyncLifetime
{
    static readonly string Url = Environment.GetEnvironmentVariable("LAB_REDIS") ?? "127.0.0.1:16379";
    readonly HallDb db = new() { Left = { [1] = 100, [2] = 5 } };
    readonly List<ConnectionMultiplexer> links = [];
    readonly List<HallCache> servers = [];
    IDatabase redis = null!;

    // Четыре сервера: Redis и база общие, память у каждого своя.
    public async Task InitializeAsync()
    {
        for (int i = 0; i < 4; i++)
        {
            links.Add(await ConnectionMultiplexer.ConnectAsync(Url + ",allowAdmin=true,connectTimeout=2000"));
            servers.Add(new HallCache(links[i], db));
        }
        redis = links[0].GetDatabase();
        await links[0].GetServers()[0].FlushDatabaseAsync();
    }
    public async Task DisposeAsync() { foreach (var l in links) await l.DisposeAsync(); }

    Task<Hall?[]> Crowd(int people, int concert = 1) => Task.WhenAll(Enumerable.Range(0, people).Select(i => Task.Run(() => servers[i % 4].GetAsync(concert, CancellationToken.None))));
    async Task<TimeSpan> Ttl(int concert) => await redis.KeyTimeToLiveAsync(HallCache.Key(concert)) ?? throw new Exception($"у ключа {HallCache.Key(concert)} нет срока или его самого нет");

    [Fact(DisplayName = "1. Второй раз отвечает кэш, у ключа есть срок, а после срока схема новая")]
    public async Task Cached()
    {
        Assert.Equal(100, (await servers[0].GetAsync(1, default))!.Left);
        Assert.Equal(100, (await servers[1].GetAsync(1, default))!.Left);
        Assert.Equal(1, db.Queries);
        Assert.InRange((await Ttl(1)).TotalSeconds, 30, 600);
        db.Left[1] = 90; await redis.KeyDeleteAsync(HallCache.Key(1));   // срок вышел
        foreach (var server in servers) Assert.Equal(90, (await server.GetAsync(1, default))!.Left);
    }

    [Fact(DisplayName = "2. Ключа нет, пришли 400 человек на четыре сервера: база посчитала один раз")]
    public async Task OneForAll()
    {
        var halls = await Crowd(400);
        Assert.All(halls, h => Assert.Equal(100, h!.Left));
        Assert.True(db.Queries == 1, $"запросов к базе: {db.Queries}, разом шло {db.Peak}");
    }

    [Fact(DisplayName = "3. Сервер взял замок и умер: остальные не ждут вечно")]
    public async Task DeadOwner()
    {
        Assert.True(await redis.StringSetAsync(HallCache.LockKey(1), "мёртвый-сервер", TimeSpan.FromSeconds(30)));
        var halls = await Crowd(40).WaitAsync(TimeSpan.FromSeconds(6));
        Assert.All(halls, h => Assert.Equal(100, h!.Left));
        Assert.True(db.Queries <= 4, $"запросов к базе: {db.Queries}, хватило бы одного на сервер");
        Assert.Equal("мёртвый-сервер", (string?)await redis.StringGetAsync(HallCache.LockKey(1)));
    }

    [Fact(DisplayName = "4. База ответила ошибкой: ошибку не запомнили, следующий запрос пробует снова")]
    public async Task ErrorIsNotCached()
    {
        db.Broken = true;
        await Assert.ThrowsAsync<TimeoutException>(() => servers[0].GetAsync(1, default));
        db.Broken = false;
        foreach (var server in servers) Assert.Equal(100, (await server.GetAsync(1, default).WaitAsync(TimeSpan.FromSeconds(1.5)))!.Left);
    }

    [Fact(DisplayName = "5. Концерта нет: база узнала об этом один раз, а не 200")]
    public async Task Missing()
    {
        var halls = await Crowd(200, concert: 404);
        Assert.All(halls, Assert.Null);
        await Crowd(20, concert: 404);
        Assert.True(db.Queries == 1, $"запросов к базе: {db.Queries}");
        Assert.InRange((await Ttl(404)).TotalSeconds, 1, 60);
    }

    [Fact(DisplayName = "6. Прогрели 60 концертов: сроки разные, все сразу не истекут")]
    public async Task Jitter()
    {
        db.Delay = TimeSpan.FromMilliseconds(1);
        for (int i = 100; i < 160; i++) db.Left[i] = 10;
        await Task.WhenAll(Enumerable.Range(100, 60).Select(i => servers[i % 4].GetAsync(i, default)));
        var ttls = new List<double>();
        for (int i = 100; i < 160; i++) ttls.Add((await Ttl(i)).TotalSeconds);
        Assert.True(ttls.Max() - ttls.Min() > ttls.Max() * 0.05, $"сроки от {ttls.Min():f0} до {ttls.Max():f0} с: слишком близко");
    }

    [Fact(DisplayName = "7. Redis недоступен: сайт отвечает быстро, а к базе идёт не больше десяти запросов разом")]
    public async Task RedisDown()
    {
        using var dead = await ConnectionMultiplexer.ConnectAsync("127.0.0.1:16399,abortConnect=false,connectTimeout=300,syncTimeout=300,asyncTimeout=300");
        var alone = new HallCache(dead, db); db.Delay = TimeSpan.FromMilliseconds(30);
        for (int i = 1; i <= 80; i++) db.Left[i] = i;
        var watch = System.Diagnostics.Stopwatch.StartNew(); var halls = await Task.WhenAll(Enumerable.Range(1, 80).Select(i => Task.Run(() => alone.GetAsync(i, default)))).WaitAsync(TimeSpan.FromSeconds(12));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(1.2), $"ждали {watch.Elapsed.TotalSeconds:f1} с: каждый шаг стоял до таймаута Redis");
        Assert.Equal(Enumerable.Range(1, 80), halls.Select(h => h!.Left));
        Assert.True(db.Peak <= 10, $"разом в базе было {db.Peak}");
    }

    [Fact(DisplayName = "8. Один покупатель ушёл: остальные свой ответ получили")]
    public async Task OneLeaves()
    {
        using var gone = new CancellationTokenSource(40);
        var leaver = Task.Run(() => servers[0].GetAsync(1, gone.Token));
        await Task.Delay(10);
        var rest = await Crowd(40).WaitAsync(TimeSpan.FromSeconds(6));
        Assert.All(rest, h => Assert.Equal(100, h!.Left));
        try { await leaver; } catch (OperationCanceledException) { }
        Assert.True(db.Queries <= 2, $"запросов к базе: {db.Queries}");
    }

    [Fact(DisplayName = "9. Расчёт затянулся, замок уже чужой: чужой не снят")]
    public async Task NotMyLock()
    {
        db.Delay = TimeSpan.FromSeconds(1);
        var slow = Task.Run(() => servers[0].GetAsync(1, default));
        for (var until = DateTime.UtcNow.AddSeconds(1); !await redis.KeyExistsAsync(HallCache.LockKey(1)); await Task.Delay(10)) Assert.True(DateTime.UtcNow < until, "замок в Redis так и не появился");
        await redis.StringSetAsync(HallCache.LockKey(1), "другой-сервер", TimeSpan.FromSeconds(30));   // наш срок вышел, замок взял сосед
        await slow; await Task.Delay(100);
        Assert.Equal("другой-сервер", (string?)await redis.StringGetAsync(HallCache.LockKey(1)));
    }
}
