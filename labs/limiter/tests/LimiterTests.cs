using System.Net;
using Microsoft.AspNetCore.Builder;
using StackExchange.Redis;
using UnderLoad;

public class LimiterTests : IAsyncLifetime
{
    static readonly string Url = Environment.GetEnvironmentVariable("LAB_REDIS") ?? "127.0.0.1:16379";
    const int Limit = 5;
    static readonly TimeSpan Window = TimeSpan.FromSeconds(2);
    readonly List<ConnectionMultiplexer> links = [];
    readonly List<Limiter> servers = [];
    readonly List<WebApplication> apps = [];
    IDatabase redis = null!;

    public async Task InitializeAsync()
    {
        for (int i = 0; i < 4; i++)
        {
            links.Add(await ConnectionMultiplexer.ConnectAsync(Url + ",allowAdmin=true"));
            servers.Add(new Limiter(links[i], Limit, Window));
        }
        redis = links[0].GetDatabase();
        await links[0].GetServers()[0].FlushDatabaseAsync(); await links[0].GetServers()[0].ConfigResetStatisticsAsync();
    }
    public async Task DisposeAsync()
    {
        foreach (var a in apps) await a.DisposeAsync();
        foreach (var l in links) await l.DisposeAsync();
    }
    async Task<Decision[]> Burst(int count, string who) { var all = new List<Decision>(); for (int i = 0; i < count; i++) all.Add(await servers[i % 4].TryAsync(who)); return [.. all]; }
    async Task<HttpClient> Site(Limiter limiter)
    {
        var app = Api.Build(limiter); app.Urls.Add("http://127.0.0.1:0"); if (System.Net.Sockets.Socket.OSSupportsIPv6) app.Urls.Add("http://[::1]:0"); await app.StartAsync(); apps.Add(app);
        return new HttpClient { BaseAddress = new(app.Urls.First(u => u.Contains("127.0.0.1"))) };
    }
    static HttpRequestMessage Buy(string? user) { var r = new HttpRequestMessage(HttpMethod.Post, "/buy"); if (user is not null) r.Headers.Add("X-User", user); return r; }

    [Fact(DisplayName = "1. Пять проходят, шестой нет, остаток убывает")]
    public async Task Counts()
    {
        var all = await Burst(6, "alia");
        Assert.Equal([true, true, true, true, true, false], all.Select(d => d.Allowed));
        Assert.Equal([4, 3, 2, 1, 0, 0], all.Select(d => d.Left));
    }

    [Fact(DisplayName = "2. Четыре сервера, 200 запросов разом: прошло ровно пять")]
    public async Task Together()
    {
        for (int round = 0; round < 5; round++)
        {
            var who = "bot-" + round;
            var all = await Task.WhenAll(Enumerable.Range(0, 200).Select(i => Task.Run(() => servers[i % 4].TryAsync(who))));
            Assert.Equal(Limit, all.Count(d => d.Allowed));
        }
        var used = (await links[0].GetServers()[0].InfoAsync("commandstats")).SelectMany(g => g).Select(p => p.Key);
        Assert.True(used.Contains("cmdstat_time"), "часы у серверов расходятся: спроси время у Redis, команда TIME");
    }

    [Fact(DisplayName = "3. Где бы ни началась пачка, за любые две секунды проходит не больше пяти")]
    public async Task NoEdge()
    {
        // Окно, которое открывает первый запрос: один, четыре под самый конец и ещё пять сразу после.
        Assert.Single(await Burst(1, "first"), d => d.Allowed); await Task.Delay(1500);
        Assert.Equal(4, (await Burst(4, "first")).Count(d => d.Allowed)); await Task.Delay(600);
        var late = (await Burst(5, "first")).Count(d => d.Allowed); Assert.True(late == 1, $"через 2,1 с после первого должен пройти один, а прошло {late}");

        // Окно по часам: где бы ни была его граница, после пяти подряд две секунды не проходит никто.
        async Task<int> After(string who) { Assert.All(await Burst(Limit, who), d => Assert.True(d.Allowed)); int extra = 0; for (int i = 0; i < 17; i++) { await Task.Delay(100); if ((await servers[i % 4].TryAsync(who)).Allowed) extra++; } return extra; }
        var one = After("clock-a"); await Task.Delay(1000); var two = After("clock-b");
        Assert.True(await one + await two == 0, "граница окна пропустила вторую пятёрку");
        await Task.Delay(500); Assert.True((await servers[0].TryAsync("clock-b")).Allowed, "две секунды прошли, а всё ещё отказ");
    }

    [Fact(DisplayName = "4. RetryAfter честный: подождал столько и прошёл, лишние попытки срок не отодвигают")]
    public async Task Honest()
    {
        await Burst(Limit, "alia");
        await Task.Delay(500);
        var no = await servers[0].TryAsync("alia");
        Assert.False(no.Allowed);
        Assert.InRange(no.RetryAfter.TotalSeconds, 0.8, 1.6);
        for (int i = 0; i < 20; i++) await servers[i % 4].TryAsync("alia");
        await Task.Delay(no.RetryAfter + TimeSpan.FromMilliseconds(30));
        Assert.True((await servers[1].TryAsync("alia")).Allowed, "подождал, сколько просили, и снова отказ");
    }

    [Fact(DisplayName = "5. Люди не мешают друг другу, а ушедшие не занимают память")]
    public async Task Clean()
    {
        await Burst(Limit + 3, "alia");
        Assert.True((await servers[0].TryAsync("berik")).Allowed);
        var keys = links[0].GetServers()[0].Keys(pattern: "*").ToList();
        Assert.NotEmpty(keys);
        foreach (var key in keys) Assert.True(await redis.KeyTimeToLiveAsync(key) is { } ttl && ttl <= Window * 2, $"ключ {key} будет жить вечно");
        await Task.Delay(Window * 2 + TimeSpan.FromMilliseconds(200));
        Assert.Empty(links[0].GetServers()[0].Keys(pattern: "*"));
    }

    [Fact(DisplayName = "6. HTTP: 429, Retry-After целым числом, стандартное тело ошибки")]
    public async Task Http()
    {
        using var site = await Site(servers[0]);
        for (int i = 0; i < Limit; i++) Assert.Equal(HttpStatusCode.OK, (await site.SendAsync(Buy("alia"))).StatusCode);
        var no = await site.SendAsync(Buy("alia"));
        Assert.Equal(HttpStatusCode.TooManyRequests, no.StatusCode);
        Assert.Equal("application/problem+json", no.Content.Headers.ContentType?.MediaType);
        Assert.InRange(no.Headers.RetryAfter?.Delta?.TotalSeconds ?? 0, 1, 2);
        Assert.Equal(HttpStatusCode.OK, (await site.SendAsync(Buy("berik"))).StatusCode);
    }

    [Fact(DisplayName = "7. Гость без имени считается по адресу")]
    public async Task Guest()
    {
        using var site = await Site(servers[0]);
        var codes = new List<HttpStatusCode>(); for (int i = 0; i < Limit + 1; i++) codes.Add((await site.SendAsync(Buy(null))).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, codes[^1]);
        Assert.All(codes.Take(Limit), c => Assert.Equal(HttpStatusCode.OK, c));
        if (apps[^1].Urls.FirstOrDefault(u => u.Contains("[::1]")) is not { } other) return;   // второй адрес на этой же машине
        using var neighbour = new HttpClient { BaseAddress = new(other) };
        Assert.True((await neighbour.SendAsync(Buy(null))).IsSuccessStatusCode, "гость с другого адреса не должен платить за соседа");
    }

    [Fact(DisplayName = "8. Redis упал: люди проходят, но сервер считает сам, и ответ не ждёт секундами")]
    public async Task RedisDown()
    {
        using var dead = await ConnectionMultiplexer.ConnectAsync("127.0.0.1:16399,abortConnect=false,connectTimeout=300,syncTimeout=300,asyncTimeout=300");
        var alone = new Limiter(dead, Limit, Window);
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var all = await Task.WhenAll(Enumerable.Range(0, 50).Select(_ => Task.Run(() => alone.TryAsync("alia"))));
        for (int i = 0; i < 10; i++) await alone.TryAsync("alia");   // и по одному тоже быстро
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(1.5), $"ждали {watch.Elapsed.TotalSeconds:f1} с: каждый запрос стоит до таймаута Redis");
        Assert.InRange(all.Count(d => d.Allowed), 1, Limit);
    }
}
