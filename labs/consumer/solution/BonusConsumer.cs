using System.Text;
using System.Text.Json;
using Confluent.Kafka;
using Npgsql;

namespace UnderLoad;

public record OrderEvent(Guid EventId, long OrderId, int UserId, string Status, int Bonus);
public record Settings(string Kafka, string Topic, string DeadLetters, string Group, int MaxPollMs = 300_000);

/// <summary>Служба бонусов: читает события заказов, помнит статус заказа и начисляет бонусы за оплату.</summary>
public class BonusConsumer(Settings settings, NpgsqlDataSource db)
{
    static readonly JsonSerializerOptions Strict = new(JsonSerializerDefaults.Web) { RespectRequiredConstructorParameters = true, RespectNullableAnnotations = true };

    public async Task RunAsync(CancellationToken stop)
    {
        var config = new ConsumerConfig
        {
            BootstrapServers = settings.Kafka, GroupId = settings.Group, AutoOffsetReset = AutoOffsetReset.Earliest,
            PartitionAssignmentStrategy = PartitionAssignmentStrategy.CooperativeSticky,
            MaxPollIntervalMs = settings.MaxPollMs, SessionTimeoutMs = Math.Min(45_000, settings.MaxPollMs),
            EnableAutoOffsetStore = false,   // автомат фиксирует только то, что мы сами отметили сделанным
        };
        // Байты, а не строки: сломанное сообщение должно попасть в DLQ ровно таким, каким пришло.
        using var consumer = new ConsumerBuilder<byte[], byte[]>(config).Build();
        using var dead = new ProducerBuilder<byte[], byte[]>(new ProducerConfig { BootstrapServers = settings.Kafka, Acks = Acks.All, EnableIdempotence = true }).Build();
        consumer.Subscribe(settings.Topic);
        try
        {
            while (!stop.IsCancellationRequested)
            {
                var record = consumer.Consume(100);
                if (record is null) continue;
                await HandleUntilDoneAsync(consumer, dead, record, stop);
                // Пока мы ждали базу, партицию могли отдать соседу. Тогда отмечать нечего: он прочитает событие сам.
                if (consumer.Assignment.Contains(record.TopicPartition)) consumer.StoreOffset(record);
            }
        }
        catch (OperationCanceledException) { }   // остановка: недоделанное не отмечено и придёт снова
        finally { consumer.Close(); }            // фиксирует отмеченное и сразу отдаёт партиции
    }

    /// <summary>Возвращается, когда событие обработано или лежит в DLQ. Пока лежит база, ждёт.</summary>
    async Task HandleUntilDoneAsync(IConsumer<byte[], byte[]> consumer, IProducer<byte[], byte[]> dead, ConsumeResult<byte[], byte[]> record, CancellationToken stop)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                var e = JsonSerializer.Deserialize<OrderEvent>(record.Message.Value, Strict) ?? throw new JsonException("пустое событие");
                await HandleAsync(e, stop);
                return;
            }
            catch (NpgsqlException e) when (DatabaseIsToBlame(e))
            {
                await WaitAsync(consumer, TimeSpan.FromMilliseconds(Math.Min(5000, 200 << Math.Min(attempt, 5))), stop);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                var headers = new Headers(); foreach (var h in record.Message.Headers ?? []) headers.Add(h.Key, h.GetValueBytes());
                headers.Add("error", Encoding.UTF8.GetBytes($"{e.GetType().Name}: {e.Message}"));
                headers.Add("source", Encoding.UTF8.GetBytes($"{record.Topic}/{record.Partition.Value}/{record.Offset.Value}"));
                await dead.ProduceAsync(settings.DeadLetters, new() { Key = record.Message.Key, Value = record.Message.Value, Headers = headers }, stop);
                return;
            }
        }
    }

    // Кроме обрывов и таймаутов: запрос прервали по statement_timeout (57014), после переключения база стала только для чтения (25006).
    static bool DatabaseIsToBlame(NpgsqlException e) =>
        e.IsTransient || e.InnerException is TimeoutException or IOException || e is PostgresException { SqlState: "57014" or "25006" };

    /// <summary>Ждём, но продолжаем звать Consume: иначе группа решит, что мы зависли.</summary>
    static async Task WaitAsync(IConsumer<byte[], byte[]> consumer, TimeSpan time, CancellationToken stop)
    {
        for (var until = DateTime.UtcNow + time; DateTime.UtcNow < until; await Task.Delay(50, stop))
        {
            consumer.Pause(consumer.Assignment);   // каждый раз заново: сосед ушёл, и его партиции пришли к нам без паузы
            if (consumer.Consume(0) is { } early) consumer.Seek(early.TopicPartitionOffset);   // успели прочитать лишнее: вернёмся к нему
        }
        consumer.Resume(consumer.Assignment);
    }

    async Task HandleAsync(OrderEvent e, CancellationToken stop)
    {
        await using var link = await db.OpenConnectionAsync(stop);
        await using var tx = await link.BeginTransactionAsync(stop);
        if (await Run("insert into inbox (event_id) values ($1) on conflict do nothing", e.EventId) == 0) return;   // уже было
        await Run("insert into orders values ($1, $2) on conflict (order_id) do update set status = $2", e.OrderId, e.Status);
        if (e.Status == "paid" && await Run("update accounts set bonus = bonus + $1 where user_id = $2", e.Bonus, e.UserId) == 0)
            throw new InvalidOperationException($"нет покупателя {e.UserId}");
        await tx.CommitAsync(stop);

        async Task<int> Run(string sql, params object[] args)
        {
            await using var command = new NpgsqlCommand(sql, link, tx);
            foreach (var a in args) command.Parameters.Add(new() { Value = a });
            return await command.ExecuteNonQueryAsync(stop);
        }
    }
}
