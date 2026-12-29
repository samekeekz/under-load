using StackExchange.Redis;

namespace UnderLoad;

/// <summary>Left: сколько ещё можно сейчас. RetryAfter: через сколько приходить, если отказали.</summary>
public record Decision(bool Allowed, int Left, TimeSpan RetryAfter);

public class Limiter(IConnectionMultiplexer redis, int limit, TimeSpan window)
{
    readonly IDatabase db = redis.GetDatabase();

    public async Task<Decision> TryAsync(string who)
    {
        var minute = DateTime.UtcNow.Ticks / window.Ticks;
        var key = $"rate:{who}:{minute}";
        var count = await db.StringIncrementAsync(key);
        if (count == 1) await db.KeyExpireAsync(key, window);
        return new(count <= limit, (int)Math.Max(0, limit - count), window);
    }
}
