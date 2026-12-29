using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Npgsql;
using UnderLoad;

public class OrdersTests : IAsyncLifetime
{
    static readonly string Url = Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab;Maximum Pool Size=40";
    readonly NpgsqlDataSource db = NpgsqlDataSource.Create(Url);
    readonly FakeBank bank = new();
    readonly List<WebApplication> servers = [];
    readonly List<HttpClient> clients = [];

    // Два сервера за балансировщиком: база и банк общие, память у каждого своя.
    public async Task InitializeAsync()
    {
        using var schema = new StreamReader(typeof(OrdersTests).Assembly.GetManifestResourceStream("schema.sql")!);
        await Run("drop schema public cascade; create schema public;" + await schema.ReadToEndAsync());
        await Run("insert into concerts values (1, 100, 5000), (2, 0, 5000), (3, 30, 5000)");
        for (int i = 0; i < 2; i++)
        {
            var app = Api.Build(db, bank);
            app.Urls.Add("http://127.0.0.1:0");
            await app.StartAsync();
            servers.Add(app);
            clients.Add(new HttpClient { BaseAddress = new(app.Urls.First()) });
        }
    }
    public async Task DisposeAsync()
    {
        foreach (var c in clients) c.Dispose();
        foreach (var s in servers) await s.DisposeAsync();
        await db.DisposeAsync();
    }

    async Task Run(string sql) { await using var c = db.CreateCommand(sql); await c.ExecuteNonQueryAsync(); }
    async Task<T> One<T>(string sql) { await using var c = db.CreateCommand(sql); return (T)(await c.ExecuteScalarAsync())!; }
    record Reply(HttpStatusCode Status, string Body, HttpResponseMessage Http);
    async Task<Reply> Buy(int server, string? key, int concert = 1, int seats = 2, CancellationToken stop = default)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/orders") { Content = JsonContent.Create(new { concertId = concert, seats }) };
        if (key is not null) request.Headers.Add("Idempotency-Key", key);
        var http = await clients[server].SendAsync(request, stop);
        return new(http.StatusCode, await http.Content.ReadAsStringAsync(stop), http);
    }
    static void Problem(Reply r, HttpStatusCode status)
    {
        Assert.True(r.Status == status, $"ожидался код {(int)status}, пришёл {(int)r.Status}: {r.Body}");
        Assert.Equal("application/problem+json", r.Http.Content.Headers.ContentType?.MediaType);
    }
    async Task Exactly(int orders, int charges, int seatsLeft, int concert = 1)
    {
        var paid = await One<long>($"select count(*) from orders where concert_id = {concert} and status = 'paid'");
        var left = await One<int>($"select seats from concerts where id = {concert}");
        Assert.True(paid == orders && bank.Charges == charges && left == seatsLeft, $"оплаченных заказов {paid} (нужно {orders}), списаний {bank.Charges} (нужно {charges}), мест осталось {left} (нужно {seatsLeft})");
    }

    [Fact(DisplayName = "1. Обычная покупка: 201, адрес заказа, деньги и места")]
    public async Task Plain()
    {
        var r = await Buy(0, "k1");
        Assert.True(r.Status == HttpStatusCode.Created, $"{(int)r.Status}: {r.Body}");
        var order = JsonDocument.Parse(r.Body).RootElement;
        Assert.Equal($"/orders/{order.GetProperty("id")}", r.Http.Headers.Location?.OriginalString);
        Assert.Equal(10_000m, order.GetProperty("total").GetDecimal());
        Assert.StartsWith("чек-", order.GetProperty("receipt").GetString());
        await Exactly(orders: 1, charges: 1, seatsLeft: 98);
    }

    [Fact(DisplayName = "2. Без ключа или с нелепым числом мест: 400 и ни одного списания")]
    public async Task NoKey()
    {
        Problem(await Buy(0, null), HttpStatusCode.BadRequest);
        foreach (var seats in new[] { 0, -5 }) Problem(await Buy(0, "k" + seats, seats: seats), HttpStatusCode.BadRequest);
        await Exactly(orders: 0, charges: 0, seatsLeft: 100);
    }

    [Fact(DisplayName = "3. Повтор на другом сервере: тот же ответ, второго списания нет")]
    public async Task Repeat()
    {
        var first = await Buy(0, "k1"); var second = await Buy(1, "k1");
        Assert.Equal(HttpStatusCode.Created, second.Status);
        Assert.Equal(first.Body, second.Body);
        await Exactly(orders: 1, charges: 1, seatsLeft: 98);
    }

    [Fact(DisplayName = "4. Двадцать одновременных повторов на двух серверах")]
    public async Task Parallel()
    {
        bank.Delay = TimeSpan.FromMilliseconds(150);
        var all = await Task.WhenAll(Enumerable.Range(0, 20).Select(i => Buy(i % 2, "k1")));
        Assert.All(all, r => Assert.True(r.Status is HttpStatusCode.Created || (r.Status == HttpStatusCode.Conflict && r.Http.Headers.RetryAfter is not null), $"повтор получил {(int)r.Status} без Retry-After: {r.Body}"));
        Assert.Single(all.Where(r => r.Status == HttpStatusCode.Created).Select(r => r.Body).Distinct());
        Assert.Equal(HttpStatusCode.Created, (await Buy(0, "k1")).Status);
        await Exactly(orders: 1, charges: 1, seatsLeft: 98);
    }

    [Fact(DisplayName = "5. Тот же ключ с другим телом: 422")]
    public async Task OtherBody()
    {
        await Buy(0, "k1", seats: 2);
        Problem(await Buy(1, "k1", seats: 3), HttpStatusCode.UnprocessableEntity);
        Problem(await Buy(1, "k1", concert: 3, seats: 2), HttpStatusCode.UnprocessableEntity);
        await Exactly(orders: 1, charges: 1, seatsLeft: 98);
    }

    [Fact(DisplayName = "6. Мест нет: 409, деньги не тронуты")]
    public async Task SoldOut()
    {
        // повтор обязан получить тот же отказ: если от первой попытки остался заказ, второй раз его оплатят
        for (int i = 0; i < 2; i++) Problem(await Buy(i, "k1", concert: 2), HttpStatusCode.Conflict);
        await Exactly(orders: 0, charges: 0, seatsLeft: 0, concert: 2);
    }

    [Fact(DisplayName = "7. Банк списал, а ответ потерялся: 503, повтор доводит заказ до конца")]
    public async Task LostAnswer()
    {
        bank.LoseAnswers = 2;
        for (int i = 0; i < 2; i++)
        {
            var lost = await Buy(i, "k1");
            Problem(lost, HttpStatusCode.ServiceUnavailable);
            Assert.True(lost.Http.Headers.RetryAfter is not null, "нет Retry-After: клиент не знает, что можно повторить");
            var left = await One<int>("select seats from concerts where id = 1");
            Assert.True(left == 98, $"банк мог списать деньги, а места не заняты: осталось {left} (нужно 98)");
        }
        Assert.Equal(HttpStatusCode.Created, (await Buy(0, "k1")).Status);
        await Exactly(orders: 1, charges: 1, seatsLeft: 98);
    }

    [Fact(DisplayName = "8. Покупатель ушёл посреди оплаты и вернулся")]
    public async Task ClientLeft()
    {
        bank.Delay = TimeSpan.FromMilliseconds(300);
        using var leave = new CancellationTokenSource(100);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Buy(0, "k1", stop: leave.Token));
        await Task.Delay(400);
        Assert.Equal(HttpStatusCode.Created, (await Buy(1, "k1")).Status);
        await Exactly(orders: 1, charges: 1, seatsLeft: 98);
    }

    [Fact(DisplayName = "9. Шестьдесят покупателей на тридцать мест")]
    public async Task Crowd()
    {
        var all = await Task.WhenAll(Enumerable.Range(0, 60).Select(i => Buy(i % 2, "k" + i, concert: 3, seats: 1)));
        Assert.Equal(30, all.Count(r => r.Status == HttpStatusCode.Created));
        Assert.All(all.Where(r => r.Status != HttpStatusCode.Created), r => Problem(r, HttpStatusCode.Conflict));
        await Exactly(orders: 30, charges: 30, seatsLeft: 0, concert: 3);
        Assert.Equal(150_000m, bank.Money);
    }
}
