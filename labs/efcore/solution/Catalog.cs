using Microsoft.EntityFrameworkCore;

namespace UnderLoad;

public record ConcertRow(int Id, string Title, int Sold, decimal Revenue);
public record OrderRow(int Id, string Email, string Concert, decimal Total);
public record Card(string Title, List<string> Buyers, List<string> Reviews);

public class Catalog(TicketsDb db)
{
    // Проекция до ToListAsync: база считает сама и присылает по строке на концерт.
    public Task<List<ConcertRow>> ConcertsAsync(int take) =>
        db.Concerts.OrderBy(c => c.Id).Take(take)
            .Select(c => new ConcertRow(c.Id, c.Title, c.Orders.Count(o => o.Status == "paid"), c.Orders.Where(o => o.Status == "paid").Sum(o => o.Total)))
            .ToListAsync();

    // Листаем по ключу: база встаёт на нужное место в индексе и читает take строк.
    public Task<List<OrderRow>> OrdersAsync(int? after, int take) =>
        db.Orders.Where(o => after == null || o.Id < after)
            .OrderByDescending(o => o.Id).Take(take)
            .Select(o => new OrderRow(o.Id, o.User.Email, o.Concert.Title, o.Total))
            .ToListAsync();

    // Две независимые коллекции двумя запросами, иначе каждый заказ повторится с каждым отзывом.
    public Task<Card> CardAsync(int id) =>
        db.Concerts.Where(c => c.Id == id)
            .Select(c => new Card(c.Title, c.Orders.Select(o => o.User.Email).OrderBy(e => e).ToList(), c.Reviews.Select(r => r.Text).OrderBy(t => t).ToList()))
            .AsSplitQuery().FirstAsync();

    public Task<int> CancelPendingAsync() =>
        db.Orders.Where(o => o.Status == "pending").ExecuteUpdateAsync(s => s.SetProperty(o => o.Status, "cancelled"));

    // Слева голая колонка, поэтому работает индекс.
    public Task<decimal> RevenueAsync(DateOnly day)
    {
        var from = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var to = from.AddDays(1);
        return db.Orders.Where(o => o.Status == "paid" && o.CreatedAt >= from && o.CreatedAt < to).SumAsync(o => o.Total);
    }

    // Версия проверяется той же командой, которая пишет. Можно и через IsRowVersion с перехватом DbUpdateConcurrencyException.
    public async Task<bool> RenameAsync(int id, uint seenVersion, string title) =>
        await db.Concerts.Where(c => c.Id == id && c.Version == seenVersion).ExecuteUpdateAsync(s => s.SetProperty(c => c.Title, title)) == 1;
}
