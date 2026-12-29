using System.Text.Json;
using Confluent.Kafka;
using Npgsql;

namespace UnderLoad;

/// <summary>Касса: меняет заказ и рассказывает об этом остальным.</summary>
public class Shop(NpgsqlDataSource db, IProducer<string, string> producer, string topic)
{
    public Task<bool> PayAsync(long orderId, CancellationToken ct) => ChangeAsync(orderId, "new", "paid", "order-paid", ct);
    public Task<bool> RefundAsync(long orderId, CancellationToken ct) => ChangeAsync(orderId, "paid", "refunded", "order-refunded", ct);

    // Одна команда: либо изменились обе таблицы, либо ни одна. Kafka здесь не нужна.
    async Task<bool> ChangeAsync(long orderId, string from, string to, string type, CancellationToken ct)
    {
        await using var change = db.CreateCommand("""
            with changed as (update orders set status = $1 where id = $2 and status = $3 returning id)
            insert into outbox (key, type, payload) select id::text, $4, $5 from changed
            """);
        foreach (object value in new object[] { to, orderId, from, type, JsonSerializer.Serialize(new { orderId, status = to }) }) change.Parameters.Add(new() { Value = value });
        return await change.ExecuteNonQueryAsync(ct) > 0;
    }
}
