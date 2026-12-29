using Npgsql;

namespace UnderLoad;

/// <summary>Покупка через три сервиса: места, банк и наша база.</summary>
/// <param name="lease">На сколько обработчик берёт покупку себе. Молчит дольше: её забирает другой.</param>
public class Checkout(NpgsqlDataSource db, ISeats seats, IBank bank, TimeSpan lease)
{
    record Saga(long OrderId, int Taken, int Step, bool Undoing, int Attempt, int ConcertId, int Seat, decimal Amount);
    const int Parallel = 16;

    /// <summary>Принять заказ и сразу ответить. Остальное сделает RunAsync.</summary>
    public async Task StartAsync(long orderId, int concertId, int seat, decimal amount, CancellationToken ct)
    {
        // Одна команда: либо есть и заказ, и сага, либо ничего. Второе нажатие «купить» ничего не меняет.
        await Sql("""
            with o as (insert into orders (id, concert_id, seat, amount) values ($1, $2, $3, $4) on conflict do nothing returning id)
            insert into sagas (order_id) select id from o
            """, ct, orderId, concertId, seat, amount);
    }

    /// <summary>Работает в каждом экземпляре сервиса, пока его не остановят: доводит покупки до конца.</summary>
    public Task RunAsync(CancellationToken stop) => Task.WhenAll(Enumerable.Range(0, Parallel).Select(_ => LoopAsync(stop)));   // одна зависшая не держит остальных

    async Task LoopAsync(CancellationToken stop)
    {
        while (true)
        {
            try
            {
                if (await TakeAsync(stop) is { } saga) await StepAsync(saga, stop);
                else await Task.Delay(100, stop);
            }
            catch (NpgsqlException e)          // база вернётся, состояние в ней
            {
                Console.Error.WriteLine($"сага: {e.Message}"); await Task.Delay(500, stop);
            }
        }
    }

    /// <summary>Берём покупку в аренду. Транзакция короткая: пока мы ждём банк, база свободна.</summary>
    async Task<Saga?> TakeAsync(CancellationToken stop)
    {
        await using var take = db.CreateCommand("""
            update sagas s set next_at = now() + $1, taken = taken + 1
            from orders o
            where o.id = s.order_id and s.order_id = (
              select order_id from sagas where finished_at is null and next_at <= now()
              order by next_at limit 1 for update skip locked)
            returning s.order_id, s.taken, s.step, s.undoing, s.attempt, o.concert_id, o.seat, o.amount
            """);
        take.Parameters.Add(new() { Value = lease });
        await using var row = await take.ExecuteReaderAsync(stop);
        return await row.ReadAsync(stop) ? new(row.GetInt64(0), row.GetInt32(1), row.GetInt32(2), row.GetBoolean(3), row.GetInt32(4), row.GetInt32(5), row.GetInt32(6), row.GetDecimal(7)) : null;
    }

    async Task StepAsync(Saga saga, CancellationToken stop)
    {
        // Вызов короче аренды: иначе покупку уже взял другой, а мы всё ещё ждём.
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(stop); limit.CancelAfter(lease / 2);
        try
        {
            await (saga.Undoing ? UndoAsync(saga, limit.Token) : DoAsync(saga, limit.Token));
        }
        catch (Refused e) when (!saga.Undoing)   // это ответ, а не сбой: идём назад
        {
            await Sql("""
                with s as (update sagas set undoing = true, attempt = 0, next_at = now() where order_id = $1 and taken = $2 returning order_id)
                update orders set reason = $3 where id in (select order_id from s)
                """, stop, saga.OrderId, saga.Taken, e.Message);
        }
        catch (Exception e) when (e is not NpgsqlException && !stop.IsCancellationRequested)   // не знаем, успел ли сосед: повторим тот же шаг с тем же ключом
        {
            var pause = TimeSpan.FromMilliseconds(Math.Min(30_000, 100 << Math.Min(saga.Attempt, 8)));
            await Sql("update sagas set attempt = attempt + 1, next_at = now() + $3 where order_id = $1 and taken = $2", stop, saga.OrderId, saga.Taken, pause);
        }
    }

    async Task DoAsync(Saga saga, CancellationToken ct)
    {
        switch (saga.Step)
        {
            case 0: await seats.HoldAsync(saga.OrderId, saga.Seat, ct); break;
            case 1: await bank.ChargeAsync(Key(saga), saga.Amount, ct); break;
            case 2:
                // Свой шаг в своей базе: конец саги и статус заказа одной командой.
                var done = await Sql("""
                    with s as (
                      update sagas set step = 3, finished_at = now()
                      where order_id = $1 and taken = $2 and not (select cancelled from concerts where id = $3)
                      returning order_id)
                    update orders set status = 'confirmed' where id in (select order_id from s)
                    """, ct, saga.OrderId, saga.Taken, saga.ConcertId);
                if (done == 0 && await CancelledAsync(saga.ConcertId, ct)) throw new Refused("концерт отменён");
                return;
        }
        await SaveAsync(saga, saga.Step + 1, undoing: false, ct);
    }

    async Task UndoAsync(Saga saga, CancellationToken ct)
    {
        switch (saga.Step)
        {
            case 2: await bank.RefundAsync(Key(saga), ct); break;
            case 1: await seats.ReleaseAsync(saga.OrderId, saga.Seat, ct); break;
            case 0:
                await Sql("""
                    with s as (update sagas set finished_at = now() where order_id = $1 and taken = $2 returning order_id)
                    update orders set status = 'cancelled' where id in (select order_id from s)
                    """, ct, saga.OrderId, saga.Taken);
                return;
        }
        await SaveAsync(saga, saga.Step - 1, undoing: true, ct);
    }

    /// <summary>Записать, куда дошли. Условие на номер аренды: опоздавший, у которого покупку уже забрали, ничего не испортит.
    /// Сравнить шаг мало: новый хозяин может стоять на том же шаге.</summary>
    Task SaveAsync(Saga was, int step, bool undoing, CancellationToken ct) =>
        Sql("update sagas set step = $3, undoing = $4, attempt = 0, next_at = now() where order_id = $1 and taken = $2", ct, was.OrderId, was.Taken, step, undoing);

    async Task<bool> CancelledAsync(int concertId, CancellationToken ct)
    {
        await using var query = db.CreateCommand("select cancelled from concerts where id = $1"); query.Parameters.Add(new() { Value = concertId });
        return (bool)(await query.ExecuteScalarAsync(ct))!;
    }

    static string Key(Saga saga) => $"order-{saga.OrderId}";

    /// <summary>Номера заказов, которые тянутся дольше срока: для графика и дежурного.</summary>
    public async Task<List<long>> StuckAsync(TimeSpan olderThan, CancellationToken ct)
    {
        await using var query = db.CreateCommand("select order_id from sagas where finished_at is null and started_at < now() - $1 order by started_at");
        query.Parameters.Add(new() { Value = olderThan });
        await using var row = await query.ExecuteReaderAsync(ct); var list = new List<long>();
        while (await row.ReadAsync(ct)) list.Add(row.GetInt64(0));
        return list;
    }

    async Task<int> Sql(string sql, CancellationToken ct, params object[] args)
    {
        await using var command = db.CreateCommand(sql); foreach (var a in args) command.Parameters.Add(new() { Value = a });
        return await command.ExecuteNonQueryAsync(ct);
    }
}
