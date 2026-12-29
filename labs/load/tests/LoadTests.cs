using System.Diagnostics;
using System.Net.Http.Json;
using UnderLoad;

[assembly: CollectionBehavior(DisableTestParallelization = true)]

public class LoadTests
{
    static TimeSpan S(double seconds) => TimeSpan.FromSeconds(seconds);

    [Fact(DisplayName = "1. Ровный сервер: 200 в секунду две секунды это 400 запросов")]
    public async Task Steady()
    {
        int came = 0; var w = Stopwatch.StartNew(); var r = await LoadTest.RunAsync(async ct => { Interlocked.Increment(ref came); await Task.Delay(10, ct); return true; }, 200, S(2), S(1));
        Assert.True(came is >= 396 and <= 404, $"дошло {came} запросов вместо 400"); Assert.Equal(came, r.Sent); Assert.Equal(0, r.Failed); Assert.InRange(w.Elapsed.TotalSeconds, 1.8, 3); Assert.InRange(r.P50, 9, 60);
    }

    [Fact(DisplayName = "2. Медленный сервер: темп тот же, хотя ответа ждут полсекунды")]
    public async Task Slow()
    {
        int now = 0, most = 0; var r = await LoadTest.RunAsync(async ct => { int n = Interlocked.Increment(ref now); lock (this) most = Math.Max(most, n); await Task.Delay(500, ct); Interlocked.Decrement(ref now); return true; }, 200, S(2), S(3));
        Assert.True(r.Sent is >= 396 and <= 404, $"отправлено {r.Sent} вместо 400"); Assert.True(most >= 80, $"в работе одновременно было {most}, а по закону Литтла должно быть 100"); Assert.InRange(r.P50, 490, 700);
    }

    [Fact(DisplayName = "3. Сервер замер на секунду: отчёт это видит")]
    public async Task Freeze()
    {
        var w = Stopwatch.StartNew(); int inside = 0;
        var r = await LoadTest.RunAsync(async ct => { var t = w.Elapsed; if (t > S(1) && t < S(2)) { Interlocked.Increment(ref inside); await Task.Delay(S(2) - t, ct); } else await Task.Delay(2, ct); return true; }, 200, S(4), S(3));
        Assert.True(inside > 150, $"пока сервер стоял, пришло {inside} запросов, а люди прислали бы 200"); Assert.True(r.P99 is > 850 and < 1600, $"p99 = {r.P99:0} мс, а невезучие ждали почти секунду"); Assert.True(r.P50 < 100, $"p50 = {r.P50:0} мс, а обычный ответ быстрый");
    }

    [Fact(DisplayName = "4. Запрос сначала занимает поток: расписание не съезжает, время считается от плана")]
    public async Task Blocks()
    {
        var w = Stopwatch.StartNew(); var starts = new List<double>(); var r = await LoadTest.RunAsync(ct => { lock (starts) starts.Add(w.Elapsed.TotalSeconds); Thread.Sleep(30); return Task.FromResult(true); }, 50, S(2), S(1));
        Assert.True(starts.Max() < 2.4, $"последний запрос ушёл на {starts.Max():0.0}-й секунде вместо второй"); Assert.InRange(r.Sent, 98, 102);
        // А теперь опаздывает сам генератор: пул потоков на полсекунды занят чужой работой.
        ThreadPool.GetMinThreads(out int threads, out _); threads = Math.Max(threads, ThreadPool.ThreadCount);
        var late = LoadTest.RunAsync(_ => Task.FromResult(true), 100, S(2), S(3)); await Task.Delay(300); for (int i = 0; i < threads * 2; i++) ThreadPool.QueueUserWorkItem(_ => Thread.Sleep(600));
        var q = await late; Assert.True(q.P99 > 250, $"p99 = {q.P99:0} мс, а запросы ушли на полсекунды позже плана: люди эти полсекунды ждали");
    }

    [Fact(DisplayName = "5. Ошибки, исключения и зависшие запросы посчитаны, а тест закончился")]
    public async Task Broken()
    {
        int n = 0; var w = Stopwatch.StartNew(); var r = await LoadTest.RunAsync(async _ => { int i = Interlocked.Increment(ref n); if (i % 10 == 1) return false; if (i % 10 == 2) throw new IOException("обрыв"); if (i % 10 == 3) await Task.Delay(Timeout.Infinite, CancellationToken.None); return true; }, 100, S(1), S(0.7)).WaitAsync(S(8)).ContinueWith(t => t.Exception?.InnerException is TimeoutException ? throw new Xunit.Sdk.XunitException("тест ждёт зависший запрос вечно") : t.GetAwaiter().GetResult());
        Assert.Equal(100, r.Sent); Assert.Equal(30, r.Failed); Assert.True(r.P99 >= 690, $"p99 = {r.P99:0} мс: не дождавшиеся тоже ждали"); Assert.True(w.Elapsed < S(4), "тест не закончился вовремя");
    }

    [Fact(DisplayName = "6. Предел найден за двенадцать прогонов")]
    public async Task Limit()
    {
        foreach (var real in new[] { 137.0, 480, 2900 })
        {
            int runs = 0; var found = await LoadTest.FindLimitAsync(async rate => { runs++; await Task.Yield(); return rate <= real ? new(1000, 3, 20, 80) : rate < real * 1.5 ? new(1000, 0, 30, 900) : new(1000, 700, 5, 40); }, 50, 5000, 200);
            Assert.True(found <= real && found > real * 0.9, $"предел {real}, найдено {found:0}"); Assert.True(runs <= 12, $"прогонов {runs}");
        }
        Assert.Equal(0, await LoadTest.FindLimitAsync(_ => Task.FromResult(new Report(100, 0, 1, 900)), 50, 5000, 200)); Assert.Equal(5000, await LoadTest.FindLimitAsync(_ => Task.FromResult(new Report(100, 0, 1, 20)), 50, 5000, 200));
    }

    [Fact(DisplayName = "7. Магазин держит 300 запросов в секунду с p99 до 200 мс")]
    public async Task Shop300()
    {
        var db = new Db(); await using var app = Shop.Build(db, new Journal()); app.Urls.Add("http://127.0.0.1:0"); await app.StartAsync(); using var http = new HttpClient(new SocketsHttpHandler { MaxConnectionsPerServer = 2000 }) { BaseAddress = new(app.Urls.First()) };
        await http.GetAsync("/concerts/1"); int id = 0; var r = await LoadTest.RunAsync(async ct => { using var a = await http.GetAsync($"/concerts/{Interlocked.Increment(ref id) % 500}", ct); return a.IsSuccessStatusCode; }, 300, S(5), S(2));
        Assert.True(r.Sent >= 1450, $"отправлено {r.Sent} вместо 1 500: сначала почини генератор"); Assert.True(r.Failed == 0 && r.P99 <= 200, $"p50 {r.P50:0} мс, p99 {r.P99:0} мс, неудач {r.Failed}. Запросов к базе на страницу: {(double)db.Queries / r.Sent:0.0}");
    }

    [Fact(DisplayName = "8. Быстрый, но честный: места свежие, все просмотры в журнале, и при остановке тоже")]
    public async Task Honest()
    {
        var db = new Db(); var journal = new Journal { WriteMs = 300 }; var app = Shop.Build(db, journal); app.Urls.Add("http://127.0.0.1:0"); await app.StartAsync(); using var http = new HttpClient { BaseAddress = new(app.Urls.First()) };
        Assert.Equal(new Page(9, "Концерт 9", "Зал 2", 1000), await http.GetFromJsonAsync<Page>("/concerts/9")); db.Sell(3); Assert.Equal(997, (await http.GetFromJsonAsync<Page>("/concerts/9"))!.SeatsLeft);
        await Task.WhenAll(Enumerable.Range(1, 200).Select(i => http.GetAsync($"/concerts/{i}"))); await app.StopAsync(); await app.DisposeAsync();
        Assert.True(journal.Seen.Count == 202, $"просмотров 202, в журнале {journal.Seen.Count}");
    }
}
