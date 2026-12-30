var e=`tracing`,t=`Трассировка и контрактные тесты`,n=`Кто из семи сервисов тормозит, где оборвалась нить и как не сломать соседа, не запуская весь зоопарк.`,r=45,i=[{id:`case`,title:`Все быстрые, а страница три секунды`,blocks:[{kind:`text`,html:`<p>Семь команд, у каждой свой график, и на каждом всё зелёное. Страница при этом открывается три секунды. Каждый показывает своё время и говорит: «не мы».</p>`},{id:`sim1`,kind:`sim`,name:`waterfall`,params:{cases:[`timeout`,`inner`,`gap`]},goal:`<p>Найди виновного в каждой трассе.</p>`},{kind:`text`,html:`<p><button type="button" class="term" data-term="trace">Трасса</button> складывает рассказ из кусков, которые прислали разные сервисы. Соединяет их один номер. Потеряли номер по дороге, и рассказ распался.</p>`}]},{id:`thread`,title:`Нить через сеть`,blocks:[{kind:`text`,html:`<p>Сервис передаёт соседу строку, заголовок <strong><code>traceparent</code></strong>:</p><pre class="code"><code>traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             версия  номер всей трассы              мой номер        записывать</code></pre><p>Сосед начинает свой кусок с тем же номером трассы и пишет, что его родитель <code>00f067aa…</code>. <code>HttpClient</code> и ASP.NET Core делают это сами.</p>`},{id:`run1`,kind:`run`,lang:`cs`,code:`using System.Diagnostics;

using var source = new ActivitySource("shop");
using var listener = new ActivityListener { ShouldListenTo = _ => true, Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllDataAndRecorded };
ActivitySource.AddActivityListener(listener);

string header;
using (var order = source.StartActivity("заказы: POST /orders")!)
{
    header = order.Id!;                                   // это и есть traceparent
    Console.WriteLine($"заказы   трасса {order.TraceId.ToString()[..6]}…  родитель нет");
}

// другой процесс: из сети пришла только строка
var parent = ActivityContext.Parse(header, null);
using (var pay = source.StartActivity("оплата: списать", ActivityKind.Server, parent)!)
    Console.WriteLine($"оплата   та же трасса: {header.Contains(pay.TraceId.ToString())}, родитель заказы: {header.Contains(pay.ParentSpanId.ToString())}");

using (var lost = source.StartActivity("письма: отправить", ActivityKind.Consumer)!)
    Console.WriteLine($"письма   та же трасса: {header.Contains(lost.TraceId.ToString())}");`},{kind:`text`,html:`<p>Письма потерялись: им не передали заголовок. Так бывает там, где между сервисами не HTTP.</p>`},{id:`q1`,kind:`q`,q:{key:`wl6dw8`,text:`В каких местах нить рвётся чаще всего?`,options:[{ok:!0,text:`Сообщение в Kafka: заголовок надо положить и достать самому или поставить библиотеку`},{ok:!0,text:`Таблица outbox: отправитель читает её позже, в другой трассе`},{ok:!1,text:`Обычный вызов через <code>HttpClient</code>`}],why:`Для outbox заведи колонку <code>traceparent</code> и положи туда <code>Activity.Current?.Id</code>. Отправитель восстановит нить, даже если пройдёт час.`}},{id:`bug1`,kind:`bug`,text:`Обработчик Kafka. Трассы писем всегда состоят из одного куска. Где исправить?`,lang:`cs`,code:[`<span class="tok-keyword">var</span> <span class="tok-keyword">record</span> <span class="tok-operator">=</span> <span class="tok-variableName">consumer</span>.<span class="tok-variableName">Consume</span>(<span class="tok-variableName">ct</span>);`,`<span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">parent</span> <span class="tok-operator">=</span> <span class="tok-keyword">record</span>.<span class="tok-variableName">Message</span>.<span class="tok-variableName">Headers</span>.<span class="tok-variableName">TryGetLastBytes</span>(<span class="tok-string">&quot;traceparent&quot;</span>, <span class="tok-keyword">out</span> <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">raw</span>)`,`    <span class="tok-operator">?</span> <span class="tok-variableName">ActivityContext</span>.<span class="tok-variableName">Parse</span>(<span class="tok-variableName">Encoding</span>.<span class="tok-variableName">UTF8</span>.<span class="tok-variableName">GetString</span>(<span class="tok-variableName">raw</span>), <span class="tok-atom">null</span>) : <span class="tok-keyword">default</span>;`,`<span class="tok-keyword">using</span> <span class="tok-keyword">var</span> <span class="tok-variableName tok-definition">span</span> <span class="tok-operator">=</span> <span class="tok-variableName">source</span>.<span class="tok-variableName">StartActivity</span>(<span class="tok-string">&quot;письма: отправить&quot;</span>, <span class="tok-variableName">ActivityKind</span>.<span class="tok-variableName">Consumer</span>);`,`<span class="tok-variableName">span</span><span class="tok-operator">?</span>.<span class="tok-variableName">SetTag</span>(<span class="tok-string">&quot;order.id&quot;</span>, <span class="tok-keyword">record</span>.<span class="tok-variableName">Message</span>.<span class="tok-variableName">Key</span>);`,`<span class="tok-keyword">await</span> <span class="tok-variableName">mail</span>.<span class="tok-variableName">SendAsync</span>(<span class="tok-keyword">record</span>.<span class="tok-variableName">Message</span>.<span class="tok-variableName">Value</span>, <span class="tok-variableName">ct</span>);`],rows:[4],why:`Родителя прочли, а в <code>StartActivity</code> не передали. Нужен третий аргумент: <code>StartActivity(&quot;письма: отправить&quot;, ActivityKind.Consumer, parent)</code>.`,hint:`Достали и не использовали.`}]},{id:`own`,title:`Чьё это время`,blocks:[{kind:`text`,html:`<p>Длинный кусок не обязательно виноват: он мог ждать других. Смотрят на <strong>собственное время</strong>: длина минус то, что закрыто детьми.</p>`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Напиши <code>Own</code>: собственное время каждого куска. Дети могут идти одновременно и перекрываться: общий отрезок вычитай один раз. Ребёнок может закончиться позже родителя (письмо ушло в фон): лишнее не считай.</p>`,start:`public record Span(string Id, string? Parent, int From, int To);

public static class Trace
{
    public static Dictionary<string, int> Own(List<Span> spans) =>
        spans.ToDictionary(s => s.Id, s => s.To - s.From - spans.Where(c => c.Parent == s.Id).Sum(c => c.To - c.From));
}`,solution:`public record Span(string Id, string? Parent, int From, int To);

public static class Trace
{
    public static Dictionary<string, int> Own(List<Span> spans)
    {
        var children = spans.ToLookup(s => s.Parent);
        return spans.ToDictionary(s => s.Id, s =>
        {
            int covered = 0, end = s.From;
            foreach (var c in children[s.Id].OrderBy(c => c.From))
            {
                int from = Math.Max(c.From, end), to = Math.Min(c.To, s.To);
                if (to > from) { covered += to - from; end = to; }
            }
            return s.To - s.From - covered;
        });
    }
}`,tests:`string Own(params Span[] s) { try { return string.Join(" ", Trace.Own([.. s]).OrderBy(x => x.Key).Select(x => $"{x.Key}={x.Value}")); } catch (Exception e) { return e.GetType().Name; } }
T.Equal("один кусок", "a=100", Own(new Span("a", null, 0, 100)));
T.Equal("ребёнок внутри", "a=30 b=70", Own(new("a", null, 0, 100), new("b", "a", 20, 90)));
T.Equal("двое по очереди", "a=20 b=30 c=50", Own(new("a", null, 0, 100), new("b", "a", 10, 40), new("c", "a", 40, 90)));
T.Equal("двое одновременно", "a=20 b=60 c=70", Own(new("a", null, 0, 100), new("b", "a", 10, 70), new("c", "a", 20, 90)));
T.Equal("один внутри другого, порядок записи любой", "a=20 b=80 c=10", Own(new("c", "a", 30, 40), new("b", "a", 10, 90), new("a", null, 0, 100)));
T.Equal("фоновое письмо кончилось позже", "a=80 b=300", Own(new("a", null, 0, 100), new("b", "a", 80, 380)));
T.Equal("ребёнок начался после конца родителя", "a=100 b=50", Own(new("a", null, 0, 100), new("b", "a", 150, 200)));
T.Equal("внуки вычитаются у детей, не у дедов", "a=10 b=10 c=80", Own(new("a", null, 0, 100), new("b", "a", 5, 95), new("c", "b", 10, 90)));`,hints:[`<p>Отсортируй детей по началу и веди правый край уже закрытого. Новый ребёнок добавляет только то, что правее этого края.</p>`]}]},{id:`sample`,title:`Все трассы не сохранить`,blocks:[{kind:`text`,html:`<p>Тысяча запросов в секунду по тридцать кусков это два с половиной миллиарда записей в день. Хранят часть.</p><div class="table many"><table><thead><tr><th scope="col"></th><th scope="col">Решаем в начале</th><th scope="col">Решаем в конце</th></tr></thead><tbody><tr><td>Как</td><td data-label="Решаем в начале">сервис кидает монету и пишет решение в <code>traceparent</code></td><td data-label="Решаем в конце">сборщик держит трассу минуту и смотрит, стоит ли она того</td></tr><tr><td>Плюс</td><td data-label="Решаем в начале">дёшево</td><td data-label="Решаем в конце">медленные и упавшие сохраним все</td></tr><tr><td>Минус</td><td data-label="Решаем в начале">редкая ошибка почти наверняка потеряна</td><td data-label="Решаем в конце">сборщику нужна память и вся трасса на одном узле</td></tr></tbody></table></div>`},{id:`q1`,kind:`q`,q:{key:`necuyr`,text:`Храним 1 % трасс, решая в начале. Ошибка случается 20 раз в день. Сколько примеров останется за день?`,answer:`0,2`,why:`Один пример в пять дней. Для частых и медленных запросов процента хватит, для редких ошибок нужен выбор в конце.`}},{id:`q2`,kind:`q`,q:{key:`3kx71n`,text:`Почему решение принимает первый сервис, а не каждый сам?`,options:[{ok:!0,text:`Иначе от трассы останутся случайные клочки`},{ok:!1,text:`Так быстрее: остальным не нужно считать вероятность`},{ok:!1,text:`Остальные не умеют`}],why:`Последние две цифры <code>traceparent</code> это и есть решение: <code>01</code> записываем, <code>00</code> нет.`}},{id:`note1`,kind:`note`,title:`Номер трассы в ответе`,text:`<p>Верни его клиенту в заголовке и покажи на экране ошибки. Человек пришлёт снимок, и ты откроешь ровно его запрос, а не «что-то около шести вечера».</p>`}]},{id:`contract`,title:`Не сломать соседа`,blocks:[{kind:`text`,html:`<p>Каталог переименовал <code>price</code> в <code>basePrice</code>. Его тесты зелёные, а заказы упали. Поднимать все семь сервисов ради каждой проверки долго и ненадёжно: в таком стенде всегда что-нибудь лежит.</p><p><button type="button" class="term" data-term="contract-test">Контрактный тест</button> делает иначе. Потребитель записывает, что именно он спрашивает и какие поля читает. Поставщик в своей сборке проигрывает эту запись на себе.</p>`},{id:`order1`,kind:`order`,text:`Как это идёт по шагам?`,items:[`Заказы пишут тест: «спрошу <code>/concerts/7</code>, мне нужны <code>id</code> и число <code>price</code>»`,`Из теста получается файл контракта`,`Файл попадает в общее место, где его видит каталог`,`Каталог в своей сборке отвечает на запрос из файла и сверяет ответ`,`Сборка каталога краснеет до выкатки, если поле пропало`],why:`Поэтому и называется «ведомый потребителем»: поставщик узнаёт, что именно от него нужно, а остальное меняет свободно.`},{id:`task1`,kind:`task`,lang:`cs`,text:`<p>Напиши сверку. Контракт это пример ответа: важны имена и <strong>виды</strong> значений, а не сами значения. Верни список расхождений вида <code>price: нет поля</code> или <code>hall.id: ждали число, пришла строка</code>.</p><ul><li>Лишние поля в ответе допустимы.</li><li>Вложенные объекты сверяй так же, путь пиши через точку.</li><li>Для списка сверь каждый элемент ответа с первым элементом примера, путь <code>seats[2].row</code>. Пустой список в ответе допустим.</li><li>Виды: строка, число, логическое, объект, список, пусто. Слово «пришла» или «пришёл» ставь по роду: пришла строка, пришёл объект, пришло число.</li><li>Если не сошёлся сам ответ целиком, путь для него <code>ответ</code>.</li></ul>`,start:`using System.Text.Json.Nodes;
using System.Text.Json;

public static class Contract
{
    public static List<string> Compare(string sample, string answer)
    {
        return sample == answer ? [] : ["ответ отличается"];
    }
}`,solution:`using System.Text.Json.Nodes;
using System.Text.Json;

public static class Contract
{
    public static List<string> Compare(string sample, string answer)
    {
        List<string> found = [];
        Walk("", JsonNode.Parse(sample), JsonNode.Parse(answer), found);
        return found;
    }

    static void Walk(string path, JsonNode? want, JsonNode? got, List<string> found)
    {
        if (Kind(want) != Kind(got))
        {
            found.Add($"{(path == "" ? "ответ" : path)}: ждали {Kind(want)}, {(Kind(got) is "строка" ? "пришла" : Kind(got) is "объект" or "список" ? "пришёл" : "пришло")} {Kind(got)}");
            return;
        }
        if (want is JsonObject fields)
            foreach (var (name, value) in fields)
            {
                var full = path == "" ? name : $"{path}.{name}";
                if (((JsonObject)got!).TryGetPropertyValue(name, out var inner)) Walk(full, value, inner, found);
                else found.Add($"{full}: нет поля");
            }
        else if (want is JsonArray { Count: > 0 } list)
            for (int i = 0; i < ((JsonArray)got!).Count; i++) Walk($"{path}[{i}]", list[0], got[i], found);
    }

    static string Kind(JsonNode? node) => node?.GetValueKind() switch
    {
        null or JsonValueKind.Null => "пусто",
        JsonValueKind.String => "строка",
        JsonValueKind.Number => "число",
        JsonValueKind.True or JsonValueKind.False => "логическое",
        JsonValueKind.Array => "список",
        _ => "объект",
    };
}`,tests:`const string Sample = """{ "id": 7, "title": "Джаз", "price": 5000, "open": true, "hall": { "id": 1, "name": "Арена" }, "seats": [{ "row": 1, "free": true }] }""";
string Go(string answer) { try { var f = Contract.Compare(Sample, answer); return f.Count == 0 ? "совпало" : string.Join("; ", f.Order()); } catch (Exception e) { return "упал: " + e.GetType().Name; } }
T.Equal("другие значения, те же виды", "совпало", Go("""{ "id": 9, "title": "Рок", "price": 12.5, "open": false, "hall": { "id": 3, "name": "Клуб" }, "seats": [{ "row": 4, "free": false }, { "row": 5, "free": true }] }"""));
T.Equal("лишние поля", "совпало", Go("""{ "id": 9, "title": "Рок", "price": 1, "open": true, "city": "Алматы", "hall": { "id": 3, "name": "Клуб", "size": 90 }, "seats": [] }"""));
T.Equal("цену переименовали", "price: нет поля", Go("""{ "id": 9, "title": "Рок", "basePrice": 1, "open": true, "hall": { "id": 3, "name": "Клуб" }, "seats": [] }"""));
T.Equal("номер зала стал строкой", "hall.id: ждали число, пришла строка", Go("""{ "id": 9, "title": "Рок", "price": 1, "open": true, "hall": { "id": "3", "name": "Клуб" }, "seats": [] }"""));
T.Equal("сломан третий элемент списка", "seats[2].row: нет поля", Go("""{ "id": 9, "title": "Рок", "price": 1, "open": true, "hall": { "id": 3, "name": "Клуб" }, "seats": [{ "row": 1, "free": true }, { "row": 2, "free": true }, { "free": true }] }"""));
T.Equal("две беды сразу", "open: нет поля; title: ждали строка, пришло пусто", Go("""{ "id": 9, "title": null, "price": 1, "hall": { "id": 3, "name": "Клуб" }, "seats": [] }"""));
T.Equal("вместо объекта список", "ответ: ждали объект, пришёл список", Go("[]"));`,hints:[`<p>Один рекурсивный метод: путь, ожидаемый узел, пришедший узел. Сначала сравни виды, потом иди внутрь.</p>`,`<p><code>TryGetPropertyValue</code> отличает «поля нет» от «поле есть, и в нём null».</p>`]},{kind:`text`,html:`<p>Готовый инструмент это <strong>Pact</strong>: он делает файл из теста потребителя и умеет отвечать на вопрос «можно ли мне выкатиться прямо сейчас».</p>`},{id:`explain1`,kind:`explain`,text:`Зачем контрактные тесты, если есть сквозные на общем стенде?`,points:[`сквозной стенд медленный, хрупкий, и виноватого искать долго`,`контракт проверяется в сборке каждого сервиса отдельно`,`поставщик видит, какие поля кому нужны, и смело меняет остальные`,`пара сквозных на главный путь всё равно остаётся`],sample:`На общем стенде должны одновременно жить семь сервисов, и красный тест чаще значит «кто-то лежит», чем «я сломал». Контракт проверяется без соседей: потребитель записал, что ему нужно, поставщик сверяет это в своей сборке за секунды и узнаёт о поломке до выкатки. Заодно видно, какие поля никто не читает. Один-два сквозных теста на покупку я бы оставил: контракт не проверит, что всё вместе имеет смысл.`}]},{id:`quiz`,title:`Квиз`,blocks:[{id:`quiz1`,kind:`quiz`,list:[{key:`16bvwoj`,text:`Что переносит <code>traceparent</code>?`,options:[{ok:!0,text:`Номер трассы, номер родителя и решение, записывать ли`},{ok:!1,text:`Имена всех сервисов, через которые прошёл запрос`},{ok:!1,text:`Имя пользователя`}],why:`Одна короткая строка. Куски каждый сервис отправляет в хранилище сам.`},{key:`1beiz9r`,text:`Кусок длится 900 мс, внутри него два дочерних: с 100 по 500 мс и с 300 по 800 мс. Сколько у него своих миллисекунд?`,answer:`200`,why:`Дети закрыли отрезок со 100 по 800, это 700 мс.`},{key:`1kkn9u4`,text:`Как сохранить все трассы с ошибками, не храня остальные?`,options:[{ok:!0,text:`Решать в конце, когда трасса собрана`},{ok:!1,text:`Увеличить долю до 10 %`},{ok:!1,text:`Писать ошибки в журнал и искать трассу по времени`}],why:`В начале ещё неизвестно, чем кончится.`},{key:`1cjg6sp`,text:`Кто пишет контракт?`,options:[{ok:!0,text:`Потребитель`},{ok:!1,text:`Поставщик`},{ok:!1,text:`Архитектор`}],why:`Только он знает, что ему на самом деле нужно.`},{key:`931q1d`,text:`Поставщик добавил новое поле. Что покажет контрактный тест?`,options:[{ok:!0,text:`Ничего, это допустимо`},{ok:!1,text:`Ошибку: ответ больше не совпадает с примером`}],why:`Ошибкой было бы пропавшее поле или другой вид значения.`}]}]},{id:`more`,title:`Куда копать дальше`,blocks:[{id:`sources1`,kind:`sources`,list:[{type:`документация`,lang:`англ`,title:`OpenTelemetry для .NET`,url:`https://opentelemetry.io/docs/languages/dotnet/`,why:`Подключение, свои куски, отправка.`},{type:`документация`,lang:`англ`,title:`W3C, «Trace Context»`,url:`https://www.w3.org/TR/trace-context/`,why:"Что значит каждый знак в `traceparent`."},{type:`видео`,lang:`англ`,title:`Milan Jovanović, «A practical introduction to OpenTelemetry for .NET developers»`,url:`https://www.youtube.com/watch?v=HrRrJ5wTtdk`,why:`Четырнадцать минут, всё на .NET и с готовой панелью.`},{type:`инструмент`,lang:`англ`,title:`Pact`,url:`https://docs.pact.io/`,why:`Контрактные тесты, есть библиотека для .NET.`},{type:`статья`,lang:`англ`,title:`Martin Fowler, «Consumer-Driven Contracts»`,url:`https://martinfowler.com/articles/consumerDrivenContracts.html`,why:`Идея целиком, без инструмента.`}]}]}],a={id:e,title:t,about:n,min:45,steps:i};export{n as about,a as default,e as id,r as min,i as steps,t as title};