using System.Collections.Concurrent;
using StackExchange.Redis;

namespace UnderLoad;

public record Decision(bool Allowed, int Left, TimeSpan RetryAfter);

public class Limiter(IConnectionMultiplexer redis, int limit, TimeSpan window)
{
    // Время берём у Redis: часы серверов расходятся. Отказ не записываем: он не должен отодвигать прощение.
    const string Script = """
        local t = redis.call('TIME')
        local now = t[1] * 1000 + math.floor(t[2] / 1000)
        local limit, window = tonumber(ARGV[1]), tonumber(ARGV[2])
        redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
        local count = redis.call('ZCARD', KEYS[1])
        if count >= limit then
          local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
          return {0, 0, tonumber(oldest[2]) + window - now}
        end
        redis.call('ZADD', KEYS[1], now, ARGV[3])
        redis.call('PEXPIRE', KEYS[1], window)
        return {1, limit - count - 1, 0}
        """;

    readonly IDatabase db = redis.GetDatabase();
    readonly ConcurrentDictionary<string, Queue<long>> own = new();   // запасной счёт на случай, если Redis лежит

    public async Task<Decision> TryAsync(string who)
    {
        if (!redis.IsConnected) return Local(who);   // не ждём таймаута на каждом запросе
        try
        {
            var r = (long[])(await db.ScriptEvaluateAsync(Script, [$"rate:{who}"], [limit, (long)window.TotalMilliseconds, Guid.NewGuid().ToString("n")]))!;
            return new(r[0] == 1, (int)r[1], TimeSpan.FromMilliseconds(r[2]));
        }
        catch (Exception e) when (e is RedisException or TimeoutException) { return Local(who); }
    }

    /// <summary>Грубее: каждый сервер считает только своих. Зато пароль не подобрать, пока Redis лежит.</summary>
    Decision Local(string who)
    {
        long now = Environment.TickCount64, size = (long)window.TotalMilliseconds;
        if (own.Count > 100_000) own.Clear();
        var passed = own.GetOrAdd(who, _ => new());
        lock (passed)
        {
            while (passed.TryPeek(out var first) && first <= now - size) passed.Dequeue();
            if (passed.Count >= limit) return new(false, 0, TimeSpan.FromMilliseconds(passed.Peek() + size - now));
            passed.Enqueue(now);
            return new(true, limit - passed.Count, TimeSpan.Zero);
        }
    }
}
