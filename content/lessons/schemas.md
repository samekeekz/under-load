title: Схемы, compaction, lag
about: Событие живёт неделю, а код меняется каждый день. Как менять событие, не ломая соседей, и что Kafka удалит сама.
min: 45
# case | Поле переименовали, склад встал
В событии `order-paid` поле `total` назвали точнее: `amount`. Тесты зелёные, выкатили. Через минуту бонусы начали начисляться по нулям, а отчёт упал. Откатили продавца. Отчёт падает всё равно.

::: predict
? Продавца откатили. Почему отчёт продолжает падать?
- Откат не сработал: Kafka отдаёт события новой версии из кэша
+ Новые события уже лежат в журнале, и их ещё читать
- Отчёт запомнил ошибку
> В журнале неделя истории. Удалить оттуда одно событие нельзя. Ошибка в событии это ошибка навсегда, поэтому к его форме относятся строже, чем к API.
:::

# silent | Тихая поломка хуже громкой
::: run cs
using System.Text.Json;

var json = """{ "orderId": 41, "amount": 5000 }""";      // пришло новое событие

var loose = JsonSerializer.Deserialize<Loose>(json, JsonSerializerOptions.Web)!;
Console.WriteLine($"мягкая: заказ {loose.OrderId}, сумма {loose.Total}");

try { JsonSerializer.Deserialize<Strict>(json, JsonSerializerOptions.Web); }
catch (JsonException) { Console.WriteLine("строгая: нет обязательного поля"); }

record Loose(long OrderId, decimal Total);
class Strict
{
    public required long OrderId { get; init; }
    public required decimal Total { get; init; }
}
--- output
мягкая: заказ 41, сумма 0
строгая: нет обязательного поля
:::

Первый вариант и начислял бонусы по нулям. Молча, четыре часа. Второй упал бы сразу, и событие ушло бы в DLQ. Для событий используй `required`.

::: q
? Как заставить и обычную запись `record Loose(long OrderId, decimal Total)` падать, если поля нет?
+ `RespectRequiredConstructorParameters = true` в настройках
- Никак: у обычной записи недостающее поле всегда станет нулём
- Сделать поля `decimal?`
  > Тогда вместо нуля придёт `null`: заметнее, но проверять придётся самому.
> По умолчанию пропущенный параметр получает значение по умолчанию.
:::

# compat | Кто кого должен понимать
Сервисы обновляются не одновременно, а журнал хранит старое. Поэтому вопросов два:

- **Новый код читает старые события?** Это обратная совместимость. Нужна всегда: история никуда не делась.
- **Старый код читает новые события?** Это прямая совместимость. Нужна, если продавец обновится раньше потребителя.

::: q
? Что можно сделать с событием, не сломав ни старый код, ни новый?
+ Добавить необязательное поле
- Переименовать поле
- Поменять число на строку
- Сделать обязательное поле необязательным
  > Старый код его ждёт и упадёт, когда поле не придёт.
> Правило простое: **добавлять можно, менять и убирать нельзя**. Даже убрать можно, только когда его никто не читает.
:::

::: q
? В поле `status` добавили новое значение `partially-refunded`. Что может сломаться?
+ Старый код, у которого `switch` не знает этого значения
- Ничего: тип поля не изменился, это по-прежнему строка
> Форма прежняя, смысл новый. Договорись заранее, что делать с незнакомым значением: например, в DLQ, а не «считать оплаченным».
:::

::: order
? Как всё-таки переименовать `total` в `amount`?
1. Продавец пишет оба поля: и `total`, и `amount`
2. Потребители читают `amount`, а если его нет, то `total`
3. Подождали, пока старые события без `amount` выйдут из журнала
4. Потребители забывают про `total`
5. Продавец перестаёт писать `total`
> Тот же приём, что с колонкой в базе: расширить, перевести, убрать. Только ждать надо ещё и срок хранения: пока в журнале лежит хоть одно старое событие, его могут перечитать.
:::

Проверять это глазами ненадёжно. **Schema Registry** хранит схемы Avro, Protobuf или JSON и не принимает несовместимую. Проверку ставят в сборку, до выкладки.

# upcast | Читать две версии
Когда меняется не имя, а смысл, заводят новую версию. А потребитель сразу превращает старую в новую, и дальше весь код знает только одну.

::: task cs
Допиши `Read`. Версия лежит в поле `v`, у самых первых событий его нет: это версия 1.

- Версия 1: `{ "orderId": 41, "total": "5000.50" }`, сумма строкой, валюта всегда `KZT`.
- Версия 2: `{ "v": 2, "orderId": 41, "amount": { "value": 5000.5, "currency": "USD" } }`.
- Незнакомая версия или нет поля: `FormatException`. Незнакомые **лишние** поля не мешают.
--- start
using System.Text.Json;

public record OrderPaid(long OrderId, decimal Value, string Currency);

public static class OrderPaidReader
{
    public static OrderPaid Read(string json)
    {
        var e = JsonDocument.Parse(json).RootElement;
        return new(e.GetProperty("orderId").GetInt64(), 0, "KZT");
    }
}
--- solution
using System.Globalization;
using System.Text.Json;

public record OrderPaid(long OrderId, decimal Value, string Currency);

public static class OrderPaidReader
{
    public static OrderPaid Read(string json)
    {
        using var document = JsonDocument.Parse(json);
        var e = document.RootElement;
        var version = e.TryGetProperty("v", out var v) ? v.GetInt32() : 1;
        var id = Get(e, "orderId").GetInt64();
        if (version == 1) return new(id, decimal.Parse(Get(e, "total").GetString()!, CultureInfo.InvariantCulture), "KZT");
        if (version == 2)
        {
            var amount = Get(e, "amount");
            return new(id, Get(amount, "value").GetDecimal(), Get(amount, "currency").GetString()!);
        }
        throw new FormatException($"Версия {version} неизвестна");
    }

    static JsonElement Get(JsonElement e, string name) => e.TryGetProperty(name, out var x) ? x : throw new FormatException($"Нет поля {name}");
}
--- tests
string Read(string json) { try { return OrderPaidReader.Read(json).ToString(); } catch (Exception e) { return e.GetType().Name; } }
var was = System.Globalization.CultureInfo.CurrentCulture; var ru = (System.Globalization.CultureInfo)was.Clone(); ru.NumberFormat.NumberDecimalSeparator = ","; ru.NumberFormat.NumberGroupSeparator = " "; System.Globalization.CultureInfo.CurrentCulture = ru;
var one = OrderPaidOr("""{ "orderId": 41, "total": "5000.50" }"""); var two = OrderPaidOr("""{ "v": 2, "orderId": 42, "amount": { "value": 12.5, "currency": "USD" } }""");
System.Globalization.CultureInfo.CurrentCulture = was;
OrderPaid? OrderPaidOr(string json) { try { return OrderPaidReader.Read(json); } catch { return null; } }
T.Equal("первая версия без поля v", new OrderPaid(41, 5000.50m, "KZT"), one);
T.Equal("вторая версия", new OrderPaid(42, 12.5m, "USD"), two);
T.Equal("первая версия с полем v", new OrderPaid(43, 7m, "KZT"), OrderPaidOr("""{ "v": 1, "orderId": 43, "total": "7" }"""));
T.Equal("лишнее поле не мешает", new OrderPaid(44, 1m, "EUR"), OrderPaidOr("""{ "v": 2, "orderId": 44, "amount": { "value": 1, "currency": "EUR", "note": "x" }, "promo": true }"""));
T.Equal("версия из будущего", "FormatException", Read("""{ "v": 3, "orderId": 41 }"""));
T.Equal("нет суммы", "FormatException", Read("""{ "v": 2, "orderId": 41 }"""));
T.Equal("нет суммы в первой версии", "FormatException", Read("""{ "orderId": 41 }"""));
T.Equal("нет валюты", "FormatException", Read("""{ "v": 2, "orderId": 41, "amount": { "value": 5 } }"""));
T.Equal("нет заказа", "FormatException", Read("""{ "total": "5" }"""));
--- bad
using System.Text.Json;
public record OrderPaid(long OrderId, decimal Value, string Currency);
public static class OrderPaidReader
{
    public static OrderPaid Read(string json)
    {
        var e = JsonDocument.Parse(json).RootElement; var version = e.TryGetProperty("v", out var v) ? v.GetInt32() : 1; long id = e.TryGetProperty("orderId", out var o) ? o.GetInt64() : throw new FormatException();
        if (version == 1) return new(id, decimal.Parse(e.GetProperty("total").GetString()!), "KZT");
        if (version == 2 && e.TryGetProperty("amount", out var a)) return new(id, a.GetProperty("value").GetDecimal(), a.GetProperty("currency").GetString()!);
        throw new FormatException();
    }
}
--- bad
using System.Text.Json;
public record OrderPaid(long OrderId, decimal Value, string Currency);
public static class OrderPaidReader
{
    public static OrderPaid Read(string json)
    {
        var e = JsonDocument.Parse(json).RootElement; long id = e.TryGetProperty("orderId", out var o) ? o.GetInt64() : throw new FormatException();
        if (e.TryGetProperty("total", out var t)) return new(id, decimal.Parse(t.GetString()!, System.Globalization.CultureInfo.InvariantCulture), "KZT");
        if (e.TryGetProperty("amount", out var a)) return new(id, a.GetProperty("value").GetDecimal(), a.GetProperty("currency").GetString()!);
        return new(id, 0, "KZT");
    }
}
--- hint
Сначала прочитай версию: `e.TryGetProperty("v", out var v) ? v.GetInt32() : 1`.
--- hint
Число из строки разбирай с `CultureInfo.InvariantCulture`: на сервере с русской локалью точка не разделитель.
:::

# compaction | Что Kafka удалит сама
Обычная тема удаляет старое по сроку. Но есть темы, где важно не «что случилось», а «как сейчас»: остаток мест по залам, настройки, профили. Для них есть [[compaction|сжатие]]: от каждого ключа остаётся последняя запись.

Опыт на живой Kafka: 5 000 обновлений по десяти залам и одно удаление. После сжатия в теме осталось **10 записей**: по одной на каждый зал, а у удалённого это пустая запись.

::: q
? Новый сервис хочет собрать у себя таблицу остатков по всем залам. Что ему прочитать?
+ Сжатую тему с начала до конца
- Обычную тему за последнюю неделю
  > Зал, который месяц не менялся, там уже не найдёшь.
- Последнюю запись темы
> Тема превратилась в таблицу, которую можно скачать целиком, а потом получать изменения.
:::

::: q
? Как удалить ключ из сжатой темы?
+ Записать этот ключ с пустым значением
- Удалить запись командой `kafka-delete-records`
- Никак
> Пустое значение называется надгробием. Оно тоже полежит какое-то время, чтобы его успели прочитать все, и исчезнет.
:::

# lag | За чем следить
::: predict
? Служба отчётов стояла восемь дней, а срок хранения семь. Что будет после запуска?
- Продолжит с того же места: её смещение никто не трогал
+ События за первый день уже удалены, и служба их не увидит
- Kafka хранит всё, что не прочитано
> Kafka не ждёт отставших. Смещения, на котором остановились, больше нет, и сработает `auto.offset.reset`: `Earliest` начнёт с самого старого из оставшегося, `Latest` перескочит в конец и потеряет ещё неделю. Для важных данных ставь `Error`: пусть решает человек. И ещё: если в группе никого не было семь дней, Kafka забудет сами её смещения (`offsets.retention.minutes`), даже когда записи целы. Итог тот же.
:::

Отставание меряй не только в записях, но и во времени. «50 000 записей» ничего не говорит. «Обрабатываем события двухчасовой давности» говорит всё.

::: q
? Отставание одной партиции 40 000, остальных почти ноль. О чём это?
+ Ядовитое сообщение или горячий ключ
- Не хватает обработчиков
  > Тогда росло бы везде.
- Kafka перегружена
> Смотри на отставание по партициям, а не на сумму: сумма прячет самое интересное.
:::

::: explain
? Соседняя команда хочет подписаться на твои события. О чём договоритесь до первой строки кода?
* что значит событие и когда оно появляется
* ключ, а значит, и порядок
* форма: обязательные поля, версия, где лежит схема
* как меняем: только добавляем, старое живёт не меньше срока хранения
* повторы возможны, номер события есть
* срок хранения и что делать, если отстали
> Событие это договор, который живёт дольше кода. Договариваемся о смысле: «оплачен» значит деньги получены, а не обещаны. О ключе: порядок только внутри заказа. О форме: схема в общем хранилище, у события есть номер и версия. О переменах: поля добавляем, старые не трогаем, пока не выйдет срок хранения и все не перешли. И честно говорим: повторы бывают, храним неделю, отстанете сильнее, придётся просить выгрузку.
:::

# quiz | Квиз
::: quiz
? Почему событие менять опаснее, чем ответ API?
+ Старые события остаются в журнале, и их ещё прочитают
- Kafka запрещает менять форму
- Событие весит больше, и старые обработчики его не примут
> Ответ API живёт миг, событие неделю или вечно.

? Какое изменение безопасно?
+ Новое необязательное поле
- Новое имя старого поля
- Другой тип поля
> Старый код его не заметит, новый готов к тому, что его нет.

? В сжатую тему записали 1 000 обновлений по 25 ключам. Сколько записей останется после полного сжатия?
= 25
> По последней на ключ. Самый свежий кусок журнала Kafka сжимает позже, поэтому на деле бывает чуть больше.

? Потребитель отстал сильнее, чем срок хранения. Что произойдёт?
+ Непрочитанное удалится
- Kafka продлит хранение
- Продюсер остановится
> Поэтому за возрастом отставания следят.

? Что должен делать код, встретив незнакомую версию события?
+ Остановиться с понятной ошибкой, событие в DLQ
- Прочитать, что сможет, а недостающее заполнить нулями
- Пропустить молча
> Догадка о чужом смысле стоит дороже, чем задержка.
:::

# more | Куда копать дальше
::: sources
видео | рус | Тимофей Брунько, «Schema Registry: Ultimate Guide» | https://www.youtube.com/watch?v=LXDlfmvEjTM | Доклад SmartData: зачем нужен реестр и как выбирать режим совместимости.
видео | англ | Laila Bougria, «Change is inevitable: versioning event-driven systems» | https://www.youtube.com/watch?v=kCtal3G1vkE | Час про перемены в событиях, на примерах .NET.
документация | англ | Confluent: Schema Evolution and Compatibility | https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html | Таблица: что можно менять при каждом режиме.
статья | англ | Oskar Dudycz, «How to (not) do the events versioning?» | https://event-driven.io/en/how_to_do_event_versioning/ | Приёмы и почему лучшая версия та, которой нет.
статья | англ | Martin Fowler, «What do you mean by Event-Driven?» | https://martinfowler.com/articles/201701-event-driven.html | Четыре разных смысла одного слова.
документация | англ | Kafka Log Compaction | https://docs.confluent.io/kafka/design/log_compaction.html | Как и когда на самом деле удаляются записи.
:::
