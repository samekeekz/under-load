var e=`strategy`,t=`Strategy, Factory, Decorator`,n=`Пять способов оплаты без лестницы if. И как добавить кэш, повтор и журнал, не трогая сам класс.`,r=50,i=[{id:`case`,title:`Шестой способ оплаты`,blocks:[{kind:`text`,html:`<p>Карта, Kaspi, счёт для компаний, подарочный сертификат, баллы. В <code>PayAsync</code> лестница из пяти <code>if</code>, такая же в возвратах и такая же в отчёте. Приходит шестой способ.</p>`},{id:`predict1`,kind:`predict`,q:{key:`xq9lfg`,text:`Где ошибутся?`,options:[{ok:!1,text:`В новом коде оплаты`},{ok:!0,text:`В одном из трёх мест забудут добавить ветку`},{ok:!1,text:`Нигде: компилятор подскажет про забытую ветку`,why:`Лестница <code>if</code> молчит. Последний <code>else</code> тихо обработает новый способ как карту.`}],why:`Повторяется не условие, а <strong>выбор</strong>. Если собрать всё про один способ оплаты в одном классе, выбирать придётся один раз.`}}]},{id:`strategy`,title:`Стратегия и словарь`,blocks:[{kind:`text`,html:`<p>Каждый способ это класс с общим интерфейсом. Кто из них нужен, решает одно место. Контейнер .NET умеет хранить их по ключу:</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`var services = new ServiceCollection();
services.AddKeyedSingleton<IPayment, Card>("card");
services.AddKeyedSingleton<IPayment, Bonus>("bonus");
var provider = services.BuildServiceProvider();

foreach (var way in new[] { "card", "bonus", "crypto" })
{
    var payment = provider.GetKeyedService<IPayment>(way);
    Console.WriteLine(payment is null ? $"{way}: такого способа нет" : $"{way}: {payment.Fee(1000)} ₸ комиссии");
}

interface IPayment { decimal Fee(decimal sum); }
class Card : IPayment { public decimal Fee(decimal sum) => sum * 0.02m; }
class Bonus : IPayment { public decimal Fee(decimal sum) => 0; }`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Убери лестницу. <code>Checkout</code> получает <strong>все</strong> способы оплаты и выбирает по <code>Code</code>. Неизвестный код это <code>ArgumentException</code>. Если два способа с одним кодом, пусть упадёт сразу при создании, а не при оплате. Новый способ должен добавляться без правки <code>Checkout</code>.</p>`,start:`public interface IPayment
{
    string Code { get; }
    string Pay(decimal sum);
}

public class Checkout(IEnumerable<IPayment> payments)
{
    public string Pay(string code, decimal sum)
    {
        if (code == "card") return $"карта: {sum}";
        else if (code == "kaspi") return $"kaspi: {sum}";
        else return $"карта: {sum}";
    }
}`,solution:`public interface IPayment
{
    string Code { get; }
    string Pay(decimal sum);
}

public class Checkout(IEnumerable<IPayment> payments)
{
    // ToDictionary сам упадёт на повторе ключа, прямо при создании
    readonly Dictionary<string, IPayment> byCode = payments.ToDictionary(p => p.Code);

    public string Pay(string code, decimal sum) =>
        byCode.TryGetValue(code, out var payment) ? payment.Pay(sum) : throw new ArgumentException($"Неизвестный способ оплаты: {code}");
}`,tests:`var shop = new Checkout([new P("card"), new P("kaspi"), new P("gift")]);
T.Equal("карта", "card/100", shop.Pay("card", 100));
T.Equal("способ, о котором Checkout не знал", "gift/5", shop.Pay("gift", 5));
string? error = null; try { shop.Pay("crypto", 1); } catch (ArgumentException e) { error = e.Message; }
T.Check("неизвестный способ отклонён", error is not null, "оплата неизвестным способом прошла");
bool early = false; try { _ = new Checkout([new P("card"), new P("card")]); } catch (Exception) { early = true; }
T.Check("два одинаковых кода замечены при создании", early, "ошибка осталась до первой оплаты");
class P(string code) : IPayment { public string Code => code; public string Pay(decimal sum) => $"{code}/{sum}"; }`,hints:[`<p>Построй словарь один раз в поле: <code>payments.ToDictionary(p =&gt; p.Code)</code>.</p>`]}]},{id:`switch`,title:`Когда лестница лучше`,blocks:[{kind:`text`,html:`<p>Стратегия хороша, когда вариантов <strong>прибавляется</strong>, а действий с ними мало. Бывает наоборот: вариантов три навсегда, а действия с ними каждый день новые.</p>`},{id:`q1`,kind:`q`,q:{key:`1wq9abd`,text:`Состояния билета: продан, возвращён, использован. Нужно вывести цвет, подпись, значок и право на возврат. Что проще?`,options:[{ok:!1,text:`Класс на каждое состояние с четырьмя методами`},{ok:!0,text:`<code>switch</code> по перечислению в четырёх местах`}],why:`Новое действие это одна новая функция. А чтобы не забыть новое состояние, пиши <code>switch</code>-выражение без ветки <code>_</code>: компилятор предупредит о пропущенном значении (CS8509). Сделай это предупреждение ошибкой. Обычный оператор <code>switch</code> промолчит.`}},{kind:`text`,html:`<div class="table"><table><thead><tr><th scope="col"></th><th scope="col">Новый вариант</th><th scope="col">Новое действие</th></tr></thead><tbody><tr><td>Классы с интерфейсом</td><td>добавить класс</td><td>править все классы</td></tr><tr><td><code>switch</code></td><td>править все <code>switch</code></td><td>добавить функцию</td></tr></tbody></table></div><p>Выбирай по тому, что будет расти.</p>`}]},{id:`decorator`,title:`Обёртка`,blocks:[{kind:`text`,html:`<p>Курс валют приходит из чужого сервиса. Нужен кэш, повтор при сбое и замер времени. Засунуть всё в <code>RatesClient</code> легко, вынуть потом нет. <strong>Декоратор</strong> реализует тот же интерфейс, держит внутри следующий такой же и добавляет одно своё дело.</p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Напиши <code>CachedRates</code>: первый вопрос о валюте уходит внутрь, следующие отвечает сам. Ошибку запоминать нельзя: после неё следующий вопрос снова уходит внутрь.</p>`,start:`public interface IRates { Task<decimal> GetAsync(string currency); }

public class CachedRates(IRates inner) : IRates
{
    public Task<decimal> GetAsync(string currency) => inner.GetAsync(currency);
}`,solution:`public interface IRates { Task<decimal> GetAsync(string currency); }

public class CachedRates(IRates inner) : IRates
{
    readonly ConcurrentDictionary<string, decimal> known = new();

    public async Task<decimal> GetAsync(string currency)
    {
        if (known.TryGetValue(currency, out var rate)) return rate;
        rate = await inner.GetAsync(currency);
        known[currency] = rate;      // сюда дойдём только без ошибки
        return rate;
    }
}`,tests:`var bank = new Bank(); IRates rates = new CachedRates(bank);
T.Equal("ответ верный", 520m, await rates.GetAsync("USD"));
await rates.GetAsync("USD"); await rates.GetAsync("USD");
T.Equal("три вопроса, один поход в банк", 1, bank.Calls);
T.Equal("другая валюта это другой ключ", 600m, await rates.GetAsync("EUR"));
bank.Down = true; bool failed = false;
try { await rates.GetAsync("RUB"); } catch (TimeoutException) { failed = true; }
T.Check("ошибка банка видна вызвавшему", failed);
bank.Down = false; decimal after = 0;
try { after = await rates.GetAsync("RUB"); } catch (TimeoutException) { }
T.Equal("после сбоя спросили снова", 6m, after);
class Bank : IRates { public int Calls; public bool Down; public async Task<decimal> GetAsync(string c) { Calls++; await Task.Yield(); return Down ? throw new TimeoutException() : c switch { "USD" => 520, "EUR" => 600, _ => 6 }; } }`,hints:[`<p>Если хранить в словаре <code>Task</code>, вместе с удачным ответом запомнится и ошибка. Храни число, и только после <code>await</code>.</p>`]},{kind:`text`,html:`<p>Обёртки вкладывают друг в друга, и порядок меняет смысл.</p>`},{id:`q1`,kind:`q`,q:{key:`lve748`,text:`Замер времени должен показать, сколько ждал <strong>пользователь</strong>. Как собрать?`,options:[{ok:!0,text:`<code>new Timed(new Cached(new Retry(client)))</code>`},{ok:!1,text:`<code>new Cached(new Retry(new Timed(client)))</code>`,why:`Измерит каждую попытку похода к банку. Тоже полезно, но это про банк, а не про пользователя. И попаданий в кэш не увидит вовсе.`}],why:`Внешняя обёртка видит всё, что внутри: кэш, повторы и паузы между ними.`}},{id:`q2`,kind:`q`,q:{key:`1d50ass`,text:`А повтор снаружи кэша или внутри?`,options:[{ok:!0,text:`Внутри: <code>Cached(Retry(client))</code>`},{ok:!1,text:`Снаружи: <code>Retry(Cached(client))</code>`}],why:`Работать будут оба. Но повторять обращение к памяти незачем, и так видно, что повтор относится к сети.`}},{kind:`text`,html:`<p>В ASP.NET Core ты уже пользуешься декораторами: middleware это они и есть, а <code>DelegatingHandler</code> оборачивает <code>HttpClient</code>.</p>`}]},{id:`factory`,title:`Фабрика`,blocks:[{kind:`text`,html:`<p>Фабрика нужна в одном случае: <strong>создать объект сложнее, чем написать <code>new</code></strong>. Его параметры известны только сейчас, или жизнью объекта должен управлять кто-то другой.</p>`},{id:`bug1`,kind:`bug`,text:`Через пару часов под нагрузкой: <code>SocketException: Cannot assign requested address</code>. Какая строка?`,lang:`cs`,code:[`<span class="tok-keyword">public</span> <span class="tok-keyword">async</span> <span class="tok-typeName">Task</span><span class="tok-operator">&lt;</span><span class="tok-typeName">decimal</span><span class="tok-operator">&gt;</span> <span class="tok-variableName tok-definition">GetAsync</span>(<span class="tok-typeName">string</span> <span class="tok-variableName">currency</span>)`,`{`,`    <span class="tok-keyword">using</span> <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">http</span> <span class="tok-operator">=</span> <span class="tok-keyword">new</span> <span class="tok-variableName">HttpClient</span>();`,`    <span class="tok-variableName">http</span>.<span class="tok-variableName">Timeout</span> <span class="tok-operator">=</span> <span class="tok-typeName">TimeSpan</span>.<span class="tok-variableName">FromSeconds</span>(<span class="tok-number">3</span>);`,`    <span class="tok-keyword">return</span> <span class="tok-keyword">await</span> <span class="tok-variableName">http</span>.<span class="tok-variableName">GetFromJsonAsync</span><span class="tok-operator">&lt;</span><span class="tok-typeName">decimal</span><span class="tok-operator">&gt;</span>(<span class="tok-variableName">url</span> <span class="tok-operator">+</span> <span class="tok-variableName">currency</span>);`,`}`],rows:[3],why:`Каждый вызов открывает новое соединение, а закрытое ещё минуту висит в <code>TIME_WAIT</code>. Порты кончаются. Для этого и сделана <code>IHttpClientFactory</code>: клиент лёгкий и новый, а соединения под ним общие и живут, сколько надо.`,hint:`Что остаётся в системе после закрытия соединения?`},{id:`explain1`,kind:`explain`,text:`Новичок принёс <code>PaymentStrategyFactoryProvider</code>. Способов оплаты два, третий не планируется. Что скажешь?`,points:[`паттерн это ответ на проблему, а её пока нет`,`два варианта читаются лучше как switch или один if`,`цена: новые классы, переходы, труднее отлаживать`,`договориться о сигнале, когда переделать: третий вариант или второе место с тем же выбором`],sample:`Скажу спасибо за старание и спрошу, какую боль это лечит. Два варианта в одном месте я прочитаю за пять секунд, а здесь мне надо открыть пять файлов. Договоримся о сигнале: появится третий способ или такой же выбор во втором месте, тогда выделим стратегию. Это полчаса работы, и мы уже будем знать, какой интерфейс нужен.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`23a5oo`,text:`Что даёт стратегия?`,options:[{ok:!0,text:`Всё про один вариант лежит в одном месте, а выбор делается один раз`},{ok:!1,text:`Код работает быстрее: вместо цепочки <code>if</code> один вызов через интерфейс`},{ok:!1,text:`Меньше классов`}],why:`Лестница размазывает один вариант по всем местам, где он важен.`},{key:`zxjw9n`,text:`Чем декоратор отличается от стратегии?`,options:[{ok:!0,text:`Он добавляет дело вокруг такого же объекта, а не заменяет его`},{ok:!1,text:`Ничем`},{ok:!1,text:`Он работает только с классами без интерфейса, через наследование`}],why:`Стратегий выбирают одну. Обёртки надевают друг на друга.`},{key:`1qjhl97`,text:`Вариантов три и новых не будет, а действия с ними появляются постоянно. Что взять?`,options:[{ok:!0,text:`<code>switch</code> без ветки по умолчанию`},{ok:!1,text:`Класс на каждый вариант с общим интерфейсом`}],why:`Компилятор сам покажет пропущенный случай.`},{key:`106vdu8`,text:`<code>Timed(Cached(client))</code>: что покажет замер при попадании в кэш?`,options:[{ok:!0,text:`Почти ноль: столько и ждал пользователь`},{ok:!1,text:`Время похода в сеть`},{ok:!1,text:`Ничего не покажет`}],why:`Внешняя обёртка меряет весь путь, каким бы он ни был.`},{key:`e2itfk`,text:`Почему не <code>new HttpClient()</code> на каждый запрос?`,options:[{ok:!0,text:`Кончаются порты: закрытые соединения ещё долго висят`},{ok:!1,text:`Он не потокобезопасный`},{ok:!1,text:`Он медленно создаётся: каждый раз читает сертификаты с диска`}],why:`Берут <code>IHttpClientFactory</code> или один общий клиент.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`статья`,lang:`рус`,title:`Refactoring.Guru: Декоратор`,url:`https://refactoring.guru/ru/design-patterns/decorator`,why:`С картинками и примером на C#. Там же все остальные паттерны.`},{type:`видео`,lang:`рус`,title:`Mihail Bury, «Паттерн Стратегия за 11 минут»`,url:`https://www.youtube.com/watch?v=6NLZMVyAhl4`,why:"От лестницы `if` до стратегии на живом коде."},{type:`документация`,lang:`рус`,title:`.NET: IHttpClientFactory`,url:`https://learn.microsoft.com/ru-ru/dotnet/core/extensions/httpclient-factory`,why:`Фабрика и обработчики-обёртки, которыми ты будешь пользоваться каждый день.`},{type:`статья`,lang:`рус`,title:`Refactoring.Guru: Стратегия`,url:`https://refactoring.guru/ru/design-patterns/strategy`,why:`Когда применять и, что важнее, когда не стоит.`}]}]}],a={id:e,title:t,about:n,min:50,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};