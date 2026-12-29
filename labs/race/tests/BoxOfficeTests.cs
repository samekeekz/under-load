using System.Collections.Concurrent;
using System.Diagnostics;

namespace UnderLoad.Race;

public class BoxOfficeTests
{
    static readonly TimeSpan Patience = TimeSpan.FromSeconds(10);
    static Dictionary<string, decimal> People(int count, decimal money) => Enumerable.Range(0, count).ToDictionary(i => $"покупатель {i:00}", _ => money);
    /// Запускает действие сразу на нескольких потоках и ждёт с пределом: взаимная блокировка не должна вешать весь прогон.
    static void Together(int threads, Action<int> action)
    {
        using var start = new Barrier(threads); var errors = new ConcurrentQueue<Exception>();
        var all = Enumerable.Range(0, threads).Select(i => new Thread(() => { start.SignalAndWait(); try { action(i); } catch (Exception e) { errors.Enqueue(e); } }) { IsBackground = true }).ToArray();
        foreach (var t in all) t.Start();
        var clock = Stopwatch.StartNew();
        foreach (var t in all) Assert.True(t.Join(Patience - clock.Elapsed > TimeSpan.Zero ? Patience - clock.Elapsed : TimeSpan.Zero), "Потоки не закончились за 10 секунд: похоже на взаимную блокировку");
        Assert.Empty(errors);
    }

    [Fact(DisplayName = "1. У места один владелец, деньги сняты ровно один раз")]
    public void OneOwner()
    {
        for (int round = 0; round < 200; round++)
        {
            var people = People(8, 100); var office = new BoxOffice(20, people, 10); int won = 0;
            Together(8, i => { for (int seat = 0; seat < 20; seat++) if (office.Buy(seat, $"покупатель {i:00}")) Interlocked.Increment(ref won); });
            Assert.Equal(20, won); Assert.Equal(20, office.Sold);
            Assert.Equal(8 * 100 - 20 * 10, people.Keys.Sum(office.Balance));
            foreach (var one in people.Keys) Assert.Equal(100 - 10 * Enumerable.Range(0, 20).Count(s => office.Owner(s) == one), office.Balance(one));
        }
    }

    [Fact(DisplayName = "2. Баланс не уходит в минус")]
    public void NoDebt()
    {
        for (int round = 0; round < 200; round++)
        {
            var office = new BoxOffice(64, People(1, 50), 10); int won = 0;
            Together(8, i => { for (int k = 0; k < 8; k++) if (office.Buy(i * 8 + k, "покупатель 00")) Interlocked.Increment(ref won); });
            Assert.Equal(5, won); Assert.Equal(0, office.Balance("покупатель 00"));
        }
    }

    [Fact(DisplayName = "3. Встречные переводы не блокируют друг друга, сумма денег прежняя")]
    public void Transfers()
    {
        var people = People(4, 1000); var office = new BoxOffice(1, people, 10); var names = people.Keys.Order().ToArray();
        Together(8, i => { for (int k = 0; k < 20_000; k++) office.Transfer(names[(i + k) % 4], names[(i + k + 1 + i % 3) % 4], 1 + k % 5); });
        Assert.Equal(4000, people.Keys.Sum(office.Balance)); Assert.All(people.Keys, x => Assert.True(office.Balance(x) >= 0));
    }

    [Fact(DisplayName = "4. Перевод самому себе ничего не меняет")]
    public void ToSelf()
    {
        var office = new BoxOffice(1, People(1, 100), 10);
        Assert.True(office.Transfer("покупатель 00", "покупатель 00", 40)); Assert.False(office.Transfer("покупатель 00", "покупатель 00", 400)); Assert.Equal(100, office.Balance("покупатель 00"));
    }

    [Fact(DisplayName = "5. Покупка и перевод вместе: ни блокировки, ни потерянных денег")]
    public void Mixed()
    {
        for (int round = 0; round < 60; round++) // места раскупают быстро, поэтому много коротких кругов вместо одного длинного
        {
            var people = People(6, 500); var office = new BoxOffice(120, people, 5); var names = people.Keys.Order().ToArray();
            Together(8, i => { for (int k = 0; k < 120; k++) { office.Buy((i * 17 + k) % 120, names[(i + k) % 6]); office.Transfer(names[(i * 5 + k) % 6], names[(i + k * 7) % 6], 1); } });
            Assert.Equal(6 * 500 - office.Sold * 5, people.Keys.Sum(office.Balance)); Assert.Equal(office.Sold, Enumerable.Range(0, 120).Count(s => office.Owner(s) is not null));
        }
    }

    [Fact(DisplayName = "6. Отчёт не останавливает продажу и показывает один момент")]
    public void SlowReport()
    {
        var office = new BoxOffice(400, People(1, 100_000), 1); for (int s = 0; s < 40; s++) office.Buy(s, "покупатель 00");
        var lines = new List<string>(); using var printing = new ManualResetEventSlim();
        var report = new Thread(() => office.Report(x => { lines.Add(x); printing.Set(); Thread.Sleep(10); })) { IsBackground = true }; report.Start();
        Assert.True(printing.Wait(Patience));
        var clock = Stopwatch.StartNew(); Together(4, i => { for (int s = 0; s < 80; s++) office.Buy(40 + i * 80 + s, "покупатель 00"); }); var took = clock.ElapsedMilliseconds;
        Assert.True(report.Join(Patience)); Assert.True(took < 150, $"320 покупок во время отчёта заняли {took} мс: они ждали бухгалтера");
        Assert.Equal($"продано {lines.Count - 1}", lines[0]);
    }

    [Fact(DisplayName = "7. Переводы не ждут отчёта")]
    public void TransfersDuringReport()
    {
        var office = new BoxOffice(50, People(4, 1000), 1); for (int s = 0; s < 50; s++) office.Buy(s, "покупатель 00");
        using var printing = new ManualResetEventSlim(); var report = new Thread(() => office.Report(_ => { printing.Set(); Thread.Sleep(10); })) { IsBackground = true }; report.Start(); Assert.True(printing.Wait(Patience));
        var clock = Stopwatch.StartNew(); for (int k = 0; k < 1000; k++) office.Transfer("покупатель 02", "покупатель 03", 1); Assert.True(clock.ElapsedMilliseconds < 200, $"переводы ждали отчёт {clock.ElapsedMilliseconds} мс"); Assert.True(report.Join(Patience));
    }

    [Fact(DisplayName = "8. Денег хватает: ни один перевод не отвергнут, и деньги дошли")]
    public void NoFalseRefusals()
    {
        var people = People(4, 1_000_000); var office = new BoxOffice(1, people, 10); var names = people.Keys.Order().ToArray(); int refused = 0;
        Together(8, i => { for (int k = 0; k < 20_000; k++) if (!office.Transfer(names[(i + k) % 4], names[(i + k + 1) % 4], 1)) Interlocked.Increment(ref refused); });
        Assert.Equal(0, refused);
        Assert.True(office.Transfer(names[0], names[1], 100_000)); Assert.Equal(900_000, office.Balance(names[0])); Assert.Equal(1_100_000, office.Balance(names[1]));
    }

    [Fact(DisplayName = "9. Отчёт посреди продажи: число в шапке равно числу строк")]
    public void ReportIsOneMoment()
    {
        for (int round = 0; round < 20; round++)
        {
            var office = new BoxOffice(4000, People(1, 1_000_000), 1); int selling = 4;
            Together(5, i =>
            {
                if (i < 4) { for (int s = i; s < 4000; s += 4) office.Buy(s, "покупатель 00"); Interlocked.Decrement(ref selling); return; }
                while (Volatile.Read(ref selling) > 0) { var lines = new List<string>(); office.Report(lines.Add); if (lines[0] != $"продано {lines.Count - 1}") throw new Exception($"в шапке «{lines[0]}», а строк {lines.Count - 1}"); }
            });
        }
    }
}
