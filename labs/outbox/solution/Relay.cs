using System.Text;
using Confluent.Kafka;
using Npgsql;

namespace UnderLoad;

/// <summary>Отправитель: переносит события из таблицы outbox в Kafka. Запущен в каждом экземпляре сервиса.</summary>
public class Relay(NpgsqlDataSource db, IProducer<string, string> producer, string topic)
{
    const int Batch = 100;
    const long Lock = 5_318_008;   // номер замка: один и тот же у всех экземпляров

    public async Task RunAsync(CancellationToken stop)
    {
        var nextCleaning = DateTime.MinValue;
        while (true)
        {
            var sent = 0;
            try
            {
                sent = await SendBatchAsync(stop);
                if (DateTime.UtcNow >= nextCleaning) { await CleanAsync(stop); nextCleaning = DateTime.UtcNow.AddMinutes(1); }
            }
            catch (Exception e) when (e is NpgsqlException or KafkaException)   // база или Kafka вернутся, строки никуда не денутся
            {
                Console.Error.WriteLine($"outbox: {e.Message}");
            }
            if (sent < Batch) await Task.Delay(200, stop);                        // полная пачка: сразу за следующей
        }
    }

    async Task<int> SendBatchAsync(CancellationToken stop)
    {
        await using var link = await db.OpenConnectionAsync(stop);
        await using var tx = await link.BeginTransactionAsync(stop);

        // Работает один отправитель, остальные ждут своего часа. Иначе вторая сотня обгонит первую и порядок заказа сломается.
        await using (var guard = new NpgsqlCommand("select pg_try_advisory_xact_lock($1)", link, tx) { Parameters = { new() { Value = Lock } } })
            if (!(bool)(await guard.ExecuteScalarAsync(stop))!) return 0;

        List<long> ids = []; List<Task<DeliveryResult<string, string>>> flights = [];
        await using (var read = new NpgsqlCommand($"select id, event_id, key, type, payload from outbox where sent_at is null and error is null order by id limit {Batch}", link, tx))
        await using (var row = await read.ExecuteReaderAsync(stop))
            while (await row.ReadAsync(stop))
            {
                ids.Add(row.GetInt64(0));
                var headers = new Headers { { "event-id", Encoding.UTF8.GetBytes(row.GetGuid(1).ToString()) }, { "type", Encoding.UTF8.GetBytes(row.GetString(3)) } };
                flights.Add(producer.ProduceAsync(topic, new() { Key = row.GetString(2), Value = row.GetString(4), Headers = headers }, stop));
            }
        if (ids.Count == 0) return 0;

        List<long> done = []; KafkaException? down = null;   // пометить можно только то, что Kafka подтвердила
        for (int i = 0; i < ids.Count && down is null; i++)
            try { await flights[i]; done.Add(ids[i]); }
            catch (KafkaException e) when (e.Error.Code is ErrorCode.MsgSizeTooLarge or ErrorCode.InvalidMsg or ErrorCode.InvalidRecord)
            {
                // Виновато само событие. Не держим из-за него остальных, но и не прячем.
                await using var broken = new NpgsqlCommand("update outbox set error = $2 where id = $1", link, tx) { Parameters = { new() { Value = ids[i] }, new() { Value = e.Error.Reason } } };
                await broken.ExecuteNonQueryAsync(stop);
            }
            catch (KafkaException e) { down = e; }           // виновата Kafka: дальше не помечаем, иначе сломаем порядок

        await using var mark = new NpgsqlCommand("update outbox set sent_at = now() where id = any($1)", link, tx) { Parameters = { new() { Value = done.ToArray() } } };
        await mark.ExecuteNonQueryAsync(stop);
        await tx.CommitAsync(stop);
        return down is null ? ids.Count : throw down;
    }

    /// <summary>Раз в минуту, а не после каждой пачки: удаление читает всю таблицу.</summary>
    async Task CleanAsync(CancellationToken stop)
    {
        await using var clean = db.CreateCommand("delete from outbox where sent_at < now() - interval '1 day'");
        await clean.ExecuteNonQueryAsync(stop);
    }
}
