using System.Text.Json;
using StackExchange.Redis;

namespace UnderLoad;

/// <summary>Схема зала с кэшем в Redis. Работает, пока ключ на месте.</summary>
public class HallCache(IConnectionMultiplexer redis, HallDb db)
{
    public static string Key(int concertId) => $"hall:{concertId}";
    public static string LockKey(int concertId) => $"lock:hall:{concertId}";

    readonly IDatabase cache = redis.GetDatabase();

    public async Task<Hall?> GetAsync(int concertId, CancellationToken ct)
    {
        var saved = await cache.StringGetAsync(Key(concertId));
        if (saved.HasValue) return JsonSerializer.Deserialize<Hall>((string)saved!);

        var hall = await db.LoadAsync(concertId, ct);
        if (hall is null) return null;
        await cache.StringSetAsync(Key(concertId), JsonSerializer.Serialize(hall), TimeSpan.FromMinutes(5));
        return hall;
    }
}
