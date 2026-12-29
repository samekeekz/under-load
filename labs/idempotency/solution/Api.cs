using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace UnderLoad;

public record BuyRequest(int ConcertId, int Seats);
public record OrderReply(int Id, int ConcertId, int Seats, decimal Total, string Receipt);

public static class Api
{
    public static WebApplication Build(NpgsqlDataSource db, IBank bank)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Services.AddProblemDetails();
        var app = builder.Build();
        app.UseExceptionHandler();
        app.MapPost("/orders", (BuyRequest buy, HttpContext http) => BuyAsync(db, bank, buy, http));
        return app;
    }

    // Три шага, и после каждого можно упасть:
    // 1. одной транзакцией записали намерение и заняли места;
    // 2. списали деньги с ключом, который зависит только от заказа;
    // 3. отметили оплату.
    // Повтор находит заказ по ключу и продолжает с того места, где остановились.
    static async Task<IResult> BuyAsync(NpgsqlDataSource db, IBank bank, BuyRequest buy, HttpContext http)
    {
        var key = http.Request.Headers["Idempotency-Key"].ToString();
        if (key == "") return Results.Problem("Нужен заголовок Idempotency-Key", statusCode: 400);
        if (buy.Seats < 1) return Results.Problem("Нужно хотя бы одно место", statusCode: 400);

        if (!await ReserveAsync(db, key, buy)) return Results.Problem("Мест нет", statusCode: 409);

        var order = await FindAsync(db, key);
        if (order.ConcertId != buy.ConcertId || order.Seats != buy.Seats)
            return Results.Problem("Этот ключ уже использован для другого заказа", statusCode: 422);

        var receipt = order.Receipt;
        if (receipt is null)
        {
            // Уход покупателя оплату не отменяет: деньги могли уже списаться.
            try { receipt = await bank.ChargeAsync($"order-{order.Id}", order.Total, CancellationToken.None); }
            catch (TimeoutException)
            {
                http.Response.Headers.RetryAfter = "1";
                return Results.Problem("Банк не ответил. Повтори с тем же ключом", statusCode: 503);
            }
            await using var pay = db.CreateCommand("update orders set status = 'paid', receipt = $1 where id = $2 and status = 'pending'");
            pay.Parameters.Add(new() { Value = receipt });
            pay.Parameters.Add(new() { Value = order.Id });
            await pay.ExecuteNonQueryAsync();
        }
        return Results.Created($"/orders/{order.Id}", new OrderReply(order.Id, order.ConcertId, order.Seats, order.Total, receipt));
    }

    /// false, если мест нет. Ключ уже есть: ничего не делает, заказ создан раньше.
    static async Task<bool> ReserveAsync(NpgsqlDataSource db, string key, BuyRequest buy)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        await using var insert = new NpgsqlCommand("""
            insert into orders (key, concert_id, seats, total, status)
            select $1, id, $3, price * $3, 'pending' from concerts where id = $2
            on conflict (key) do nothing
            """, connection) { Parameters = { new() { Value = key }, new() { Value = buy.ConcertId }, new() { Value = buy.Seats } } };
        if (await insert.ExecuteNonQueryAsync() == 0)
        {
            await using var exists = new NpgsqlCommand("select exists (select 1 from orders where key = $1)", connection) { Parameters = { new() { Value = key } } };
            return (bool)(await exists.ExecuteScalarAsync())!;
        }
        await using var take = new NpgsqlCommand("update concerts set seats = seats - $1 where id = $2 and seats >= $1", connection) { Parameters = { new() { Value = buy.Seats }, new() { Value = buy.ConcertId } } };
        if (await take.ExecuteNonQueryAsync() == 0) return false;   // откат уберёт и заказ, ключ снова свободен
        await transaction.CommitAsync();
        return true;
    }

    record Order(int Id, int ConcertId, int Seats, decimal Total, string? Receipt);
    static async Task<Order> FindAsync(NpgsqlDataSource db, string key)
    {
        await using var command = db.CreateCommand("select id, concert_id, seats, total, receipt from orders where key = $1");
        command.Parameters.Add(new() { Value = key });
        await using var reader = await command.ExecuteReaderAsync();
        await reader.ReadAsync();
        return new(reader.GetInt32(0), reader.GetInt32(1), reader.GetInt32(2), reader.GetDecimal(3), reader.IsDBNull(4) ? null : reader.GetString(4));
    }
}
