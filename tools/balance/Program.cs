using System.Collections.Concurrent;
using System.Diagnostics;
using Yarp.ReverseProxy.Configuration;
using Yarp.ReverseProxy.Health;

const int N = 10; var hits = new int[N]; var urls = new List<string>(); var mode = "ok"; // чем болен сервер 0
for (int i = 0; i < N; i++)
{
    int me = i; var b = WebApplication.CreateSlimBuilder(); b.Logging.ClearProviders(); var a = b.Build(); a.Urls.Add("http://127.0.0.1:0");
    a.MapGet("/", async (HttpContext c) =>
    {
        Interlocked.Increment(ref hits[me]);
        if (me == 0 && mode == "500") return Results.StatusCode(500);
        if (me == 0 && mode == "abort") { c.Abort(); return Results.Empty; }
        await Task.Delay(me == 0 && mode == "slow" ? 100 : 20); return Results.Ok();
    });
    await a.StartAsync(); urls.Add(a.Urls.First());
}
foreach (var policy in new[] { "PowerOfTwoChoices", "LeastRequests", "RoundRobin" })
foreach (var sick in new[] { "ok", "slow", "500", "abort" })
foreach (var check in new[] { "none", "transport", "own" })
{
    if (sick is "ok" or "slow" && check != "none") continue;
    mode = sick; Array.Clear(hits);
    var b = WebApplication.CreateSlimBuilder(); b.Logging.ClearProviders();
    b.Services.AddSingleton<IPassiveHealthCheckPolicy, FiveInRow>();
    b.Services.AddReverseProxy().LoadFromMemory(
        [new RouteConfig { RouteId = "r", ClusterId = "c", Match = new() { Path = "{**all}" } }],
        [new ClusterConfig { ClusterId = "c", LoadBalancingPolicy = policy,
            HealthCheck = check == "none" ? null : new() { Passive = new() { Enabled = true, Policy = check == "transport" ? "TransportFailureRate" : "FiveInRow", ReactivationPeriod = TimeSpan.FromSeconds(30) } },
            Destinations = urls.Select((u, i) => (u, i)).ToDictionary(x => $"d{x.i}", x => new DestinationConfig { Address = x.u }) }]);
    await using var proxy = b.Build(); proxy.MapReverseProxy(); proxy.Urls.Add("http://127.0.0.1:0"); await proxy.StartAsync();
    using var http = new HttpClient(new SocketsHttpHandler { MaxConnectionsPerServer = 1000 }) { BaseAddress = new(proxy.Urls.First()) };
    var times = new ConcurrentBag<double>(); int bad = 0, all = 0; var until = Stopwatch.StartNew();
    await Task.WhenAll(Enumerable.Range(0, 100).Select(async _ => { while (until.Elapsed.TotalSeconds < 3) { var t = Stopwatch.GetTimestamp(); using var r = await http.GetAsync("/"); times.Add(Stopwatch.GetElapsedTime(t).TotalMilliseconds); Interlocked.Increment(ref all); if (!r.IsSuccessStatusCode) Interlocked.Increment(ref bad); } }));
    var s = times.Order().ToList(); Console.WriteLine($"{policy,-18} {sick,-6} {check,-10} запросов {all,6} ошибок {100.0 * bad / all,5:0.0}%  доля сервера 0: {100.0 * hits[0] / hits.Sum(),5:0.0}%  p50 {s[s.Count / 2],5:0} p99 {s[(int)(s.Count * 0.99)],5:0}");
}
class FiveInRow(IDestinationHealthUpdater health) : IPassiveHealthCheckPolicy
{
    readonly ConcurrentDictionary<string, int> bad = new(); public string Name => "FiveInRow";
    public void RequestProxied(HttpContext context, Yarp.ReverseProxy.Model.ClusterState cluster, Yarp.ReverseProxy.Model.DestinationState d)
    {
        if (context.Response.StatusCode < 500) { bad[d.DestinationId] = 0; return; }
        if (bad.AddOrUpdate(d.DestinationId, 1, (_, n) => n + 1) >= 5) { bad[d.DestinationId] = 0; health.SetPassive(cluster, d, Yarp.ReverseProxy.Model.DestinationHealth.Unhealthy, cluster.Model.Config.HealthCheck!.Passive!.ReactivationPeriod!.Value); }
    }
}
