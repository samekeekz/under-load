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

        app.MapPost("/orders", async (BuyRequest buy, HttpContext http) =>
        {
            await using var find = db.CreateCommand("select seats, price from concerts where id = $1");
            find.Parameters.Add(new() { Value = buy.ConcertId });
            await using var reader = await find.ExecuteReaderAsync();
            await reader.ReadAsync();
            if (reader.GetInt32(0) < buy.Seats) return Results.Problem("Мест нет", statusCode: 409);
            var total = reader.GetDecimal(1) * buy.Seats;

            var receipt = await bank.ChargeAsync(Guid.NewGuid().ToString(), total, http.RequestAborted);

            await using var take = db.CreateCommand("update concerts set seats = seats - $1 where id = $2");
            take.Parameters.Add(new() { Value = buy.Seats });
            take.Parameters.Add(new() { Value = buy.ConcertId });
            await take.ExecuteNonQueryAsync();

            await using var save = db.CreateCommand("insert into orders (concert_id, seats, total, status, receipt) values ($1, $2, $3, 'paid', $4) returning id");
            save.Parameters.Add(new() { Value = buy.ConcertId });
            save.Parameters.Add(new() { Value = buy.Seats });
            save.Parameters.Add(new() { Value = total });
            save.Parameters.Add(new() { Value = receipt });
            var id = (int)(await save.ExecuteScalarAsync())!;
            return Results.Created($"/orders/{id}", new OrderReply(id, buy.ConcertId, buy.Seats, total, receipt));
        });
        return app;
    }
}
