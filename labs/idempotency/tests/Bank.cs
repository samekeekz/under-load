using System.Collections.Concurrent;

namespace UnderLoad;

public interface IBank
{
    /// Списывает деньги и возвращает номер чека. Тот же ключ второй раз не спишет: вернёт тот же чек.
    Task<string> ChargeAsync(string key, decimal amount, CancellationToken stop);
}

// Банк для тестов: помнит ключи, умеет отвечать медленно и терять ответы.
public class FakeBank : IBank
{
    readonly ConcurrentDictionary<string, (string Receipt, decimal Amount)> charges = new();
    int number;
    public int LoseAnswers;                       // столько следующих ответов не дойдёт, хотя деньги спишутся
    public TimeSpan Delay = TimeSpan.FromMilliseconds(20);
    public int Charges => charges.Count;
    public decimal Money => charges.Values.Sum(c => c.Amount);

    public async Task<string> ChargeAsync(string key, decimal amount, CancellationToken stop)
    {
        var charge = charges.GetOrAdd(key, _ => ($"чек-{Interlocked.Increment(ref number)}", amount));
        if (charge.Amount != amount) throw new InvalidOperationException("Банк: тот же ключ с другой суммой");
        await Task.Delay(Delay, stop);
        if (Interlocked.Decrement(ref LoseAnswers) >= 0) throw new TimeoutException("Банк не ответил вовремя");
        return charge.Receipt;
    }
}
