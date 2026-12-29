title: Повторы и DLQ
about: Одно плохое сообщение держит всю партицию. А правило «три попытки и в сторону» выбросит здоровые, когда приляжет сосед.
min: 40
# case | Одно плохое сообщение держит очередь
Воскресенье. Отставание растёт только в партиции 4, остальные чистые. В журнале одна и та же ошибка, сорок раз в минуту: «не удалось разобрать JSON». Восемь тысяч билетов ждут за ней.

::: predict
? Почему ждут все, если сломано одно сообщение?
- Kafka остановила партицию из-за ошибок
+ Обработчик не может пройти дальше, не потеряв порядок и само сообщение
- Обработчиков меньше, чем партиций, и очередь некому разобрать до конца
> Смещение это одно число. Пока сообщение не сделано, зафиксировать следующее значит признать это готовым. Код повторяет, и так без конца.
:::

Такое сообщение называют **ядовитым**. Лечить его повторами бесполезно: завтра оно будет таким же.

# rules | Что делать с ошибкой
Четыре простых правила и одно умнее. И две разные беды: сломанное сообщение и упавший сосед.

::: sim retry
Переключай беду и правило. Ни одно из простых не справится с обеими.
:::

::: q
? Банк лежит полминуты, правило «3 попытки и в DLQ». Что окажется в DLQ?
+ Здоровые сообщения, которым просто не повезло со временем
- Ничего
- Только сломанные: здоровые дождутся банка и пройдут с третьей попытки
> Каждому дают три попытки за несколько секунд, а банк лежит тридцать. Чем быстрее обработчик, тем больше он выбросит.
:::

Отсюда главный вопрос урока: **виновато сообщение или мир вокруг?**

| Ошибка | Кто виноват | Что делать |
|---|---|---|
| JSON не разобрался, нет обязательного поля | сообщение | сразу в [[dlq|DLQ]] |
| Заказа с таким номером нет | сообщение, если порядок верный | в DLQ |
| Таймаут, 503, база недоступна | сосед | ждать на месте, пауза всё длиннее |
| 429 | мы спешим | ждать, сколько попросили |

::: q
? Почему ждать на месте не страшно, хотя партиция стоит?
+ Следующим сообщениям нужен тот же сосед, они бы тоже упали
- Страшно, так делать нельзя: очередь растёт, и группа потеряет партицию
> Отставание вырастет, зато порядок цел и ничего не потеряно. Сосед поднимется, и группа догонит.
:::

# code | Обработчик, который различает
::: task cs
Допиши `HandleAsync`.

- **Беда соседа**: повторяй на месте, паузы 1, 2, 4, 8, 16 и дальше по 30 секунд, без предела попыток. Это `TimeoutException`, `IOException` и `HttpRequestException`, если ответа не было вовсе или его код 5xx, 408 или 429. Свой таймаут `HttpClient` прячет: бросает `TaskCanceledException`, а `TimeoutException` лежит внутри.
- **Беда сообщения**: всё остальное, например 404. Отправь его в DLQ с причиной и вернись, чтобы партиция пошла дальше.
- Сервис останавливают (`stop`): что бы ни упало, в DLQ ничего не отправляй, наружу должно выйти `OperationCanceledException`.
- Не получилось отправить в DLQ: ошибка должна выйти наружу, иначе сообщение пропадёт.
--- start
public record Record(string Key, string Value);

public class Handler(
    Func<Record, CancellationToken, Task> work,
    Func<Record, string, Task> deadLetter,               // сообщение и причина
    Func<TimeSpan, CancellationToken, Task> pause)
{
    public async Task HandleAsync(Record record, CancellationToken stop)
    {
        for (int attempt = 1; attempt <= 3; attempt++)
        {
            try { await work(record, stop); return; }
            catch (Exception) { await pause(TimeSpan.FromSeconds(1), stop); }
        }
        await deadLetter(record, "3 попытки");
    }
}
--- solution
public record Record(string Key, string Value);

public class Handler(
    Func<Record, CancellationToken, Task> work,
    Func<Record, string, Task> deadLetter,               // сообщение и причина
    Func<TimeSpan, CancellationToken, Task> pause)
{
    public async Task HandleAsync(Record record, CancellationToken stop)
    {
        for (int attempt = 0; ; attempt++)
        {
            try
            {
                await work(record, stop);
                return;
            }
            catch (Exception e) when (stop.IsCancellationRequested)
            {
                throw new OperationCanceledException("останавливаемся", e, stop);
            }
            catch (Exception e) when (NeighbourIsDown(e))
            {
                await pause(TimeSpan.FromSeconds(attempt < 5 ? 1 << attempt : 30), stop);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                await deadLetter(record, $"{e.GetType().Name}: {e.Message}");
                return;
            }
        }
    }

    static bool NeighbourIsDown(Exception e) => e switch
    {
        TimeoutException or IOException => true,
        TaskCanceledException { InnerException: TimeoutException } => true,       // свой таймаут HttpClient
        HttpRequestException { StatusCode: null } => true,                        // до соседа не достучались
        HttpRequestException { StatusCode: { } code } => (int)code >= 500 || (int)code is 408 or 429,
        _ => false,
    };
}
--- tests
var r = new Record("order-41", "{}"); List<string> dead = []; List<double> pauses = []; int calls = 0;
Handler New(Func<int, Exception?> fail, Func<Task>? dlq = null) { dead = []; pauses = []; calls = 0; return new((_, ct) => { ct.ThrowIfCancellationRequested(); if (++calls > 50) throw new OperationCanceledException("слишком много попыток"); var e = fail(calls); return e is null ? Task.CompletedTask : Task.FromException(e); }, (m, why) => { dead.Add($"{m.Key} {why}"); return dlq?.Invoke() ?? Task.CompletedTask; }, (t, ct) => { ct.ThrowIfCancellationRequested(); pauses.Add(t.TotalSeconds); return Task.CompletedTask; }); }
async Task<string> Run(Handler h, CancellationToken stop = default) { try { await h.HandleAsync(r, stop); return "готово"; } catch (Exception e) { return e.GetType().Name; } }
T.Equal("обычное сообщение", "готово", await Run(New(_ => null)));
T.Check("одна попытка, DLQ пуст", calls == 1 && dead.Count == 0);
T.Equal("сломанный JSON", "готово", await Run(New(_ => new System.Text.Json.JsonException("не разобрать"))));
T.Check("сразу в DLQ, без пауз", calls == 1 && dead.Count == 1 && pauses.Count == 0, $"попыток {calls}, в DLQ {dead.Count}, пауз {pauses.Count}");
T.Check("с причиной", dead.Count == 1 && dead[0].Contains("не разобрать"), dead.FirstOrDefault() ?? "пусто");
T.Equal("банк лежал восемь попыток", "готово", await Run(New(n => n <= 8 ? new TimeoutException() : null)));
T.Equal("паузы растут и упираются в 30", "1 2 4 8 16 30 30 30", string.Join(" ", pauses));
T.Check("здоровое сообщение не выброшено", dead.Count == 0, $"в DLQ: {dead.Count}");
T.Equal("оборванная связь тоже беда соседа", "готово", await Run(New(n => n <= 4 ? new IOException("связь оборвалась") : null)));
T.Equal("в DLQ пусто", 0, dead.Count);
T.Equal("сосед ожил, а сообщение сломано", "готово", await Run(New(n => n <= 2 ? new TimeoutException() : new FormatException("нет поля"))));
T.Equal("тогда в DLQ", 1, dead.Count);
using var stop = new CancellationTokenSource(); 
T.Equal("остановка во время ожидания", "TaskCanceledException или OperationCanceledException", (await Run(New(n => { if (n == 3) stop.Cancel(); return new TimeoutException(); }), stop.Token)) is "TaskCanceledException" or "OperationCanceledException" ? "TaskCanceledException или OperationCanceledException" : "остановку проглотили");
T.Equal("при остановке ничего не выбросили", 0, dead.Count);
HttpRequestException Http(int? code) => new("сосед", null, (System.Net.HttpStatusCode?)code);
foreach (int? code in new int?[] { null, 503, 429, 408 }) { var said = await Run(New(n => n <= 2 ? Http(code) : null)); T.Check($"HTTP {code?.ToString() ?? "без ответа"}: ждём соседа", said == "готово" && dead.Count == 0 && calls == 3, $"{said}, попыток {calls}, в DLQ {dead.Count}"); }
T.Equal("HTTP 404: виновато сообщение", "готово", await Run(New(_ => Http(404)))); T.Check("сразу в DLQ", dead.Count == 1 && calls == 1, $"попыток {calls}, в DLQ {dead.Count}");
T.Equal("таймаут HttpClient это тоже сосед", "готово", await Run(New(n => n <= 2 ? new TaskCanceledException("HttpClient.Timeout", new TimeoutException()) : null))); T.Equal("и в DLQ пусто", 0, dead.Count);
T.Equal("сорок неудач подряд", "готово", await Run(New(n => n <= 40 ? new TimeoutException() : null))); T.Check("паузы и на сороковой раз от 1 до 30 секунд", pauses.Count == 40 && pauses.All(x => x is >= 1 and <= 30), string.Join(" ", pauses.Where(x => x is < 1 or > 30).Take(3)));
using var bye = new CancellationTokenSource(); T.Equal("при остановке работа упала с чужой ошибкой", "OperationCanceledException", await Run(New(_ => { bye.Cancel(); return new ObjectDisposedException("соединение"); }), bye.Token)); T.Equal("но сообщение не выброшено", 0, dead.Count);
T.Equal("DLQ недоступна: ошибка вышла наружу", "InvalidOperationException", await Run(New(_ => new FormatException(), () => Task.FromException(new InvalidOperationException("Kafka лежит")))));
--- bad
public record Record(string Key, string Value);
public class Handler(Func<Record, CancellationToken, Task> work, Func<Record, string, Task> deadLetter, Func<TimeSpan, CancellationToken, Task> pause)
{
    public async Task HandleAsync(Record record, CancellationToken stop)
    {
        for (int i = 0; ; i++)
            try { await work(record, stop); return; }
            catch (Exception e) when (e is TimeoutException or IOException) { await pause(TimeSpan.FromSeconds(i < 5 ? 1 << i : 30), stop); }
            catch (Exception e) { try { await deadLetter(record, e.Message); } catch { } return; }
    }
}
--- bad
public record Record(string Key, string Value);
public class Handler(Func<Record, CancellationToken, Task> work, Func<Record, string, Task> deadLetter, Func<TimeSpan, CancellationToken, Task> pause)
{
    public async Task HandleAsync(Record record, CancellationToken stop)
    {
        for (int i = 0; i < 6; i++)
            try { await work(record, stop); return; }
            catch (Exception e) when (e is TimeoutException or IOException) { await pause(TimeSpan.FromSeconds(i < 5 ? 1 << i : 30), stop); }
            catch (Exception e) when (e is not OperationCanceledException) { await deadLetter(record, e.Message); return; }
        await deadLetter(record, "долго");
    }
}
--- bad
public record Record(string Key, string Value);
public class Handler(Func<Record, CancellationToken, Task> work, Func<Record, string, Task> deadLetter, Func<TimeSpan, CancellationToken, Task> pause)
{
    static bool Down(Exception e) => e is TimeoutException or IOException || e is TaskCanceledException { InnerException: TimeoutException } || e is HttpRequestException h && (h.StatusCode is null || (int)h.StatusCode >= 500 || (int)h.StatusCode is 408 or 429);
    public async Task HandleAsync(Record record, CancellationToken stop)
    {
        for (int i = 0; ; i++)
            try { await work(record, stop); return; }
            catch (Exception e) when (stop.IsCancellationRequested) { throw new OperationCanceledException("", e, stop); }
            catch (Exception e) when (Down(e)) { await pause(TimeSpan.FromSeconds(Math.Min(30, 1 << i)), stop); }   // 1 << 31 отрицательное
            catch (Exception e) when (e is not OperationCanceledException) { await deadLetter(record, e.Message); return; }
    }
}
--- hint
Три `catch` с условием `when`: нас останавливают, виноват сосед, виновато сообщение.
--- hint
Паузу считай от номера попытки: `1 << attempt`, начиная с шестой 30.
:::

В настоящем сервисе к бедам соседа добавь базу: `DbException { IsTransient: true }`. Её не было в списке только потому, что в браузере нет базы.

::: note Пауза и `max.poll.interval.ms`
Пока ждёшь на месте, вызывай `consumer.Pause(partitions)` и продолжай звать `Consume` с коротким ожиданием. Иначе через пять минут обработчика исключат из группы, и сосед начнёт то же ожидание сначала.
:::

# topic | Тема повторов
Иногда ждать на месте дорого: сломан сосед только у части сообщений. Например, не отвечает один банк из пяти. Тогда неудачное сообщение кладут в отдельную тему и пробуют через полминуты, а основная идёт дальше.

::: predict
? Событие «оплачен» заказа 41 ушло в тему повторов. Следом в основной теме идёт «возврат» заказа 41. Что случится?
- Kafka придержит «возврат»: у них один ключ, а порядок ключа гарантирован
+ «Возврат» обработают раньше «оплачен»
- Оба уйдут в тему повторов
> Порядок держался на том, что события лежат в одной партиции. Увёл одно, и порядка нет. Нужен порядок: уводи следом **все** события этого ключа, пока первое не решится.
:::

::: q
? Когда тема повторов уместна?
+ Порядок не важен, а сбои касаются части сообщений
- Всегда: основная тема не останавливается, а ошибки лечатся отдельно
- Когда лежит общая база
  > Тогда в тему повторов уйдёт всё подряд, и пользы ноль.
> Письма, картинки, уведомления: идеально. Движение денег по одному счёту: нет.
:::

# after | DLQ это не мусорка
Сообщение в DLQ это чей-то билет. Если туда никто не смотрит, это красивое слово вместо «потеряли».

::: order
? В DLQ появилось сообщение. Что дальше?
1. Пришло оповещение: в DLQ не ноль
2. По заголовкам видно причину, исходную тему, партицию и смещение
3. Исправили код или данные
4. Отправили сообщение обратно в исходную тему, её прочтут **все** группы
5. Упавший обработчик принял его, а у остальных inbox отсёк повтор
> Для четвёртого шага заранее напиши маленькую команду. В три часа ночи её писать поздно.
:::

::: q
? Что положить в DLQ вместе с сообщением?
+ Причину и текст ошибки
+ Исходные тему, партицию и смещение
+ Ключ и заголовки без изменений
- Только номер заказа
> Байты сообщения тоже не трогай: если не смог разобрать, не пытайся пересобрать.
:::

::: explain
? Тебе предлагают: «Любая ошибка, три попытки, DLQ. Просто и надёжно». Разбери предложение.
* сломанному сообщению повторы не нужны вовсе
* при падении соседа здоровые сообщения уйдут в DLQ тысячами
* разделить: беда сообщения или беда соседа
* соседа ждём на месте, с растущей паузой
* DLQ без наблюдения и обратной отправки это потеря
> Правило смешивает две беды. Сломанный JSON не починится с третьего раза, его надо отложить сразу. А если лежит база, три попытки кончатся за секунды, и в DLQ полетят тысячи здоровых заказов, которые потом возвращать руками и без порядка. Поэтому смотрим на ошибку: виновато сообщение, сразу в DLQ с причиной; виноват сосед, ждём на месте с растущей паузой. И на DLQ ставим оповещение и команду «вернуть обратно».
:::

# quiz | Квиз
::: quiz
? Какая ошибка сразу ведёт в DLQ?
+ В сообщении нет обязательного поля
- База не ответила за 5 секунд уже в третий раз
- Сосед вернул 503
> Повтор её не исправит.

? Чем опасно правило «3 попытки и в DLQ» при падении базы?
+ Здоровые сообщения уйдут в DLQ
- Партиция остановится навсегда
- База не поднимется
> Все они не виноваты.

? Что ломает тема повторов?
+ Порядок событий одного ключа
- Хранение: повторы лежат в двух темах сразу
- Число партиций
> Следующее событие того же заказа обгонит отложенное.

? Паузы 1, 2, 4, 8, 16 секунд. Сколько секунд ждали всего до шестой попытки?
= 31
> 1 + 2 + 4 + 8 + 16.

? DLQ недоступна. Что должен сделать обработчик?
+ Не фиксировать смещение и упасть с ошибкой
- Записать сообщение в журнал и идти дальше, чтобы не держать партицию
  > Так сообщение пропадёт.
- Удалить сообщение
> Пока сообщение нигде не сохранено, двигаться нельзя.
:::

# more | Куда копать дальше
::: sources
статья | англ | Confluent, «Error Handling Patterns in Kafka» | https://www.confluent.io/blog/error-handling-patterns-in-kafka/ | Четыре схемы с картинками, включая повторы с сохранением порядка.
статья | англ | Confluent, «Kafka Dead Letter Queue» | https://www.confluent.io/learn/kafka-dead-letter-queue/ | Что хранить и как возвращать.
видео | англ | Kai Waehner, «Dead Letter Queue in Apache Kafka» | https://www.youtube.com/watch?v=tSfEB-HTnDQ | Двенадцать минут о том, как это делают в больших компаниях.
статья | рус | Авито, «Kafka и микросервисы: обзор» | https://habr.com/ru/companies/avito/articles/465315/ | Чем живёт большая система на событиях.
инструмент | англ | Redpanda Console | https://github.com/redpanda-data/console | Смотреть сообщения и заголовки в браузере, в том числе DLQ.
:::
