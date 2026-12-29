title: Запрос или событие
about: Кто кого ждёт. От этого зависит, упадёт ли продажа вместе с почтовым сервером.
min: 40
# case | Почта уронила продажу
Пятница, старт продаж. Провайдер писем отвечает по тридцать секунд. Через четыре минуты не продаётся ни один билет, хотя места, заказы и банк здоровы. Покупка звала почту и ждала ответа.

::: sim chain
Сейчас всё на запросах. Урони то, что покупателю неважно, а потом переведи это на события.
:::

::: q
? Почему упала вся продажа, если ждали только письмо?
+ Каждая покупка держала соединение с базой и место в пуле, пока ждала почту
- Почтовый сервер стоял рядом с базой и забрал у неё весь процессор
- Сломалась сеть
> Поток при `await` свободен, а соединение и память нет. Ожидание тоже занимает место. Сто покупок в секунду по тридцать секунд это три тысячи висящих запросов.
:::

# ask | Три вида разговора
**Запрос**: «ответь сейчас, я жду». **Команда**: «сделай, результат скажешь потом». **Событие**: «это случилось», а кому интересно, решат сами.

| | Запрос | Команда в очередь | Событие |
|---|---|---|---|
| Отправитель ждёт | да | нет | нет |
| Знает, кто исполнит | да | да | нет |
| Имя | `GetSeats` | `SendTicket` | `OrderPaid` |
| Сосед лежит | мы тоже | подождёт в очереди | подождёт в очереди |

::: q
? «Заказ 41 оплачен», и на него отзываются письма, бонусы и отчёты. Что это?
+ Событие
- Команда
- Запрос
> Прошедшее время, факт, без адресата. Завтра появится четвёртый слушатель, и заказы об этом даже не узнают.
:::

::: bug
? Событие для Kafka. Что в нём выдаёт замаскированную команду?
```json
{
  "type": "OrderPaid",
  "orderId": 41,
  "total": 18000,
  "sendEmailTo": "aliya@example.com",
  "paidAt": "2026-12-29T18:20:00Z"
}
```
= 5
* Кто решает, что надо послать письмо?
> Заказы решили за соседа, что тот должен делать. Когда письмо сменится на уведомление в приложении, придётся менять заказы. В событии живёт факт, а что с ним делать, знает получатель.
:::

# choose | Как выбрать
Спроси одно: **что я скажу человеку, если ответа ещё нет?**

::: q
? Место в зале свободно?
+ Запрос
- Событие
> Без ответа сказать нечего. «Куплено» здесь было бы обманом.
:::

::: q
? Начислить бонусы за покупку.
+ Событие
- Запрос
> Покупка состоялась и без бонусов. Придут через минуту, никто не заметит.
:::

::: q
? Списать деньги, а банк отвечает от одной до сорока секунд.
+ Команда: ответить «заказ принят, ждём банк» и показать итог, когда он будет
- Запрос с таймаутом сорок секунд, а на экране в это время крутить колёсико
- Событие, и сразу написать «оплачено»
> Ждать сорок секунд с открытым соединением нельзя, соврать тоже. Экран «ждём подтверждения банка» честный. Итог придёт подпиской, опросом или письмом.
:::

Когда ответ «позже», нужна форма для этого «позже». В HTTP она есть:

::: trace 202 и адрес, где смотреть
| Браузер | Заказы | Очередь |
```cs
app.MapPost("/orders", async (NewOrder dto, Orders orders, CancellationToken ct) =>
{
    var id = await orders.AcceptAsync(dto, ct);          // заказ и команда «оплати» в одной транзакции
    return Results.Accepted($"/orders/{id}");
});
app.MapGet("/orders/{id:long}", (long id, Orders orders, CancellationToken ct) => orders.FindAsync(id, ct));
```
@ 3 | `POST /orders` | заказ 41 `pending`, строка в outbox | пусто
Долгого здесь ничего нет: две записи в свою базу.
@ 4 | `202`, `Location: /orders/41` | свободен | команда «оплати 41»
Человек увидел «принято» через 30 мс.
@ 6 | `GET /orders/41` | `pending` | банк думает
Опрос раз в секунду или подписка. Соединение никто не держит.
@ 6 | `GET /orders/41` | `paid` | пусто
Готово. Закрыл вкладку, тоже не беда: заказ доедет без него.
? Что случится, если сервис оплаты упадёт посередине?
+ Команда вернётся в очередь, и оплату повторят с тем же ключом
- Заказ потеряется: команду из очереди уже забрали
> Поэтому `202` надёжнее долгого запроса: незаконченная работа лежит в очереди, а не в памяти.
:::

# after | Цена событий
Асинхронность не бесплатна. Появляется промежуток, когда одни уже знают, а другие нет.

::: predict
? Алия оплатила и сразу открыла «Мои бонусы». Начисление идёт событием, задержка секунда. Что она увидит?
+ Старое число
- Новое число
- Ошибку
> Это **согласованность в конечном счёте**. Все данные сойдутся, но не сразу.
:::

::: q
? Как не пугать человека старым числом?
+ Написать рядом: «за покупку начислим 180 бонусов»
+ Показать на экране покупки то, что уже известно, не спрашивая соседа
- Сделать начисление запросом
  > Тогда бонусы снова смогут уронить продажу.
- Ничего, сам обновит
> Промежуток прячут словами и устройством экрана. Чаще всего этого достаточно.
:::

::: task cs
Допиши `BuyAsync`. Правила:

- Место проверяем и занимаем сразу. Занято: верни `Sold`.
- Оплата идёт запросом не дольше `patience`. Успела: `Paid`. Банк отказал (`false`): отпусти место, верни `Declined`.
- Банк молчит дольше `patience`: **не отпускай место и не говори «отказано»**, деньги могли уйти. Верни `Pending`: итог узнаем отдельно.
- Письма и бонусы это события. Публикуй `OrderPaid` только после успешной оплаты. Если публикация упала, покупка всё равно `Paid`, а событие надо сложить в `outbox`.
--- start
public enum Result { Paid, Pending, Declined, Sold }

public class Checkout(
    Func<int, bool> takeSeat, Action<int> freeSeat,
    Func<int, CancellationToken, Task<bool>> charge,
    Func<string, Task> publish, List<string> outbox, TimeSpan patience)
{
    public async Task<Result> BuyAsync(int seat, CancellationToken ct)
    {
        takeSeat(seat);
        await charge(seat, ct);
        await publish($"OrderPaid {seat}");
        return Result.Paid;
    }
}
--- solution
public enum Result { Paid, Pending, Declined, Sold }

public class Checkout(
    Func<int, bool> takeSeat, Action<int> freeSeat,
    Func<int, CancellationToken, Task<bool>> charge,
    Func<string, Task> publish, List<string> outbox, TimeSpan patience)
{
    public async Task<Result> BuyAsync(int seat, CancellationToken ct)
    {
        if (!takeSeat(seat)) return Result.Sold;
        bool paid;
        try { paid = await charge(seat, ct).WaitAsync(patience, ct); }
        catch (TimeoutException) { return Result.Pending; }
        if (!paid)
        {
            freeSeat(seat);
            return Result.Declined;
        }
        var fact = $"OrderPaid {seat}";
        try { await publish(fact); }
        catch (Exception) { outbox.Add(fact); }
        return Result.Paid;
    }
}
--- tests
HashSet<int> taken = []; List<string> sent = [], box = []; int charges = 0;
Checkout New(Func<CancellationToken, Task<bool>> bank, Func<Task>? bus = null) { taken = []; sent = []; box = []; charges = 0; return new(s => taken.Add(s), s => taken.Remove(s), (_, ct) => { charges++; return bank(ct); }, async e => { if (bus != null) await bus(); sent.Add(e); }, box, TimeSpan.FromMilliseconds(150)); }
async Task<string> Buy(Checkout c, int seat = 12) { try { return (await c.BuyAsync(seat, default).WaitAsync(TimeSpan.FromSeconds(3))).ToString(); } catch (Exception e) { return e.GetType().Name; } }
var ok = New(_ => Task.FromResult(true));
T.Equal("обычная покупка", "Paid", await Buy(ok)); T.Equal("событие ушло", "OrderPaid 12", string.Join(",", sent));
T.Equal("то же место второй раз", "Sold", await Buy(ok)); T.Equal("и второй раз не списали", 1, charges);
T.Equal("банк отказал", "Declined", await Buy(New(_ => Task.FromResult(false)))); T.Check("место отпустили, события нет", taken.Count == 0 && sent.Count == 0, $"занято {taken.Count}, событий {sent.Count}");
T.Equal("банк молчит", "Pending", await Buy(New(async _ => { await Task.Delay(1500); return true; }))); T.Check("место держим, «оплачено» не объявляем", taken.Contains(12) && sent.Count == 0, $"занято {taken.Count}, событий {sent.Count}");
T.Equal("шина событий лежит", "Paid", await Buy(New(_ => Task.FromResult(true), () => Task.FromException(new IOException("Kafka лежит"))))); T.Equal("событие не потеряли", "OrderPaid 12", string.Join(",", box));
--- bad
public enum Result { Paid, Pending, Declined, Sold }
public class Checkout(Func<int, bool> takeSeat, Action<int> freeSeat, Func<int, CancellationToken, Task<bool>> charge, Func<string, Task> publish, List<string> outbox, TimeSpan patience)
{
    public async Task<Result> BuyAsync(int seat, CancellationToken ct)
    {
        if (!takeSeat(seat)) return Result.Sold;
        try { if (!await charge(seat, ct).WaitAsync(patience, ct)) { freeSeat(seat); return Result.Declined; } }
        catch (TimeoutException) { freeSeat(seat); return Result.Declined; }
        try { await publish($"OrderPaid {seat}"); } catch (Exception) { outbox.Add($"OrderPaid {seat}"); }
        return Result.Paid;
    }
}
--- hint
`task.WaitAsync(patience, ct)` бросит `TimeoutException`, если задача не успела. Сама задача при этом продолжится: банк может ещё списать деньги.
--- hint
Три исхода банка: да, нет и «не знаю». Место отпускают только при «нет».
:::

::: note Запись в две стороны
В задании `outbox` это список в памяти, чтобы не отвлекаться. В жизни событие пишут в таблицу в одной транзакции с заказом **всегда**, а не только при сбое. Об этом была глава «Outbox и inbox».
:::

::: explain
? Продакт спрашивает: «Почему бонусы приходят через секунду, а не сразу? Сделайте сразу». Ответь ему без технических слов.
* сейчас покупка не зависит от бонусов
* сразу значит, что покупка будет ждать бонусы, а при их поломке не пройдёт
* секунду можно спрятать текстом на экране
> Сейчас билет можно купить, даже если бонусы сломались: они догонят. Если начислять сразу, то каждая покупка будет ждать ещё одну систему, и когда та приляжет, мы перестанем продавать билеты. Секунду легко спрятать: на экране «оплачено» сразу пишем «начислим 180 бонусов». Человек видит число, а мы не рискуем продажей.
:::

# quiz | Квиз
::: quiz
? Какой вопрос решает, запрос это или событие?
+ Могу ли я ответить человеку без этого результата
- Насколько быстро и надёжно отвечает соседний сервис
- На каком языке он написан
> Нужен ответ, спрашивай. Не нужен, сообщи и иди дальше.

? Какое имя у события?
+ `SeatReleased`
- `ReleaseSeat`
- `GetFreeSeats`
> Прошедшее время: это уже случилось.

? Банк не ответил за две секунды. Что известно?
+ Ничего: деньги могли и списаться
- Деньги не списались: списание банк бы подтвердил
- Деньги списались
> Таймаут это «не знаю». Дальше запрос статуса или повтор с тем же ключом.

? Покупка зовёт запросом: места 40 мс, оплату 300 мс, письма 250 мс, по очереди. Сколько ждёт человек?
= 590
> Времена складываются. Убери письма в событие, останется 340.

? Что вернуть на долгую операцию?
+ `202 Accepted` и адрес, где смотреть итог
- `200` через минуту
- `500`
> Незаконченная работа лежит в очереди и переживёт падение сервиса.
:::

# more | Куда копать дальше
::: sources
видео | англ | Martin Fowler, «The Many Meanings of Event-Driven Architecture» | https://www.youtube.com/watch?v=STKCRSUsyP0 | Четыре разные вещи, которые все называют «событиями».
статья | англ | Martin Fowler, «What do you mean by Event-Driven?» | https://martinfowler.com/articles/201701-event-driven.html | То же коротко и текстом.
книга | англ | «Enterprise Integration Patterns» | https://www.enterpriseintegrationpatterns.com/ | Словарь всей темы: команда, событие, очередь, маршрутизация. Сайт бесплатный.
видео | англ | Chris Richardson, «Not Just Events» | https://www.youtube.com/watch?v=kyNL7yCvQQc | Как строить асинхронные сервисы и не запутаться.
:::
