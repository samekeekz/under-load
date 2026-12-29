using System.Diagnostics;

namespace UnderLoad;

/// <summary>Итог прогона. Время в миллисекундах, упавшие и не дождавшиеся ответа тоже входят в перцентили.</summary>
public record Report(int Sent, int Failed, double P50, double P99);

public static class LoadTest
{
    /// <summary>Шлёт rate запросов в секунду в течение duration. Ответ не пришёл за timeout: неудача.</summary>
    /// <param name="call">Один запрос. true, если ответ хороший. Может бросить исключение или повиснуть.</param>
    public static async Task<Report> RunAsync(Func<CancellationToken, Task<bool>> call, double rate, TimeSpan duration, TimeSpan timeout)
    {
        var times = new List<double>();
        int failed = 0;
        var clock = Stopwatch.StartNew();
        while (clock.Elapsed < duration)
        {
            var from = Stopwatch.GetTimestamp();
            if (!await call(CancellationToken.None)) failed++;
            times.Add(Stopwatch.GetElapsedTime(from).TotalMilliseconds);
            await Task.Delay(TimeSpan.FromSeconds(1 / rate));
        }
        return new(times.Count, failed, times.Average(), times.Max());
    }

    /// <summary>Наибольшая нагрузка, при которой p99 не больше предела, а неудач не больше процента. Ноль, если не держит и from.</summary>
    /// <param name="run">Прогон с заданной нагрузкой. Каждый стоит времени: уложись в двенадцать.</param>
    public static async Task<double> FindLimitAsync(Func<double, Task<Report>> run, double from, double to, double p99)
    {
        for (var rate = from; rate <= to; rate += 10)
            if ((await run(rate)).P99 > p99) return rate;
        return to;
    }
}
