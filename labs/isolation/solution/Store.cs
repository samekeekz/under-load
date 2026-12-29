using Npgsql;

namespace UnderLoad;

public record Job(int Id, string Email);

public class Store(NpgsqlDataSource db)
{
    // Проверка и запись в одной команде: база перечитает строку, если её успели поменять.
    public async Task<bool> BuyAsync(int concertId, int count)
    {
        await using var command = db.CreateCommand("update concerts set seats = seats - $1 where id = $2 and seats >= $1");
        command.Parameters.Add(new() { Value = count });
        command.Parameters.Add(new() { Value = concertId });
        return await command.ExecuteNonQueryAsync() == 1;
    }

    // Правило про несколько строк. Запираем одну общую, концерт: она есть всегда.
    // Другой путь: serializable и повтор при 40001.
    public async Task<bool> LeaveAsync(int concertId, string name)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();

        await using var guard = new NpgsqlCommand("select 1 from concerts where id = $1 for no key update", connection) { Parameters = { new() { Value = concertId } } };
        await guard.ExecuteScalarAsync();
        await using var count = new NpgsqlCommand("select count(*) from staff where concert_id = $1 and on_duty", connection) { Parameters = { new() { Value = concertId } } };
        if ((long)(await count.ExecuteScalarAsync())! < 2) return false;

        await using var leave = new NpgsqlCommand("update staff set on_duty = false where concert_id = $1 and name = $2", connection) { Parameters = { new() { Value = concertId }, new() { Value = name } } };
        await leave.ExecuteNonQueryAsync();
        await transaction.CommitAsync();
        return true;
    }

    // Кошельки запираем в одном порядке, по возрастанию id, поэтому круга ожидания не бывает.
    public async Task<bool> TransferAsync(int from, int to, decimal amount)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();

        await using var guard = new NpgsqlCommand("select 1 from wallets where id = any($1) order by id for no key update", connection) { Parameters = { new() { Value = new[] { from, to } } } };
        await guard.ExecuteNonQueryAsync();
        await using var take = new NpgsqlCommand("update wallets set money = money - $1 where id = $2 and money >= $1", connection) { Parameters = { new() { Value = amount }, new() { Value = from } } };
        if (await take.ExecuteNonQueryAsync() == 0) return false;

        await using var give = new NpgsqlCommand("update wallets set money = money + $1 where id = $2", connection) { Parameters = { new() { Value = amount }, new() { Value = to } } };
        await give.ExecuteNonQueryAsync();
        await transaction.CommitAsync();
        return true;
    }

    public async Task<List<Job>> TakeAsync(string worker, int count, TimeSpan lease)
    {
        await using var command = db.CreateCommand("""
            update jobs set status = 'taken', worker = $1, locked_until = now() + $3
            where id in (
              select id from jobs
              where status = 'new' or (status = 'taken' and locked_until < now())
              order by id
              limit $2
              for update skip locked
            )
            returning id, email
            """);
        command.Parameters.Add(new() { Value = worker });
        command.Parameters.Add(new() { Value = count });
        command.Parameters.Add(new() { Value = lease });
        var jobs = new List<Job>();
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync()) jobs.Add(new(reader.GetInt32(0), reader.GetString(1)));
        return jobs;
    }

    // Свою работу узнаём по имени: если её забрал другой, строка не подойдёт.
    public async Task<bool> DoneAsync(string worker, int id)
    {
        await using var command = db.CreateCommand("update jobs set status = 'done' where id = $1 and worker = $2 and status = 'taken'");
        command.Parameters.Add(new() { Value = id });
        command.Parameters.Add(new() { Value = worker });
        return await command.ExecuteNonQueryAsync() == 1;
    }
}
