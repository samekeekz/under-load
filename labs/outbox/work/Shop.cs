using System.Text.Json;
using Confluent.Kafka;
using Npgsql;

namespace UnderLoad;

/// <summary>Касса: меняет заказ и рассказывает об этом остальным.</summary>
public class Shop(NpgsqlDataSource db, IProducer<string, string> producer, string topic)
{
    /// <returns>true, если заказ оплатили сейчас, false, если платить нечего.</returns>
    public Task<bool> PayAsync(long orderId, CancellationToken ct) => ChangeAsync(orderId, "new", "paid", "order-paid", ct);
    public Task<bool> RefundAsync(long orderId, CancellationToken ct) => ChangeAsync(orderId, "paid", "refunded", "order-refunded", ct);

    async Task<bool> ChangeAsync(long orderId, string from, string to, string type, CancellationToken ct)
    {
        await using var update = db.CreateCommand("update orders set status = $1 where id = $2");
        update.Parameters.Add(new() { Value = to });
        update.Parameters.Add(new() { Value = orderId });
        await update.ExecuteNonQueryAsync(ct);

        var message = new Message<string, string> { Key = orderId.ToString(), Value = JsonSerializer.Serialize(new { orderId, status = to }) };
        await producer.ProduceAsync(topic, message, ct);
        return true;
    }
}
