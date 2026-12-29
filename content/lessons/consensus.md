title: CAP, PACELC, кворум, лидер
about: Сеть порвалась, и каждая половина уверена, что живой осталась она. Кто имеет право писать?
min: 60
# case | Два лидера
Два дата-центра, между ними кабель. Экскаватор его рвёт. Оба работают, оба видят только себя. На каждой стороне свой сервер базы, и на каждой стороне покупают билеты.

::: predict
? Что правильно сделать левой половине?
- Продолжать продавать: покупатели не виноваты, а двойные билеты разберём потом
- Остановиться: вдруг правая тоже продаёт
+ Зависит от того, что дороже: отказ или два билета на одно место
> Это и есть выбор, о котором вся глава. Технически верного ответа нет, есть цена. Узнать, жива ли другая половина, левая не может: «сосед упал» и «кабель порван» выглядят одинаково.
:::

# cap | CAP без мифов
Когда связь между частями порвана, каждый запрос можно обслужить одним из двух способов:

- **Отказать**, если не уверен, что ответ верный. Это выбор C, согласованность.
- **Ответить тем, что есть**, даже если другая сторона знает больше. Это выбор A, доступность.

Буква P это сам обрыв. Его не выбирают, он случается.

::: q
? «У нас CA-система: и согласованная, и доступная». Что это значит на деле?
+ Обрыв связи просто не продумали
- Данные хранятся дважды, и при обрыве каждая половина продолжает работать без потерь
- Данные хранятся дважды
> Пока связь есть, можно иметь и то и другое. Когда её нет, придётся выбрать. Если не выбрал ты, выберет случай.
:::

::: q
? Что выберешь для каждой части магазина? Отметь те, где лучше ответить возможно устаревшим, чем отказать.
+ Афиша
+ Число лайков под отзывом
- Списание денег
- Занять место
> Выбирают не для системы целиком, а для каждого действия. Афиша пятиминутной давности никому не вредит. Место, проданное дважды, вредит двоим.
:::

Обрывы редки, а платишь каждый день. Об этом напоминает **PACELC**: при обрыве (P) выбираешь A или C, иначе (E) выбираешь между задержкой (L) и согласованностью (C). Дождаться копии в другом городе это плюс 60 мс к каждой записи, даже когда всё исправно.

# quorum | Кворум
Есть пять копий. Писать во все нельзя: одна упала, и запись встала. Писать в одну мало. Договоримся о [[quorum|кворуме]]: запись принята, если её подтвердили **W** копий, а читаем мы из **R** копий и берём самую новую версию.

::: q
? Копий 5, запись подтверждают 3. Из скольких надо читать, чтобы наверняка увидеть последнюю запись?
= 3
* Две группы должны пересечься хотя бы в одной копии.
> W + R > N: 3 + 3 > 5. Из двух копий можно прочесть как раз те две, что запись не видели.
:::

::: q
? Сколько из пяти копий может упасть, чтобы и запись, и чтение при W = 3 и R = 3 ещё работали?
= 2
> Нужны любые три живые.
:::

::: predict
? Добавим шестую копию. Сколько теперь можно потерять, если большинство это четыре из шести?
- Три
+ Те же две
- Одну
> Большинство выросло вместе с числом копий. Поэтому узлов берут нечётное число: три или пять. Шестой только замедлит.
:::

::: task cs
Напиши запись и чтение через кворум.

- `WriteAsync` шлёт всем копиям сразу и возвращается, как только подтвердили `write` из них. Медленных не ждёт.
- `ReadAsync` спрашивает всех и ждёт `read` ответов. Возвращает значение с наибольшей версией или `null`, если ключа нет ни у кого.
- Копии бросают исключения и виснут. Стало ясно, что кворума не будет: сразу `NoQuorumException`.
- Ответившим со старой версией (или без неё) допиши новую. Ответ это не задерживает, а ошибка здесь никому не важна.
--- start
public record Versioned(string Value, long Version);
public interface IReplica
{
    Task<Versioned?> GetAsync(string key);
    Task PutAsync(string key, Versioned value);   // старую версию поверх новой не запишет
}
public class NoQuorumException() : Exception("нет кворума");

public class Quorum(IReplica[] replicas, int write, int read)
{
    public async Task WriteAsync(string key, Versioned value)
    {
        foreach (var replica in replicas) await replica.PutAsync(key, value);
    }

    public async Task<Versioned?> ReadAsync(string key) => await replicas[0].GetAsync(key);
}
--- solution
public record Versioned(string Value, long Version);
public interface IReplica
{
    Task<Versioned?> GetAsync(string key);
    Task PutAsync(string key, Versioned value);   // старую версию поверх новой не запишет
}
public class NoQuorumException() : Exception("нет кворума");

public class Quorum(IReplica[] replicas, int write, int read)
{
    public Task WriteAsync(string key, Versioned value) =>
        GatherAsync(async replica => { await replica.PutAsync(key, value); return true; }, write);

    public async Task<Versioned?> ReadAsync(string key)
    {
        var answers = await GatherAsync(async replica => (replica, value: await replica.GetAsync(key)), read);
        var newest = answers.MaxBy(a => a.value?.Version ?? long.MinValue).value;
        if (newest is null) return null;

        foreach (var (replica, value) in answers)
            if ((value?.Version ?? long.MinValue) < newest.Version) _ = RepairAsync(replica, key, newest);
        return newest;
    }

    async Task<List<T>> GatherAsync<T>(Func<IReplica, Task<T>> ask, int need)
    {
        var tasks = replicas.Select(ask).ToArray();
        var done = new List<T>();
        int failed = 0;
        await foreach (var task in Task.WhenEach(tasks))
        {
            if (task.IsCompletedSuccessfully) done.Add(await task); else failed++;
            if (done.Count == need) return done;
            if (tasks.Length - failed < need) break;     // даже если все остальные ответят, не хватит
        }
        throw new NoQuorumException();
    }

    static async Task RepairAsync(IReplica replica, string key, Versioned value)
    {
        try { await replica.PutAsync(key, value); } catch { }   // не вышло сейчас, починит следующее чтение
    }
}
--- tests
Node[] New(int n) => [.. Enumerable.Range(0, n).Select(_ => new Node())]; async Task<string> Try(Func<Task> f) { try { await f().WaitAsync(TimeSpan.FromSeconds(1)); return "ок"; } catch (Exception e) { return e.GetType().Name; } }
var r = New(5); var q = new Quorum(r, 3, 3); T.Equal("все живы", "ок", await Try(() => q.WriteAsync("цена", new("10", 1)))); T.Equal("прочитали", "10", (await q.ReadAsync("цена"))?.Value);
r[0].Mode = "висит"; r[4].Mode = "упал"; T.Equal("один висит, один упал: запись прошла", "ок", await Try(() => q.WriteAsync("цена", new("20", 2)))); T.Equal("в трёх живых новая версия", 3, r.Count(x => x.Data.GetValueOrDefault("цена")?.Version == 2));
T.Equal("чтение тоже", "20", (await q.ReadAsync("цена").WaitAsync(TimeSpan.FromSeconds(1)))?.Value);
r[1].Mode = r[2].Mode = "упал"; var w = System.Diagnostics.Stopwatch.StartNew(); T.Equal("трое упали: отказ, хотя один ещё висит", "NoQuorumException", await Try(() => q.WriteAsync("цена", new("30", 3)))); T.Check("и отказ сразу, а не по таймеру", w.ElapsedMilliseconds < 400, $"ждали {w.ElapsedMilliseconds} мс"); T.Equal("и чтение тоже", "NoQuorumException", await Try(() => q.ReadAsync("цена")));
r = New(3); q = new Quorum(r, 2, 2); r[0].Data["а"] = new("старое", 1); r[1].Data["а"] = new("новое", 7); r[2].Mode = "висит"; T.Equal("из двух ответов берём новый", "новое", (await q.ReadAsync("а").WaitAsync(TimeSpan.FromSeconds(1)))?.Value); await Task.Delay(30); T.Equal("отставшему дописали", 7L, r[0].Data["а"].Version);
r = New(3); q = new Quorum(r, 2, 2); T.Equal("ключа нет ни у кого", true, await q.ReadAsync("нет") is null); r[1].Data["б"] = new("есть", 1); r[2].Mode = "висит"; T.Equal("у одного есть, у другого пусто", "есть", (await q.ReadAsync("б").WaitAsync(TimeSpan.FromSeconds(1)))?.Value); await Task.Delay(30); T.Equal("пустому дописали", true, r[0].Data.ContainsKey("б"));
r = New(3); q = new Quorum(r, 2, 2); r[0].Data["в"] = new("старое", 1); r[1].Data["в"] = new("новое", 2); r[2].Mode = "висит"; r[0].PutHangs = true; T.Equal("починка висит, а ответ пришёл", "новое", await q.ReadAsync("в").WaitAsync(TimeSpan.FromSeconds(1)) is { } v ? v.Value : "");
class Node : IReplica
{
    public Dictionary<string, Versioned> Data = []; public string Mode = "жив"; public bool PutHangs;
    async Task Pass() { if (Mode == "упал") throw new IOException("нет связи"); if (Mode == "висит") await Task.Delay(Timeout.Infinite); await Task.Yield(); }
    public async Task<Versioned?> GetAsync(string key) { await Pass(); return Data.GetValueOrDefault(key); }
    public async Task PutAsync(string key, Versioned value) { await Pass(); if (PutHangs) await Task.Delay(Timeout.Infinite); if (!(Data.GetValueOrDefault(key)?.Version >= value.Version)) Data[key] = value; }
}
--- bad
public record Versioned(string Value, long Version);
public interface IReplica { Task<Versioned?> GetAsync(string key); Task PutAsync(string key, Versioned value); }
public class NoQuorumException() : Exception("нет кворума");
public class Quorum(IReplica[] replicas, int write, int read)
{
    public async Task WriteAsync(string key, Versioned value) { var t = replicas.Select(r => r.PutAsync(key, value)).ToArray(); try { await Task.WhenAll(t); } catch { } if (t.Count(x => x.IsCompletedSuccessfully) < write) throw new NoQuorumException(); }
    public async Task<Versioned?> ReadAsync(string key) { var t = replicas.Select(r => r.GetAsync(key)).ToArray(); try { await Task.WhenAll(t); } catch { } return t.Where(x => x.IsCompletedSuccessfully).Select(x => x.Result).MaxBy(x => x?.Version ?? -1); }
}
--- bad
public record Versioned(string Value, long Version);
public interface IReplica { Task<Versioned?> GetAsync(string key); Task PutAsync(string key, Versioned value); }
public class NoQuorumException() : Exception("нет кворума");
public class Quorum(IReplica[] replicas, int write, int read)
{
    public async Task WriteAsync(string key, Versioned value) { int ok = 0, bad = 0; await foreach (var t in Task.WhenEach(replicas.Select(r => r.PutAsync(key, value)))) { if (t.IsCompletedSuccessfully) ok++; else bad++; if (ok == write) return; if (replicas.Length - bad < write) throw new NoQuorumException(); } }
    public async Task<Versioned?> ReadAsync(string key) { int ok = 0, bad = 0; await foreach (var t in Task.WhenEach(replicas.Select(r => r.GetAsync(key)))) { if (t.IsCompletedSuccessfully) { if (++ok == read) return await t; } else bad++; if (replicas.Length - bad < read) throw new NoQuorumException(); } return null; }
}
--- hint
`Task.WhenEach` отдаёт задачи по мере готовности: считай удачи и неудачи и выходи, как только всё ясно.
--- hint
Кворума не будет, когда `всего − неудач < нужно`. Дальше можно не ждать.
:::

# raft | Кто решает: лидер
Кворум хорош для одиночных значений. Но «место свободно, занимаем» это проверка и запись вместе. Двое сделают её одновременно, каждый через своё большинство. Нужен один, кто выстраивает записи по порядку: лидер. А если он пропал, его выбирает большинство. Так устроен Raft, а на нём etcd, Consul, Kafka без ZooKeeper и часть новых баз.

::: sim raft
Порви сеть так, чтобы лидеров стало двое. Запиши с обеих сторон, потом верни связь и посмотри, чья запись осталась.
:::

::: q
? Старый лидер в меньшинстве принял запись. Что он ответит клиенту?
+ Ничего: ждёт большинства и не дождётся
- «Сохранено»
- «Сохранено», а потом тихо сотрёт, когда связь вернётся
> Подтверждают только то, что лежит у большинства. Поэтому стёртая запись никого не обманула: клиент не получил «сохранено». Он получит таймаут и должен повторить.
:::

**Срок** (term) это номер правления. Каждые выборы его увеличивают. Узел, который услышал больший срок, сразу перестаёт быть лидером. Так вернувшийся старик узнаёт, что его сменили.

::: q
? Почему двух лидеров, способных подтверждать записи, не бывает?
+ Каждому нужно большинство, а два большинства из пяти всегда пересекаются
- Лидеры договариваются между собой
- За этим следит отдельный сервер: он выдаёт право записи только одному узлу сразу
> Узел голосует в каждом сроке один раз. Чтобы выбрать двоих, кому-то пришлось бы проголосовать дважды.
:::

::: predict
? Два дата-центра, по три узла в каждом. Кабель порван. Кто сможет писать?
- Тот, где остался лидер
+ Никто
- Оба
> Большинство из шести это четыре. По три его нет ни у кого. Поэтому серьёзные системы живут в **трёх** местах. Третье может быть крошечным, лишь бы оно голосовало.
:::

::: bug
? Чтение из etcd ускорили: теперь спрашивают ближайший узел и не ходят к лидеру. Какая строка может вернуть прошлое?
```cs
var lease = await etcd.PutAsync("leader/reports", me);
var price = await etcd.GetAsync("price", serializable: true);
await etcd.PutAsync("price", next);
```
= 2
* Один из узлов может быть отрезан и не знать об этом.
> Чтение с ближайшего узла (serializable) не спрашивает большинство. Узел мог отстать или остаться в меньшинстве. Обычное чтение в etcd линеаризуемое: перед ответом проверяют, что лидер всё ещё лидер. Оно дороже, зато честное.
:::

# use | Тебе это писать не надо
Raft сам не пишут. Его берут готовым и строят поверх. Чаще всего нужен один работник на весь кластер: рассылает отчёты, чистит старое.

```sql
-- лидер на 30 секунд; продлевает каждые 10
update leaders set owner = $1, term = term + (owner <> $1)::int, until = now() + interval '30 s'
where name = 'reports' and (owner = $1 or until < now())
returning term;
```

Это аренда ([[lease|lease]]) в обычном Postgres. То же самое делают объекты `Lease` в Kubernetes.

::: q
? Лидер получил аренду на 30 секунд, замер на 40 (сборка мусора, пауза машины) и очнулся. Что он сделает?
+ Продолжит работу, думая, что он ещё лидер
- Сразу остановится
- Ничего не сможет записать: хранилище само увидит, что аренда вышла
> Он не знает, что прошло время. Поэтому `term` передают в каждую запись, а база отвергает меньший. Это токен ограждения ([[fencing|fencing]]) из главы о замках в Redis. Без него лидеров двое, хоть и недолго.
:::

::: explain
? Объясни коллеге, что будет с системой, если пропадёт связь между двумя дата-центрами.
* узлы не отличают упавшего соседа от обрыва
* писать может только сторона с большинством
* меньшинство отказывает в записи, читать даёт возможно старое
* при двух равных сторонах не пишет никто
* для разных действий выбор разный
* после восстановления неподтверждённые записи меньшинства исчезнут
> Каждая сторона видит только себя и не знает, жива ли другая. Поэтому право писать даёт только большинство: у нас пять узлов в трёх местах, и сторона с тремя продолжит. Меньшинство откажет в покупках, но афишу покажет, пусть и старую. Когда связь вернётся, старый лидер увидит больший срок, уступит и сотрёт то, что не успел подтвердить. Этих клиентов мы не обманули: «сохранено» они не получали.
:::

# quiz | Квиз
::: quiz
? Семь узлов. Сколько может упасть, чтобы кластер продолжал писать?
= 3
> Большинство из семи это четыре.

? N = 3, W = 1, R = 1. Что получим?
+ Быстро, но чтение может вернуть старое
- Всегда последнюю запись
- Запись, которая переживёт отказ любого одного узла
  > Подтвердила одна копия. Упадёт она, и записи нет.
> 1 + 1 не больше трёх: группы не пересекаются.

? О чём говорит буква E в PACELC?
+ И без обрывов платишь: задержкой или согласованностью
- О надёжности диска
- О числе узлов: каждая новая копия удорожает запись
> Else: в обычный день выбор тот же, только цена другая.

? Старый лидер вернулся и увидел больший срок. Что с его неподтверждёнными записями?
+ Их затрёт журнал нового лидера
- Их сольют с новыми
- Они станут подтверждёнными
> Подтверждены они не были, значит, терять нечего.

? Почему три маленьких узла лучше двух больших?
+ Из трёх остаётся большинство, если один упал
- Они быстрее: три узла делят между собой и чтение, и запись
- Их дешевле обслуживать
> Из двух упал один, и большинства нет: два узла надёжны как один.
:::

# more | Куда копать дальше
::: sources
инструмент | англ | «The Secret Lives of Data: Raft» | https://thesecretlivesofdata.com/raft/ | Raft в анимации, десять минут. Начни с неё.
инструмент | англ | raft.github.io | https://raft.github.io/ | Живой кластер, который можно ломать, и статья авторов.
статья | англ | Мартин Клеппман, «Please stop calling databases CP or AP» | https://martin.kleppmann.com/2015/05/11/please-stop-calling-databases-cp-or-ap.html | Почему ярлыки CP и AP почти всегда врут.
статья | рус | «Всё, что вы не знали о CAP теореме» | https://habr.com/ru/articles/328792/ | По-русски о том, что CAP обещает и чего не обещает, и про PACELC.
документация | англ | etcd, вопросы и ответы | https://etcd.io/docs/v3.5/faq/ | Почему нечётное число узлов и что бывает при обрыве.
видео | англ | Мартин Клеппман, «Консенсус» | https://www.youtube.com/watch?v=rN6ma561tak | Лекция на 18 минут, следующая в курсе разбирает Raft построчно.
видео | англ | Диего Онгаро, «Designing for Understandability» | https://www.youtube.com/watch?v=vYp4LYbnnW8 | Автор Raft рассказывает, почему он именно такой.
:::
