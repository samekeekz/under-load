using System.Diagnostics;
using Npgsql;
using UnderLoad;

public class StoreTests : IAsyncLifetime
{
    readonly NpgsqlDataSource db = NpgsqlDataSource.Create(Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab;Maximum Pool Size=40");
    Store store = null!;

    public async Task InitializeAsync()
    {
        await Run("""
            drop table if exists concerts, staff, wallets, jobs;
            create table concerts (id int primary key, seats int not null);
            create table staff (concert_id int, name text, on_duty bool not null, primary key (concert_id, name));
            create table wallets (id int primary key, money numeric(12, 2) not null);
            create table jobs (id int primary key, email text not null, status text not null default 'new', worker text, locked_until timestamptz);
            insert into concerts select i, 100 from generate_series(1, 50) i;
            insert into staff select i, n, true from generate_series(1, 50) i, unnest(array['Айгуль', 'Бекзат']) n;
            insert into wallets select i, 1000 from generate_series(1, 10) i;
            insert into jobs select i, 'user' || i || '@example.com' from generate_series(1, 200) i;
            """);
        store = new Store(db);
    }
    public async Task DisposeAsync() => await db.DisposeAsync();

    async Task Run(string sql) { await using var c = db.CreateCommand(sql); await c.ExecuteNonQueryAsync(); }
    async Task<T> One<T>(string sql) { await using var c = db.CreateCommand(sql); return (T)(await c.ExecuteScalarAsync())!; }

    [Fact(DisplayName = "Сто покупок по одному месту: остаток ровно ноль, лишней не продали")]
    public async Task Buy()
    {
        var sold = (await Task.WhenAll(Enumerable.Range(0, 130).Select(_ => store.BuyAsync(1, 1)))).Count(ok => ok);
        var left = await One<int>("select seats from concerts where id = 1");
        Assert.True(sold == 100 && left == 0, $"продано {sold}, осталось {left}, а было 100");
    }

    [Fact(DisplayName = "На каждом концерте остаётся хотя бы один дежурный")]
    public async Task Leave()
    {
        await Task.WhenAll(Enumerable.Range(1, 50).SelectMany(c => new[] { store.LeaveAsync(c, "Айгуль"), store.LeaveAsync(c, "Бекзат") }));
        var empty = await One<long>("select count(*) from (select concert_id from staff group by concert_id having not bool_or(on_duty)) x");
        Assert.True(empty == 0, $"без дежурных осталось концертов: {empty} из 50");
        Assert.Equal(50L, await One<long>("select count(*) from staff where on_duty"));
    }

    [Fact(DisplayName = "Встречные переводы не блокируют друг друга, деньги не пропадают")]
    public async Task Transfer()
    {
        var random = new Random(1);
        var pairs = Enumerable.Range(0, 400).Select(_ => (From: random.Next(1, 4), Shift: random.Next(1, 3))).Select(p => (p.From, To: (p.From - 1 + p.Shift) % 3 + 1)).ToArray();
        int deadlocks = 0;
        await Task.WhenAll(pairs.Select(async p =>
        {
            try { await store.TransferAsync(p.From, p.To, 1); }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.DeadlockDetected) { Interlocked.Increment(ref deadlocks); }
        }));
        Assert.Equal(10_000m, await One<decimal>("select sum(money) from wallets"));
        Assert.True(deadlocks == 0, $"взаимных блокировок: {deadlocks}");
    }

    [Fact(DisplayName = "В базу пишут и другие программы: замок в памяти процесса не спасёт")]
    public async Task OtherProcess()
    {
        await Run("update concerts set seats = 1 where id = 9");
        Assert.False(await During("update concerts set seats = seats - 1 where id = 9", () => store.BuyAsync(9, 1)), "последнее место продано дважды");
        Assert.Equal(0, await One<int>("select seats from concerts where id = 9"));
        Assert.False(await During("update wallets set money = money - 900 where id = 9", () => store.TransferAsync(9, 10, 500)), "переведены деньги, которые уже потратили");
        Assert.Equal(100m, await One<decimal>("select money from wallets where id = 9"));
    }
    // Чужая транзакция уже поменяла строку, но закоммитит только через 200 мс, когда наш вызов начался.
    async Task<bool> During(string sql, Func<Task<bool>> act)
    {
        await using var other = await db.OpenConnectionAsync();
        await using var transaction = await other.BeginTransactionAsync();
        await using (var c = new NpgsqlCommand(sql, other)) await c.ExecuteNonQueryAsync();
        var ours = act();
        await Task.Delay(200);
        await transaction.CommitAsync();
        return await ours;
    }

    [Fact(DisplayName = "Перевод без денег не проходит")]
    public async Task NoMoney()
    {
        Assert.False(await store.TransferAsync(5, 6, 5000));
        Assert.Equal(1000m, await One<decimal>("select money from wallets where id = 6"));
    }

    [Fact(DisplayName = "Восемь обработчиков: каждое письмо взято один раз")]
    public async Task TakeOnce()
    {
        var taken = new System.Collections.Concurrent.ConcurrentBag<int>();
        await Task.WhenAll(Enumerable.Range(0, 8).Select(async w =>
        {
            while (await store.TakeAsync($"w{w}", 5, TimeSpan.FromMinutes(5)) is { Count: > 0 } jobs) foreach (var j in jobs) taken.Add(j.Id);
        }));
        Assert.True(taken.Count == 200 && taken.Distinct().Count() == 200, $"взято {taken.Count} раз, разных писем {taken.Distinct().Count()} из 200");
    }

    [Fact(DisplayName = "Чужие запертые письма не ждём")]
    public async Task DoNotWait()
    {
        await using var other = await db.OpenConnectionAsync();
        await using var transaction = await other.BeginTransactionAsync();
        await using (var c = new NpgsqlCommand("select id from jobs where id <= 3 for update", other)) await c.ExecuteNonQueryAsync();

        var clock = Stopwatch.StartNew();
        var take = store.TakeAsync("w1", 5, TimeSpan.FromMinutes(5));
        var first = await Task.WhenAny(take, Task.Delay(2000));
        await transaction.RollbackAsync();
        Assert.True(first == take, "ждём чужую транзакцию вместо того, чтобы взять другие письма");
        Assert.DoesNotContain(await take, j => j.Id <= 3);
    }

    [Fact(DisplayName = "Брошенные письма берут снова, а опоздавший не может их закрыть")]
    public async Task Lease()
    {
        var first = await store.TakeAsync("умер", 5, TimeSpan.FromMilliseconds(200));
        Assert.Equal(5, first.Count);
        await Task.Delay(400);
        var again = await store.TakeAsync("живой", 5, TimeSpan.FromMinutes(5));
        Assert.Equal(first.Select(j => j.Id).Order(), again.Select(j => j.Id).Order());
        Assert.False(await store.DoneAsync("умер", first[0].Id), "опоздавший закрыл чужую работу");
        Assert.True(await store.DoneAsync("живой", first[0].Id));

        var quick = await store.TakeAsync("живой", 3, TimeSpan.FromMilliseconds(200));
        foreach (var job in quick) Assert.True(await store.DoneAsync("живой", job.Id));
        await Task.Delay(400);
        var later = await store.TakeAsync("живой", 1000, TimeSpan.FromMinutes(5));
        Assert.True(!later.Select(j => j.Id).Intersect(quick.Select(j => j.Id)).Any(), "готовые письма взяты и отправлены ещё раз");
    }
}
