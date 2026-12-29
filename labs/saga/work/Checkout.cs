using Npgsql;

namespace UnderLoad;

/// <summary>Покупка через три сервиса: места, банк и наша база.</summary>
/// <param name="lease">На сколько обработчик берёт покупку себе. Молчит дольше: её забирает другой.</param>
public class Checkout(NpgsqlDataSource db, ISeats seats, IBank bank, TimeSpan lease)
{
    /// <summary>Принять заказ и сразу ответить. Остальное сделает RunAsync.</summary>
    public async Task StartAsync(long orderId, int concertId, int seat, decimal amount, CancellationToken ct)
    {
        await using var insert = db.CreateCommand("insert into orders (id, concert_id, seat, amount) values ($1, $2, $3, $4)");
        foreach (var value in new object[] { orderId, concertId, seat, amount }) insert.Parameters.Add(new() { Value = value });
        await insert.ExecuteNonQueryAsync(ct);

        await seats.HoldAsync(orderId, seat, ct);
        await bank.ChargeAsync(Guid.NewGuid().ToString(), amount, ct);

        await using var confirm = db.CreateCommand("update orders set status = 'confirmed' where id = $1");
        confirm.Parameters.Add(new() { Value = orderId });
        await confirm.ExecuteNonQueryAsync(ct);
    }

    /// <summary>Работает в каждом экземпляре сервиса, пока его не остановят: доводит покупки до конца.</summary>
    public async Task RunAsync(CancellationToken stop)
    {
        await Task.Delay(Timeout.Infinite, stop);
    }

    /// <summary>Номера заказов, которые тянутся дольше срока: для графика и дежурного.</summary>
    public Task<List<long>> StuckAsync(TimeSpan olderThan, CancellationToken ct) => Task.FromResult(new List<long>());
}
