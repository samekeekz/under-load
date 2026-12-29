using Microsoft.EntityFrameworkCore;
using Npgsql;
using UnderLoad;

public class CatalogTests : IAsyncLifetime
{
    static readonly string Url = Environment.GetEnvironmentVariable("LAB_PG") ?? "Host=127.0.0.1;Port=15432;Username=postgres;Password=lab";
    readonly Meter meter = new();
    TicketsDb db = null!;
    Catalog catalog = null!;

    public async Task InitializeAsync()
    {
        await using var c = new NpgsqlConnection(Url);
        await c.OpenAsync();
        await using var setup = new NpgsqlCommand("""
            drop table if exists reviews, orders, users, concerts;
            create table concerts (id int primary key, title text not null);
            create table users (id int primary key, email text not null);
            create table orders (id int primary key, user_id int not null references users, concert_id int not null references concerts, status text not null, total numeric(12, 2) not null, created_at timestamptz not null);
            create table reviews (id int primary key, concert_id int not null references concerts, text text not null);
            insert into concerts select i, 'Концерт ' || i from generate_series(1, 100) i;
            insert into users select i, 'user' || i || '@example.com' from generate_series(1, 1000) i;
            insert into orders select i, 1 + i * 7 % 1000, 1 + i % 100, case when i % 50 = 0 then 'pending' when i % 9 = 0 then 'cancelled' else 'paid' end, 1000 + i % 500, timestamptz '2026-01-01' + i * interval '10 minutes' from generate_series(1, 20000) i;
            insert into reviews select i, 1 + i % 100, 'Отзыв ' || i from generate_series(1, 5000) i;
            create index on orders (concert_id);
            create index on orders (created_at);
            create index on reviews (concert_id);
            analyze;
            """, c);
        await setup.ExecuteNonQueryAsync();
        db = new TicketsDb(new DbContextOptionsBuilder().UseNpgsql(Url).AddInterceptors(meter).Options);
        catalog = new Catalog(db);
    }
    public async Task DisposeAsync() => await db.DisposeAsync();

    async Task<T> One<T>(string sql) { await using var c = new NpgsqlConnection(Url); await c.OpenAsync(); await using var q = new NpgsqlCommand(sql, c); return (T)(await q.ExecuteScalarAsync())!; }
    async Task Do(string sql) { await using var c = new NpgsqlConnection(Url); await c.OpenAsync(); await using var q = new NpgsqlCommand(sql, c); await q.ExecuteNonQueryAsync(); }
    async Task<string> Plan(string sql, NpgsqlParameter[] parameters)
    {
        await using var c = new NpgsqlConnection(Url); await c.OpenAsync();
        await using var q = new NpgsqlCommand("explain " + sql, c); foreach (var p in parameters) q.Parameters.Add(p.Clone());
        var lines = new List<string>(); await using var reader = await q.ExecuteReaderAsync();
        while (await reader.ReadAsync()) lines.Add(reader.GetString(0));
        return string.Join('\n', lines);
    }
    void Cost(int queries, int rows, int tracked = 0)
    {
        Assert.True(meter.Sql.Count <= queries, $"запросов {meter.Sql.Count}, хватит {queries}");
        Assert.True(meter.Rows <= rows, $"прочитано строк {meter.Rows}, хватит {rows}");
        Assert.True(db.ChangeTracker.Entries().Count() <= tracked, $"контекст следит за {db.ChangeTracker.Entries().Count()} объектами, а нужно не больше {tracked}");
    }

    [Fact(DisplayName = "Страница концертов: один запрос, по строке на концерт")]
    public async Task Concerts()
    {
        var rows = await catalog.ConcertsAsync(40);
        Assert.Equal(40, rows.Count);
        Assert.Equal(await One<decimal>("select sum(total) from orders where concert_id = 7 and status = 'paid'"), rows.Single(r => r.Id == 7).Revenue);
        Assert.Equal(await One<long>("select count(*) from orders where concert_id = 7 and status = 'paid'"), rows.Single(r => r.Id == 7).Sold);
        Cost(queries: 1, rows: 41);
    }

    [Fact(DisplayName = "Лента заказов: двадцать строк, а не вся таблица")]
    public async Task Orders()
    {
        var first = await catalog.OrdersAsync(null, 20);
        var second = await catalog.OrdersAsync(first[^1].Id, 20);
        Assert.Equal(Enumerable.Range(0, 40).Select(i => 20000 - i), first.Concat(second).Select(o => o.Id));
        Assert.Equal(await One<string>("select email from users join orders on users.id = user_id where orders.id = 19990"), first.Single(o => o.Id == 19990).Email);
        Cost(queries: 2, rows: 42);
        Assert.DoesNotContain(meter.Sql, s => s.Contains("OFFSET", StringComparison.OrdinalIgnoreCase));
    }

    [Fact(DisplayName = "Карточка: заказы не перемножаются с отзывами")]
    public async Task Card()
    {
        var card = await catalog.CardAsync(5);
        Assert.Equal(200, card.Buyers.Count);
        Assert.Equal(50, card.Reviews.Count);
        Assert.Equal(card.Buyers.Order(), card.Buyers);
        Cost(queries: 3, rows: 260);
    }

    [Fact(DisplayName = "Отмена зависших: одна команда, ни одного объекта в памяти")]
    public async Task Cancel()
    {
        Assert.Equal(400, await catalog.CancelPendingAsync());
        Assert.Equal(0L, await One<long>("select count(*) from orders where status = 'pending'"));
        Cost(queries: 1, rows: 0);
    }

    [Fact(DisplayName = "Выручка за день идёт по индексу")]
    public async Task Revenue()
    {
        // по одному оплаченному заказу ровно в полночь: первый входит в день, второй уже нет
        await Do("insert into orders values (30001, 1, 1, 'paid', 111, '2026-03-15T00:00Z'), (30002, 1, 1, 'paid', 222, '2026-03-16T00:00Z')");
        var revenue = await catalog.RevenueAsync(new DateOnly(2026, 3, 15));
        Assert.Equal(await One<decimal>("select sum(total) from orders where status = 'paid' and created_at >= '2026-03-15T00:00Z' and created_at < '2026-03-16T00:00Z'"), revenue);
        Cost(queries: 1, rows: 2);
        var plan = await Plan(meter.Sql[^1], meter.Parameters[^1]);
        Assert.True(plan.Contains("orders_created_at_idx"), "индекс по created_at не сработал, вот план:\n" + plan);
    }

    [Fact(DisplayName = "Второй не затирает чужое переименование")]
    public async Task Rename()
    {
        var seen = await db.Concerts.AsNoTracking().Where(c => c.Id == 3).Select(c => c.Version).SingleAsync();
        Assert.True(await catalog.RenameAsync(3, seen, "Первый"));
        db.ChangeTracker.Clear();
        Assert.False(await catalog.RenameAsync(3, seen, "Второй"), "второй сохранил поверх первого");
        Assert.Equal("Первый", await One<string>("select title from concerts where id = 3"));

        // Чужая правка успевает ровно между чтением и записью. Если решение держит замок, чужая подождёт и уступит.
        var fresh = await db.Concerts.AsNoTracking().Where(c => c.Id == 4).Select(c => c.Version).SingleAsync();
        bool? slipped = null;
        meter.Before = sql =>
        {
            if (slipped is not null || !sql.Contains("UPDATE concerts", StringComparison.OrdinalIgnoreCase)) return;
            slipped = false;
            try { Do("set lock_timeout = '300ms'; update concerts set title = 'Чужой' where id = 4").GetAwaiter().GetResult(); slipped = true; }
            catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.LockNotAvailable) { }
        };
        var saved = await catalog.RenameAsync(4, fresh, "Мой");
        Assert.True(slipped is not null, "команда UPDATE concerts не выполнялась");
        Assert.True(saved == !slipped, "между чтением и записью название поменяли, а мы сохранили поверх");
        Assert.Equal(slipped == true ? "Чужой" : "Мой", await One<string>("select title from concerts where id = 4"));
    }
}
