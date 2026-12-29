namespace UnderLoad;

public record Hall(int ConcertId, string Name, int Left);

/// <summary>Медленная база. Считает запросы и сколько их идёт разом.</summary>
public class HallDb
{
    int queries, now, peak;
    public int Queries => queries;
    public int Peak => peak;
    public TimeSpan Delay = TimeSpan.FromMilliseconds(150);
    public bool Broken;
    public Dictionary<int, int> Left = [];

    public async Task<Hall?> LoadAsync(int concertId, CancellationToken ct)
    {
        Interlocked.Increment(ref queries);
        var inside = Interlocked.Increment(ref now);
        for (int seen = peak; inside > seen; seen = peak) Interlocked.CompareExchange(ref peak, inside, seen);
        try
        {
            await Task.Delay(Delay, ct);
            if (Broken) throw new TimeoutException("база не ответила");
            return Left.TryGetValue(concertId, out var left) ? new(concertId, $"Зал {concertId}", left) : null;
        }
        finally { Interlocked.Decrement(ref now); }
    }
    public void Reset() { queries = 0; peak = 0; }
}
