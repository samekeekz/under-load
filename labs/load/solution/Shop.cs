using System.Threading.Channels;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace UnderLoad;

public static class Shop
{
    public static WebApplication Build(Db db, Journal journal)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(db).AddSingleton(journal).AddSingleton<Visits>().AddHostedService(s => s.GetRequiredService<Visits>());
        var app = builder.Build();

        app.MapGet("/concerts/{id:int}", async (int id, Db db, Visits visits, CancellationToken ct) =>
        {
            await visits.AddAsync(id, ct);
            return await db.PageAsync(id, ct);      // одно соединение на 20 мс вместо трёх по очереди
        });
        return app;
    }
}

/// <summary>Просмотры копятся в канале, а на диск уходят пачками: 5 мс на пачку, а не на человека.</summary>
public class Visits(Journal journal) : BackgroundService
{
    readonly Channel<int> queue = Channel.CreateBounded<int>(10_000);   // полон: запрос подождёт, просмотр не потеряется

    public ValueTask AddAsync(int id, CancellationToken ct) => queue.Writer.WriteAsync(id, ct);

    public override async Task StopAsync(CancellationToken ct)
    {
        queue.Writer.TryComplete();                 // новых не будет, а накопленное допишем
        if (ExecuteTask is { } work) await work.WaitAsync(ct);
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (await queue.Reader.WaitToReadAsync(CancellationToken.None))
        {
            var pack = new List<int>(500);
            while (pack.Count < 500 && queue.Reader.TryRead(out var id)) pack.Add(id);
            await Task.Run(() => journal.WriteMany(pack), CancellationToken.None);
        }
    }
}
