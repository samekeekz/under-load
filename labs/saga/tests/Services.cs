using System.Collections.Concurrent;

namespace UnderLoad;

/// <summary>Чужие сервисы. Оба запоминают сделанное по номеру заказа: повтор с тем же ключом ничего не меняет.</summary>
public interface ISeats
{
    /// <summary>Бросает Refused, если место занято другим заказом.</summary>
    Task HoldAsync(long orderId, int seat, CancellationToken ct);
    Task ReleaseAsync(long orderId, int seat, CancellationToken ct);
}
public interface IBank
{
    /// <summary>Бросает Refused, если денег не хватает.</summary>
    Task ChargeAsync(string key, decimal amount, CancellationToken ct);
    Task RefundAsync(string key, CancellationToken ct);
}
/// <summary>Сервис ответил «нет». Повторять бесполезно. Любое другое исключение: связь оборвалась, и неизвестно, успел ли он сделать.</summary>
public class Refused(string reason) : Exception(reason);

/// <summary>Мир вокруг: переживает «убийство» обработчика, считает вызовы и умеет ломаться.</summary>
public class World : ISeats, IBank
{
    public readonly ConcurrentDictionary<int, long> Seats = new();
    public readonly ConcurrentDictionary<string, decimal> Charged = new(), Refunded = new();
    public readonly ConcurrentQueue<string> Log = new();
    /// <summary>Вызывается до и после дела. Может бросить, повиснуть или отменить обработчик.</summary>
    public Func<string, bool, CancellationToken, Task> Fault = (_, _, _) => Task.CompletedTask;
    readonly ConcurrentDictionary<string, int> now = new(); int doubled; public int Doubled => doubled; public int Inside => now.Values.Sum();

    async Task Do(string who, string name, CancellationToken ct, Action work)
    {
        if (now.AddOrUpdate(who, 1, (_, n) => n + 1) > 1) Interlocked.Increment(ref doubled);
        try { await Fault(name, false, ct); ct.ThrowIfCancellationRequested(); await Task.Delay(5, ct); work(); Log.Enqueue($"{name} {who}"); await Fault(name, true, ct); }
        finally { now.AddOrUpdate(who, 0, (_, n) => n - 1); }
    }
    public Task HoldAsync(long orderId, int seat, CancellationToken ct) => Do($"{orderId}", "место", ct, () => { if (Seats.GetOrAdd(seat, orderId) != orderId) throw new Refused($"место {seat} занято"); });
    public Task ReleaseAsync(long orderId, int seat, CancellationToken ct) => Do($"{orderId}", "отпустить", ct, () => Seats.TryRemove(new(seat, orderId)));
    public Task ChargeAsync(string key, decimal amount, CancellationToken ct) => Do(key, "списать", ct, () => { if (amount > 100_000) throw new Refused("недостаточно средств"); Charged[key] = Charged.TryGetValue(key, out var was) ? was : amount; });
    public Task RefundAsync(string key, CancellationToken ct) => Do(key, "вернуть", ct, () => { if (!Charged.ContainsKey(key)) throw new Refused($"платежа {key} не было"); Refunded[key] = Charged[key]; });
}
