title: Шардирование и консистентное хеширование
about: Последнее средство, когда одной базе не хватает рук. Дорогое, поэтому сначала всё остальное.
min: 60
# case | Добавили сервер, легло всё
Кэш жил на четырёх серверах. Памяти стало мало, поставили пятый. Через десять секунд легла база.

Ключ искали так: `servers[hash(key) % servers.Length]`.

::: q
? Был остаток от деления на 4, стал на 5. Какой процент ключей окажется не на своём сервере?
= 80 ±2
* Ключ останется на месте, только если оба остатка совпали.
> Совпадают они у каждого пятого. Остальные 80 % ключей ищут там, где их нет. Кэш полон, а толку ноль.
:::

::: q
? Кэш отвечал на 95 % запросов, до базы доходило 5 %. Сколько процентов дойдёт сразу после переезда 80 % ключей?
= 81 ±1
* Промахи прежних пяти процентов никуда не делись.
> На своих местах осталось 20 % ключей, и они отвечают как раньше: 0,2 × 95 = 19 %. Остальные 81 % идут в базу. В шестнадцать раз больше вчерашнего.
:::

# ring | Кольцо
::: sim ring
Сначала остаток, потом кольцо. Добейся, чтобы переехала только доля нового сервера и никто не был перегружен.
:::

Устроено просто. Хеш это число от 0 до 2³². Замкни отрезок в круг. Поставь серверы на круг по хешу их имён. Ключ идёт по кругу до первого сервера. Новый сервер забирает кусок только у соседа. Это [[consistent-hashing|консистентное хеширование]].

::: predict
? Зачем серверу двести точек на кольце, а не одна?
- Чтобы искать быстрее: чем больше точек, тем короче путь до ближайшей по кольцу
+ Чтобы доли вышли ровными, а нагрузка упавшего досталась всем понемногу
- Чтобы пережить сбой сети
> С одной точкой дуги случайной длины: кому-то достаётся вдвое больше. И если сервер упадёт, всё его достанется одному соседу. Тот упадёт следом.
:::

::: task cs
Напиши кольцо. Хеш дан: `Hash.Of(text)`.

- `Find(key)` возвращает имя сервера: первая точка по кругу, не раньше хеша ключа. За последней точкой идёт первая.
- У каждого сервера `points` точек.
- Ответ не зависит от порядка имён в списке: на двух машинах список может прийти по-разному.
- Ищи быстро: точек тысячи, а `Find` зовут на каждый запрос.
--- start
public static class Hash
{
    public static uint Of(string text)
    {
        uint h = 0x811c9dc5;
        foreach (char c in text) h = (h ^ c) * 0x01000193;
        h ^= h >> 16; h *= 0x85ebca6b; h ^= h >> 13; h *= 0xc2b2ae35;
        return h ^ (h >> 16);
    }
}

public class Ring(IReadOnlyList<string> servers, int points = 200)
{
    public string Find(string key) => servers[(int)(Hash.Of(key) % (uint)servers.Count)];
}
--- solution
public static class Hash
{
    public static uint Of(string text)
    {
        uint h = 0x811c9dc5;
        foreach (char c in text) h = (h ^ c) * 0x01000193;
        h ^= h >> 16; h *= 0x85ebca6b; h ^= h >> 13; h *= 0xc2b2ae35;
        return h ^ (h >> 16);
    }
}

public class Ring
{
    readonly (uint At, string Server)[] ring;
    readonly uint[] at;

    public Ring(IReadOnlyList<string> servers, int points = 200)
    {
        ring = [.. from s in servers
                   from i in Enumerable.Range(0, points)
                   let p = (At: Hash.Of($"{s}#{i}"), Server: s)
                   orderby p.At, p.Server
                   select p];
        at = [.. ring.Select(p => p.At)];
    }

    public string Find(string key)
    {
        int i = Array.BinarySearch(at, Hash.Of(key));
        if (i < 0) i = ~i;                       // точного совпадения нет: ~i это первая точка дальше
        return ring[i % ring.Length].Server;     // за последней идёт первая
    }
}
--- tests
string[] four = ["кэш-1", "кэш-2", "кэш-3", "кэш-4"], five = [.. four, "кэш-5"]; var keys = Enumerable.Range(0, 6000).Select(i => $"concert:{i}").ToArray();
var a = new Ring(four); var b = new Ring(five); int moved = keys.Count(k => a.Find(k) != b.Find(k)), wrong = keys.Count(k => a.Find(k) != b.Find(k) && b.Find(k) != "кэш-5");
T.Check("добавили пятый: переехала его доля", moved is > 700 and < 1700, $"переехало {moved} из 6 000"); T.Equal("переезжают только на новый", 0, wrong);
var load = keys.GroupBy(b.Find).ToDictionary(g => g.Key, g => g.Count()); T.Check("доли ровные", load.Count == 5 && load.Values.Max() < 1200 * 1.3 && load.Values.Min() > 1200 * 0.7, string.Join(", ", load.OrderBy(x => x.Key).Select(x => $"{x.Key}: {x.Value}")));
var c = new Ring([five[3], five[0], five[4], five[2], five[1]]); T.Equal("порядок имён не важен", 0, keys.Count(k => b.Find(k) != c.Find(k)));
var gone = new Ring(["кэш-1", "кэш-3", "кэш-4", "кэш-5"]); T.Equal("упал второй: чужие ключи не тронуты", 0, keys.Count(k => b.Find(k) != "кэш-2" && gone.Find(k) != b.Find(k)));
var heirs = keys.Where(k => b.Find(k) == "кэш-2").GroupBy(gone.Find).Count(); T.Equal("его ключи разошлись по всем", 4, heirs);
T.Equal("один сервер, одна точка", "а", new Ring(["а"], 1).Find("что угодно"));
var many = new Ring([.. Enumerable.Range(0, 100).Select(i => $"s{i}")], 200); var w = System.Diagnostics.Stopwatch.StartNew(); int asked = 0; while (asked < 200_000 && w.ElapsedMilliseconds < 3000) many.Find(keys[asked++ % 6000]); T.Check("двадцать тысяч точек, двести тысяч поисков", w.ElapsedMilliseconds < 1500, $"за {w.ElapsedMilliseconds} мс успели {asked} поисков");
--- rules
no | GetHashCode | GetHashCode строки в каждом запуске .NET другой: два сервера не договорятся
--- bad
public static class Hash { public static uint Of(string t) { uint h = 0x811c9dc5; foreach (char c in t) h = (h ^ c) * 0x01000193; h ^= h >> 16; h *= 0x85ebca6b; h ^= h >> 13; h *= 0xc2b2ae35; return h ^ (h >> 16); } }
public class Ring(IReadOnlyList<string> servers, int points = 200)
{
    readonly (uint At, string S)[] ring = [.. servers.Select(s => (Hash.Of(s), s)).OrderBy(p => p.Item1)];
    public string Find(string key) { var h = Hash.Of(key); foreach (var p in ring) if (p.At >= h) return p.S; return ring[0].S; }
}
--- bad
public static class Hash { public static uint Of(string t) { uint h = 0x811c9dc5; foreach (char c in t) h = (h ^ c) * 0x01000193; h ^= h >> 16; h *= 0x85ebca6b; h ^= h >> 13; h *= 0xc2b2ae35; return h ^ (h >> 16); } }
public class Ring(IReadOnlyList<string> servers, int points = 200)
{
    readonly (uint At, string S)[] ring = [.. Enumerable.Range(0, servers.Count).SelectMany(n => Enumerable.Range(0, points).Select(i => (Hash.Of($"{n}#{i}"), servers[n]))).OrderBy(p => p.Item1)];
    public string Find(string key) { var h = Hash.Of(key); int lo = 0, hi = ring.Length; while (lo < hi) { int m = (lo + hi) / 2; if (ring[m].At < h) lo = m + 1; else hi = m; } return ring[lo % ring.Length].S; }
}
--- bad
public static class Hash { public static uint Of(string t) { uint h = 0x811c9dc5; foreach (char c in t) h = (h ^ c) * 0x01000193; h ^= h >> 16; h *= 0x85ebca6b; h ^= h >> 13; h *= 0xc2b2ae35; return h ^ (h >> 16); } }
public class Ring(IReadOnlyList<string> servers, int points = 200)
{
    readonly (uint At, string S)[] ring = [.. servers.SelectMany(s => Enumerable.Range(0, points).Select(i => (Hash.Of($"{s}#{i}"), s))).OrderBy(p => p.Item1)];
    public string Find(string key) { var h = Hash.Of(key); foreach (var p in ring) if (p.At >= h) return p.S; return ring[0].S; }
}
--- hint
Точка это `Hash.Of($"{server}#{i}")`. Собери все, отсортируй, храни массивом.
--- hint
`Array.BinarySearch` не нашёл точного значения и вернул отрицательное число: `~i` это место первой большей точки.
:::

::: predict
? Почему нельзя взять `key.GetHashCode()`?
- Он медленный
+ У строк он в каждом запуске программы другой
- Он бывает отрицательным, и остаток от деления уйдёт в минус
  > Бывает, и `servers[hash % n]` на этом падает. Но это лечится приведением к `uint`, а разные ответы двух серверов не лечатся ничем.
> .NET добавляет к хешу строк случайное зерно, чтобы нельзя было подобрать ключи и завалить словарь. Два сервера получат разные ответы на один ключ, а после перезапуска разъедется и один.
:::

Redis Cluster делает проще: 16 384 слота, ключ всегда в одном слоте, а слоты раздают серверам. Переезжает не ключ, а слот целиком. Для баз делают так же: сразу режут на тысячу логических частей и кладут их на два сервера. Вырастешь, переложишь части.

# key | Главное решение: по чему резать
[[shard|Шард]] это часть строк на отдельном сервере. По какому полю выбирать сервер?

| Запрос | Режем по `user_id` | Режем по `concert_id` |
|---|---|---|
| Мои билеты | один шард | все шарды |
| Свободные места концерта | все шарды | один шард |
| Занять место и записать заказ | два шарда, сага | одна транзакция |
| Продажи за день | все шарды | все шарды |

Postgres умеет резать таблицу и внутри одного сервера. Там хорошо видно, что будет с запросами. Здесь таблица `sales` разрезана по `user_id` на четыре части.

::: run sql
select * from sales where user_id = 41;
--- before
create table sales (id bigint generated always as identity, user_id int not null, concert_id int not null, price int not null) partition by hash (user_id);
create table sales_0 partition of sales for values with (modulus 4, remainder 0);
create table sales_1 partition of sales for values with (modulus 4, remainder 1);
create table sales_2 partition of sales for values with (modulus 4, remainder 2);
create table sales_3 partition of sales for values with (modulus 4, remainder 3);
insert into sales (user_id, concert_id, price) select i % 5000, i % 40, 1000 from generate_series(1, 40000) i;
create index on sales (user_id);
create index on sales (concert_id);
analyze sales;
--- match
^Bitmap Heap Scan Bitmap Index Scan \| \d+$
:::

Одна часть. Теперь запрос, в котором ключа нет:

::: run sql
select count(*) from sales where concert_id = 7;
--- before
create table sales (id bigint generated always as identity, user_id int not null, concert_id int not null, price int not null) partition by hash (user_id);
create table sales_0 partition of sales for values with (modulus 4, remainder 0);
create table sales_1 partition of sales for values with (modulus 4, remainder 1);
create table sales_2 partition of sales for values with (modulus 4, remainder 2);
create table sales_3 partition of sales for values with (modulus 4, remainder 3);
insert into sales (user_id, concert_id, price) select i % 5000, i % 40, 1000 from generate_series(1, 40000) i;
create index on sales (user_id);
create index on sales (concert_id);
analyze sales;
--- match
^Aggregate Append (Index Only Scan ?){4}\| \d+$
:::

Все четыре. На настоящих шардах это четыре похода по сети, и ответа ждут от самого медленного. Добавишь шардов, такой запрос станет только хуже.

::: q
? Как всё-таки быстро показывать свободные места, если заказы нарезаны по человеку?
+ Держать рядом таблицу для чтения, нарезанную по концерту, и обновлять её событиями
- Спрашивать все шарды каждый раз
- Хранить все заказы ещё и в одной общей базе, а шарды оставить только для записи
  > Тогда эта база и станет узким местом.
> Та же [[read-model|модель для чтения]], что в микросервисах. Один ключ не угодит всем запросам, поэтому выбирают под главный, а остальным строят свою копию.
:::

::: predict
? Режем по `concert_id`. Продажа звезды: 40 % всех покупок в первый час. Шардов шестнадцать. Что будет?
- Нагрузка разойдётся по шестнадцати: хеш для того и нужен
+ Один шард получит почти половину всего и ляжет
- Postgres сам поделит горячий концерт
> Хеш раздаёт ровно **ключи**, а не нагрузку. Горячий ключ целиком живёт в одном месте. Его либо режут дальше, например по сектору зала, либо ставят перед ним очередь.
:::

# lost | Что перестаёт работать
Пока база одна, многое достаётся даром. Попробуй сделать номер заказа уникальным:

::: run sql
alter table sales add unique (id);
--- before
create table sales (id bigint generated always as identity, user_id int not null, price int not null) partition by hash (user_id);
create table sales_0 partition of sales for values with (modulus 2, remainder 0);
create table sales_1 partition of sales for values with (modulus 2, remainder 1);
--- error
must include all partitioning columns
:::

Каждая часть проверяет только себя. Общей проверки нет ни у секций, ни у шардов.

| Было даром | Чем заменяют |
|---|---|
| Уникальность | ключ шарда внутри уникального поля |
| Номера по порядку | `Guid.CreateVersion7()`: растёт со временем и не требует общего счётчика |
| Транзакция на две строки | держать их в одном шарде, иначе сага |
| `JOIN` и отчёты | отдельная база для отчётов, куда всё стекается |
| Одна миграция | одна миграция на каждый шард, и часть из них уже прошла |

::: q
? Почему `Guid.CreateVersion7()`, а не `Guid.NewGuid()`?
+ Начало это время, и новые номера ложатся в конец индекса
- Он короче
- Он секретнее: по нему нельзя угадать соседний заказ
  > Наоборот: по нему видно время создания.
> Случайные номера попадают в случайные страницы B-дерева, и каждая вставка трогает новую страницу. Про это была глава об индексах.
:::

# move | Переехать на ходу
Сайт работает, а таблицу надо перенести на новые шарды.

::: order
? Расставь шаги переезда без остановки.
1. Писать в оба места, читать из старого
2. Перенести старые строки пачками
3. Сравнить старое и новое, починить расхождения
4. Перевести чтения на новое, сначала один процент
5. Перестать писать в старое
6. Удалить старое через пару недель
> До пятого шага можно вернуться назад одной настройкой. Сначала запись в оба места, потом перенос: иначе строки, которые изменились во время копирования, потеряются.
:::

::: bug
? Пишем в оба места. Где дыра?
```cs
await oldShard.SaveAsync(order, ct);
try { await newShard.SaveAsync(order, ct); }
catch (Exception e) { log.LogWarning(e, "новый шард не ответил"); }
await transaction.CommitAsync(ct);
```
= 3
* Что стало с заказом, который новый шард не принял?
> Он есть только в старом, а чтения скоро перейдут в новое. Нужен журнал: пиши в старое и в outbox одной транзакцией, а в новое переноси из outbox с повторами. И сравнивай перед переключением.
:::

# before | Сначала всё остальное
Один хороший сервер Postgres тянет десятки тысяч простых запросов в секунду и терабайты данных. До шардов попробуй:

- индексы и запросы: у многих на этом всё заканчивается;
- кэш и копии, если давит чтение;
- секции по времени и вывоз старого в архив;
- сервер побольше: он дешевле, чем полгода работы команды;
- разнести разные таблицы по разным базам: заказы сюда, отзывы туда.

::: explain
? Руководитель прочитал статью и предлагает шардировать. Как поведёшь разговор?
* что упёрлось: запись, чтение, размер или соединения
* что ещё не сделали: индексы, кэш, копии, архив, сервер больше
* по какому ключу резать и какие запросы пострадают
* горячие ключи
* чего лишимся: уникальность, транзакции, JOIN
* как переезжать без остановки
> Сначала покажу графики: во что мы упёрлись. Чтение лечится кэшем и копиями, размер секциями и архивом. Если упёрлись в запись и большего сервера нет, тогда шарды. Выпишу двадцать главных запросов и посмотрю, какой ключ есть почти в каждом. Отдельно проверю горячие ключи. Скажу честно, чего больше не будет: транзакций между шардами и отчётов одним запросом. И предложу сразу тысячу логических частей, чтобы второй раз не переезжать.
:::

# quiz | Квиз
::: quiz
? Кольцо, 9 серверов, добавили десятый. Какая доля ключей переедет, в процентах?
= 10
> Только доля нового. При остатке от деления переехало бы 90 %.

? Для чего много точек на сервер?
+ Доли получаются ровными
+ Ключи упавшего расходятся по многим
- Поиск становится быстрее
> Точек больше, и случайность усредняется.

? Запрос не содержит ключа шарда. Что произойдёт?
+ Он пойдёт во все шарды и дождётся самого медленного
- Он вернёт ошибку: без ключа неизвестно, где искать
- Он пойдёт в первый шард
> Поэтому ключ выбирают под самые частые запросы.

? Хеш раздал ключи поровну, а один сервер горит. Почему?
+ Один ключ намного популярнее других
- Хеш плохой: хороший разделил бы и запросы
- Мало шардов
  > Горячий ключ и на тысяче шардов живёт в одном.
> Ровно разложены ключи, а не запросы.

? Упёрлись в чтение. С чего начать?
+ Индексы, кэш, копии
- Шарды
- Другая база
> Шарды решают запись и размер, ценой всего остального.
:::

# more | Куда копать дальше
::: sources
статья | англ | Notion, «Herding elephants» | https://www.notion.com/blog/sharding-postgres-at-notion | Как разрезали живой Postgres: выбор ключа, 480 логических частей, двойная запись.
статья | англ | Figma, «How Figma’s databases team lived to tell the scale» | https://www.figma.com/blog/how-figmas-databases-team-lived-to-tell-the-scale/ | Что делали до шардов и почему решились.
документация | рус | Postgres Pro, секционирование | https://postgrespro.ru/docs/postgresql/18/ddl-partitioning | Секции внутри одного сервера: половина пользы без сети.
документация | англ | Citus, выбор ключа | https://docs.citusdata.com/en/stable/sharding/data_modeling.html | Коротко и по делу, с примерами плохих ключей.
статья | англ | «A Fast, Minimal Memory, Consistent Hash Algorithm» | https://arxiv.org/abs/1406.2294 | Jump hash от Google: кольцо без кольца, пять строк кода.
видео | англ | ByteByteGo, «Consistent Hashing» | https://www.youtube.com/watch?v=UF9Iqmg94tk | Восемь минут с картинками.
:::
