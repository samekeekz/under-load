using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http.Resilience;
using Polly;

namespace UnderLoad;

public record Receipt(string PaymentId);
public class PaymentRefused(string reason) : Exception(reason);
public class BankUnavailable(string message, Exception? inner = null) : Exception(message, inner);

public class BankClient(HttpClient http)
{
    public Task<decimal> RateAsync(string currency, CancellationToken ct) => SendAsync<decimal>(new(HttpMethod.Get, $"rate/{currency}"), ct);

    // Ключ зависит только от заказа: и повтор библиотеки, и второе нажатие «оплатить», и другой сервер для банка это один платёж.
    public Task<Receipt> PayAsync(long orderId, decimal amount, CancellationToken ct) =>
        SendAsync<Receipt>(new(HttpMethod.Post, "pay") { Content = JsonContent.Create(new { orderId, amount }), Headers = { { "Idempotency-Key", $"order-{orderId}" } } }, ct);

    /// <summary>Наружу выходят три исхода: ответ, отказ банка и «не знаем». Отказ только там, где банк точно ничего не списал.</summary>
    async Task<T> SendAsync<T>(HttpRequestMessage request, CancellationToken ct)
    {
        try
        {
            using var response = await http.SendAsync(request, ct);
            if (response.StatusCode is HttpStatusCode.PaymentRequired or HttpStatusCode.UnprocessableEntity)
                throw new PaymentRefused(await response.Content.ReadAsStringAsync(ct));
            response.EnsureSuccessStatusCode();                            // 5xx, 409 и даже 401 это не «покупателю отказано»
            return await response.Content.ReadFromJsonAsync<T>(ct) ?? throw new JsonException("Пустой ответ");
        }
        catch (Exception e) when (e is HttpRequestException or JsonException or ExecutionRejectedException   // срок попытки, предохранитель, нет места в очереди
                                  || e is OperationCanceledException && !ct.IsCancellationRequested)         // общий срок: отменил не покупатель
        {
            throw new BankUnavailable("Банк не дал понятного ответа", e);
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
            http.Timeout = TimeSpan.FromSeconds(3);                        // столько готов ждать человек: повторы, очередь и чтение тела
        })
        .AddResilienceHandler("bank", pipeline => pipeline                 // снаружи внутрь
            .AddConcurrencyLimiter(permitLimit: 20, queueLimit: 500)       // банк просил не больше двадцати разом
            .AddRetry(new HttpRetryStrategyOptions                         // 5xx, 408, 429, обрыв, срок попытки; Retry-After уважает сам
            {
                MaxRetryAttempts = 2,
                Delay = TimeSpan.FromMilliseconds(200),
                BackoffType = DelayBackoffType.Exponential,
                UseJitter = true,
                ShouldHandle = args => ValueTask.FromResult(HttpClientResiliencePredicates.IsTransient(args.Outcome)
                    || args.Outcome.Result?.StatusCode == HttpStatusCode.Conflict),   // первая попытка ещё в работе: спросим чуть позже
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
