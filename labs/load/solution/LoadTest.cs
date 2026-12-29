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
        int count = (int)Math.Round(rate * duration.TotalSeconds);
        var all = new Task<(bool Ok, double Ms)>[count];
        var clock = Stopwatch.StartNew();
        for (int i = 0; i < count; i++)
        {
            // Расписание составлено заранее и не зависит от ответов. Опоздали сами: догоняем, а не сдвигаем.
            var planned = TimeSpan.FromSeconds(i / rate);
            var wait = planned - clock.Elapsed;
            if (wait > TimeSpan.Zero) await Task.Delay(wait);
            all[i] = Task.Run(() => OneAsync(planned));
        }
        var done = await Task.WhenAll(all);
        var times = done.Select(d => d.Ms).Order().ToArray();
        return new(count, done.Count(d => !d.Ok), Percentile(times, 0.5), Percentile(times, 0.99));

        async Task<(bool, double)> OneAsync(TimeSpan planned)
        {
            using var limit = new CancellationTokenSource(timeout);
            bool ok = false;
            try { ok = await call(limit.Token).WaitAsync(limit.Token); }   // WaitAsync: call может не смотреть на токен
            catch { }                                                       // упал или не дождались: это тоже ответ
            return (ok, (clock.Elapsed - planned).TotalMilliseconds);       // от плана, а не от отправки
        }
    }

    static double Percentile(double[] sorted, double p) => sorted.Length == 0 ? 0 : sorted[(int)Math.Ceiling(p * sorted.Length) - 1];

    /// <summary>Наибольшая нагрузка, при которой p99 не больше предела, а неудач не больше процента. Ноль, если не держит и from.</summary>
    /// <param name="run">Прогон с заданной нагрузкой. Каждый стоит времени: уложись в двенадцать.</param>
    public static async Task<double> FindLimitAsync(Func<double, Task<Report>> run, double from, double to, double p99)
    {
        async Task<bool> Holds(double rate) { var r = await run(rate); return r.P99 <= p99 && r.Failed <= r.Sent * 0.01; }
        if (!await Holds(from)) return 0;
        if (await Holds(to)) return to;
        while (to > from * 1.05)      // граница всегда между from и to, ищем с точностью 5 %
        {
            var middle = Math.Sqrt(from * to);   // середина по порядку величины: от 50 до 5 000 это 500
            if (await Holds(middle)) from = middle; else to = middle;
        }
        return from;
    }
}
