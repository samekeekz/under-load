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
            var who = context.HttpContext.Request.Headers["X-User"].ToString();
            var decision = await limiter.TryAsync(who);
            return decision.Allowed ? await next(context) : Results.StatusCode(503);
        });
        return app;
    }
}
