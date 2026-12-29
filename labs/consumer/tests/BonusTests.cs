using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Confluent.Kafka;
using Confluent.Kafka.Admin;
using Npgsql;
using UnderLoad;

public class BonusTests : IAsyncLifetime
{
    static readonly string Pg = Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab";
    static readonly string Kafka = Environment.GetEnvironmentVariable("LAB_KAFKA") ?? "127.0.0.1:19092";
    readonly NpgsqlDataSource admin = NpgsqlDataSource.Create(Pg);
    // Служба ждёт базу не дольше секунды: так устроены и настоящие настройки.
    readonly NpgsqlDataSource db = NpgsqlDataSource.Create(Pg + ";Command Timeout=1;Timeout=3");
    readonly Settings settings; readonly IAdminClient kafka; readonly IProducer<string, string> producer;
    readonly List<(CancellationTokenSource Stop, Task Work)> running = [];

    public BonusTests()
    {
        var id = Guid.NewGuid().ToString("n")[..8]; settings = new(Kafka, "orders-" + id, "orders-dlq-" + id, "bonus-" + id);
        kafka = new AdminClientBuilder(new AdminClientConfig { BootstrapServers = Kafka }).SetLogHandler((_, _) => { }).Build();
        producer = new ProducerBuilder<string, string>(new ProducerConfig { BootstrapServers = Kafka, Acks = Acks.All }).SetLogHandler((_, _) => { }).Build();
    }
    public async Task InitializeAsync()
    {
        using var schema = new StreamReader(typeof(BonusTests).Assembly.GetManifestResourceStream("schema.sql")!);
        await Sql("drop schema public cascade; create schema public;" + await schema.ReadToEndAsync());
        await Sql("insert into accounts select i, 0 from generate_series(1, 50) i");
        await kafka.CreateTopicsAsync([new() { Name = settings.Topic, NumPartitions = 4, ReplicationFactor = 1 }, new() { Name = settings.DeadLetters, NumPartitions = 1, ReplicationFactor = 1 }]);
    }
    public async Task DisposeAsync()
    {
        foreach (var r in running.ToList()) await StopAsync(r);
        try { await kafka.DeleteTopicsAsync([settings.Topic, settings.DeadLetters]); } catch (DeleteTopicsException) { }
        producer.Dispose(); kafka.Dispose(); await db.DisposeAsync(); await admin.DisposeAsync();
    }

    (CancellationTokenSource Stop, Task Work) Start(Settings? other = null) { var stop = new CancellationTokenSource(); var r = (stop, Task.Run(() => new BonusConsumer(other ?? settings, db).RunAsync(stop.Token))); running.Add(r); return r; }
    async Task StopAsync((CancellationTokenSource Stop, Task Work) r) { running.Remove(r); r.Stop.Cancel(); try { await r.Work.WaitAsync(TimeSpan.FromSeconds(10)); } catch (OperationCanceledException) { } }
    async Task Sql(string sql) { await using var c = admin.CreateCommand(sql); await c.ExecuteNonQueryAsync(); }
    async Task<T> One<T>(string sql) { await using var c = admin.CreateCommand(sql); return (T)(await c.ExecuteScalarAsync())!; }
    Task<long> Total() => One<long>("select sum(bonus) from accounts");
    static OrderEvent Event(long order, string status = "paid", int bonus = 50) => new(Guid.NewGuid(), order, (int)(order % 50) + 1, status, bonus);
    Task Send(params OrderEvent[] events) => Task.WhenAll(events.Select(e => producer.ProduceAsync(settings.Topic, new() { Key = $"order-{e.OrderId}", Value = JsonSerializer.Serialize(e, JsonSerializerOptions.Web) })));
    async Task Until(Func<Task<bool>> ready, int seconds, Func<Task<string>> why) { for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < seconds; await Task.Delay(50)) if (await ready()) return; Assert.Fail(await why()); }
    Task Expect(long total, int seconds = 15) => Until(async () => await Total() == total, seconds, async () => $"бонусов {await Total()}, а должно быть {total}");
    List<ConsumeResult<string, byte[]>> Dead()
    {
        using var c = new ConsumerBuilder<string, byte[]>(new ConsumerConfig { BootstrapServers = Kafka, GroupId = "look-" + Guid.NewGuid(), EnablePartitionEof = true }).SetLogHandler((_, _) => { }).Build();
        c.Assign(new TopicPartitionOffset(settings.DeadLetters, 0, Offset.Beginning)); var all = new List<ConsumeResult<string, byte[]>>();
        for (var w = Stopwatch.StartNew(); w.Elapsed.TotalSeconds < 5;) { var r = c.Consume(500); if (r is null) continue; if (r.IsPartitionEOF) break; all.Add(r); }
        return all;
    }

    /// <summary>Пока идёт action, база не отвечает: таблицы заперты.</summary>
    async Task Silence(Func<Task> action)
    {
        await using var link = await admin.OpenConnectionAsync(); await using var tx = await link.BeginTransactionAsync();
        await using (var c = new NpgsqlCommand("lock table accounts, orders in access exclusive mode", link, tx)) await c.ExecuteNonQueryAsync();
        await action(); await tx.RollbackAsync();
    }

    [Fact(DisplayName = "1. Сто оплат: каждому начислено один раз")]
    public async Task Simple() { Start(); await Send([.. Enumerable.Range(1, 100).Select(i => Event(i))]); await Expect(5000); }

    [Fact(DisplayName = "2. Одно событие пришло трижды: бонусы начислены один раз")]
    public async Task Duplicates()
    {
        var e = Event(7); Start(); await Send(e, e, e, Event(8)); await Expect(100);
        await Task.Delay(500); Assert.Equal(100, await Total());
    }

    [Fact(DisplayName = "3. Группа начала читать с начала: ничего не изменилось")]
    public async Task Replay()
    {
        var first = Start(); await Send([.. Enumerable.Range(1, 40).Select(i => Event(i))]); await Expect(2000); await StopAsync(first);
        var start = Enumerable.Range(0, 4).Select(p => new TopicPartitionOffset(settings.Topic, p, 0)).ToList();
        await kafka.AlterConsumerGroupOffsetsAsync([new ConsumerGroupTopicPartitionOffsets(settings.Group, start)]);
        Start(); await Send(Event(41)); await Expect(2050);
        await Task.Delay(700); Assert.Equal(2050, await Total());
    }

    [Fact(DisplayName = "4. Сломанные сообщения ушли в DLQ с причиной и адресом, остальные обработаны")]
    public async Task Poison()
    {
        Start();
        byte[] junk = [0xFF, 0xFE, .. "{ сломано"u8], half = [.. """{ "eventId": "0b0e0a5e-3f3b-4b52-9d0c-6f6a3b1a0001", "orderId": 1, "userId": 2 }"""u8];   // не UTF-8; нет статуса и бонусов
        using var raw = new DependentProducerBuilder<string, byte[]>(producer.Handle).Build(); var sent = new List<string>();
        foreach (var value in new[] { junk, half }) { var at = await raw.ProduceAsync(settings.Topic, new() { Key = "order-1", Value = value }); sent.Add($"{at.Topic}/{at.Partition.Value}/{at.Offset.Value}"); }
        await Send(Event(1), Event(2), Event(3));
        await Expect(150);
        List<ConsumeResult<string, byte[]>> dead = []; await Until(() => { dead = Dead(); return Task.FromResult(dead.Count >= 2); }, 10, () => Task.FromResult($"в DLQ сообщений: {dead.Count}, а сломаны два"));
        Assert.Equal(2, dead.Count); Assert.True(junk.AsSpan().SequenceEqual(dead[0].Message.Value), "байты сообщения изменились по дороге в DLQ"); Assert.Equal("order-1", dead[0].Message.Key);
        Assert.All(dead, d => { Assert.True(d.Message.Headers.TryGetLastBytes("error", out var why) && why.Length > 0, "нет заголовка error"); });
        Assert.Equal(sent, dead.Select(d => d.Message.Headers.TryGetLastBytes("source", out var from) ? Encoding.UTF8.GetString(from) : "нет заголовка source"));
    }

    [Fact(DisplayName = "5. База молчала двенадцать секунд: дождались, ничего не потеряли и не выбросили")]
    public async Task DatabaseDown()
    {
        Start(settings with { MaxPollMs = 6000 }); await Send(Event(1)); await Expect(50);   // кто молчит дольше шести секунд, того исключают
        await Silence(async () =>
        {
            await Send([.. Enumerable.Range(2, 20).Select(i => Event(i))]); await Task.Delay(11_000);
            var group = (await kafka.DescribeConsumerGroupsAsync([settings.Group])).ConsumerGroupDescriptions[0];
            Assert.True(group.Members.Count == 1, "группа решила, что обработчик завис: пока ждёшь базу, зови Consume");
            await Task.Delay(1000);
        });
        await Expect(50 * 21, 20); Assert.Empty(Dead());
    }

    [Fact(DisplayName = "6. Обработчик остановили: сосед подхватил за секунды, ничего не посчитано дважды")]
    public async Task HandOver()
    {
        var a = Start(); Start(); await Send([.. Enumerable.Range(1, 200).Select(i => Event(i))]); await Expect(10_000, 25);
        await StopAsync(a); await Send([.. Enumerable.Range(201, 200).Select(i => Event(i))]);
        await Expect(20_000, 12);
    }

    [Fact(DisplayName = "7. События заказа применены по порядку, даже после перезапуска")]
    public async Task Order()
    {
        string[] way = ["created", "paid", "used"]; var a = Start();
        foreach (var status in way) await Send([.. Enumerable.Range(1, 60).Select(i => Event(i, status, status == "paid" ? 10 : 0))]);
        await Task.Delay(300); await StopAsync(a); Start();
        await Expect(600);
        await Until(async () => await One<long>("select count(*) from orders where status = 'used'") == 60, 10, async () => $"в конце пути {await One<long>("select count(*) from orders where status = 'used'")} заказов из 60");
    }

    [Fact(DisplayName = "8. Остановили посреди работы: недоделанное не отмечено готовым")]
    public async Task StoppedHalfway()
    {
        var a = Start(); await Send(Event(1)); await Expect(50);
        await Silence(async () => { await Send([.. Enumerable.Range(2, 8).Select(i => Event(i))]); await Task.Delay(1500); await StopAsync(a); });
        Start(); await Expect(50 * 9, 12);
    }

    [Fact(DisplayName = "9. Пока база молчала, сосед ушёл: его партиции дочитаны без потерь")]
    public async Task NeighbourLeft()
    {
        Start(); var b = Start(); await Send([.. Enumerable.Range(1, 40).Select(i => Event(i))]); await Expect(2000, 25);
        await Silence(async () =>
        {
            await Send([.. Enumerable.Range(41, 80).Select(i => Event(i))]); await Task.Delay(2500); await StopAsync(b); await Task.Delay(9000);
        });
        await Send([.. Enumerable.Range(121, 40).Select(i => Event(i))]); await Expect(50 * 160, 25);
    }

    [Fact(DisplayName = "10. Пока база молчала, пришли соседи и забрали партиции: никто не упал")]
    public async Task NeighboursCame()
    {
        var a = Start(); await Send(Event(1)); await Expect(50); int sent = 1;
        for (int round = 0; round < 2; round++)
        {
            List<(CancellationTokenSource Stop, Task Work)> others = [];
            await Silence(async () => { await Send([.. Enumerable.Range(sent + 1, 40).Select(i => Event(i))]); sent += 40; await Task.Delay(1500); for (int i = 0; i < 3; i++) others.Add(Start()); await Task.Delay(7000); });
            await Expect(50 * sent, 25);
            foreach (var one in others.Prepend(a)) Assert.False(one.Work.IsFaulted, "обработчик упал: " + one.Work.Exception?.InnerException?.Message);
            foreach (var one in others) await StopAsync(one);
        }
    }

    [Fact(DisplayName = "11. Номер события и работа записаны вместе: сбой в любом из мест не оставляет половину")]
    public async Task Together()
    {
        await Sql("create function no() returns trigger language plpgsql as $$ begin raise exception 'сбой в миг commit' using errcode = '40001'; end $$");
        Start(); await Send(Event(1)); await Expect(50);
        // Сбой у бонусов: номер события не должен остаться, иначе бонусы пропадут навсегда.
        await Sql("create constraint trigger t after update on accounts deferrable initially deferred for each row execute function no()");
        await Send(Event(2)); await Task.Delay(1500); await Sql("drop trigger t on accounts"); await Expect(100);
        // Сбой там, где лежат номера: бонусы не должны остаться, иначе повтор начислит их ещё раз.
        var others = new List<string>(); await using (var q = admin.CreateCommand("select tablename::text from pg_tables where schemaname = 'public' and tablename not in ('accounts', 'orders')")) await using (var r = await q.ExecuteReaderAsync()) while (await r.ReadAsync()) others.Add(r.GetString(0));
        foreach (var table in others) await Sql($"create constraint trigger t after insert or update on {table} deferrable initially deferred for each row execute function no()");
        await Send(Event(3)); await Task.Delay(1500); if (others.Count > 0) Assert.Equal(100, await Total());
        foreach (var table in others) await Sql($"drop trigger t on {table}");
        await Expect(150); await Task.Delay(500); Assert.Equal(150, await Total()); Assert.Empty(Dead());
    }
}
