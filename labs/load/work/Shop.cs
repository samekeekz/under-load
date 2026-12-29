using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace UnderLoad;

public static class Shop
{
    public static WebApplication Build(Db db, Journal journal)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(db).AddSingleton(journal);
        var app = builder.Build();

        app.MapGet("/concerts/{id:int}", async (int id, Db db, Journal journal, CancellationToken ct) =>
        {
            journal.Write(id);
            var title = await db.TitleAsync(id, ct);
            var hall = await db.HallAsync(id, ct);
            var left = await db.SeatsLeftAsync(id, ct);
            return new Page(id, title, hall, left);
        });
        return app;
    }
}
