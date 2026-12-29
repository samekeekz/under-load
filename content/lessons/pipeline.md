title: Путь запроса
about: Запрос проходит через цепочку, как через проходную с несколькими дверями. Порядок дверей решает, кого впустят и что останется в журнале.
min: 45
# case | Две строки поменяли местами
На ревью переставили две строки в `Program.cs`, «чтобы было логичнее». Тесты зелёные. Через день нашли, что ограничитель частоты больше никого не ограничивает, а ошибок в журнале нет, хотя клиенты на них жалуются.

::: sim pipeline
Сейчас сломано всё. Нажимай на запросы, смотри, докуда они дошли, и переставляй.
:::

Две настройки здесь уже сделаны. Включён запрет по умолчанию (`FallbackPolicy`), поэтому без входа закрыто всё, что дошло до `UseAuthorization`. И ограничитель отвечает 429: сам он шлёт 503, нужный код ставят строкой `o.RejectionStatusCode = 429`.

# chain | Матрёшка
Каждый middleware это функция: получает запрос и ссылку `next` на следующего. Код до `next()` работает по дороге туда, код после `next()` по дороге обратно.

::: predict
? Что напечатает эта цепочка?
```cs
app.Use(async (context, next) => { Write("A "); await next(); Write("a "); });
app.Use(async (context, next) => { Write("B "); await next(); Write("b "); });
app.Run(async context => Write("X "));
```
- A B X a b
+ A B X b a
- A a B b X
> Матрёшка: кто первым вошёл, тот последним вышел. Поэтому журнал, который стоит первым, видит окончательный код ответа и всё время целиком.
:::

Собери такую цепочку сам, и магии не останется. В ASP.NET Core всё устроено ровно так же.

::: task cs
Напиши `Build`: он получает шаги и последний обработчик и возвращает одну функцию. Шаг это `Func<Context, Func<Task>, Task>`: контекст и `next`. Шаг, который не позвал `next`, обрывает цепочку.
--- start
public class Context { public string Path = "/"; public int Status = 200; public List<string> Log = []; }

public static class Pipeline
{
    public static Func<Context, Task> Build(List<Func<Context, Func<Task>, Task>> steps, Func<Context, Task> last)
    {
        return async context =>
        {
            foreach (var step in steps) await step(context, () => Task.CompletedTask);
            await last(context);
        };
    }
}
--- solution
public class Context { public string Path = "/"; public int Status = 200; public List<string> Log = []; }

public static class Pipeline
{
    public static Func<Context, Task> Build(List<Func<Context, Func<Task>, Task>> steps, Func<Context, Task> last)
    {
        var next = last;
        foreach (var step in Enumerable.Reverse(steps))
        {
            var after = next;                                  // запомнить, иначе все увидят последнее значение
            next = context => step(context, () => after(context));
        }
        return next;
    }
}
--- tests
var steps = new List<Func<Context, Func<Task>, Task>>
{
    async (c, next) => { c.Log.Add("A"); await next(); c.Log.Add("a"); },
    async (c, next) => { if (c.Path == "/secret") { c.Status = 401; return; } await next(); },
    async (c, next) => { c.Log.Add("B"); await next(); c.Log.Add("b"); },
};
var run = Pipeline.Build(steps, c => { c.Log.Add("X"); return Task.CompletedTask; });
var ok = new Context(); await run(ok);
T.Equal("матрёшка", "A B X b a", string.Join(' ', ok.Log));
var secret = new Context { Path = "/secret" }; await run(secret);
T.Equal("цепочка оборвана", "A a", string.Join(' ', secret.Log));
T.Equal("код ответа", 401, secret.Status);
var again = new Context(); await run(again);
T.Equal("второй запрос не помнит первого", "A B X b a", string.Join(' ', again.Log));
var empty = new Context(); await Pipeline.Build([], c => { c.Status = 204; return Task.CompletedTask; })(empty);
T.Equal("пустая цепочка", 204, empty.Status);
Func<Context, Func<Task>, Task> Slow(string name) => async (c, next) => { c.Log.Add(name); await Task.Delay(10); await next(); c.Log.Add(name.ToLower()); };
var slow = Pipeline.Build([Slow("A"), Slow("B")], async c => { await Task.Delay(10); c.Log.Add("X"); });
Context one = new(), other = new(); await Task.WhenAll(slow(one), slow(other));
T.Equal("обработчик думает, шаги его ждут", "A B X b a", string.Join(' ', one.Log));
T.Equal("два запроса сразу не мешают друг другу", "A B X b a", string.Join(' ', other.Log));
--- bad
public class Context { public string Path = "/"; public int Status = 200; public List<string> Log = []; }
public static class Pipeline
{
    public static Func<Context, Task> Build(List<Func<Context, Func<Task>, Task>> steps, Func<Context, Task> last)
    {
        var next = last;
        foreach (var step in Enumerable.Reverse(steps)) { var after = next; next = context => step(context, () => { _ = after(context); return Task.CompletedTask; }); }
        return next;
    }
}
--- bad
public class Context { public string Path = "/"; public int Status = 200; public List<string> Log = []; }
public static class Pipeline
{
    public static Func<Context, Task> Build(List<Func<Context, Func<Task>, Task>> steps, Func<Context, Task> last)
    {
        int at = 0;   // один счётчик на все запросы
        async Task Step(Context c) { if (at == steps.Count) { at = 0; await last(c); } else await steps[at++](c, () => Step(c)); }
        return c => { at = 0; return Step(c); };
    }
}
--- hint
Собирай с конца: последний обработчик это `next` для последнего шага.
--- hint
На каждом шаге: `var after = next; next = context => step(context, () => after(context));`
:::

# order | Порядок, который работает
```cs
app.UseHttpLogging();          // видит всё, в том числе ошибки
app.UseExceptionHandler();     // превращает исключение в ответ 500
app.UseStaticFiles();          // картинкам не нужен вход
app.UseAuthentication();       // кто это
app.UseRateLimiter();          // ограничивает уже по человеку
app.UseAuthorization();        // можно ли ему
app.MapControllers();
```

::: q
? Поменяли местами `UseAuthentication` и `UseAuthorization`. Что увидит вошедший пользователь на закрытой странице?
+ Ответ 401: проверка прав ещё не знает, кто это
- Страницу
- Ошибку при запуске: ASP.NET Core проверяет порядок сам
> Права спрашивают у того, кого ещё не узнали. Приложение запустится и молча закроет всё.
:::

::: note WebApplication кое-что ставит сам
Если вызвал `AddAuthentication` и не написал `UseAuthentication`, современный ASP.NET Core добавит его сам, в начало цепочки. Удобно, пока порядок не важен. Как только появился ограничитель или свой middleware, пиши явно.
:::

# started | Ответ уже ушёл
::: predict
? Обработчик успел отправить клиенту половину ответа и бросил исключение. `UseExceptionHandler` стоит. Что получит клиент?
- Аккуратный ответ 500: начатый ответ отменится
+ Код 200 и обрыв на середине
- Пустой ответ
> Код ответа ушёл первой строкой, назад его не взять. Сервер может только оборвать соединение. Поэтому большую выгрузку сначала проверь, а потом начинай писать.
:::

Я запустил это на настоящем сервере. Вот что будет, если поставить заголовок после `await next()`:

```text
InvalidOperationException: Headers are read-only, response has already started.
```

::: bug
? Время обработки хотят отдать в заголовке. Работает только на пустых ответах. Какая строка виновата?
```cs
app.Use(async (context, next) =>
{
    var clock = Stopwatch.StartNew();
    await next();
    context.Response.Headers["X-Time"] = clock.ElapsedMilliseconds.ToString();
});
```
= 5
* Что уже ушло клиенту к моменту, когда `next()` вернулся?
> Тело начали отправлять внутри `next()`, а заголовки идут раньше тела. Подпишись заранее: `context.Response.OnStarting(() => { …; return Task.CompletedTask; })`. Этот код выполнится прямо перед отправкой заголовков.
:::

# down | Что происходит до твоего кода
::: order
? Запрос пришёл по сети. Что происходит, пока не вызовут твой метод?
1. Kestrel принимает соединение и читает байты
2. Разбирает первую строку и заголовки, создаёт `HttpContext`
3. Маршрутизация выбирает метод по адресу, но ещё не вызывает
4. Запрос идёт по цепочке middleware, и проверка прав уже знает, какой метод выбран
5. Привязка модели читает тело и превращает JSON в объект
6. Проверяется модель, и вызывается метод
> Тело читается последним. Поэтому запрос на гигабайт можно отклонить по заголовку, не прочитав его.
:::

::: q
? Прислали `{"id":"x"}` туда, где ждут число. Твой код вызовется?
+ Нет: привязка модели ответит 400 сама
- Да, с нулём вместо числа и ошибкой в `ModelState`
- Нет, ответ будет 500
> А с неправильным `Content-Type` ответ 415. Оба ответа приходят до твоего кода, поэтому в его журнале их нет, а в журнале запросов есть.
:::

Два слоя легко спутать. **Middleware** видит каждый запрос, но не видит разобранных аргументов метода. **Фильтр** (`IEndpointFilter`, `ActionFilter`) работает вокруг выбранного метода и видит его аргументы. Журнал и ошибки это middleware. «Проверь, что заказ принадлежит этому человеку» это фильтр.

::: explain
? Почему `UseExceptionHandler` ставят почти в самое начало, а не рядом с контроллерами?
* он ловит только то, что случилось дальше по цепочке
* ошибка может быть и в middleware: вход, ограничитель
* журнал должен стоять снаружи, чтобы увидеть готовый код 500
* если ответ начал уходить, он уже не поможет
> Он работает как `try/catch` вокруг `next()`: ловит всё, что глубже него, и ничего снаружи. Поставишь у контроллеров, и сбой проверки токена уйдёт клиенту голым 500 без тела. Снаружи оставляют только журнал: ему нужен итог, код 500, а не летящее мимо исключение.
:::

# quiz | Квиз
::: quiz
? Middleware не вызвал `next()`. Что будет?
+ Цепочка оборвётся, ответ отдаст он сам
- Ошибка
- `next` вызовется автоматически
> Так работают статические файлы, ограничитель, отказ во входе.

? Почему журнал запросов ставят первым?
+ Он войдёт первым и выйдет последним, поэтому увидит итоговый код и полное время
- Так быстрее
- Иначе он не увидит заголовки: их прочитает следующий шаг, и повторно их уже не получить
> Матрёшка.

? Ограничитель считает запросы по пользователю. Где ему стоять?
+ После `UseAuthentication`
- До него
  > Он ещё не знает, кто пришёл, и посчитает всех одним человеком или по адресу.
- После контроллеров, когда ответ уже готов
> Для защиты от потока незнакомцев ставят второй ограничитель, по адресу, в самом начале.

? Клиент получил код 200 и оборванный JSON. Что произошло?
+ Исключение после начала отправки тела
- Сработал `UseExceptionHandler`
- Клиент отменил запрос
> Код ответа отправляется первым и назад не забирается.

? Где проверять, что заказ принадлежит этому пользователю?
+ В фильтре или в самом обработчике
- В первом middleware: чем раньше, тем дешевле
  > Там ещё неизвестно, кто пришёл, и аргументы не разобраны.
- В `UseExceptionHandler`
> Нужны выбранный маршрут, его параметры и пользователь.
:::

# more | Куда копать дальше
::: sources
документация | рус | ASP.NET Core: промежуточный слой | https://learn.microsoft.com/ru-ru/aspnet/core/fundamentals/middleware/ | Схема порядка, которую стоит распечатать.
документация | рус | ASP.NET Core: обработка ошибок | https://learn.microsoft.com/ru-ru/aspnet/core/fundamentals/error-handling | `IExceptionHandler`, `ProblemDetails` и что показывать в разработке.
видео | рус | Кирилл Сачков, «Middleware и Filter» | https://www.youtube.com/watch?v=vVq9rdjFMik | Чем они отличаются, на примерах.
статья | англ | Andrew Lock, .NET Escapades | https://andrewlock.net/ | Лучший блог о внутренностях ASP.NET Core. Ищи по слову middleware.
:::
