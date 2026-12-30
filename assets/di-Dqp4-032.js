var e=`di`,t=`DI и время жизни`,n=`Контейнер собирает объекты за тебя и решает, кто сколько живёт. Ошибёшься сроком, и чужие данные появятся в чужом запросе.`,r=45,i=[{id:`case`,title:`Работает у меня, ломается у вас`,blocks:[{kind:`text`,html:`<p>В проде раз в несколько часов сыплется <code>A second operation was started on this context instance</code>. На машине разработчика приложение с тем же кодом даже не запускается.</p>`},{id:`predict1`,kind:`predict`,q:{key:`al1auq`,text:`Почему в разработке не запускается, а в проде работает до поры?`,options:[{ok:!1,text:`В проде другой контейнер, и он не поддерживает разные сроки жизни`},{ok:!0,text:`Проверка сроков жизни включена только в окружении <code>Development</code>`},{ok:!1,text:`В проде больше памяти`}],why:`<code>ValidateScopes</code> и <code>ValidateOnBuild</code> по умолчанию работают только в разработке. В проде та же ошибка молча проходит и превращается в плавающую.`}},{kind:`text`,html:`<p>Вот что говорит контейнер, когда проверка включена. Это настоящий <code>Microsoft.Extensions.DependencyInjection</code>, он работает прямо здесь:</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var services = new ServiceCollection();
services.AddScoped<Repository>();
services.AddSingleton<PriceCache>();          // живёт вечно, а внутри держит Repository

try
{
    services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true, ValidateOnBuild = true });
}
catch (AggregateException e) { Console.WriteLine(e.InnerExceptions[0].InnerException!.Message); }

var prod = services.BuildServiceProvider();   // как в проде: без проверки
using var alia = prod.CreateScope();
using var berik = prod.CreateScope();
var a = alia.ServiceProvider.GetRequiredService<PriceCache>().Repository;
var b = berik.ServiceProvider.GetRequiredService<PriceCache>().Repository;
Console.WriteLine($"у двух запросов один репозиторий: {ReferenceEquals(a, b)}");

class Repository { }
class PriceCache(Repository repository) { public Repository Repository => repository; }`},{kind:`text`,html:`<p>Это <span class="glue"><button type="button" class="term" data-term="captive">пленённая зависимость</button>:</span> короткоживущий объект попал внутрь вечного и стал вечным. Если внутри <code>DbContext</code>, его одновременно дёргают все запросы.</p>`}]},{id:`three`,title:`Три срока`,blocks:[{kind:`text`,html:`<div class="table many"><table><thead><tr><th scope="col">Срок</th><th scope="col">Живёт</th><th scope="col">Подходит</th></tr></thead><tbody><tr><td><code>Singleton</code></td><td data-label="Живёт">всё время работы</td><td data-label="Подходит">кэш, настройки, <code>IHttpClientFactory</code>: всё, что потокобезопасно</td></tr><tr><td><code>Scoped</code></td><td data-label="Живёт">один запрос</td><td data-label="Подходит"><code>DbContext</code>, текущий пользователь</td></tr><tr><td><code>Transient</code></td><td data-label="Живёт">столько, сколько его держат</td><td data-label="Подходит">лёгкие объекты без состояния</td></tr></tbody></table></div><p>Правило одно: <strong>зависимость должна жить не меньше того, кто от неё зависит</strong>.</p>`},{id:`q1`,kind:`q`,q:{key:`1ahwcmp`,text:`Что можно передать в конструктор <code>Singleton</code>?`,options:[{ok:!0,text:`Другой <code>Singleton</code>`},{ok:!1,text:`<code>Scoped</code>`},{ok:!0,text:`<code>IServiceScopeFactory</code>`},{ok:!1,text:`<code>DbContext</code>`}],why:`Фабрика сама вечная и умеет открыть новый срок, когда понадобится.`}},{id:`q2`,kind:`q`,q:{key:`aq6p4q`,text:`<code>Transient</code> попал в конструктор <code>Singleton</code>. Сколько он проживёт?`,options:[{ok:!0,text:`Всё время работы приложения`},{ok:!1,text:`До конца запроса`},{ok:!1,text:`До следующего обращения`}],why:`Его создали один раз, вместе с хозяином. Проверка сроков этого не ловит: формально всё законно.`}}]},{id:`background`,title:`Фоновая служба и база`,blocks:[{kind:`text`,html:`<p><code>BackgroundService</code> это <code>Singleton</code>. Ему нужен <code>DbContext</code>, а он <code>Scoped</code>.</p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p><code>Mailer</code> работает в фоне и на каждый круг должен получать <strong>свежий</strong> <code>Outbox</code>, а после круга закрывать его. Сейчас он держит один и тот же. Исправь <code>Mailer</code>, остальное не трогай.</p>`,start:`public class Outbox : IDisposable
{
    public static int Created, Closed, Sent, Most;   // Most: сколько было открыто разом
    public Outbox() => Created++;
    public Task SendAsync() { Sent++; Most = Math.Max(Most, Created - Closed); return Task.CompletedTask; }
    public void Dispose() => Closed++;
}

public class Mailer(IServiceProvider services)
{
    public async Task RunAsync(int rounds)
    {
        var outbox = services.GetRequiredService<Outbox>();
        for (int i = 0; i < rounds; i++) await outbox.SendAsync();
    }
}`,solution:`public class Outbox : IDisposable
{
    public static int Created, Closed, Sent, Most;   // Most: сколько было открыто разом
    public Outbox() => Created++;
    public Task SendAsync() { Sent++; Most = Math.Max(Most, Created - Closed); return Task.CompletedTask; }
    public void Dispose() => Closed++;
}

public class Mailer(IServiceScopeFactory scopes)
{
    public async Task RunAsync(int rounds)
    {
        for (int i = 0; i < rounds; i++)
        {
            await using var scope = scopes.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<Outbox>().SendAsync();
        }
    }
}`,tests:`var services = new ServiceCollection();
int made = 0; services.AddScoped(_ => { made++; return new Outbox(); });
services.AddSingleton<Mailer>();
using var root = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true });
string? error = null;
try { await root.GetRequiredService<Mailer>().RunAsync(5); } catch (Exception e) { error = e.Message; }
T.Check("работает со строгой проверкой сроков", error is null, error);
T.Equal("на каждый круг свой Outbox, и он из контейнера", 5, made);
T.Equal("писем отправлено", 5, Outbox.Sent);
T.Equal("каждый закрыт", 5, Outbox.Closed);
T.Equal("открыт всегда один: круг кончился, Outbox закрыли", 1, Outbox.Most);`,hints:[`<p>Попроси в конструкторе <code>IServiceScopeFactory</code>.</p>`,`<p>Внутри цикла: <code>await using var scope = scopes.CreateAsyncScope();</code> и бери <code>Outbox</code> из <code>scope.ServiceProvider</code>.</p>`]}]},{id:`dispose`,title:`Кто закроет`,blocks:[{kind:`text`,html:`<p>Контейнер сам вызывает <code>Dispose</code> у того, что <strong>создал</strong>, когда заканчивается срок. Отсюда ловушка.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var services = new ServiceCollection();
services.AddTransient<Connection>();
var root = services.BuildServiceProvider();

for (int i = 0; i < 1000; i++) root.GetRequiredService<Connection>();   // берём из корня
Console.WriteLine($"закрыто: {Connection.Closed}");

for (int i = 0; i < 1000; i++)
{
    using var scope = root.CreateScope();
    scope.ServiceProvider.GetRequiredService<Connection>();
}
Console.WriteLine($"закрыто: {Connection.Closed}");

class Connection : IDisposable
{
    public static int Closed;
    public void Dispose() => Closed++;
}`},{kind:`text`,html:`<p>Корневой контейнер помнит всё, что надо закрыть, до самой остановки приложения. Тысяча соединений из корня это тысяча соединений, которые не закроются никогда. Я проверил: сборщик мусора их тоже не уберёт, контейнер держит ссылки.</p>`},{id:`bug1`,kind:`bug`,text:`Память растёт с каждым входом пользователя. Какая строка?`,lang:`cs`,code:[`<span class="tok-variableName">builder</span>.<span class="tok-variableName">Services</span>.<span class="tok-variableName">AddTransient</span><span class="tok-operator">&lt;</span><span class="tok-variableName">IReport</span>, <span class="tok-variableName">PdfReport</span><span class="tok-operator">&gt;</span>();   <span class="tok-comment">// PdfReport : IDisposable</span>`,`<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">app</span> <span class="tok-operator">=</span> <span class="tok-variableName">builder</span>.<span class="tok-variableName">Build</span>();`,`<span class="tok-variableName">app</span>.<span class="tok-variableName">MapGet</span>(<span class="tok-string">&quot;/report&quot;</span>, <span class="tok-keyword">async</span> <span class="tok-variableName">context</span> <span class="tok-operator">=&gt;</span>`,`{`,`    <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">report</span> <span class="tok-operator">=</span> <span class="tok-variableName">app</span>.<span class="tok-variableName">Services</span>.<span class="tok-variableName">GetRequiredService</span><span class="tok-operator">&lt;</span><span class="tok-variableName">IReport</span><span class="tok-operator">&gt;</span>();`,`    <span class="tok-keyword">await</span> <span class="tok-variableName">report</span>.<span class="tok-variableName">WriteAsync</span>(<span class="tok-variableName">context</span>.<span class="tok-variableName">Response</span>.<span class="tok-variableName">Body</span>);`,`});`],rows:[5],why:`<code>app.Services</code> это корень. Каждый <code>PdfReport</code> останется в нём до остановки. Бери из <code>context.RequestServices</code>, а лучше попроси параметром: <code>(IReport report, HttpContext context) =&gt; …</code>.`,hint:`Из какого контейнера берут отчёт?`}]},{id:`design`,title:`Когда DI помогает, а когда мешает`,blocks:[{kind:`text`,html:`<p>Контейнер нужен, чтобы <strong>заменять</strong>: базу на настоящую в тестах, часы на управляемые, банк на заглушку. Но у него есть цена: по коду не видно, кто что создаёт.</p>`},{id:`q1`,kind:`q`,q:{key:`1jupyo4`,text:`Для чего из этого стоит заводить интерфейс и регистрацию?`,options:[{ok:!0,text:`Клиент платёжного сервиса`},{ok:!1,text:`Класс, который складывает цены в корзине`,why:`Чистая функция. Позови её прямо, заменять нечего.`},{ok:!0,text:`Часы: <code>TimeProvider</code>`},{ok:!1,text:`<code>OrderMapper</code>, который перекладывает поля`}],why:`Заменяй то, что ходит наружу или не повторяется: сеть, время, случайность. Остальное пусть будет обычным кодом.`}},{id:`bug1`,kind:`bug`,text:`Что в этом классе спрячет зависимости и сломает проверку при запуске?`,lang:`cs`,code:[`<span class="tok-keyword">public</span> <span class="tok-keyword">class</span> <span class="tok-variableName tok-definition">OrderService</span>(<span class="tok-variableName">IServiceProvider</span> <span class="tok-variableName">services</span>, <span class="tok-variableName">IOrderRepository</span> <span class="tok-variableName">orders</span>)`,`{`,`    <span class="tok-keyword">public</span> <span class="tok-keyword">async</span> <span class="tok-typeName">Task</span> <span class="tok-variableName">PayAsync</span>(<span class="tok-typeName">int</span> <span class="tok-variableName">id</span>)`,`    {`,`        <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">order</span> <span class="tok-operator">=</span> <span class="tok-keyword">await</span> <span class="tok-variableName">orders</span>.<span class="tok-variableName">GetAsync</span>(<span class="tok-variableName">id</span>);`,`        <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">bank</span> <span class="tok-operator">=</span> <span class="tok-variableName">services</span>.<span class="tok-variableName">GetRequiredService</span><span class="tok-operator">&lt;</span><span class="tok-variableName">IBank</span><span class="tok-operator">&gt;</span>();`,`        <span class="tok-keyword">await</span> <span class="tok-variableName">bank</span>.<span class="tok-variableName">ChargeAsync</span>(<span class="tok-variableName">order</span>.<span class="tok-variableName">Total</span>);`,`    }`,`}`],rows:[6],why:`Это <code>Service Locator</code>. Конструктор врёт: зависимостей на самом деле три. <code>ValidateOnBuild</code> не увидит, что <code>IBank</code> не зарегистрирован, и ошибка выстрелит при первой оплате. Исключение: фоновые службы и фабрики, где объект нужен не сразу.`,hint:`Узнаешь ли ты о зависимости от банка, читая конструктор?`},{id:`explain1`,kind:`explain`,text:`Конструктор разросся до двенадцати зависимостей. Коллега предлагает спрятать их в один класс <code>Services</code>. Что скажешь?`,points:[`двенадцать зависимостей это симптом: класс делает много разного`,`спрятав, мы не уменьшим связи, а перестанем их видеть`,`разделить класс по задачам, а не по техническим слоям`,`часть зависимостей могут быть чистыми функциями`,`в минимальных API зависимости можно просить на уровне одного метода`],sample:`Длинный конструктор это честный сигнал. Общий класс <code>Services</code> уберёт сигнал, а причину оставит, и в тестах придётся собирать всё сразу. Лучше посмотреть, какие зависимости ходят парами: обычно внутри прячутся два или три разных сценария, и у каждого своих три-четыре. То, что не ходит наружу, часто превращается в обычный метод.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`8km6nh`,text:`<code>DbContext</code> в <code>Singleton</code>-сервисе. Чем кончится?`,options:[{ok:!0,text:`Все запросы будут пользоваться одним контекстом, и начнутся плавающие ошибки`},{ok:!1,text:`Приложение не запустится нигде`,why:`В разработке не запустится, а в проде проверка выключена.`},{ok:!1,text:`Ничем: контекст потокобезопасен, а соединения он всё равно берёт из пула на время запроса`}],why:`Включи проверку и в проде: <code>UseDefaultServiceProvider(o =&gt; { o.ValidateScopes = true; o.ValidateOnBuild = true; })</code>.`},{key:`fh3b68`,text:`Как фоновой службе получить <code>DbContext</code>?`,options:[{ok:!0,text:`Открыть свой срок через <code>IServiceScopeFactory</code> на каждый круг`},{ok:!1,text:`Попросить его в конструкторе и держать, пока служба работает`},{ok:!1,text:`Сделать контекст <code>Singleton</code>`}],why:`Или взять <code>IDbContextFactory</code>: она для этого и сделана.`},{key:`dj213f`,text:`Кто вызывает <code>Dispose</code> у сервиса, который создал контейнер?`,options:[{ok:!0,text:`Сам контейнер, когда закончится срок`},{ok:!1,text:`Тот, кто его получил`},{ok:!1,text:`Сборщик мусора`}],why:`Поэтому полученное из контейнера вручную не закрывают.`},{key:`wipcah`,text:`Два <code>Scoped</code>-сервиса в одном запросе просят один и тот же <code>DbContext</code>. Они получат...`,options:[{ok:!0,text:`Один и тот же экземпляр`},{ok:!1,text:`Два разных`}],why:`На этом держится общая транзакция: репозитории работают с одним контекстом.`},{key:`6e479q`,text:`Чем плох <code>Service Locator</code>?`,options:[{ok:!0,text:`Зависимости не видны снаружи, и об ошибке узнаёшь при вызове`},{ok:!1,text:`Он медленный`},{ok:!1,text:`Он не умеет <code>Scoped</code> и каждый раз создаёт новый экземпляр сервиса`}],why:`Конструктор должен честно говорить, что нужно классу.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`документация`,lang:`рус`,title:`.NET: рекомендации по внедрению зависимостей`,url:`https://learn.microsoft.com/ru-ru/dotnet/core/extensions/dependency-injection/guidelines`,why:`Все ловушки этой главы на одной странице, с примерами.`},{type:`статья`,lang:`англ`,title:`Mark Seemann, Captive Dependency`,url:`https://blog.ploeh.dk/2014/06/02/captive-dependency/`,why:`Откуда взялся сам термин. Коротко и точно.`},{type:`видео`,lang:`англ`,title:`Nick Chapsas, The Misunderstood DI Lifetime`,url:`https://www.youtube.com/watch?v=AF224eUmWLc`,why:`Восемь минут про то, что путают даже опытные.`}]}]}],a={id:`di`,title:t,about:n,min:45,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};