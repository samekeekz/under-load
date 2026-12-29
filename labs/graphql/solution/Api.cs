using System.Globalization;
using System.Security.Claims;
using GreenDonut;
using HotChocolate;
using HotChocolate.Authorization;
using HotChocolate.CostAnalysis.Types;
using HotChocolate.Types;
using HotChocolate.Types.Pagination;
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
            .AddTypeExtension<ConcertFields>().AddTypeExtension<ReviewFields>().AddTypeExtension<UserFields>()
            .AddDataLoader<Halls>().AddDataLoader<SeatsLeft>().AddDataLoader<Users>().AddDataLoader<Concerts>().AddDataLoader<LastReviews>()
            .AddMutationConventions()
            .AddAuthorization();   // предел стоимости и скрытые подробности ошибок включены по умолчанию: не выключай
        var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapGraphQL();
        return app;
    }
}

public record Hall(int Id, string Name);
public record Concert(int Id, string Title, [property: GraphQLIgnore] int HallId);
public record User(int Id, string Name, [property: GraphQLIgnore] string Email);
public record Review(int Id, string Text, [property: GraphQLIgnore] int ConcertId, [property: GraphQLIgnore] int AuthorId);
public record Seat(int Id);

/// <summary>В схеме станет SeatTakenError: окончание Hot Chocolate меняет сам.</summary>
public class SeatTakenException() : Exception("Такого свободного места нет");

public static class Limits
{
    public const int First = 100;
    /// <summary>Предел на длину списка. Стоимость считает запрос целиком, а это защита одного поля.</summary>
    public static int Checked(this int first) => first is >= 0 and <= First ? first
        : throw new GraphQLException(ErrorBuilder.New().SetMessage($"first: от 0 до {First}").SetCode("TOO_MANY").Build());
}

public class Query
{
    [ListSize(AssumedSize = 20, SlicingArguments = ["first"], RequireOneSlicingArgument = false)]
    public Task<List<Concert>> ConcertsAsync(NpgsqlDataSource db, CancellationToken ct, int first = 20) =>
        db.ListAsync("select id, title, hall_id from concerts order by id limit $1", Read.Concert, ct, first.Checked());

    [Cost(1)]
    public Task<User?> UserAsync(int id, Users users, CancellationToken ct) => users.LoadAsync(id, ct);

    /// <summary>Лента отзывов, новые сверху. Курсор это номер последнего показанного: новые отзывы страницу не сдвигают.
    /// Назад не листаем, поэтому last и before убраны из схемы: аргумент, который молча не работает, хуже его отсутствия.</summary>
    [UsePaging(MaxPageSize = 50, DefaultPageSize = 10, AllowBackwardPagination = false)]
    public async Task<Connection<Review>> ReviewsAsync(int concertId, int? first, string? after, NpgsqlDataSource db, CancellationToken ct)
    {
        int size = first ?? 10, before = int.MaxValue;
        if (size < 1) throw new GraphQLException(ErrorBuilder.New().SetMessage("first: от 1").SetCode("BAD_FIRST").Build());   // у пустой страницы нет курсора, клиент зациклится
        if (after is not null && !int.TryParse(after, NumberStyles.None, CultureInfo.InvariantCulture, out before))
            throw new GraphQLException(ErrorBuilder.New().SetMessage("Курсор не наш").SetCode("BAD_CURSOR").Build());
        // Берём на одну больше: по ней видно, есть ли следующая страница.
        var rows = await db.ListAsync("select id, text, concert_id, author_id from reviews where concert_id = $1 and id < $2 order by id desc limit $3", Read.Review, ct, concertId, before, size + 1);
        var edges = rows.Take(size).Select(r => new Edge<Review>(r, r.Id.ToString(CultureInfo.InvariantCulture))).ToList();
        return new(edges, new ConnectionPageInfo(rows.Count > size, after is not null, edges.FirstOrDefault()?.Cursor, edges.LastOrDefault()?.Cursor));
    }
}

[ExtendObjectType<Concert>]
public class ConcertFields
{
    // Поле с await по умолчанию стоит 10. Но загрузчик ходит в базу раз за волну, а не на каждый концерт: честная цена 1.
    [Cost(1)]
    public Task<Hall?> HallAsync([Parent] Concert concert, Halls halls, CancellationToken ct) => halls.LoadAsync(concert.HallId, ct);

    /// <summary>Может быть null: не посчитали места, но афишу всё равно покажем.</summary>
    [Cost(1)]
    public async Task<int?> SeatsLeftAsync([Parent] Concert concert, SeatsLeft seats, CancellationToken ct) => await seats.LoadAsync(concert.Id, ct);

    [Cost(1)]
    [ListSize(AssumedSize = 3, SlicingArguments = ["first"], RequireOneSlicingArgument = false)]
    public async Task<List<Review>> LastReviewsAsync([Parent] Concert concert, LastReviews reviews, CancellationToken ct, int first = 3) =>
        await reviews.LoadAsync((concert.Id, first.Checked()), ct) ?? [];
}

[ExtendObjectType<Review>]
public class ReviewFields
{
    [Cost(1)]
    public Task<User?> AuthorAsync([Parent] Review review, Users users, CancellationToken ct) => users.LoadAsync(review.AuthorId, ct);
    [Cost(1)]
    public Task<Concert?> ConcertAsync([Parent] Review review, Concerts concerts, CancellationToken ct) => concerts.LoadAsync(review.ConcertId, ct);
}

[ExtendObjectType<User>]
public class UserFields
{
    /// <summary>Право проверяет само поле. Поэтому неважно, какой дорогой до него дошли: через user, автора отзыва или то, что добавят завтра.</summary>
    public string? GetEmail([Parent] User user, ClaimsPrincipal viewer) => viewer.FindFirstValue(ClaimTypes.NameIdentifier) == user.Id.ToString(CultureInfo.InvariantCulture) ? user.Email : null;
}

public class Mutation
{
    [Authorize]
    [Error<SeatTakenException>]
    public async Task<Seat> BookSeatAsync(int seatId, ClaimsPrincipal user, NpgsqlDataSource db, CancellationToken ct)
    {
        var taken = await db.ListAsync("update seats set owner_id = $2 where id = $1 and owner_id is null returning id", r => r.GetInt32(0), ct, seatId, int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!));
        return taken.Count == 1 ? new(seatId) : throw new SeatTakenException();
    }

    /// <summary>Дорогой нарочно: сто попыток в одном запросе не пройдут по стоимости.</summary>
    [Cost(400)]
    [UseMutationConvention(PayloadFieldName = "ok")]
    public async Task<bool> LoginAsync(string name, string password, NpgsqlDataSource db, CancellationToken ct) =>
        (await db.ListAsync("select 1 from users where name = $1 and password = $2", r => r.GetInt32(0), ct, name, password)).Count == 1;
}

// Загрузчики живут один запрос: собирают номера за волну и помнят ответ до конца этого запроса, не дольше.
public class Halls(NpgsqlDataSource db, IBatchScheduler s, DataLoaderOptions o) : BatchDataLoader<int, Hall>(s, o)
{
    protected override async Task<IReadOnlyDictionary<int, Hall>> LoadBatchAsync(IReadOnlyList<int> ids, CancellationToken ct) =>
        (await db.ListAsync("select id, name from halls where id = any($1)", r => new Hall(r.GetInt32(0), r.GetString(1)), ct, ids.ToArray())).ToDictionary(h => h.Id);
}
public class SeatsLeft(NpgsqlDataSource db, IBatchScheduler s, DataLoaderOptions o) : BatchDataLoader<int, int?>(s, o)
{
    // Проданный целиком зал в group by не попадёт, поэтому идём от номеров, а не от мест.
    protected override async Task<IReadOnlyDictionary<int, int?>> LoadBatchAsync(IReadOnlyList<int> ids, CancellationToken ct) =>
        (await db.ListAsync("select i, count(s.id)::int from unnest($1) i left join seats s on s.concert_id = i and s.owner_id is null group by i", r => (r.GetInt32(0), r.GetInt32(1)), ct, ids.ToArray())).ToDictionary(x => x.Item1, x => (int?)x.Item2);
}
public class Users(NpgsqlDataSource db, IBatchScheduler s, DataLoaderOptions o) : BatchDataLoader<int, User>(s, o)
{
    protected override async Task<IReadOnlyDictionary<int, User>> LoadBatchAsync(IReadOnlyList<int> ids, CancellationToken ct) =>
        (await db.ListAsync("select id, name, email from users where id = any($1)", r => new User(r.GetInt32(0), r.GetString(1), r.GetString(2)), ct, ids.ToArray())).ToDictionary(u => u.Id);
}
public class Concerts(NpgsqlDataSource db, IBatchScheduler s, DataLoaderOptions o) : BatchDataLoader<int, Concert>(s, o)
{
    protected override async Task<IReadOnlyDictionary<int, Concert>> LoadBatchAsync(IReadOnlyList<int> ids, CancellationToken ct) =>
        (await db.ListAsync("select id, title, hall_id from concerts where id = any($1)", Read.Concert, ct, ids.ToArray())).ToDictionary(c => c.Id);
}
public class LastReviews(NpgsqlDataSource db, IBatchScheduler s, DataLoaderOptions o) : BatchDataLoader<(int Concert, int First), List<Review>>(s, o)
{
    protected override async Task<IReadOnlyDictionary<(int Concert, int First), List<Review>>> LoadBatchAsync(IReadOnlyList<(int Concert, int First)> keys, CancellationToken ct)
    {
        var found = keys.ToDictionary(k => k, _ => new List<Review>());
        foreach (var same in keys.GroupBy(k => k.First))   // обычно группа одна: в запросе у поля один и тот же first
            foreach (var review in await db.ListAsync("""
                select r.id, r.text, r.concert_id, r.author_id from unnest($1) c
                cross join lateral (select * from reviews where concert_id = c order by id desc limit $2) r
                """, Read.Review, ct, same.Select(k => k.Concert).ToArray(), same.Key))
                found[(review.ConcertId, same.Key)].Add(review);
        return found;
    }
}

static class Read
{
    public static Concert Concert(NpgsqlDataReader r) => new(r.GetInt32(0), r.GetString(1), r.GetInt32(2));
    public static Review Review(NpgsqlDataReader r) => new(r.GetInt32(0), r.GetString(1), r.GetInt32(2), r.GetInt32(3));
}
