using Npgsql;

namespace UnderLoad;

public static class Sql
{
    static long rows;
    /// <summary>Сколько строк приехало из базы с начала прогона.</summary>
    public static long Rows => Interlocked.Read(ref rows);

    /// <summary>Выполнить запрос с параметрами $1, $2… и собрать строки в список.</summary>
    public static async Task<List<T>> ListAsync<T>(this NpgsqlDataSource db, string sql, Func<NpgsqlDataReader, T> read, CancellationToken ct, params object[] args)
    {
        await using var command = db.CreateCommand(sql); foreach (var a in args) command.Parameters.Add(new() { Value = a });
        await using var row = await command.ExecuteReaderAsync(ct); var list = new List<T>();
        while (await row.ReadAsync(ct)) { list.Add(read(row)); Interlocked.Increment(ref rows); }
        return list;
    }
}
