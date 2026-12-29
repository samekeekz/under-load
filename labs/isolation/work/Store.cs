using Npgsql;

namespace UnderLoad;

public record Job(int Id, string Email);

// Всё в транзакциях, а данные всё равно портятся. Правь этот файл, тесты не трогай.
public class Store(NpgsqlDataSource db)
{
    // Продать count мест. true, если мест хватило.
    public async Task<bool> BuyAsync(int concertId, int count)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();

        await using var read = new NpgsqlCommand("select seats from concerts where id = $1", connection) { Parameters = { new() { Value = concertId } } };
        var seats = (int)(await read.ExecuteScalarAsync())!;
        if (seats < count) return false;

        await using var write = new NpgsqlCommand("update concerts set seats = $1 where id = $2", connection) { Parameters = { new() { Value = seats - count }, new() { Value = concertId } } };
        await write.ExecuteNonQueryAsync();
        await transaction.CommitAsync();
        return true;
    }

    // Отпустить дежурного. Нельзя, если на концерте не останется никого: тогда false.
    public async Task<bool> LeaveAsync(int concertId, string name)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();

        await using var count = new NpgsqlCommand("select count(*) from staff where concert_id = $1 and on_duty", connection) { Parameters = { new() { Value = concertId } } };
        if ((long)(await count.ExecuteScalarAsync())! < 2) return false;

        await using var leave = new NpgsqlCommand("update staff set on_duty = false where concert_id = $1 and name = $2", connection) { Parameters = { new() { Value = concertId }, new() { Value = name } } };
        await leave.ExecuteNonQueryAsync();
        await transaction.CommitAsync();
        return true;
    }

    // Перевести деньги. false, если не хватает.
    public async Task<bool> TransferAsync(int from, int to, decimal amount)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();

        await using var take = new NpgsqlCommand("update wallets set money = money - $1 where id = $2 and money >= $1", connection) { Parameters = { new() { Value = amount }, new() { Value = from } } };
        if (await take.ExecuteNonQueryAsync() == 0) return false;

        await using var give = new NpgsqlCommand("update wallets set money = money + $1 where id = $2", connection) { Parameters = { new() { Value = amount }, new() { Value = to } } };
        await give.ExecuteNonQueryAsync();
        await transaction.CommitAsync();
        return true;
    }

    // Взять до count писем в работу на срок lease. Чужие не трогать и не ждать. Брошенные (срок вышел) брать снова.
    public async Task<List<Job>> TakeAsync(string worker, int count, TimeSpan lease)
    {
        await using var connection = await db.OpenConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        var jobs = new List<Job>();

        await using (var select = new NpgsqlCommand("select id, email from jobs where status = 'new' order by id limit $1", connection) { Parameters = { new() { Value = count } } })
        await using (var reader = await select.ExecuteReaderAsync())
            while (await reader.ReadAsync()) jobs.Add(new(reader.GetInt32(0), reader.GetString(1)));

        await using var mark = new NpgsqlCommand("update jobs set status = 'taken', worker = $1 where id = any($2)", connection) { Parameters = { new() { Value = worker }, new() { Value = jobs.Select(j => j.Id).ToArray() } } };
        await mark.ExecuteNonQueryAsync();
        await transaction.CommitAsync();
        return jobs;
    }

    // Отметить письмо отправленным. false, если работа уже не наша: срок вышел, и её взял другой.
    public async Task<bool> DoneAsync(string worker, int id)
    {
        await using var command = db.CreateCommand("update jobs set status = 'done' where id = $1");
        command.Parameters.Add(new() { Value = id });
        return await command.ExecuteNonQueryAsync() == 1;
    }
}
