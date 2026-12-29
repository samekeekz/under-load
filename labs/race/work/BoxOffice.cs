namespace UnderLoad.Race;

/// Касса концерта. Работает в одном процессе, её одновременно зовут сотни потоков.
/// Правила: у места один владелец, деньги не появляются и не исчезают, отчёт не останавливает продажу.
public sealed class BoxOffice(int seats, IReadOnlyDictionary<string, decimal> wallets, decimal price)
{
    private readonly string?[] owners = new string?[seats];
    private readonly Dictionary<string, Wallet> money = wallets.ToDictionary(x => x.Key, x => new Wallet { Balance = x.Value });
    private int sold;

    public int Sold => sold;
    public decimal Balance(string user) => money[user].Balance;
    public string? Owner(int seat) => owners[seat];

    /// Купить место. false, если место занято или не хватает денег. При отказе не меняется ничего.
    public bool Buy(int seat, string user)
    {
        if (owners[seat] is not null) return false;
        if (money[user].Balance < price) return false;
        money[user].Balance -= price;
        owners[seat] = user;
        sold++;
        return true;
    }

    /// Перевести деньги другу. false, если не хватает.
    public bool Transfer(string from, string to, decimal amount)
    {
        lock (money[from])
        {
            lock (money[to])
            {
                if (money[from].Balance < amount) return false;
                money[from].Balance -= amount;
                money[to].Balance += amount;
                return true;
            }
        }
    }

    /// Отчёт бухгалтеру: write получает строки по одной, и он медленный.
    /// Все строки отчёта должны относиться к одному моменту.
    public void Report(Action<string> write)
    {
        lock (owners)
        {
            write($"продано {sold}");
            for (int seat = 0; seat < owners.Length; seat++)
                if (owners[seat] is { } user) write($"место {seat}: {user}");
        }
    }

    private sealed class Wallet { public decimal Balance; }
}
