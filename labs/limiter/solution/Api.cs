using System.Globalization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace UnderLoad;

public static class Api
{
    public static WebApplication Build(Limiter limiter)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Services.AddProblemDetails();
        var app = builder.Build();

        app.MapPost("/buy", () => Results.Ok()).AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            // Приставка не даст гостю с адреса «alia» занять чужой счётчик. В настоящем сервисе имя берут из токена, а не из заголовка.
            // За балансировщиком RemoteIpAddress это его адрес: там нужен UseForwardedHeaders со списком своих прокси.
            var user = http.Request.Headers["X-User"].ToString();
            var who = user != "" ? "user:" + user : "ip:" + http.Connection.RemoteIpAddress;
            var decision = await limiter.TryAsync(who);
            if (decision.Allowed) return await next(context);
            http.Response.Headers.RetryAfter = Math.Max(1, Math.Ceiling(decision.RetryAfter.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
            return Results.Problem("Слишком много запросов. Попробуй чуть позже.", statusCode: StatusCodes.Status429TooManyRequests);
        });
        return app;
    }
}
