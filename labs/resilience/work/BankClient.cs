using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;

namespace UnderLoad;

public record Receipt(string PaymentId);
public class PaymentRefused(string reason) : Exception(reason);
public class BankUnavailable(string message, Exception? inner = null) : Exception(message, inner);

public class BankClient(HttpClient http)
{
    public async Task<decimal> RateAsync(string currency, CancellationToken ct) =>
        await http.GetFromJsonAsync<decimal>($"rate/{currency}", ct);

    public async Task<Receipt> PayAsync(long orderId, decimal amount, CancellationToken ct)
    {
        using var response = await http.PostAsJsonAsync("pay", new { orderId, amount }, ct);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<Receipt>(ct))!;
    }
}

public static class Setup
{
    public static IServiceCollection AddBank(this IServiceCollection services, Uri address)
    {
        services.AddHttpClient<BankClient>(http => http.BaseAddress = address).AddStandardResilienceHandler();
        return services;
    }
}
