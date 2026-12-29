using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http.Resilience;
using Polly;

namespace UnderLoad;

public record Receipt(string PaymentId);
public class PaymentRefused(string reason) : Exception(reason);
public class BankUnavailable(string message, Exception? inner = null) : Exception(message, inner);

public class BankClient(HttpClient http)
{
    public async Task<decimal> RateAsync(string currency, CancellationToken ct)
    {
        using var response = await SendAsync(() => new(HttpMethod.Get, $"rate/{currency}"), ct);
        return await response.Content.ReadFromJsonAsync<decimal>(ct);
    }

    public async Task<Receipt> PayAsync(long orderId, decimal amount, CancellationToken ct)
    {
        // Ключ зависит только от заказа: и повтор библиотеки, и второе нажатие «оплатить» для банка это один платёж.
        using var response = await SendAsync(() => new(HttpMethod.Post, "pay") { Content = JsonContent.Create(new { orderId, amount }), Headers = { { "Idempotency-Key", $"order-{orderId}" } } }, ct);
        return (await response.Content.ReadFromJsonAsync<Receipt>(ct))!;
    }

    /// <summary>Наружу выходят три исхода: ответ, отказ банка и «банк недоступен». Кто именно не ответил, покупателю неважно.</summary>
    async Task<HttpResponseMessage> SendAsync(Func<HttpRequestMessage> request, CancellationToken ct)
    {
        HttpResponseMessage response;
        try { response = await http.SendAsync(request(), ct); }
        catch (Exception e) when (e is HttpRequestException or ExecutionRejectedException)   // таймаут, предохранитель, нет места в очереди
        {
            throw new BankUnavailable("Банк не отвечает", e);
        }
        if (response.IsSuccessStatusCode) return response;

        using (response)
        {
            if ((int)response.StatusCode >= 500 || response.StatusCode is HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests)
                throw new BankUnavailable($"Банк ответил {(int)response.StatusCode}");
            throw new PaymentRefused(await response.Content.ReadAsStringAsync(ct));
        }
    }
}

public static class Setup
{
    public static IServiceCollection AddBank(this IServiceCollection services, Uri address)
    {
        services.AddHttpClient<BankClient>(http =>
        {
            http.BaseAddress = address;
            http.Timeout = Timeout.InfiniteTimeSpan;                       // сроками управляет конвейер ниже
        })
        .AddResilienceHandler("bank", pipeline => pipeline                 // снаружи внутрь
            .AddTimeout(TimeSpan.FromSeconds(3))                           // столько готов ждать человек, вместе с повторами и очередью
            .AddConcurrencyLimiter(permitLimit: 20, queueLimit: 500)       // банк просил не больше двадцати разом
            .AddRetry(new HttpRetryStrategyOptions                         // 5xx, 408, 429, обрыв, таймаут попытки; Retry-After уважает сам
            {
                MaxRetryAttempts = 2,
                Delay = TimeSpan.FromMilliseconds(200),
                BackoffType = DelayBackoffType.Exponential,
                UseJitter = true,
            })
            .AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions       // считает каждую попытку, поэтому стоит внутри повторов
            {
                FailureRatio = 0.5,
                MinimumThroughput = 10,
                SamplingDuration = TimeSpan.FromSeconds(5),
                BreakDuration = TimeSpan.FromSeconds(2),
            })
            .AddTimeout(TimeSpan.FromSeconds(1)));                         // одна попытка: чуть больше самого медленного здорового ответа
        return services;
    }
}
