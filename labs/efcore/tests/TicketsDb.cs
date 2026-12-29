using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;

namespace UnderLoad;

public class Concert { public int Id { get; set; } public string Title { get; set; } = ""; public uint Version { get; set; } public List<Order> Orders { get; set; } = []; public List<Review> Reviews { get; set; } = []; }
public class User { public int Id { get; set; } public string Email { get; set; } = ""; }
public class Review { public int Id { get; set; } public int ConcertId { get; set; } public string Text { get; set; } = ""; }
public class Order
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public User User { get; set; } = null!;
    public int ConcertId { get; set; }
    public Concert Concert { get; set; } = null!;
    public string Status { get; set; } = "";
    public decimal Total { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class TicketsDb(DbContextOptions options) : DbContext(options)
{
    public DbSet<Concert> Concerts => Set<Concert>();
    public DbSet<User> Users => Set<User>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<Review> Reviews => Set<Review>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<Concert>(e => { e.ToTable("concerts"); e.Property(c => c.Version).IsRowVersion(); });
        model.Entity<User>().ToTable("users");
        model.Entity<Review>().ToTable("reviews");
        model.Entity<Order>().ToTable("orders");
        foreach (var p in model.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.Name != "Version"))
            p.SetColumnName(string.Concat(p.Name.Select((c, i) => char.IsUpper(c) && i > 0 ? "_" + char.ToLower(c) : char.ToLower(c).ToString())));
    }
}

// Считает запросы и строки, которые прочитал код.
public class Meter : DbCommandInterceptor
{
    public List<string> Sql = [];
    public int Rows;
    public override InterceptionResult<DbDataReader> ReaderExecuting(DbCommand c, CommandEventData e, InterceptionResult<DbDataReader> r) { Sql.Add(c.CommandText); return r; }
    public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand c, CommandEventData e, InterceptionResult<DbDataReader> r, CancellationToken t = default) { Sql.Add(c.CommandText); return new(r); }
    public override InterceptionResult<int> NonQueryExecuting(DbCommand c, CommandEventData e, InterceptionResult<int> r) { Sql.Add(c.CommandText); return r; }
    public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand c, CommandEventData e, InterceptionResult<int> r, CancellationToken t = default) { Sql.Add(c.CommandText); return new(r); }
    public override InterceptionResult DataReaderDisposing(DbCommand c, DataReaderDisposingEventData e, InterceptionResult r) { Rows += e.ReadCount; return r; }
}
