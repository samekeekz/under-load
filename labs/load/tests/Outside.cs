using System.Collections.Concurrent;

namespace UnderLoad;

public record Page(int Id, string Title, string Hall, int SeatsLeft);

/// <summary>База: десять соединений, любой запрос занимает соединение на 20 мс. Менять нельзя.</summary>
public class Db
{
    readonly SemaphoreSlim connections = new(10); int queries, sold; public int Queries => queries;
    async Task<T> Ask<T>(Func<T> answer, CancellationToken ct)
    {
        await connections.WaitAsync(ct); try { Interlocked.Increment(ref queries); await Task.Delay(20, ct); return answer(); } finally { connections.Release(); }
    }
    public void Sell(int count) => Interlocked.Add(ref sold, count);
    public Task<string> TitleAsync(int id, CancellationToken ct) => Ask(() => $"Концерт {id}", ct);
    public Task<string> HallAsync(int id, CancellationToken ct) => Ask(() => $"Зал {id % 7}", ct);
    public Task<int> SeatsLeftAsync(int id, CancellationToken ct) => Ask(() => 1000 - sold, ct);
    /// <summary>То же самое одним запросом с join.</summary>
    public Task<Page> PageAsync(int id, CancellationToken ct) => Ask(() => new Page(id, $"Концерт {id}", $"Зал {id % 7}", 1000 - sold), ct);
}

/// <summary>Журнал просмотров на медленном диске: одна запись 5 мс, и пачка тоже 5 мс. Пишет в один поток. Менять нельзя.</summary>
public class Journal
{
    readonly Lock disk = new(); public readonly ConcurrentQueue<int> Seen = new();
    /// <summary>Сколько миллисекунд длится одна запись, хоть одна строка в ней, хоть пятьсот.</summary>
    public int WriteMs = 5;
    public void Write(int id) => WriteMany([id]);
    public void WriteMany(IReadOnlyCollection<int> ids) { lock (disk) { Thread.Sleep(WriteMs); foreach (var id in ids) Seen.Enqueue(id); } }
}
