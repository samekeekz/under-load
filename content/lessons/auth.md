title: Вход и права
about: Узнать, кто пришёл, и решить, что ему можно, это разные задачи. Самая частая дыра в API живёт между ними.
min: 55
# case | Поменяй цифру в адресе
Алия открыла свой билет: `GET /tickets/1041`. Из любопытства поменяла последнюю цифру. Открылся билет Берика, с телефоном и штрихкодом.

Вход работал. Токен проверялся. Права на раздел «Билеты» у Алии были.

::: predict
? Чего не хватило?
- Более длинного пароля
- Шифрования номера билета, чтобы его нельзя было перебрать
  > Прячет, но не закрывает. Номер утечёт из письма или журнала.
+ Проверки, что билет принадлежит ей
> Это BOLA, она же IDOR: первое место в списке OWASP для API. Сервер спросил «ты вошла?» и «тебе можно смотреть билеты?», но не спросил «**этот** билет твой?».
:::

::: task cs
Почини `Get` и `Cancel`. Чужой билет должен вести себя так, будто его нет: `null` и `false`. Сотрудник (`IsStaff`) видит любой билет, но отменить может только владелец.
--- start
public record User(int Id, bool IsStaff = false);
public record Ticket(int Id, int OwnerId, string Barcode) { public bool Cancelled { get; set; } }

public class Tickets(Dictionary<int, Ticket> store)
{
    public Ticket? Get(User user, int id) => store.GetValueOrDefault(id);

    public bool Cancel(User user, int id)
    {
        if (Get(user, id) is not { } ticket) return false;
        ticket.Cancelled = true;
        return true;
    }
}
--- solution
public record User(int Id, bool IsStaff = false);
public record Ticket(int Id, int OwnerId, string Barcode) { public bool Cancelled { get; set; } }

public class Tickets(Dictionary<int, Ticket> store)
{
    public Ticket? Get(User user, int id) =>
        store.GetValueOrDefault(id) is { } ticket && (ticket.OwnerId == user.Id || user.IsStaff) ? ticket : null;

    public bool Cancel(User user, int id)
    {
        if (Get(user, id) is not { } ticket || ticket.OwnerId != user.Id) return false;
        ticket.Cancelled = true;
        return true;
    }
}
--- tests
var store = new Dictionary<int, Ticket> { [1] = new(1, 10, "AAA"), [2] = new(2, 20, "BBB") };
var tickets = new Tickets(store);
var alia = new User(10); var staff = new User(99, true);
T.Equal("свой билет виден", "AAA", tickets.Get(alia, 1)?.Barcode);
T.Check("чужого билета как будто нет", tickets.Get(alia, 2) is null, "чужой штрихкод открылся");
T.Check("несуществующий", tickets.Get(alia, 3) is null);
T.Check("сотрудник видит любой", tickets.Get(staff, 2) is not null, "сотруднику отказано");
T.Check("чужой билет не отменить", !tickets.Cancel(alia, 2) && !store[2].Cancelled, "Алия отменила билет Берика");
T.Check("сотрудник тоже не отменяет чужое", !tickets.Cancel(staff, 2) && !store[2].Cancelled, "сотрудник отменил чужой билет");
T.Check("свой отменяется", tickets.Cancel(alia, 1) && store[1].Cancelled);
--- bad
public record User(int Id, bool IsStaff = false);
public record Ticket(int Id, int OwnerId, string Barcode) { public bool Cancelled { get; set; } }

public class Tickets(Dictionary<int, Ticket> store)
{
    public Ticket? Get(User user, int id) =>
        store.GetValueOrDefault(id) is { } ticket && (ticket.OwnerId == user.Id || user.IsStaff) ? ticket : null;

    public bool Cancel(User user, int id)
    {
        if (Get(user, id) is not { } ticket) return false;
        ticket.Cancelled = true;
        return true;
    }
}
--- hint
Видеть и менять это разные права. Проверь оба места отдельно.
:::

В базе та же проверка пишется прямо в запросе: `Where(t => t.Id == id && t.OwnerId == userId)`. Тогда чужая строка даже не покинет базу, и забыть проверку в коде негде.

# who | Кто пришёл
**Аутентификация** отвечает «кто это», **авторизация** отвечает «что ему можно». Первая даёт 401, вторая 403.

Дальше браузер должен как-то доказывать, что он тот же самый. Способа два.

| | Кука с номером сессии | JWT |
|---|---|---|
| Что внутри | случайный номер | данные и подпись |
| Кто помнит | сервер | никто |
| Выгнать человека сейчас | удалить сессию | нельзя до конца срока |
| Кому удобно | сайту | другим сервисам и мобильным приложениям |

::: q
? Сотрудника уволили в 12:00. Его JWT выдан в 11:55 на сутки. Когда он потеряет доступ?
+ Завтра в 11:55
- Сразу
- Когда сменит пароль
> Подпись верна, срок не вышел, а базу никто не спрашивает. Поэтому такой токен живёт 5–15 минут, а рядом лежит долгий refresh-токен, который хранится на сервере и отзывается.
:::

::: predict
? Можно ли прочитать, что лежит внутри чужого JWT?
+ Да, это просто base64
- Нет, он зашифрован ключом сервера
- Только зная секрет
> Подпись защищает от **изменения**, а не от чтения. Не клади туда ничего, что не показал бы владельцу токена и всем, кто его перехватит.
:::

::: task cs
Собери проверку токена сам, один раз в жизни это полезно. Токен `данные.подпись`, где подпись это HMAC-SHA256 от данных. Верни `null`, если подпись не сходится, срок (`exp`, секунды Unix) вышел или строка вообще не похожа на токен.
--- start
using System.Security.Cryptography;
using System.Text.Json;

public record Claims(int UserId, long Exp);

public class Tokens(byte[] secret)
{
    public string Issue(Claims claims)
    {
        var data = Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(claims));
        return data + "." + Convert.ToBase64String(HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes(data)));
    }

    public Claims? Read(string token, long now)
    {
        var data = token.Split('.')[0];
        return JsonSerializer.Deserialize<Claims>(Convert.FromBase64String(data));
    }
}
--- solution
using System.Security.Cryptography;
using System.Text.Json;

public record Claims(int UserId, long Exp);

public class Tokens(byte[] secret)
{
    public string Issue(Claims claims)
    {
        var data = Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(claims));
        return data + "." + Convert.ToBase64String(HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes(data)));
    }

    public Claims? Read(string token, long now)
    {
        if (token.Split('.') is not [var data, var signature]) return null;
        var given = new byte[32];
        if (!Convert.TryFromBase64String(signature, given, out int n) || n != 32) return null;
        var expected = HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes(data));
        if (!CryptographicOperations.FixedTimeEquals(given, expected)) return null;      // сначала подпись, потом содержимое
        var claims = JsonSerializer.Deserialize<Claims>(Convert.FromBase64String(data));
        return claims is not null && claims.Exp > now ? claims : null;
    }
}
--- tests
Claims? Try(Tokens t, string token, long now) { try { return t.Read(token, now); } catch (Exception e) { T.Check("не падает на мусоре", false, e.GetType().Name); return new(-1, 0); } }
var tokens = new Tokens(Encoding.UTF8.GetBytes("очень длинный секрет, 32 байта и больше"));
var good = tokens.Issue(new(7, 1000));
T.Equal("настоящий токен", 7, Try(tokens, good, 500)?.UserId);
T.Check("срок вышел", Try(tokens, good, 1000) is null, "просроченный токен принят");
var forged = Convert.ToBase64String(System.Text.Json.JsonSerializer.SerializeToUtf8Bytes(new Claims(1, 9999))) + "." + good.Split('.')[1];
T.Check("подменили данные, подпись старая", Try(tokens, forged, 500) is null, "подделка принята: пользователь 1");
T.Check("другой секрет", Try(new Tokens(new byte[32]), good, 500) is null, "чужая подпись принята");
T.Check("без подписи", Try(tokens, good.Split('.')[0] + ".", 500) is null, "токен без подписи принят");
T.Check("просто текст", Try(tokens, "привет", 500) is null);
T.Check("лишняя точка", Try(tokens, good + ".x", 500) is null);
--- rules
yes | FixedTimeEquals\((?!\s*\[\s*\]) | Подписи сравниваются за постоянное время
--- hint
Посчитай подпись заново от присланных данных и сравни с присланной. Данным из токена до этого не верь.
--- hint
Сравнивай через `CryptographicOperations.FixedTimeEquals`: обычное сравнение останавливается на первом несовпавшем байте, и по времени ответа подпись можно подобрать.
:::

В рабочем коде это делает `AddJwtBearer`. От тебя требуется проверить четыре настройки: ключ, издатель (`Issuer`), получатель (`Audience`), срок. Без проверки получателя токен, выданный для форума, откроет и бухгалтерию.

# password | Пароли
::: predict
? База утекла. Пароли лежат как SHA-256 с солью. Сколько вариантов в секунду проверит одно ядро моего ноутбука?
- Около тысячи
- Около ста тысяч
+ Четыре с половиной миллиона
> И это без видеокарты, с ней миллиарды. SHA-256 создан быть быстрым. Для паролей нужна функция, которая **медленная нарочно**.
:::

| PBKDF2-SHA256, повторов | Одна проверка на моём ноутбуке |
|---|---|
| 1 000 | 0,16 мс |
| 100 000 | 16 мс |
| 600 000 | 105 мс |

Войти со задержкой в десятую секунды человек не заметит, а перебор станет в полмиллиона раз дороже. Лучший выбор сейчас Argon2id: ему нужна ещё и память, и видеокарта не помогает. `PasswordHasher` в ASP.NET Core Identity делает PBKDF2 с солью за тебя.

::: q
? Сервер на 8 ядер, проверка пароля 100 мс. Сколько входов в секунду он выдержит, если больше ничего не делает?
= 80
> 8 × 10. Поэтому на вход ставят отдельный ограничитель частоты: иначе сотня запросов в секунду с любым паролем займёт весь сервер.
:::

# oauth | Войти через Google
OAuth 2.0 отвечает на «разреши этому приложению читать мой календарь». OpenID Connect добавляет «и скажи ему, кто я».

::: order
? Вход через чужой сервис, поток с кодом и PKCE. Что за чем?
1. Приложение придумывает секрет и отправляет человека на сайт провайдера с хешем этого секрета
2. Человек вводит пароль у провайдера и соглашается
3. Провайдер возвращает его обратно с одноразовым кодом в адресе
4. Приложение меняет код и сам секрет на токены, напрямую с сервером провайдера
5. Приложение проверяет подпись `id_token` и заводит свою сессию
> Пароль приложение не видит никогда. Код перехватить можно, но без секрета из первого шага он бесполезен: в этом смысл PKCE.
:::

# browser | Где хранить токен в браузере
::: q
? Токен лежит в `localStorage`. На страницу через чужую библиотеку попал вредный скрипт. Что он сможет?
+ Прочитать токен и отправить себе
- Ничего: токен подписан, и чужой сервер его не примет
- Только испортить страницу
> Кука с `HttpOnly` скриптам не видна. Поэтому для сайта: `HttpOnly; Secure; SameSite=Lax`.
:::

У куки своя беда: браузер прикладывает её сам, даже если форму отправил чужой сайт. Это CSRF. `SameSite=Lax` закрывает почти всё, а для остального есть антифоржери-токен.

::: bug
? Политика написана, сотрудников проверяют. Почему посетитель всё равно удалит концерт?
```cs
builder.Services.AddAuthorization(o =>
    o.AddPolicy("staff", p => p.RequireClaim("role", "staff")));

var admin = app.MapGroup("/admin").RequireAuthorization("staff");
admin.MapGet("/concerts", ListAsync);
app.MapDelete("/admin/concerts/{id}", DeleteAsync);
```
= 6
* Какие адреса закрывает группа?
> Метод добавлен к `app`, а не к `admin`: адрес похож, а защиты нет. Спасает запрет по умолчанию: `o.FallbackPolicy = new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build()`. Тогда забытый метод закрыт от незнакомцев. Но только от них: вошедший покупатель всё равно пройдёт. Поэтому админские методы держи в группе, а тест пусть проверяет, что покупателю пришёл 403.
:::

::: explain
? Продуктолог просит: «Пусть менеджер видит заказы только своего города, а старший менеджер всех». Почему это не решить ролями в токене и что делать?
* роль говорит, кто человек, а правило зависит ещё и от заказа
* город и подчинение меняются, а токен живёт со старыми
* проверка по данным: нужен сам заказ, IAuthorizationHandler или условие в запросе
* список нельзя получить целиком и отфильтровать, условие должно уйти в базу
* правило держать в одном месте и покрыть тестами на чужие данные
> Роль это свойство человека, а здесь решает пара «человек и заказ». Поэтому в токене оставляю только, кто это, а город беру свежим. Для одного заказа подходит проверка по ресурсу: загрузили заказ, спросили политику. Для списка правило должно стать частью запроса, иначе я прочитаю чужое и только потом выброшу, а страницы станут рваными. И главное, это правило должно жить в одном методе, а тест обязан проверять чужой город.
:::

# quiz | Квиз
::: quiz
? 401 и 403: в чём разница?
+ 401 не знаю, кто ты; 403 знаю, но нельзя
- 401 неверный пароль, 403 нет страницы
- Разницы нет
> После 401 клиент идёт на вход, после 403 идти некуда.

? Что защищает подпись JWT?
+ Данные нельзя изменить незаметно
- Данные внутри нельзя прочитать без ключа сервера
- Токен нельзя украсть
> Украденный токен работает у вора так же, как у владельца. Поэтому короткий срок и HTTPS.

? Почему пароли не хешируют SHA-256?
+ Он слишком быстрый, перебор дёшев
- Его взломали
- Его хеш слишком короткий, у разных паролей он часто совпадает
> Нужна медленная функция: Argon2id, bcrypt, PBKDF2 с сотнями тысяч повторов.

? Где проверить, что заказ принадлежит пользователю?
+ В условии запроса к базе или сразу после загрузки заказа
- В интерфейсе: не показывать человеку ссылки на чужие заказы
- В middleware входа
> Интерфейс не защита: запрос можно отправить руками.

? Зачем `FallbackPolicy`?
+ Метод, где забыли указать права, не откроется незнакомцу
- Чтобы не проверять права дважды и отвечать быстрее на открытых страницах
- Чтобы разрешить анонимов
> Закрыто по умолчанию, открыто явно: `AllowAnonymous`. Роль она не проверит: вошедший без нужных прав пройдёт.

? Как немедленно отобрать доступ у человека с JWT?
+ Короткий срок токена и отзыв refresh-токена
- Удалить пользователя из базы
  > Токен всё равно пройдёт проверку подписи.
- Никак и не надо
> Либо сверяться со списком отозванных, но тогда ты снова хранишь состояние.
:::

# more | Куда копать дальше
::: sources
документация | англ | OWASP API Security: Broken Object Level Authorization | https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/ | Дыра номер один с примерами атак.
курс | англ | PortSwigger Web Security Academy: IDOR | https://portswigger.net/web-security/access-control/idor | Бесплатно и руками: взламываешь учебный сайт. Час, который меняет взгляд на API.
видео | рус | Listen IT, «OAuth 2.0 и OpenID Connect за 15 минут» | https://www.youtube.com/watch?v=W_ffwyefi8A | Кто кому что отправляет, на схеме.
документация | англ | OWASP: Password Storage Cheat Sheet | https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html | Готовые параметры для Argon2id, bcrypt и PBKDF2.
инструмент | англ | jwt.io | https://jwt.io/ | Вставь токен и посмотри, что внутри. Только не боевой.
:::
