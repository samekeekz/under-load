title: Gateway, BFF, вход между сервисами
about: Одна дверь на всех: что ей поручить, а что нет. И почему внутри тоже спрашивают пропуск.
min: 45
# case | Семь запросов на один экран
Приложению для экрана «мой заказ» нужны заказ, концерт, зал, оплата, бонусы, отзывы и билет. Семь сервисов, семь адресов. В дороге телефон ловит слабую сеть: 200 мс туда и обратно.

::: q
? Запросы идут по очереди, каждый сервис отвечает за 20 мс. Сколько миллисекунд человек ждёт?
= 1540
> Семь раз по 220. Почти всё это дорога, а не работа.
:::

::: predict
? Поставили перед сервисами один шлюз: телефон шлёт один запрос, шлюз внутри спрашивает семерых параллельно. Сколько теперь?
+ Около 230 мс
- Около 800 мс
- Столько же
> Одна дальняя дорога и один самый медленный сервис. Внутри дата-центра дорога стоит полмиллисекунды.
:::

# door | Что поручить двери
**Шлюз** (API gateway) принимает всё снаружи и раздаёт внутрь. Ему удобно отдать то, что одинаково для всех.

::: q
? Что из этого работа шлюза?
+ Шифрование снаружи
+ Проверить, что токен настоящий
+ Ограничить частоту запросов
+ Таймауты и маршруты
- Проверить, что заказ 41 принадлежит Алие
  > Это знает только сервис заказов.
- Посчитать скидку
  > Правила магазина в шлюзе это второй монолит, который боятся трогать все.
> Правило: шлюз знает про HTTP и пропуска, но не знает, что такое билет.
:::

В .NET шлюз это обычное приложение с библиотекой **YARP**. Маршруты в настройках:

```json
{
  "ReverseProxy": {
    "Routes": {
      "orders": {
        "ClusterId": "orders",
        "AuthorizationPolicy": "signed-in",
        "RateLimiterPolicy": "per-user",
        "Timeout": "00:00:05",
        "Match": { "Path": "/api/orders/{**rest}" }
      }
    },
    "Clusters": {
      "orders": {
        "LoadBalancingPolicy": "PowerOfTwoChoices",
        "Destinations": { "a": { "Address": "http://orders:8080" } }
      }
    }
  }
}
```

::: bug
? Маршруты шлюза. Через какую строку посторонний попадёт туда, куда не должен?
```json
"Routes": {
  "catalog": { "ClusterId": "catalog", "Match": { "Path": "/api/catalog/{**rest}" } },
  "orders":  { "ClusterId": "orders",  "AuthorizationPolicy": "signed-in", "Match": { "Path": "/api/orders/{**rest}" } },
  "pay":     { "ClusterId": "pay",     "AuthorizationPolicy": "signed-in", "Match": { "Path": "/api/pay/{**rest}" } },
  "rest":    { "ClusterId": "orders",  "Match": { "Path": "/{**rest}" } }
}
```
= 5
* Что подойдёт под последний маршрут?
> `/{**rest}` ловит всё, что не поймали остальные: `/internal/orders/all`, `/metrics`, `/swagger`. И пропуск там не спрашивают. Наружу открывают списком: чего в нём нет, того нет.
:::

# bff | Свой шлюз каждому экрану
Сайту нужны большие картинки и двадцать полей, телефону пять. Один общий шлюз обрастает условиями «если мобильный». [[bff|BFF]] (backend for frontend) это маленький сервер, который пишет та же команда, что и экран.

::: q
? У BFF есть ещё одна важная работа для сайта. Какая?
+ Хранить токены у себя, а браузеру дать обычную куку
- Ускорить картинки
- Заменить базу
> Токен в `localStorage` украдёт любой чужой скрипт на странице. Кука с `HttpOnly` скрипту не видна. Зато браузер шлёт её сам, поэтому нужны `SameSite` и защита от CSRF. Браузер знает только BFF, а тот уже подставляет токен к запросам внутрь.
:::

::: q
? Одна команда, один сайт, один сервис. Нужен ли шлюз и BFF?
+ Нет, сервис сам и есть бэкенд для этого экрана
- Да: потом появится мобильное приложение, а шлюз на ходу не добавишь
> Каждая дверь это ещё одно место, где можно упасть, и ещё одна выкатка.
:::

# trust | Внутри тоже спрашивают пропуск
«Мы за шлюзом, внутри все свои». Потом один сервис взломали через старую библиотеку, и он спросил у платежей всё, что захотел. Поэтому каждый проверяет сам: **кто** зовёт и **от чьего имени**.

| Вопрос | Чем отвечают |
|---|---|
| какой сервис зовёт | свой токен сервиса (client credentials) или mTLS |
| какой человек за этим стоит | токен человека или обменянный на него |

::: q
? Шлюз кладёт номер человека в заголовок `X-User-Id`, сервисы ему верят. Чем это опасно?
+ Любой, кто достучится до сервиса мимо шлюза, назовётся кем угодно
- Заголовок потеряется по дороге: прокси вырезают всё, что начинается с `X-`
- Номер слишком короткий
> Заголовок ничем не подписан. Токен подписан, и сервис проверяет подпись сам, ни у кого не спрашивая.
:::

::: task cs
Проверь токен своими руками, как это делает сервис. Токен это три части через точку: заголовок, данные, подпись. Здесь подпись HMAC, чтобы хватило одного ключа.

Верни `sub`, если всё в порядке, иначе `null`. Проверь:

- частей ровно три, и они читаются. Мусор любого вида это `null`, а не исключение: токен присылает кто угодно;
- `alg` в заголовке ровно `HS256`: никаких `none`;
- подпись верна. Сравнивай через `CryptographicOperations.FixedTimeEquals`;
- `aud` это `orders`: пропуск выписан именно нам. По стандарту там бывает и список, тогда ищи себя в нём;
- `exp` ещё не прошёл. Часы у серверов расходятся, прости 30 секунд.
--- start
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

public class Guard(byte[] key, TimeProvider clock)
{
    public string? Check(string token)
    {
        var parts = token.Split('.');
        var data = JsonNode.Parse(Base64Url.DecodeFromChars(parts[1]))!;
        return (string?)data["sub"];
    }
}
--- solution
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

public class Guard(byte[] key, TimeProvider clock)
{
    public string? Check(string token)
    {
        var parts = token.Split('.');
        if (parts.Length != 3) return null;
        try
        {
            var head = JsonNode.Parse(Base64Url.DecodeFromChars(parts[0]))!;
            if ((string?)head["alg"] != "HS256") return null;

            var expected = HMACSHA256.HashData(key, Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"));
            if (!CryptographicOperations.FixedTimeEquals(expected, Base64Url.DecodeFromChars(parts[2]))) return null;

            var data = JsonNode.Parse(Base64Url.DecodeFromChars(parts[1]))!;
            if (!(data["aud"] is JsonArray many ? many.Any(a => (string?)a == "orders") : (string?)data["aud"] == "orders")) return null;
            if (data["exp"] is not { } exp || (long)exp + 30 < clock.GetUtcNow().ToUnixTimeSeconds()) return null;
            return (string?)data["sub"];
        }
        catch (Exception)      // разбираем то, что прислал чужой: любой сбой разбора это «не пропускать»
        {
            return null;
        }
    }
}
--- tests
using System.Buffers.Text; using System.Security.Cryptography; using System.Text;
var key = Encoding.UTF8.GetBytes("ключ-только-для-этого-задания-32"); var now = new Fixed(); var guard = new Guard(key, now); long t = now.GetUtcNow().ToUnixTimeSeconds();
string B(string s) => Base64Url.EncodeToString(Encoding.UTF8.GetBytes(s));
string Make(string head, string body, byte[]? k = null) { var x = B(head) + "." + B(body); return x + "." + Base64Url.EncodeToString(HMACSHA256.HashData(k ?? key, Encoding.ASCII.GetBytes(x))); }
string Body(long exp, string aud = "orders", string sub = "aliya") => $$"""{"sub":"{{sub}}","aud":"{{aud}}","exp":{{exp}}}"""; const string H = """{"alg":"HS256","typ":"JWT"}""";
string Try(string token) { try { return guard.Check(token) ?? "отказ"; } catch (Exception e) { return "упал: " + e.GetType().Name; } }
var good = Make(H, Body(t + 300)); T.Equal("настоящий токен", "aliya", Try(good));
T.Equal("подписан чужим ключом", "отказ", Try(Make(H, Body(t + 300), Encoding.UTF8.GetBytes("чужой ключ"))));
var p = good.Split('.'); T.Equal("подменили имя, подпись старая", "отказ", Try(p[0] + "." + B(Body(t + 300, sub: "admin")) + "." + p[2]));
T.Equal("alg none без подписи", "отказ", Try(B("""{"alg":"none"}""") + "." + B(Body(t + 300)) + ".")); T.Equal("alg none с верной подписью", "отказ", Try(Make("""{"alg":"none"}""", Body(t + 300))));
T.Equal("пропуск в другой сервис", "отказ", Try(Make(H, Body(t + 300, "reports")))); T.Equal("просрочен на минуту", "отказ", Try(Make(H, Body(t - 60)))); T.Equal("просрочен на 10 секунд: часы разошлись", "aliya", Try(Make(H, Body(t - 10))));
T.Equal("срока нет вовсе", "отказ", Try(Make(H, """{"sub":"aliya","aud":"orders"}"""))); T.Equal("мусор", "отказ", Try("привет")); T.Equal("мусор с точками", "отказ", Try("a.b.c")); T.Equal("заголовок null", "отказ", Try(Make("null", Body(t + 300)))); T.Equal("ключ alg дважды", "отказ", Try(Make("""{"alg":"HS256","alg":"none"}""", Body(t + 300)))); T.Equal("алгоритм другой, хоть подпись и сошлась", "отказ", Try(Make("""{"alg":"HS512"}""", Body(t + 300)))); T.Equal("aud списком, мы в нём есть", "aliya", Try(Make(H, $$"""{"sub":"aliya","aud":["reports","orders"],"exp":{{t + 300}}}"""))); T.Equal("aud списком без нас", "отказ", Try(Make(H, $$"""{"sub":"aliya","aud":["reports","pay"],"exp":{{t + 300}}}"""))); T.Equal("пустая строка", "отказ", Try("")); T.Equal("подпись отрезали", "отказ", Try(p[0] + "." + p[1] + "."));
class Fixed : TimeProvider { public override DateTimeOffset GetUtcNow() => new(2026, 12, 29, 12, 0, 0, TimeSpan.Zero); }
--- rules
yes | FixedTimeEquals | Подпись сравнивает FixedTimeEquals: время ответа не подсказывает, сколько знаков совпало
--- bad
using System.Buffers.Text; using System.Security.Cryptography; using System.Text; using System.Text.Json.Nodes;
public class Guard(byte[] key, TimeProvider clock)
{
    public string? Check(string token)
    {
        try
        {
            var p = token.Split('.'); if (p.Length != 3) return null; var head = JsonNode.Parse(Base64Url.DecodeFromChars(p[0]))!;
            if ((string?)head["alg"] != "none" && !CryptographicOperations.FixedTimeEquals(HMACSHA256.HashData(key, Encoding.ASCII.GetBytes($"{p[0]}.{p[1]}")), Base64Url.DecodeFromChars(p[2]))) return null;
            var d = JsonNode.Parse(Base64Url.DecodeFromChars(p[1]))!; if ((string?)d["aud"] != "orders" || (long)d["exp"]! + 30 < clock.GetUtcNow().ToUnixTimeSeconds()) return null; return (string?)d["sub"];
        }
        catch (Exception) { return null; }
    }
}
--- bad
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

public class Guard(byte[] key, TimeProvider clock)
{
    public string? Check(string token)
    {
        var parts = token.Split('.');
        if (parts.Length != 3) return null;
        try
        {
            var head = JsonNode.Parse(Base64Url.DecodeFromChars(parts[0]))!;
            if ((string?)head["alg"] != "HS256") return null;

            var expected = HMACSHA256.HashData(key, Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"));
            if (!(Base64Url.EncodeToString(expected) == parts[2])) return null;

            var data = JsonNode.Parse(Base64Url.DecodeFromChars(parts[1]))!;
            if (!(data["aud"] is JsonArray many ? many.Any(a => (string?)a == "orders") : (string?)data["aud"] == "orders")) return null;
            if (data["exp"] is not { } exp || (long)exp + 30 < clock.GetUtcNow().ToUnixTimeSeconds()) return null;
            return (string?)data["sub"];
        }
        catch (Exception)      // разбираем то, что прислал чужой: любой сбой разбора это «не пропускать»
        {
            return null;
        }
    }
}
--- bad
using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

public class Guard(byte[] key, TimeProvider clock)
{
    public string? Check(string token)
    {
        var parts = token.Split('.');
        if (parts.Length != 3) return null;
        try
        {
            var head = JsonNode.Parse(Base64Url.DecodeFromChars(parts[0]))!;
            if ((string?)head["alg"] == "none") return null;

            var expected = HMACSHA256.HashData(key, Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}"));
            if (!CryptographicOperations.FixedTimeEquals(expected, Base64Url.DecodeFromChars(parts[2]))) return null;

            var data = JsonNode.Parse(Base64Url.DecodeFromChars(parts[1]))!;
            if (!(data["aud"] is JsonArray many ? many.Any(a => (string?)a == "orders") : (string?)data["aud"] == "orders")) return null;
            if (data["exp"] is not { } exp || (long)exp + 30 < clock.GetUtcNow().ToUnixTimeSeconds()) return null;
            return (string?)data["sub"];
        }
        catch (Exception)      // разбираем то, что прислал чужой: любой сбой разбора это «не пропускать»
        {
            return null;
        }
    }
}
--- hint
Сначала алгоритм и подпись, и только потом содержимое. Неподписанным данным верить нельзя, даже чтобы прочитать срок.
--- hint
Подпись считают от текста `заголовок.данные` ровно в том виде, как он пришёл, а не от разобранного JSON.
:::

В жизни вместо HMAC берут **RS256** или **ES256**: сервер входа подписывает закрытым ключом, а сервисы проверяют открытым. Общего секрета, который можно украсть у любого из них, тогда нет. И пишут не свой класс, а `AddJwtBearer`. Одно в нём стоит поправить: расхождение часов он по умолчанию прощает на **пять минут**, и пятиминутный токен живёт десять. Поставь `options.TokenValidationParameters.ClockSkew = TimeSpan.FromSeconds(30)`.

::: q
? Заказы зовут платежи от имени Алии. Просто переслать её токен дальше?
+ Лучше обменять на токен для платежей: у исходного `aud` заказы, и он умеет слишком много
- Да: токен выписан Алие, действие тоже её, и подпись платежи проверят сами, как и заказы
- Не передавать ничего
> Украденный по дороге токен откроет ровно то, на что выписан. Обмен токена описан в RFC 8693. Платежи увидят и человека, и сервис, который за него просит.
:::

::: explain
? Команда говорит: «У нас всё за шлюзом, внутри проверять не будем, это лишняя работа». Ответь.
* взломанный внутренний сервис получит всё
* шлюз не знает, чей это заказ, права на строки проверяет хозяин
* подпись токена проверяется на месте, это микросекунды
* ошибка в маршруте шлюза открывает всё сразу
> Шлюз это одна стена. Ошибись в одном маршруте или пусти внутрь один взломанный сервис, и дальше открыто всё. К тому же шлюз не знает, что заказ 41 не Алиин, это знают только заказы. Проверка стоит микросекунды: открытый ключ уже в памяти, никуда ходить не надо, и в ASP.NET это одна строка. Поэтому каждый сервис проверяет подпись, кому выписан токен и право на саму запись.
:::

# quiz | Квиз
::: quiz
? Зачем шлюз мобильному приложению?
+ Одна дальняя поездка вместо семи
- Чтобы хранить данные
- Чтобы сервисы не знали друг друга
> Дорога до телефона в сотни раз длиннее дороги внутри дата-центра.

? Где проверять, что заказ принадлежит этому человеку?
+ В сервисе заказов
- В шлюзе: он видит все запросы раньше других
- В браузере
> Только там лежит эта связь.

? Что проверить у токена раньше всего?
+ Алгоритм и подпись
- Срок
- Имя
> До проверки подписи это просто чей-то текст.

? Зачем нужна проверка `aud`?
+ Чтобы пропуск в один сервис не подошёл к другому
- Для статистики
- Чтобы узнать, какому человеку выдан пропуск и на какой срок
> Иначе взломанный сервис отчётов придёт с твоим токеном в платежи.

? Токен живёт 5 минут, человека заблокировали. Сколько секунд он ещё может ходить в худшем случае, если прощаем 30 секунд расхождения часов?
= 330
> Подпись верна до конца срока. Короткий срок и есть способ отобрать доступ.
:::

# more | Куда копать дальше
::: sources
документация | англ | YARP | https://microsoft.github.io/reverse-proxy/ | Шлюз на .NET: маршруты, балансировка, проверки здоровья.
статья | англ | Sam Newman, «Backends For Frontends» | https://samnewman.io/patterns/architectural/bff/ | Откуда взялась идея и когда её делить.
видео | англ | Dominick Baier, «Securing SPAs … using the BFF Pattern» | https://www.youtube.com/watch?v=hWJuX-8Ur2k | Почему токену не место в браузере. От автора IdentityServer.
документация | англ | RFC 8725, «JWT Best Current Practices» | https://datatracker.ietf.org/doc/html/rfc8725 | Короткий список ошибок с токенами, каждая из жизни.
инструмент | англ | jwt.io | https://jwt.io/ | Разобрать токен по частям. Боевой туда не вставляй.
:::
