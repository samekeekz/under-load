using System.Diagnostics;
using Npgsql;
using UnderLoad;

public class CheckoutTests : IAsyncLifetime
{
    static readonly string Pg = Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab";
    readonly NpgsqlDataSource db = NpgsqlDataSource.Create(Pg + ";Application Name=lab-saga"), look = NpgsqlDataSource.Create(Pg);
    readonly World world = new(); readonly List<(CancellationTokenSource Stop, Task Work)> running = [];

    public async Task InitializeAsync()
    {
        using var schema = new StreamReader(typeof(CheckoutTests).Assembly.GetManifestResourceStream("schema.sql")!);
        await Sql("drop schema public cascade; create schema public;" + await schema.ReadToEndAsync()); await Sql("insert into concerts (id) select generate_series(1, 3)");
    }
    public async Task DisposeAsync() { foreach (var r in running.ToList()) await StopAsync(r); await db.DisposeAsync(); await look.DisposeAsync(); }

    Checkout New(double lease = 5) => new(db, world, world, TimeSpan.FromSeconds(lease));
    (CancellationTokenSource Stop, Task Work) Start(double lease = 5) { var stop = new CancellationTokenSource(); var r = (stop, Task.Run(() => New(lease).RunAsync(stop.Token))); running.Add(r); return r; }
    async Task StopAsync((CancellationTokenSource Stop, Task Work) r) { running.Remove(r); r.Stop.Cancel(); try { await r.Work.WaitAsync(TimeSpan.FromSeconds(10)); } catch (OperationCanceledException) { } }
    async Task Sql(string sql) { await using var c = look.CreateCommand(sql); await c.ExecuteNonQueryAsync(); }
    async Task<T> One<T>(string sql) { await using var c = look.CreateCommand(sql); return (T)(await c.ExecuteScalarAsync())!; }
    Task<string> Order(long id) => One<string>($"select status || coalesce(': ' || reason, '') from orders where id = {id}");
    async Task Finish(long id, string status, double seconds = 8)
    {
        var said = ""; for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < seconds; await Task.Delay(50)) if ((said = await Order(id)).StartsWith(status)) return;
        Assert.Fail($"заказ {id}: {said}, а должно быть {status}. Было: {string.Join(", ", world.Log)}");
    }
    async Task Buy(long id, int seat = 12, decimal amount = 18_000, int concert = 1)
    {
        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try { await New().StartAsync(id, concert, seat, amount, limit.Token).WaitAsync(TimeSpan.FromSeconds(6)); }
        catch (Exception e) when (e is OperationCanceledException or TimeoutException) { Assert.Fail("StartAsync не вернулся за пять секунд: он ждёт чужой сервис"); }
    }

    [Fact(DisplayName = "1. Заказ принят сразу, никого не дожидаясь, а потом доведён до конца")]
    public async Task Happy()
    {
        world.Fault = (_, _, ct) => Task.Delay(300, ct); var w = Stopwatch.StartNew(); await Buy(41);
        Assert.True(world.Log.IsEmpty && world.Inside == 0, "StartAsync ждал чужие сервисы"); Assert.Equal("pending", await Order(41));
        Start(); await Finish(41, "confirmed"); Assert.Equal(41, world.Seats[12]); Assert.Equal([18_000m], world.Charged.Values);
    }

    [Fact(DisplayName = "2. Денег не хватило: место снова в продаже, в заказе причина")]
    public async Task NoMoney() { Start(); await Buy(41, amount: 200_000); await Finish(41, "cancelled"); Assert.Contains("недостаточно средств", await Order(41)); Assert.Empty(world.Seats); Assert.Empty(world.Charged); Assert.DoesNotContain(world.Log, x => x.StartsWith("вернуть")); }

    [Fact(DisplayName = "3. Место заняли раньше: деньги не тронуты, чужое место не отпущено")]
    public async Task Taken() { Start(); world.Seats[12] = 7; await Buy(41); await Finish(41, "cancelled"); Assert.Empty(world.Charged); Assert.Equal(7, world.Seats[12]); }

    [Fact(DisplayName = "4. Пока платили, концерт отменили: сначала вернули деньги, потом отпустили место")]
    public async Task Cancelled()
    {
        world.Fault = async (name, after, _) => { if (name == "списать" && after) await Sql("update concerts set cancelled = true where id = 2"); };
        Start(); await Buy(41, concert: 2); await Finish(41, "cancelled"); Assert.Equal([18_000m], world.Refunded.Values); Assert.Empty(world.Seats);
        Assert.Equal(["место", "списать", "вернуть", "отпустить"], world.Log.Select(x => x.Split(' ')[0]));
    }

    [Fact(DisplayName = "5. Банк списал, а ответ потерялся: повторили с тем же ключом, списание одно")]
    public async Task LostAnswer()
    {
        int lost = 0; world.Fault = (name, after, _) => name == "списать" && after && ++lost <= 2 ? throw new TimeoutException("ответ потерялся") : Task.CompletedTask;
        Start(); await Buy(41); await Finish(41, "confirmed"); Assert.True(world.Charged.Count == 1, $"банк увидел разные ключи: {string.Join(", ", world.Charged.Keys)}"); Assert.Equal(3, world.Log.Count(x => x.StartsWith("списать")));
    }

    [Theory(DisplayName = "6. Процесс убит в любом месте: другой доделал")]
    [InlineData(false)] [InlineData(true)]
    public async Task Killed(bool cancelled)
    {
        for (int point = 0; point < (cancelled ? 8 : 4); point++)
        {
            long id = 100 + point; int seat = 200 + point, at = 0; var killed = new TaskCompletionSource(); CancellationTokenSource? victim = null; int stopAt = point, concert = cancelled ? 3 : 1;
            await Sql("update concerts set cancelled = false");
            world.Fault = async (name, after, ct) =>
            {
                if (cancelled && name == "списать" && after) await Sql("update concerts set cancelled = true where id = 3");
                if (Interlocked.Increment(ref at) - 1 == stopAt) { victim!.Cancel(); killed.TrySetResult(); await Task.Delay(Timeout.Infinite, ct); }
            };
            var first = Start(1); victim = first.Stop; await Buy(id, seat, concert: concert); await killed.Task.WaitAsync(TimeSpan.FromSeconds(8)); await StopAsync(first);
            var second = Start(1); await Finish(id, cancelled ? "cancelled" : "confirmed"); await StopAsync(second);
            Assert.Equal(cancelled, !world.Seats.ContainsKey(seat)); Assert.Equal(cancelled ? point + 1 : 0, world.Refunded.Count); Assert.Equal(point + 1, world.Charged.Count);
        }
    }

    [Fact(DisplayName = "7. Возврат шесть раз не прошёл, и даже отказ не повод сдаться: повторяли всё реже, пока не вернули")]
    public async Task RefundRetries()
    {
        var tries = new List<double>(); var w = Stopwatch.StartNew(); world.Fault = async (name, after, _) => { if (name == "списать" && after) await Sql("update concerts set cancelled = true where id = 2"); if (name == "вернуть" && !after) { tries.Add(w.Elapsed.TotalSeconds); if (tries.Count <= 6) throw tries.Count % 2 == 0 ? new Refused("касса закрыта") : new IOException("связь оборвалась"); } };
        Start(); await Buy(41, concert: 2); await Finish(41, "cancelled", 30); Assert.Single(world.Refunded); Assert.Empty(world.Seats);
        var gaps = tries.Zip(tries.Skip(1), (a, b) => b - a).ToList(); Assert.True(gaps[5] > 3 * gaps[1], $"пауза должна расти, а было: {string.Join(", ", gaps.Select(g => $"{g:0.0} с"))}");
    }

    [Fact(DisplayName = "8. Три экземпляра и шестьдесят покупок: одну покупку не ведут двое")]
    public async Task Three()
    {
        for (int i = 1; i <= 60; i++) await Buy(i, seat: i);
        for (int i = 0; i < 3; i++) Start();
        for (var w = Stopwatch.StartNew(); await One<long>("select count(*) from orders where status = 'confirmed'") < 60; await Task.Delay(50)) Assert.True(w.Elapsed.TotalSeconds < 15, $"за 15 секунд готово {await One<long>("select count(*) from orders where status = 'confirmed'")} из 60");
        Assert.Equal(60, world.Charged.Count); Assert.True(world.Doubled == 0, $"одну и ту же покупку вели одновременно, раз: {world.Doubled}"); Assert.Equal(120, world.Log.Count);
    }

    [Fact(DisplayName = "9. Банк завис на одной покупке: остальные идут, база не занята, зависшую повторили")]
    public async Task OneHangs()
    {
        int hung = 0; world.Fault = (name, after, ct) => name == "списать" && !after && world.Seats[1] == 1 && !world.Seats.ContainsKey(2) && Interlocked.Increment(ref hung) == 1 ? Task.Delay(Timeout.Infinite, ct) : Task.CompletedTask;
        await Buy(1, seat: 1); Start(8); for (var w = Stopwatch.StartNew(); Volatile.Read(ref hung) == 0; await Task.Delay(20)) Assert.True(w.Elapsed.TotalSeconds < 5, "до банка так и не дошли");
        Assert.Equal(0L, await One<long>("select count(*) from pg_stat_activity where application_name = 'lab-saga' and state = 'idle in transaction'"));
        for (int i = 2; i <= 30; i++) await Buy(i, seat: i);
        for (var w = Stopwatch.StartNew(); await One<long>("select count(*) from orders where status = 'confirmed'") < 29; await Task.Delay(50)) Assert.True(w.Elapsed.TotalSeconds < 2.5, "одна зависшая покупка держит остальные");
        await Finish(1, "confirmed", 25); Assert.Equal(30, world.Charged.Count); await Task.Delay(500); Assert.True(world.Inside == 0, "зависший вызов так и висит, хотя покупку уже доделал другой: у вызова должен быть свой срок");
    }

    [Theory(DisplayName = "11. Обработчик замер дольше аренды и очнулся, когда покупку уже ведёт другой: он ничего не испортил")]
    [InlineData(true)] [InlineData(false)]
    public async Task Late(bool refused)
    {
        // Первый «списать» замирает и токен не слушает, как поток под сборкой мусора. Очнётся, только когда второй уже занят тем же шагом.
        int call = 0; var second = new TaskCompletionSource(); world.Fault = async (name, after, _) => { if (name != "списать" || after) return; if (Interlocked.Increment(ref call) == 1) { await second.Task.WaitAsync(TimeSpan.FromSeconds(8)); await Task.Delay(150); throw refused ? new Refused("банк передумал") : new IOException("связь оборвалась"); } if (call == 2) { second.TrySetResult(); await Task.Delay(500); } };
        Start(1); Start(1); await Buy(41); await second.Task.WaitAsync(TimeSpan.FromSeconds(8)); await Task.Delay(1200); await Finish(41, "confirmed"); Assert.Equal([18_000m], world.Charged.Values); Assert.Equal(41, world.Seats[12]); Assert.True(call == 2, $"списать звали {call} раза, хватило бы двух");
    }

    [Fact(DisplayName = "12. Сервер убит посреди приёма заказа: нет заказа, о котором забыли")]
    public async Task Accept()
    {
        // Заперта каждая таблица, кроме заказов и концертов. Кто пишет заказ отдельной командой, успеет только её.
        await using (var hold = await db.OpenConnectionAsync())
        {
            await using var t = await hold.BeginTransactionAsync();
            await using (var c = new NpgsqlCommand("do $$ declare t text; begin for t in select tablename from pg_tables where schemaname = 'public' and tablename not in ('orders', 'concerts') loop execute format('lock table %I in access exclusive mode', t); end loop; end $$", hold)) await c.ExecuteNonQueryAsync();
            using var kill = new CancellationTokenSource(700); try { await New().StartAsync(41, 1, 12, 18_000, kill.Token); } catch (Exception e) when (e is OperationCanceledException or NpgsqlException) { }
            await t.RollbackAsync();
        }
        Start(); long left = 1; for (var w = Stopwatch.StartNew(); left > 0 && w.Elapsed.TotalSeconds < 6; await Task.Delay(100)) left = await One<long>("select count(*) from orders where status = 'pending'");
        Assert.True(left == 0, "заказ в базе есть, а вести его некому: сервер упал между двумя записями");
    }

    [Fact(DisplayName = "10. Дважды нажали «купить», а застрявшие покупки видно")]
    public async Task TwiceAndStuck()
    {
        world.Fault = (name, _, _) => name == "списать" && world.Seats.ContainsKey(99) ? throw new IOException("банк лежит") : Task.CompletedTask;
        Start(); await Buy(41); await Buy(41); await Finish(41, "confirmed"); Assert.Single(world.Charged);
        await Buy(42, seat: 99); await Task.Delay(1500);
        Assert.Equal([42L], await New().StuckAsync(TimeSpan.FromSeconds(1), default)); Assert.Empty(await New().StuckAsync(TimeSpan.FromHours(1), default));
    }
}
