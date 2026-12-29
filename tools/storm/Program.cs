// Сервер: 50 мест, запрос занимает 50 мс (1000 в секунду). С 10-й по 15-ю секунду запрос занимает 500 мс. Клиенты: 800 новых в секунду, таймаут 1 с.
using System.Diagnostics; using Polly; using Polly.CircuitBreaker; using Polly.Retry; using Polly.Timeout;
string mode = args[0]; int retries = int.Parse(args[1]); string pause = args[2]; bool deadline = args.Contains("deadline"), budget = args.Contains("budget"); int bound = args.Contains("bound") ? 200 : 1_000_000_000, inside = 0; double tokens = 100;
var clock = Stopwatch.StartNew(); var seats = new SemaphoreSlim(50); var good = new int[60]; var load = new int[60]; int failed = 0;
async Task Server(CancellationToken gone)
{
    Interlocked.Increment(ref load[Math.Min(59, (int)clock.Elapsed.TotalSeconds)]);
    if (Interlocked.Increment(ref inside) > bound + 50) { Interlocked.Decrement(ref inside); throw new IOException("503"); }
    try {
    await seats.WaitAsync(deadline ? gone : default); try { var t = clock.Elapsed.TotalSeconds; await Task.Delay(t is >= 10 and < 15 ? 500 : 50); } finally { seats.Release(); }
    } finally { Interlocked.Decrement(ref inside); }
}
var b = new ResiliencePipelineBuilder();
if (retries > 0) b.AddRetry(new RetryStrategyOptions { MaxRetryAttempts = retries, Delay = pause == "now" ? TimeSpan.Zero : TimeSpan.FromMilliseconds(500), BackoffType = DelayBackoffType.Exponential, UseJitter = pause == "jitter", ShouldHandle = a => ValueTask.FromResult(a.Outcome.Exception is TimeoutRejectedException or IOException && Spend()) });
if (mode == "breaker") b.AddCircuitBreaker(new CircuitBreakerStrategyOptions { FailureRatio = 0.5, MinimumThroughput = 100, SamplingDuration = TimeSpan.FromSeconds(2), BreakDuration = TimeSpan.FromSeconds(3), ShouldHandle = new PredicateBuilder().Handle<TimeoutRejectedException>().Handle<IOException>() });
b.AddTimeout(TimeSpan.FromSeconds(1)); var pipe = b.Build();
bool Spend() { if (!budget) return true; lock (seats) { if (tokens < 1) return false; tokens--; return true; } }
async Task Client() { if (budget) lock (seats) tokens = Math.Min(100, tokens + 0.1); try { await pipe.ExecuteAsync(async ct => await Server(ct).WaitAsync(ct)); Interlocked.Increment(ref good[Math.Min(59, (int)clock.Elapsed.TotalSeconds)]); } catch (Exception) { Interlocked.Increment(ref failed); } }
double sent = 0; while (clock.Elapsed.TotalSeconds < 50) { for (var due = clock.Elapsed.TotalSeconds * 800; sent < due; sent++) _ = Client(); await Task.Delay(5); }
Console.WriteLine($"{string.Join(' ', args)}\n успех  {string.Join(' ', good.Take(50))}\n приход {string.Join(' ', load.Take(50))}\n без ответа {failed}");
