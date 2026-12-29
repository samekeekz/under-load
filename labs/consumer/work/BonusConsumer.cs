using System.Text.Json;
using Confluent.Kafka;
using Npgsql;

namespace UnderLoad;

public record OrderEvent(Guid EventId, long OrderId, int UserId, string Status, int Bonus);
public record Settings(string Kafka, string Topic, string DeadLetters, string Group, int MaxPollMs = 300_000);

/// <summary>Служба бонусов: читает события заказов, помнит статус заказа и начисляет бонусы за оплату.</summary>
public class BonusConsumer(Settings settings, NpgsqlDataSource db)
{
    public async Task RunAsync(CancellationToken stop)
    {
        var config = new ConsumerConfig
        {
            BootstrapServers = settings.Kafka, GroupId = settings.Group, AutoOffsetReset = AutoOffsetReset.Earliest,
            MaxPollIntervalMs = settings.MaxPollMs, SessionTimeoutMs = Math.Min(45_000, settings.MaxPollMs),   // тест сжимает срок до шести секунд
        };
        using var consumer = new ConsumerBuilder<string, string>(config).Build();
        consumer.Subscribe(settings.Topic);
        while (!stop.IsCancellationRequested)
        {
            var record = consumer.Consume(100);
            if (record is null) continue;
            try
            {
                var e = JsonSerializer.Deserialize<OrderEvent>(record.Message.Value, JsonSerializerOptions.Web)!;
                await HandleAsync(e, stop);
            }
            catch (Exception error)
            {
                Console.WriteLine($"не обработано: {error.Message}");
            }
        }
    }

    async Task HandleAsync(OrderEvent e, CancellationToken stop)
    {
        await using var order = db.CreateCommand("insert into orders values ($1, $2) on conflict (order_id) do update set status = $2");
        order.Parameters.Add(new() { Value = e.OrderId });
        order.Parameters.Add(new() { Value = e.Status });
        await order.ExecuteNonQueryAsync(stop);
        if (e.Status != "paid") return;

        await using var bonus = db.CreateCommand("update accounts set bonus = bonus + $1 where user_id = $2");
        bonus.Parameters.Add(new() { Value = e.Bonus });
        bonus.Parameters.Add(new() { Value = e.UserId });
        await bonus.ExecuteNonQueryAsync(stop);
    }
}
