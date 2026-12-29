namespace UnderLoad.Race;

/// Порядок замков один на всю кассу: сначала места, потом кошельки, а кошельки по имени.
public sealed class BoxOffice(int seats, IReadOnlyDictionary<string, decimal> wallets, decimal price)
{
    private readonly string?[] owners = new string?[seats];
    private readonly Dictionary<string, Wallet> money = wallets.ToDictionary(x => x.Key, x => new Wallet { Balance = x.Value });
    private readonly Lock hall = new();
    private int sold;

    public int Sold => Volatile.Read(ref sold);
    public decimal Balance(string user) { lock (money[user]) return money[user].Balance; } // decimal пишется в несколько шагов
    public string? Owner(int seat) => Volatile.Read(ref owners[seat]);

    public bool Buy(int seat, string user)
    {
        var wallet = money[user];
        lock (hall)
        lock (wallet)
        {
            if (owners[seat] is not null || wallet.Balance < price) return false;
            wallet.Balance -= price;
            owners[seat] = user;
            sold++;
            return true;
        }
    }

    public bool Transfer(string from, string to, decimal amount)
    {
        if (from == to) return Balance(from) >= amount;
        bool straight = string.CompareOrdinal(from, to) < 0;
        Wallet first = money[straight ? from : to], second = money[straight ? to : from];
        lock (first)
        lock (second)
        {
            if (money[from].Balance < amount) return false;
            money[from].Balance -= amount;
            money[to].Balance += amount;
            return true;
        }
    }

    public void Report(Action<string> write)
    {
        string?[] copy; int count;
        lock (hall) { copy = [.. owners]; count = sold; } // копия под замком, медленная печать снаружи
        write($"продано {count}");
        for (int seat = 0; seat < copy.Length; seat++)
            if (copy[seat] is { } user) write($"место {seat}: {user}");
    }

    private sealed class Wallet { public decimal Balance; }
}
