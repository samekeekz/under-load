using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Npgsql;
using UnderLoad;

public class ApiTests : IAsyncLifetime
{
    static readonly string Pg = Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab";
    readonly NpgsqlDataSource db = NpgsqlDataSource.Create(Pg + ";Maximum Pool Size=20"); readonly NpgsqlDataSource look = NpgsqlDataSource.Create(Pg); WebApplication app = null!; HttpClient http = null!;
    readonly ConcurrentQueue<string> sql = new(); readonly ActivityListener listener;

    public ApiTests()
    {
        listener = new() { ShouldListenTo = s => s.Name == "Npgsql", Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllData, ActivityStopped = a => { if ((a.GetTagItem("db.query.text") ?? a.GetTagItem("db.statement")) is string text) sql.Enqueue(text); } };
        ActivitySource.AddActivityListener(listener);
    }
    public async Task InitializeAsync()
    {
        using var schema = new StreamReader(typeof(ApiTests).Assembly.GetManifestResourceStream("schema.sql")!);
        await Run("drop schema public cascade; create schema public;" + await schema.ReadToEndAsync()); await db.ReloadTypesAsync();
        app = Api.Build(db); app.Urls.Add("http://127.0.0.1:0"); await app.StartAsync(); http = new() { BaseAddress = new(app.Urls.First()), Timeout = TimeSpan.FromSeconds(10) }; sql.Clear();
    }
    public async Task DisposeAsync() { http.Dispose(); await app.DisposeAsync(); await db.DisposeAsync(); await look.DisposeAsync(); listener.Dispose(); }
    async Task Run(string text) { await using var c = db.CreateCommand(text); await c.ExecuteNonQueryAsync(); }

    record Answer(JsonElement Data, JsonElement Errors, string Text) { public bool Failed => Errors.ValueKind == JsonValueKind.Array; }
    async Task<Answer> Ask(string query, int? user = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/graphql") { Content = JsonContent.Create(new { query }) }; if (user is not null) request.Headers.Add("X-User", user.ToString());
        using var response = await Send(request); var text = await response.Content.ReadAsStringAsync(); var body = JsonDocument.Parse(text).RootElement;
        return new(body.TryGetProperty("data", out var d) ? d : default, body.TryGetProperty("errors", out var e) ? e : default, text);
    }
    async Task<HttpResponseMessage> Send(HttpRequestMessage request)
    {
        try { return await http.SendAsync(request); }
        catch (TaskCanceledException) { throw new Xunit.Sdk.XunitException($"за десять секунд ответа нет, запросов к базе уже {sql.Count}"); }
    }
    static string Short(Answer a) => a.Text.Length > 300 ? a.Text[..300] + "…" : a.Text;
    static IEnumerable<JsonElement> List(JsonElement x, string name) => x.GetProperty(name).EnumerateArray();

    [Fact(DisplayName = "1. Афиша на сорок концертов: единицы запросов к базе, а не восемьдесят")]
    public async Task Loader()
    {
        var a = await Ask("{ concerts(first: 40) { id title hall { name } seatsLeft } }"); Assert.False(a.Failed, Short(a)); var list = List(a.Data, "concerts").ToList(); Assert.Equal(40, list.Count);
        Assert.Equal("Зал 2", list[0].GetProperty("hall").GetProperty("name").GetString()); Assert.All(list, c => { var id = c.GetProperty("id").GetInt32(); Assert.True(c.GetProperty("seatsLeft").ToString() == $"{(id == 13 ? 0 : 20 - id % 20)}", $"концерт {id}: seatsLeft {c.GetProperty("seatsLeft")}" + (id == 13 ? ", а он продан целиком, должно быть 0" : "")); });
        Assert.True(sql.Count <= 9, $"запросов к базе: {sql.Count}");   // хватает трёх, но Hot Chocolate вправе разделить пачку
    }

    [Fact(DisplayName = "2. Последние отзывы с авторами у десяти концертов: единицы запросов, у каждого концерта свои, лишнего не читали")]
    public async Task Nested()
    {
        long read = Sql.Rows; var a = await Ask("{ concerts(first: 10) { id lastReviews(first: 3) { id author { name } concert { id } } } }"); Assert.False(a.Failed, Short(a));
        foreach (var c in List(a.Data, "concerts")) { var r = List(c, "lastReviews").ToList(); Assert.Equal(3, r.Count); Assert.All(r, x => Assert.Equal(c.GetProperty("id").GetInt32(), x.GetProperty("concert").GetProperty("id").GetInt32())); Assert.Equal(r.Select(x => x.GetProperty("id").GetInt32()).OrderDescending(), r.Select(x => x.GetProperty("id").GetInt32())); }
        Assert.True(sql.Count <= 12, $"запросов к базе: {sql.Count}"); Assert.True(Sql.Rows - read <= 120, $"на тридцать отзывов из базы приехало {Sql.Rows - read} строк");
    }

    [Fact(DisplayName = "3. Почту видит только её хозяин, какой бы дорогой до неё ни дошли")]
    public async Task Rights()
    {
        const string query = "{ concerts(first: 8) { lastReviews(first: 3) { author { id name email } } } reviews(concertId: 7, first: 20) { nodes { author { id email } } } }";
        foreach (int? viewer in new int?[] { null, 7, 8 })
        {
            var a = await Ask(query, viewer); Assert.True(a.Data.ValueKind == JsonValueKind.Object, "ради одной почты пропала вся страница: " + Short(a));
            var people = List(a.Data, "concerts").SelectMany(c => List(c, "lastReviews")).Concat(List(a.Data.GetProperty("reviews"), "nodes")).Select(r => r.GetProperty("author")).ToList();
            people.Add((await Ask("{ user(id: 7) { id email } }", viewer)).Data.GetProperty("user")); Assert.Equal(45, people.Count); Assert.All(people, p => { var id = p.GetProperty("id").GetInt32(); Assert.Equal(id == viewer ? $"user{id}@example.com" : null, p.GetProperty("email").GetString()); });
        }
    }

    [Fact(DisplayName = "4. Запрос на миллион объектов отклонён до базы, обычный проходит")]
    public async Task Cost()
    {
        foreach (var bad in new[] { "{ concerts(first: 100) { lastReviews(first: 100) { author { name } } } }", "{ concerts(first: 100) { lastReviews(first: 100) { concert { lastReviews(first: 100) { author { name } } } } } }", "{ concerts(first: 1000000) { title } }", "{ reviews(concertId: 1, first: 5000) { nodes { text } } }" })
        { sql.Clear(); var a = await Ask(bad); Assert.True(a.Failed, "прошёл запрос: " + bad); Assert.True(sql.IsEmpty, $"отказ пришёл после {sql.Count} запросов к базе: {bad}"); }
        var good = await Ask("{ concerts(first: 20) { title hall { name } seatsLeft lastReviews(first: 3) { text author { name } } } }"); Assert.False(good.Failed, "обычная страница отклонена: " + Short(good));
    }

    [Fact(DisplayName = "5. Пятьдесят попыток входа в одном запросе не проходят, одна проходит")]
    public async Task Aliases()
    {
        var one = await Ask("mutation { login(input: { name: \"Гость 3\", password: \"пароль-3\" }) { ok } }"); Assert.True(one.Data.GetProperty("login").GetProperty("ok").GetBoolean()); sql.Clear();
        var many = await Ask("mutation { " + string.Join(" ", Enumerable.Range(1, 50).Select(i => $"a{i}: login(input: {{ name: \"Гость 3\", password: \"пароль-{i}\" }}) {{ ok }}")) + " }");
        Assert.True(many.Failed && sql.Count <= 5, $"перебор прошёл, попыток: {sql.Count}");
    }

    [Fact(DisplayName = "6. Листаем ленту, пока в неё пишут: ничего не пропало и не повторилось, лишнего не читали")]
    public async Task Pages()
    {
        var seen = new List<int>(); string? after = null; var was = new List<int>(); await using (var c = db.CreateCommand("select id from reviews where concert_id = 7 order by id desc")) await using (var r = await c.ExecuteReaderAsync()) while (await r.ReadAsync()) was.Add(r.GetInt32(0));
        for (int page = 0; page < 20; page++)
        {
            sql.Clear(); long read = Sql.Rows; var a = await Ask($"{{ reviews(concertId: 7, first: 15{(after is null ? "" : $", after: \"{after}\"")}) {{ nodes {{ id }} pageInfo {{ hasNextPage endCursor }} }} }}"); Assert.False(a.Failed, Short(a));
            Assert.All(sql, text => { Assert.Contains("limit", text, StringComparison.OrdinalIgnoreCase); Assert.DoesNotContain("offset", text, StringComparison.OrdinalIgnoreCase); }); Assert.True(Sql.Rows - read <= 16, $"страница на 15 отзывов, а из базы приехало {Sql.Rows - read} строк");
            var part = a.Data.GetProperty("reviews"); seen.AddRange(List(part, "nodes").Select(x => x.GetProperty("id").GetInt32())); after = part.GetProperty("pageInfo").GetProperty("endCursor").GetString();
            if (!part.GetProperty("pageInfo").GetProperty("hasNextPage").GetBoolean()) break;
            await Run("insert into reviews (concert_id, author_id, text) select 7, 1, 'новый' from generate_series(1, 3)");
        }
        Assert.Equal(was, seen);
        var back = await Ask("{ reviews(concertId: 7, last: 3) { nodes { id } } }"); Assert.True(back.Failed || List(back.Data.GetProperty("reviews"), "nodes").Select(x => x.GetProperty("id").GetInt32()).SequenceEqual(was.TakeLast(3)), "last: 3 молча вернул не последние три: либо сделай, либо убери аргумент из схемы");
        var none = await Ask("{ reviews(concertId: 7, first: 0) { pageInfo { hasNextPage endCursor } } }"); Assert.True(none.Failed || !none.Text.Contains("\"hasNextPage\":true") || !none.Text.Contains("\"endCursor\":null"), "first: 0 говорит «дальше есть», а курсора не даёт: клиент зациклится");
    }

    [Fact(DisplayName = "7. Двадцать человек жмут одно место: один взял, остальным ответ SeatTakenError, а не сбой")]
    public async Task Booking()
    {
        const string book = "mutation { bookSeat(input: { seatId: 400 }) { seat { id } errors { __typename } } }"; Assert.Equal(20, (await Ask("{ concerts(first: 30) { seatsLeft } }")).Data.GetProperty("concerts")[19].GetProperty("seatsLeft").GetInt32());
        var guest = await Ask(book); Assert.True(guest.Failed && guest.Errors[0].TryGetProperty("extensions", out var x) && x.TryGetProperty("code", out _), "гость должен получить ошибку с кодом: " + Short(guest));
        // Придержим место, чтобы все двадцать упёрлись в него одновременно.
        await using var hold = await look.OpenConnectionAsync(); await using var t = await hold.BeginTransactionAsync(); await using (var c = new NpgsqlCommand("select 1 from seats where id = 400 for update", hold)) await c.ExecuteScalarAsync();
        var asks = Enumerable.Range(1, 20).Select(i => Task.Run(() => Ask(book, i))).ToList(); await Task.Delay(700); await t.CommitAsync(); var all = await Task.WhenAll(asks); Assert.All(all, a => Assert.False(a.Failed, "отказ это не сбой сервера: " + Short(a)));
        Assert.Single(all, a => a.Data.GetProperty("bookSeat").GetProperty("seat").ValueKind == JsonValueKind.Object);
        Assert.Equal(19, all.Count(a => a.Data.GetProperty("bookSeat").GetProperty("errors") is { ValueKind: JsonValueKind.Array } e && e[0].GetProperty("__typename").GetString()!.StartsWith("SeatTaken")));
        Assert.Equal(19, (await Ask("{ concerts(first: 30) { seatsLeft } }")).Data.GetProperty("concerts")[19].GetProperty("seatsLeft").GetInt32());   // загрузчик не помнит прошлый запрос
    }

    [Fact(DisplayName = "8. Места не посчитались: афиша всё равно пришла, а подробности базы наружу не вышли")]
    public async Task Partial()
    {
        await Run("alter table seats rename to seats_secret"); var a = await Ask("{ concerts(first: 5) { title seatsLeft } }"); Assert.True(a.Failed, "об ошибке не сказали");
        foreach (var secret in new[] { "seats", "42P01", "Npgsql", "relation", "stackTrace" }) Assert.DoesNotContain(secret, a.Errors.ToString().Replace("seatsLeft", ""), StringComparison.OrdinalIgnoreCase);
        Assert.True(a.Data.ValueKind == JsonValueKind.Object, "из-за мест пропала вся афиша"); Assert.All(List(a.Data, "concerts"), c => { Assert.StartsWith("Концерт", c.GetProperty("title").GetString()); Assert.Equal(JsonValueKind.Null, c.GetProperty("seatsLeft").ValueKind); });
    }
}
