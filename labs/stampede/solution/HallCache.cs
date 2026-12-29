using System.Collections.Concurrent;
using System.Text.Json;
using StackExchange.Redis;

namespace UnderLoad;

public class HallCache(IConnectionMultiplexer redis, HallDb db)
{
    public static string Key(int concertId) => $"hall:{concertId}";
    public static string LockKey(int concertId) => $"lock:hall:{concertId}";

    static readonly TimeSpan LockTime = TimeSpan.FromSeconds(5), Patience = TimeSpan.FromSeconds(2);
    const string Release = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";

    readonly IDatabase cache = redis.GetDatabase();
    readonly ConcurrentDictionary<int, Lazy<Task<Hall?>>> flights = new();   // один расчёт на процесс
    readonly SemaphoreSlim door = new(10);                                   // не больше десяти запросов к базе разом

    public async Task<Hall?> GetAsync(int concertId, CancellationToken ct)
    {
        if (await ReadAsync(concertId) is { } hit) return hit.Hall;
        // Общий расчёт не зависит от того, кто его начал: ушедший покупатель перестаёт ждать, но не отменяет чужое.
        var flight = flights.GetOrAdd(concertId, id => new(() => Task.Run(() => FillAsync(id))));
        return await flight.Value.WaitAsync(ct);
    }

    async Task<Hall?> FillAsync(int concertId)
    {
        try
        {
            if (await ReadAsync(concertId) is { } hit) return hit.Hall;
            var me = Guid.NewGuid().ToString("n");
            var mine = await TryLockAsync(concertId, me);
            if (mine == false)
            {
                // Считает другой сервер. Подождём его недолго: он мог и умереть.
                for (var until = DateTime.UtcNow + Patience; DateTime.UtcNow < until; await Task.Delay(50))
                    if (await ReadAsync(concertId) is { } ready) return ready.Hall;
            }
            try
            {
                var hall = await LoadAsync(concertId);
                await SaveAsync(concertId, hall);
                return hall;
            }
            finally
            {
                if (mine == true) await Quietly(() => cache.ScriptEvaluateAsync(Release, [LockKey(concertId)], [me]));
            }
        }
        finally { flights.TryRemove(concertId, out _); }
    }

    async Task<Hall?> LoadAsync(int concertId)
    {
        await door.WaitAsync();
        try { return await db.LoadAsync(concertId, CancellationToken.None); }
        finally { door.Release(); }
    }

    record Hit(Hall? Hall);

    async Task<Hit?> ReadAsync(int concertId)
    {
        if (!redis.IsConnected) return null;   // не ждём таймаута на каждом шаге
        try
        {
            var saved = await cache.StringGetAsync(Key(concertId));
            return saved.HasValue ? new(JsonSerializer.Deserialize<Hall?>((string)saved!)) : null;   // "null" значит «такого концерта нет»
        }
        catch (Exception e) when (e is RedisException or TimeoutException) { return null; }
    }

    Task SaveAsync(int concertId, Hall? hall)
    {
        var ttl = hall is null ? TimeSpan.FromSeconds(30) : TimeSpan.FromSeconds(300 + Random.Shared.Next(60));
        return Quietly(() => cache.StringSetAsync(Key(concertId), JsonSerializer.Serialize(hall), ttl));
    }

    /// <summary>true: замок наш, false: чужой, null: Redis не отвечает, и ждать некого.</summary>
    async Task<bool?> TryLockAsync(int concertId, string me)
    {
        if (!redis.IsConnected) return null;
        try { return await cache.StringSetAsync(LockKey(concertId), me, LockTime, When.NotExists); }
        catch (Exception e) when (e is RedisException or TimeoutException) { return null; }
    }

    async Task Quietly(Func<Task> action)
    {
        if (!redis.IsConnected) return;
        try { await action(); }
        catch (Exception e) when (e is RedisException or TimeoutException) { }   // кэш это удобство, а не обязанность
    }
}
