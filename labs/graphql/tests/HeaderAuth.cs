using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace UnderLoad;

/// <summary>Вход для лаборатории: заголовок «X-User: 7». В настоящем сервисе здесь проверка токена.</summary>
public class HeaderAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory log, UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, log, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var id = Request.Headers["X-User"].ToString(); if (id == "") return Task.FromResult(AuthenticateResult.NoResult());
        var who = new ClaimsPrincipal(new ClaimsIdentity([new(ClaimTypes.NameIdentifier, id)], Scheme.Name));
        return Task.FromResult(AuthenticateResult.Success(new(who, Scheme.Name)));
    }
}
