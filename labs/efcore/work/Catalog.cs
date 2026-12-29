using Microsoft.EntityFrameworkCore;

namespace UnderLoad;

public record ConcertRow(int Id, string Title, int Sold, decimal Revenue);
public record OrderRow(int Id, string Email, string Concert, decimal Total);
public record Card(string Title, List<string> Buyers, List<string> Reviews);

// Ответы верные, а база плачет. Тесты считают запросы, строки и объекты, за которыми следит контекст.
public class Catalog(TicketsDb db)
{
    // Страница концертов: сколько продано и на какую сумму. Считаем только оплаченные заказы.
    public async Task<List<ConcertRow>> ConcertsAsync(int take)
    {
        var rows = new List<ConcertRow>();
        foreach (var concert in await db.Concerts.OrderBy(c => c.Id).Take(take).ToListAsync())
        {
            var orders = await db.Orders.Where(o => o.ConcertId == concert.Id && o.Status == "paid").ToListAsync();
            rows.Add(new(concert.Id, concert.Title, orders.Count, orders.Sum(o => o.Total)));
        }
        return rows;
    }

    // Лента заказов, новые сверху. after: id последнего заказа с прошлой страницы, null для первой.
    public async Task<List<OrderRow>> OrdersAsync(int? after, int take)
    {
        var all = await db.Orders.Include(o => o.User).Include(o => o.Concert).OrderByDescending(o => o.Id).ToListAsync();
        return all.Where(o => after is null || o.Id < after).Take(take)
            .Select(o => new OrderRow(o.Id, o.User.Email, o.Concert.Title, o.Total)).ToList();
    }

    // Карточка концерта: почты всех покупателей и все отзывы.
    public async Task<Card> CardAsync(int id)
    {
        var concert = await db.Concerts.Include(c => c.Orders).ThenInclude(o => o.User).Include(c => c.Reviews).FirstAsync(c => c.Id == id);
        return new(concert.Title, concert.Orders.Select(o => o.User.Email).Order().ToList(), concert.Reviews.Select(r => r.Text).Order().ToList());
    }

    // Отменить зависшие заказы. Вернуть, сколько отменили.
    public async Task<int> CancelPendingAsync()
    {
        var pending = await db.Orders.Where(o => o.Status == "pending").ToListAsync();
        foreach (var order in pending) order.Status = "cancelled";
        await db.SaveChangesAsync();
        return pending.Count;
    }

    // Выручка за день по UTC. По created_at есть индекс.
    public async Task<decimal> RevenueAsync(DateOnly day)
    {
        var date = day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        return await db.Orders.Where(o => o.Status == "paid" && o.CreatedAt.Date == date).SumAsync(o => o.Total);
    }

    // Переименовать концерт. false, если его успели поменять после того, как мы открыли карточку.
    public async Task<bool> RenameAsync(int id, uint seenVersion, string title)
    {
        var concert = await db.Concerts.FirstAsync(c => c.Id == id);
        concert.Title = title;
        await db.SaveChangesAsync();
        return true;
    }
}
