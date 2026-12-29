using System.Security.Claims;
using HotChocolate;
using HotChocolate.Execution.Options;
using HotChocolate.Types;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace UnderLoad;

public static class Api
{
    public static WebApplication Build(NpgsqlDataSource db)
    {
        var builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(db).AddRouting().AddAuthorization();
        builder.Services.AddAuthentication("header").AddScheme<AuthenticationSchemeOptions, HeaderAuth>("header", _ => { });
        builder.Services.AddGraphQLServer()
            .AddQueryType<Query>().AddMutationType<Mutation>()
            .AddTypeExtension<ConcertFields>().AddTypeExtension<ReviewFields>()
            .AddMutationConventions()
            .ModifyCostOptions(o => o.EnforceCostLimits = false)
            .ModifyRequestOptions(o => o.IncludeExceptionDetails = true);
        var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapGraphQL();
        return app;
    }
}

public record Hall(int Id, string Name);
public record Concert(int Id, string Title, [property: GraphQLIgnore] int HallId);
public record User(int Id, string Name, string Email);
public record Review(int Id, string Text, [property: GraphQLIgnore] int ConcertId, [property: GraphQLIgnore] int AuthorId);
public record Seat(int Id);

public class Query
{
    public Task<List<Concert>> ConcertsAsync(NpgsqlDataSource db, CancellationToken ct, int first = 20) =>
        db.ListAsync("select id, title, hall_id from concerts order by id limit $1", r => new Concert(r.GetInt32(0), r.GetString(1), r.GetInt32(2)), ct, first);

    public async Task<User?> UserAsync(int id, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select id, name, email from users where id = $1", r => new User(r.GetInt32(0), r.GetString(1), r.GetString(2)), ct, id)).FirstOrDefault();

    /// <summary>Лента отзывов, новые сверху.</summary>
    [UsePaging]
    public Task<List<Review>> ReviewsAsync(int concertId, NpgsqlDataSource db, CancellationToken ct) =>
        db.ListAsync("select id, text, concert_id, author_id from reviews where concert_id = $1 order by id desc", r => new Review(r.GetInt32(0), r.GetString(1), r.GetInt32(2), r.GetInt32(3)), ct, concertId);
}

[ExtendObjectType<Concert>]
public class ConcertFields
{
    public async Task<Hall> HallAsync([Parent] Concert concert, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select id, name from halls where id = $1", r => new Hall(r.GetInt32(0), r.GetString(1)), ct, concert.HallId))[0];

    public async Task<int> SeatsLeftAsync([Parent] Concert concert, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select count(*)::int from seats where concert_id = $1 and owner_id is null", r => r.GetInt32(0), ct, concert.Id))[0];

    public Task<List<Review>> LastReviewsAsync([Parent] Concert concert, NpgsqlDataSource db, CancellationToken ct, int first = 3) =>
        db.ListAsync("select id, text, concert_id, author_id from reviews where concert_id = $1 order by id desc limit $2", r => new Review(r.GetInt32(0), r.GetString(1), r.GetInt32(2), r.GetInt32(3)), ct, concert.Id, first);
}

[ExtendObjectType<Review>]
public class ReviewFields
{
    public async Task<User> AuthorAsync([Parent] Review review, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select id, name, email from users where id = $1", r => new User(r.GetInt32(0), r.GetString(1), r.GetString(2)), ct, review.AuthorId))[0];

    public async Task<Concert> ConcertAsync([Parent] Review review, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select id, title, hall_id from concerts where id = $1", r => new Concert(r.GetInt32(0), r.GetString(1), r.GetInt32(2)), ct, review.ConcertId))[0];
}

public class Mutation
{
    public async Task<Seat> BookSeatAsync(int seatId, ClaimsPrincipal user, NpgsqlDataSource db, CancellationToken ct)
    {
        var taken = await db.ListAsync("update seats set owner_id = $2 where id = $1 and owner_id is null returning id", r => r.GetInt32(0), ct, seatId, int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!));
        if (taken.Count == 0) throw new Exception("Место занято");
        return new(seatId);
    }

    [UseMutationConvention(PayloadFieldName = "ok")]
    public async Task<bool> LoginAsync(string name, string password, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select 1 from users where name = $1 and password = $2", r => r.GetInt32(0), ct, name, password)).Count == 1;
}
