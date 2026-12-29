using System.Collections.Concurrent;
using System.Diagnostics;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using UnderLoad;

/// <summary>Банк на настоящем HTTP. Умеет тормозить, падать и виснуть, помнит каждую попытку.</summary>
public sealed class FakeBank : IAsyncDisposable
{
    public record Call(string Path, string? Key, TimeSpan At) { public bool Aborted; }
    public readonly ConcurrentQueue<Call> Calls = new();
    /// <summary>Что ответить на попытку с этим номером, считая с единицы.</summary>
    public Func<int, HttpContext, Task> Answer = (_, http) => Ok(http);
    readonly Stopwatch clock = Stopwatch.StartNew(); readonly WebApplication app; int count, inside, peak;
    public int Count => count; public int Peak => peak; public Uri Address => new(app.Urls.First() + "/");

    public FakeBank()
    {
        var builder = WebApplication.CreateSlimBuilder(); builder.Logging.ClearProviders(); app = builder.Build(); app.Urls.Add("http://127.0.0.1:0");
        app.Run(async http =>
        {
            var call = new Call(http.Request.Path, http.Request.Headers["Idempotency-Key"].FirstOrDefault(), clock.Elapsed); Calls.Enqueue(call);
            int n = Interlocked.Increment(ref count), now = Interlocked.Increment(ref inside); for (int seen = peak; now > seen; seen = peak) Interlocked.CompareExchange(ref peak, now, seen);
            try { await Answer(n, http); } catch (OperationCanceledException) { call.Aborted = true; } finally { Interlocked.Decrement(ref inside); }
        });
    }
    public Task StartAsync() => app.StartAsync();
    public ValueTask DisposeAsync() => app.DisposeAsync();

    public static Task Ok(HttpContext http) => http.Request.Path.StartsWithSegments("/pay") ? http.Response.WriteAsJsonAsync(new Receipt("p-" + Guid.NewGuid().ToString("n")[..6])) : http.Response.WriteAsJsonAsync(512.5m);
    public static Task Code(HttpContext http, int code) { http.Response.StatusCode = code; return Task.CompletedTask; }
    public static Task Hang(HttpContext http) => Task.Delay(TimeSpan.FromMinutes(1), http.RequestAborted);
}

public class BankTests : IAsyncLifetime
{
    readonly FakeBank bank = new(); ServiceProvider services = null!;
    public async Task InitializeAsync() { await bank.StartAsync(); services = new ServiceCollection().AddLogging().AddBank(bank.Address).BuildServiceProvider(); }
    public async Task DisposeAsync() { await services.DisposeAsync(); await bank.DisposeAsync(); }
    BankClient Client() => services.GetRequiredService<BankClient>();
    static async Task<(string Said, double Ms)> Try(Func<Task> action) { var w = Stopwatch.StartNew(); try { await action().WaitAsync(TimeSpan.FromSeconds(40)); return ("ок", w.Elapsed.TotalMilliseconds); } catch (Exception e) { return (e is OperationCanceledException ? "отмена" : e.GetType().Name, w.Elapsed.TotalMilliseconds); } }

    [Fact(DisplayName = "1. Обычный день: одна попытка, и медленный ответ в 700 мс не повторяют")]
    public async Task Fine()
    {
        Assert.Equal(512.5m, await Client().RateAsync("USD", default)); Assert.StartsWith("p-", (await Client().PayAsync(41, 18_000, default)).PaymentId); Assert.Equal(2, bank.Count);
        bank.Answer = async (_, http) => { await Task.Delay(700); await FakeBank.Ok(http); };
        await Client().PayAsync(42, 7000, default); Assert.True(bank.Count == 3, "здоровый, но медленный ответ оборвали и повторили");
    }

    [Fact(DisplayName = "2. Одна попытка зависла: оборвали и повторили, человек ждал меньше двух секунд")]
    public async Task OneHangs()
    {
        bank.Answer = (n, http) => n == 1 ? FakeBank.Hang(http) : FakeBank.Ok(http);
        var (said, ms) = await Try(() => Client().RateAsync("USD", default)); Assert.Equal("ок", said); Assert.True(ms < 2000, $"ждали {ms:f0} мс");
        bank.Answer = (n, http) => n == 3 ? FakeBank.Hang(http) : FakeBank.Ok(http);
        (said, ms) = await Try(() => Client().PayAsync(41, 18_000, default)); Assert.Equal("ок", said); Assert.True(ms < 2000, $"оплату ждали {ms:f0} мс");
    }

    [Fact(DisplayName = "3. Банк дважды ответил 503: оплата повторена с тем же ключом, у другого заказа ключ другой")]
    public async Task SameKey()
    {
        bank.Answer = (n, http) => n <= 2 ? FakeBank.Code(http, 503) : FakeBank.Ok(http);
        await Client().PayAsync(41, 18_000, default); await Client().PayAsync(41, 18_000, default); await Client().PayAsync(42, 7000, default);
        var keys = bank.Calls.Select(c => c.Key).ToList(); Assert.All(keys, k => Assert.False(string.IsNullOrEmpty(k), "нет заголовка Idempotency-Key: банк спишет дважды"));
        Assert.Single(keys.SkipLast(1).Distinct()); Assert.NotEqual(keys[0], keys[^1]);
        await using var other = new ServiceCollection().AddLogging().AddBank(bank.Address).BuildServiceProvider(); await other.GetRequiredService<BankClient>().PayAsync(41, 18_000, default);
        Assert.True(bank.Calls.Last().Key == keys[0], "после перезапуска или на соседнем сервере у того же заказа другой ключ: банк спишет дважды");
    }

    [Fact(DisplayName = "4. «Недостаточно средств» это ответ, а не сбой: одна попытка и PaymentRefused")]
    public async Task Refused()
    {
        bank.Answer = (_, http) => { http.Response.StatusCode = 402; return http.Response.WriteAsync("недостаточно средств"); };
        var e = await Assert.ThrowsAsync<PaymentRefused>(() => Client().PayAsync(41, 18_000, default)); Assert.Contains("недостаточно средств", e.Message); Assert.Equal(1, bank.Count);
        for (int i = 0; i < 20; i++) await Try(() => Client().PayAsync(100 + i, 10, default)); bank.Answer = (_, http) => FakeBank.Ok(http);
        Assert.True((await Try(() => Client().PayAsync(42, 10, default))).Said == "ок", "двадцати людям не хватило денег, и предохранитель закрыл кассу для остальных");
    }

    [Fact(DisplayName = "5. Банк просит прийти через две секунды: приходим через две, а не раньше")]
    public async Task RetryAfter()
    {
        bank.Answer = (n, http) => { if (n > 1) return FakeBank.Ok(http); http.Response.Headers.RetryAfter = "2"; return FakeBank.Code(http, 429); };
        await Client().RateAsync("USD", default); var at = bank.Calls.Select(c => c.At).ToList(); Assert.Equal(2, at.Count); Assert.InRange((at[1] - at[0]).TotalSeconds, 1.95, 2.8);
    }

    [Fact(DisplayName = "6. Банк завис совсем: честная ошибка BankUnavailable не позже чем через 3,5 секунды")]
    public async Task Hangs()
    {
        bank.Answer = (_, http) => FakeBank.Hang(http);
        var (said, ms) = await Try(() => Client().PayAsync(41, 18_000, default)); Assert.Equal(nameof(BankUnavailable), said); Assert.True(ms < 3500, $"человек ждал {ms / 1000:f1} с");
    }

    [Fact(DisplayName = "7. Банк лежит: его почти не трогаем, отвечаем сразу, а когда он ожил, возвращаемся за секунды")]
    public async Task Down()
    {
        bank.Answer = (_, http) => FakeBank.Code(http, 503); var last = new List<(string Said, double Ms)>();
        for (int wave = 0; wave < 8; wave++) last = [.. await Task.WhenAll(Enumerable.Range(0, 50).Select(i => Task.Run(() => Try(() => Client().PayAsync(wave * 100 + i, 10, default)))))];
        Assert.All(last, x => Assert.Equal(nameof(BankUnavailable), x.Said)); Assert.True(bank.Count <= 120, $"на 400 оплат лежачий банк получил {bank.Count} запросов");
        Assert.True(last.Average(x => x.Ms) < 150, $"банк лежит уже давно, а люди всё ещё ждут по {last.Average(x => x.Ms):f0} мс");
        bank.Answer = (_, http) => FakeBank.Ok(http); var w = Stopwatch.StartNew();
        while ((await Try(() => Client().RateAsync("USD", default))).Said != "ок") { Assert.True(w.Elapsed.TotalSeconds < 5, "банк ожил, а мы всё ещё не ходим к нему"); await Task.Delay(100); }
    }

    [Fact(DisplayName = "8. Старт продаж, банк здоров: обслужены все 300, но разом к банку шло не больше двадцати")]
    public async Task Crowd()
    {
        bank.Answer = async (_, http) => { await Task.Delay(50); await FakeBank.Ok(http); };
        var all = await Task.WhenAll(Enumerable.Range(0, 300).Select(i => Task.Run(() => Try(() => Client().PayAsync(i, 10, default)))));
        Assert.All(all, x => Assert.Equal("ок", x.Said)); Assert.True(bank.Peak <= 20, $"разом в банк шло {bank.Peak}");
    }

    [Fact(DisplayName = "9. Покупатель закрыл страницу: вызов оборван и не повторён, наружу вышла отмена")]
    public async Task Left()
    {
        bank.Answer = (_, http) => FakeBank.Hang(http); using var gone = new CancellationTokenSource(300);
        var (said, ms) = await Try(() => Client().PayAsync(41, 18_000, gone.Token)); Assert.Equal("отмена", said); Assert.True(ms < 700, $"отмену заметили через {ms:f0} мс");
        await Task.Delay(1500); Assert.Equal(1, bank.Count); Assert.True(bank.Calls.Single().Aborted, "банк всё ещё работает для того, кто ушёл");
    }

    [Fact(DisplayName = "10. Банк прислал заголовки и завис на середине ответа: тоже не дольше 3,5 секунды")]
    public async Task BodyHangs()
    {
        bank.Answer = async (_, http) => { http.Response.ContentLength = 100; await http.Response.WriteAsync("{"); await http.Response.Body.FlushAsync(); await FakeBank.Hang(http); };
        var (said, ms) = await Try(() => Client().PayAsync(41, 18_000, default)); Assert.Equal(nameof(BankUnavailable), said); Assert.True(ms < 3500, $"человек ждал {ms / 1000:f1} с");
    }

    [Fact(DisplayName = "11. Банк списывает 1,3 секунды, а повтору отвечает 409 «ещё в работе»: это не отказ")]
    public async Task StillWorking()
    {
        // Так ведут себя настоящие платёжные сервисы: ключ запоминают сразу, работу доделывают, даже если клиент ушёл.
        var started = new ConcurrentDictionary<string, Stopwatch>();
        bank.Answer = async (_, http) => { bool first = false; var w = started.GetOrAdd(http.Request.Headers["Idempotency-Key"].ToString(), _ => { first = true; return Stopwatch.StartNew(); }); if (!first && w.ElapsedMilliseconds < 1300) { await FakeBank.Code(http, 409); return; } if (first) await Task.Delay(1300); await FakeBank.Ok(http); };
        var (said, _) = await Try(() => Client().PayAsync(41, 18_000, default)); Assert.True(said is "ок" or nameof(BankUnavailable), $"наружу вышло {said}, а деньги списаны"); await Task.Delay(1300); Assert.Equal("ок", (await Try(() => Client().PayAsync(41, 18_000, default))).Said); Assert.Single(started);
    }

    [Theory(DisplayName = "12. Непонятный ответ: не знаем, ушли ли деньги, значит BankUnavailable")]
    [InlineData(200, "<html>Технические работы</html>")] [InlineData(200, "null")] [InlineData(401, "")] [InlineData(404, "")]
    public async Task Nonsense(int code, string body)
    {
        bank.Answer = (_, http) => { http.Response.StatusCode = code; http.Response.ContentType = "application/json"; return http.Response.WriteAsync(body); };
        Assert.Equal(nameof(BankUnavailable), (await Try(() => Client().PayAsync(41, 18_000, default))).Said);
    }
}
