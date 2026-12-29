using System.Diagnostics;
using System.Text;
using Confluent.Kafka;
using Confluent.Kafka.Admin;
using Npgsql;
using UnderLoad;

public class OutboxTests : IAsyncLifetime
{
    static readonly string Pg = Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab";
    static readonly string Kafka = Environment.GetEnvironmentVariable("LAB_KAFKA") ?? "127.0.0.1:19092";
    readonly NpgsqlDataSource db = NpgsqlDataSource.Create(Pg);
    readonly string topic = "orders-" + Guid.NewGuid().ToString("n")[..8];
    readonly IAdminClient admin = new AdminClientBuilder(new AdminClientConfig { BootstrapServers = Kafka }).SetLogHandler((_, _) => { }).Build();
    readonly IProducer<string, string> good = New(Kafka), slow = New(Kafka, 500), dead = New("127.0.0.1:19399");
    readonly List<(CancellationTokenSource Stop, Task Work)> running = [];
    static IProducer<string, string> New(string at, int linger = 5) => new ProducerBuilder<string, string>(new ProducerConfig { BootstrapServers = at, LingerMs = linger, Acks = Acks.All, EnableIdempotence = true, MessageTimeoutMs = 3000 }).SetLogHandler((_, _) => { }).SetErrorHandler((_, _) => { }).Build();
    record Seen(string Key, string Type, string Id, string Value);

    public async Task InitializeAsync()
    {
        using var schema = new StreamReader(typeof(OutboxTests).Assembly.GetManifestResourceStream("schema.sql")!);
        await Sql("drop schema public cascade; create schema public;" + await schema.ReadToEndAsync());
        await Sql("insert into orders select i, 'new', 5000 from generate_series(1, 1000) i");
        await admin.CreateTopicsAsync([new() { Name = topic, NumPartitions = 3, ReplicationFactor = 1 }]);
    }
    public async Task DisposeAsync()
    {
        foreach (var r in running.ToList()) await StopAsync(r);
        try { await admin.DeleteTopicsAsync([topic]); } catch (DeleteTopicsException) { }
        good.Dispose(); slow.Dispose(); dead.Dispose(); admin.Dispose(); await db.DisposeAsync();
    }
    (CancellationTokenSource, Task) Start(IProducer<string, string>? producer = null) { var stop = new CancellationTokenSource(); var r = (stop, Task.Run(() => new Relay(db, producer ?? good, topic).RunAsync(stop.Token))); running.Add(r); return r; }
    async Task StopAsync((CancellationTokenSource Stop, Task Work) r) { running.Remove(r); r.Stop.Cancel(); try { await r.Work.WaitAsync(TimeSpan.FromSeconds(10)); } catch (OperationCanceledException) { } }
    async Task Sql(string sql) { await using var c = db.CreateCommand(sql); await c.ExecuteNonQueryAsync(); }
    async Task<T> One<T>(string sql) { await using var c = db.CreateCommand(sql); return (T)(await c.ExecuteScalarAsync())!; }
    Shop Shop(IProducer<string, string>? producer = null) => new(db, producer ?? dead, topic);   // кассе Kafka не нужна, поэтому по умолчанию она недоступна

    List<Seen> Topic()
    {
        using var c = new ConsumerBuilder<string, string>(new ConsumerConfig { BootstrapServers = Kafka, GroupId = "look-" + Guid.NewGuid(), EnablePartitionEof = true }).SetLogHandler((_, _) => { }).Build();
        c.Assign(Enumerable.Range(0, 3).Select(p => new TopicPartitionOffset(topic, p, Offset.Beginning))); var all = new List<Seen>(); var ends = 0;
        string Head(Message<string, string> m, string name) => m.Headers is { } h && h.TryGetLastBytes(name, out var b) ? Encoding.UTF8.GetString(b) : "";
        for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < 5 && ends < 3;) { var r = c.Consume(300); if (r is null) continue; if (r.IsPartitionEOF) ends++; else all.Add(new(r.Message.Key, Head(r.Message, "type"), Head(r.Message, "event-id"), r.Message.Value)); }
        return all;
    }
    async Task<List<Seen>> Expect(int count, int seconds = 15)
    {
        var seen = new List<Seen>(); for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < seconds; await Task.Delay(150)) if ((seen = Topic()).Count >= count) break;
        Assert.True(seen.Count == count, $"событий в теме {seen.Count}, а должно быть {count}"); return seen;
    }

    [Fact(DisplayName = "1. Kafka лежит, а оплата проходит сразу, и событие сохранено")]
    public async Task PayWithoutKafka()
    {
        var watch = Stopwatch.StartNew();
        Assert.True(await Shop().PayAsync(1, default));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(1), $"покупатель ждал {watch.Elapsed.TotalSeconds:f1} с");
        Assert.Equal("paid", await One<string>("select status from orders where id = 1"));
        Assert.Equal("1 order-paid", await One<string>("select string_agg(key || ' ' || type, ',') from outbox where sent_at is null"));
    }

    [Fact(DisplayName = "2. Событие не записалось: заказ тоже не изменился")]
    public async Task Together()
    {
        await Sql("alter table outbox add constraint no_seventh check (key <> '7')");
        await Assert.ThrowsAnyAsync<Exception>(() => Shop().PayAsync(7, default));
        Assert.Equal("new", await One<string>("select status from orders where id = 7"));
    }

    [Fact(DisplayName = "3. Двадцать раз нажали «оплатить»: одна оплата, одно событие")]
    public async Task Once()
    {
        var shop = Shop(); var paid = await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => Task.Run(() => shop.PayAsync(5, default))));
        Assert.Equal(1, paid.Count(x => x)); Assert.Equal(1L, await One<long>("select count(*) from outbox"));
        Assert.False(await shop.PayAsync(100_500, default));
    }

    [Fact(DisplayName = "4. Отправитель донёс всё: ключ, вид и постоянный номер события")]
    public async Task Delivered()
    {
        Start(); var shop = Shop(); for (int i = 1; i <= 30; i++) await shop.PayAsync(i, default);
        var seen = await Expect(30); Assert.Equal(Enumerable.Range(1, 30).Select(i => i.ToString()).Order(), seen.Select(x => x.Key).Order());
        Assert.All(seen, x => { Assert.Equal("order-paid", x.Type); Assert.True(Guid.TryParse(x.Id, out _), "нет заголовка event-id"); });
        Assert.Equal(30, seen.Select(x => x.Id).Distinct().Count());
        await Task.Delay(500); Assert.Equal(0L, await One<long>("select count(*) from outbox where sent_at is null"));
    }

    [Fact(DisplayName = "5. Kafka не отвечала: ничего не помечено отправленным, потом всё ушло")]
    public async Task KafkaBack()
    {
        var shop = Shop(); for (int i = 1; i <= 10; i++) await shop.PayAsync(i, default);
        var blind = Start(dead); await Task.Delay(4500); Assert.False(blind.Item2.IsFaulted, "отправитель упал: " + blind.Item2.Exception?.InnerException?.Message);
        Assert.Equal(10L, await One<long>("select count(*) from outbox where sent_at is null"));
        await StopAsync(blind); Start(); await Expect(10);
    }

    [Fact(DisplayName = "6. Транзакция с меньшим номером завершилась позже: её событие не забыли")]
    public async Task LateCommit()
    {
        Start(); await using var link = await db.OpenConnectionAsync(); await using var tx = await link.BeginTransactionAsync();
        await using (var c = new NpgsqlCommand("insert into outbox (key, type, payload) values ('500', 'order-paid', '{}')", link, tx)) await c.ExecuteNonQueryAsync();
        var shop = Shop(); for (int i = 1; i <= 5; i++) await shop.PayAsync(i, default);
        await Expect(5); await tx.CommitAsync();
        Assert.Contains(await Expect(6), x => x.Key == "500");
    }

    [Fact(DisplayName = "7. Три отправителя сразу: без дублей, и возврат не обогнал оплату")]
    public async Task ThreeRelays()
    {
        var shop = Shop();
        for (int block = 0; block < 5; block++)   // оплаты и возвраты блоками по 80: возврат попадёт в следующую сотню после своей оплаты
        {
            var orders = Enumerable.Range(block * 80 + 1, 80).ToList();
            await Task.WhenAll(orders.Select(i => Task.Run(() => shop.PayAsync(i, default)))); await Task.WhenAll(orders.Select(i => Task.Run(() => shop.RefundAsync(i, default))));
        }
        Start(slow); await Task.Delay(300); Start(); Start();   // первый отправитель медленный: у него такая сеть
        var seen = await Expect(800, 30);
        Assert.All(seen.GroupBy(x => x.Key), g => Assert.Equal(["order-paid", "order-refunded"], g.Select(x => x.Type)));
    }

    [Fact(DisplayName = "8. Двадцать тысяч событий накопилось: разобрали за секунды")]
    public async Task Backlog()
    {
        await Sql("insert into outbox (key, type, payload) select (i % 50)::text, 'order-paid', '{}' from generate_series(1, 20000) i");
        Start(); for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < 25; await Task.Delay(100)) if (await One<long>("select count(*) from outbox where sent_at is null") == 0) break;
        Assert.Equal(0L, await One<long>("select count(*) from outbox where sent_at is null")); await Expect(20_000, 10);
    }

    [Fact(DisplayName = "9. Отправленное давно удаляется, неотправленное никогда")]
    public async Task Cleaned()
    {
        await Sql("insert into outbox (key, type, payload, created_at, sent_at) select '1', 'order-paid', '{}', now() - interval '9 days', now() - interval '8 days' from generate_series(1, 20)");
        await Sql("insert into outbox (key, type, payload, created_at) values ('2', 'order-paid', '{}', now() - interval '9 days')");
        Start(); await Expect(1);
        for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < 5; await Task.Delay(100)) if (await One<long>("select count(*) from outbox where sent_at < now() - interval '7 days'") == 0) return;
        Assert.Fail("строки, отправленные восемь дней назад, всё ещё в таблице");
    }

    [Fact(DisplayName = "10. Одно событие больше предела Kafka: остальные ушли по одному разу, а оно не потеряно")]
    public async Task TooBig()
    {
        await Sql("insert into outbox (key, type, payload) select i::text, 'order-paid', case when i = 7 then repeat('x', 1500000) else '{}' end from generate_series(1, 20) i");
        Start(); await Expect(19); await Task.Delay(3000); await Expect(19);
        Assert.Equal("7", await One<string>("select string_agg(key, ',') from outbox where sent_at is null"));
    }
}
