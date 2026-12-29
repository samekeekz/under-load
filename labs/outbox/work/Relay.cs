using Confluent.Kafka;
using Npgsql;

namespace UnderLoad;

/// <summary>Отправитель: переносит события из таблицы outbox в Kafka. Запущен в каждом экземпляре сервиса.</summary>
public class Relay(NpgsqlDataSource db, IProducer<string, string> producer, string topic)
{
    public async Task RunAsync(CancellationToken stop)
    {
        // Здесь пока никто не работает.
        await Task.Delay(Timeout.Infinite, stop);
    }
}
