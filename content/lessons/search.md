title: Поиск с подсказками
about: Человек печатает быстрее, чем отвечает сервер. Подсказка полезна, только если опередила следующую букву.
min: 50
# ask | Требования
Строка поиска в магазине. Набрал «ко», видишь восемь популярных запросов: «кофемашина», «коляска», «кофе в зёрнах».

- от запроса до подсказки 100 мс, считая дорогу по сети;
- порядок по популярности за последний месяц;
- новое модное слово появляется в подсказках в течение часа;
- грубость и чужие имена не показываем;
- не делаем: личные подсказки по истории человека.

Числа: десять миллионов поисков в день, пять миллионов разных фраз.

::: q
? Человек в среднем успевает отправить шесть запросов за подсказкой на один поиск. Сколько таких запросов в секунду?
= 700 ±70
> 60 миллионов : 86 400 ≈ 700, в пик тысячи три. Подсказок просят вшестеро чаще, чем ищут.
:::

# short | Чем короче, тем труднее
Кажется, что одна буква это простой запрос. Посмотри, сколько прочитает база.

::: run sql
select phrase, hits from asked
where phrase like 'к%'
order by hits desc
limit 8;
--- before
create table asked (phrase text collate "C" primary key, hits int not null);
insert into asked select string_agg(substr('оеаинтсрвлкмдпуяыьгзбчйхжшюцщэф', 1 + (hashint4(i * 17 + p) & 2147483647) % 31, 1), '' order by p), (hashint4(i) & 2147483647) % 100000 from generate_series(1, 60000) i, generate_series(1, 7) p group by i on conflict do nothing;
create table ready (prefix text collate "C", place int, phrase text not null, primary key (prefix, place));
insert into ready select prefix, n, phrase from (select left(phrase, len) as prefix, phrase, row_number() over (partition by left(phrase, len) order by hits desc) n from asked, generate_series(1, 2) len) t where n <= 8;
vacuum analyze;
--- match
Limit.*Sort.*(Seq Scan|Index|Bitmap)
:::

Индекс по фразе нашёл все слова на «к». Но нужны не все, а восемь самых частых, а для этого надо прочесть и отсортировать **каждое**. Из шестидесяти тысяч фраз это две тысячи, из пяти миллионов около двухсот тысяч. На одну букву.

::: predict
? У какого начала слова ответ дороже всего посчитать на лету, и какое чаще всего спрашивают?
- Дороже всего длинное, чаще всего спрашивают короткое
+ И дороже, и чаще всего короткое
- Дороже всего короткое, чаще всего спрашивают длинное
> Через «к» проходит каждый, кто ищет кофе, коляску и кроссовки. Самый дорогой запрос оказался самым частым. Зато самых коротких начал мало: одна-две буквы это около тысячи вариантов. Их просто посчитать заранее.
:::

::: run sql
-- Те же восемь фраз, но разложены заранее по началам
select phrase from ready
where prefix = 'к'
order by place;
--- before
create table asked (phrase text collate "C" primary key, hits int not null);
insert into asked select string_agg(substr('оеаинтсрвлкмдпуяыьгзбчйхжшюцщэф', 1 + (hashint4(i * 17 + p) & 2147483647) % 31, 1), '' order by p), (hashint4(i) & 2147483647) % 100000 from generate_series(1, 60000) i, generate_series(1, 7) p group by i on conflict do nothing;
create table ready (prefix text collate "C", place int, phrase text not null, primary key (prefix, place));
insert into ready select prefix, n, phrase from (select left(phrase, len) as prefix, phrase, row_number() over (partition by left(phrase, len) order by hits desc) n from asked, generate_series(1, 2) len) t where n <= 8;
vacuum analyze;
--- match
Index (Only )?Scan \| [1-9]$
:::

# build | Собрать заранее
::: task cs
Построй подсказчик. Он собирается один раз из списка фраз и отвечает мгновенно.

- `Find(набрано)` вернёт не больше `top` фраз, сначала популярные, при равенстве по алфавиту (`StringComparer.Ordinal`).
- Регистр не важен, `ё` это `е`, лишние пробелы в начале, в конце и между словами не считаются.
- «Ёлка» и «елка» это один запрос: популярность сложи, покажи то написание, которое встречалось чаще.
- Пусто на входе: пустой список, а не топ всего магазина.
- Отвечать надо, не просматривая все фразы.
--- start
public class Suggest(IEnumerable<(string Phrase, long Hits)> phrases, int top)
{
    readonly List<(string Phrase, long Hits)> all = phrases.ToList();

    public IReadOnlyList<string> Find(string typed) =>
        all.Where(p => p.Phrase.StartsWith(typed)).OrderByDescending(p => p.Hits).Take(top).Select(p => p.Phrase).ToList();
}
--- solution
public class Suggest
{
    readonly Dictionary<string, List<string>> ready = [];

    static string Clean(string s) =>
        string.Join(' ', s.ToLowerInvariant().Replace('ё', 'е').Split(' ', StringSplitOptions.RemoveEmptyEntries));

    public Suggest(IEnumerable<(string Phrase, long Hits)> phrases, int top)
    {
        var popular = phrases
            .GroupBy(p => Clean(p.Phrase))
            .Select(g => (Key: g.Key, Show: g.MaxBy(p => p.Hits).Phrase, Hits: g.Sum(p => p.Hits)))
            .OrderByDescending(p => p.Hits).ThenBy(p => p.Key, StringComparer.Ordinal);

        foreach (var (key, show, _) in popular)             // сначала самые популярные,
            for (int n = 1; n <= key.Length; n++)
            {
                var start = key[..n];
                if (!ready.TryGetValue(start, out var list)) ready[start] = list = [];
                if (list.Count < top) list.Add(show);       // поэтому первые top и есть нужные
            }
    }

    public IReadOnlyList<string> Find(string typed) => ready.GetValueOrDefault(Clean(typed)) ?? [];
}
--- tests
string Ask(Suggest s, string typed) => string.Join(", ", s.Find(typed));
var s = new Suggest([("кофе", 500), ("кофемашина", 900), ("коляска", 700), ("кот", 700), ("чай", 1000), ("кофе в зёрнах", 300)], 3);
T.Equal("«ко»: три самых частых, равные по алфавиту", "кофемашина, коляска, кот", Ask(s, "ко")); T.Equal("«кофе»", "кофемашина, кофе, кофе в зёрнах", Ask(s, "кофе")); T.Equal("фраза целиком", "чай", Ask(s, "чай")); T.Equal("ничего похожего", "", Ask(s, "кофф"));
T.Equal("регистр и пробелы", "кофе в зёрнах", Ask(s, "  Кофе   В ")); T.Equal("е вместо ё", "кофе в зёрнах", Ask(s, "кофе в зер")); T.Equal("пусто", "", Ask(s, "")); T.Equal("одни пробелы", "", Ask(s, "   "));
s = new([("Ёлка", 400), ("елка", 300), ("ель", 600)], 5); T.Equal("написания сложились", "Ёлка, ель", Ask(s, "е")); T.Equal("и найдутся с любой буквы", "Ёлка", Ask(s, "ёлк"));
var rnd = new Random(3); var many = Enumerable.Range(0, 20_000).Select(i => (string.Concat(Enumerable.Range(0, 8).Select(_ => (char)('а' + rnd.Next(32)))), (long)rnd.Next(1_000_000))).ToList(); s = new(many, 8); var w = System.Diagnostics.Stopwatch.StartNew(); int got = 0; for (int i = 0; i < 200; i++) got += s.Find(many[i].Item1[..1]).Count; T.Equal("двести запросов по одной букве", 1600, got); T.Check("ответ не просматривает все фразы", w.ElapsedMilliseconds < 150, $"двести ответов заняли {w.ElapsedMilliseconds} мс"); w.Restart(); got = 0; for (int i = 0; i < 2000 && w.ElapsedMilliseconds < 3000; i++) got += s.Find("ъ" + many[i].Item1[..5]).Count; T.Check("чего нет, видно тоже сразу", w.ElapsedMilliseconds < 400, $"две тысячи пустых ответов заняли {w.ElapsedMilliseconds} мс и больше");
--- bad
public class Suggest
{
    readonly Dictionary<string, List<string>> ready = [];
    public Suggest(IEnumerable<(string Phrase, long Hits)> phrases, int top)
    {
        foreach (var (p, _) in phrases.OrderByDescending(p => p.Hits)) for (int n = 1; n <= p.Length; n++) { var k = p[..n].ToLowerInvariant(); if (!ready.TryGetValue(k, out var l)) ready[k] = l = []; if (l.Count < top) l.Add(p); }
    }
    public IReadOnlyList<string> Find(string typed) => ready.GetValueOrDefault(typed.Trim().ToLowerInvariant()) ?? [];
}
--- bad
public class Suggest
{
    readonly List<(string Key, string Show)> all; readonly int top;
    static string Clean(string s) => string.Join(' ', s.ToLowerInvariant().Replace('ё', 'е').Split(' ', StringSplitOptions.RemoveEmptyEntries));
    public Suggest(IEnumerable<(string Phrase, long Hits)> phrases, int top)
    {
        this.top = top; all = phrases.GroupBy(p => Clean(p.Phrase)).Select(g => (g.Key, Show: g.MaxBy(p => p.Hits).Phrase, Hits: g.Sum(p => p.Hits))).OrderByDescending(p => p.Hits).ThenBy(p => p.Key, StringComparer.Ordinal).Select(p => (p.Key, p.Show)).ToList();
    }
    public IReadOnlyList<string> Find(string typed) { var k = Clean(typed); return k == "" ? [] : all.Where(p => p.Key.StartsWith(k, StringComparison.Ordinal)).Take(top).Select(p => p.Show).ToList(); }
}
--- hint
Пройди фразы от популярных к редким и каждую положи во все её начала, пока там меньше `top`.
--- hint
Одна функция `Clean` приводит к общему виду и фразы при сборке, и то, что набрали.
:::

::: q
? В среднем фраза в 20 букв. Пять миллионов фраз, для каждого начала храним по восемь номеров. Как уменьшить память в разы, почти ничего не потеряв?
+ Для начал длиннее пяти букв не хранить ничего: их фраз немного, найдём по отсортированному списку
- Хранить для каждого начала четыре фразы вместо восьми: столько человеку обычно и хватает
- Держать в памяти только те начала, которые сегодня уже спрашивали, остальные считать на лету
> Готовые ответы нужны там, где кандидатов много. Для «кофемаш» их десяток, двоичный поиск по списку даст их сразу.
:::

# race | Ответ, который опоздал
::: bug
? Набрали «кот». Подсказки мелькнули и вдруг снова показывают то, что подходит к «ко». Где ошибка?
```ts
input.addEventListener('input', async () => {
  const typed = input.value;
  const res = await fetch('/suggest?q=' + encodeURIComponent(typed));
  const phrases = await res.json();
  show(phrases);
});
```
= 5
* Кто сказал, что ответы придут в том же порядке, что ушли запросы?
> Запрос «ко» ушёл раньше, а вернулся позже и затёр свежее. Перед показом проверь, что ничего не изменилось: `if (typed === input.value) show(phrases)`. А лучше ещё и отменяй прошлый запрос через `AbortController`.
:::

::: order
? Человек печатает. Что должен делать хороший клиент?
1. Подождать 100–150 мс: вдруг сейчас будет следующая буква
2. Посмотреть в своей памяти: «ко» мы уже спрашивали
3. Отменить прошлый запрос, если он ещё в пути
4. Спросить ближайший узел CDN
5. Показать ответ, только если в строке по-прежнему то же самое
> Три шага из пяти вообще не доходят до сервера. Самый быстрый запрос тот, который не отправили.
:::

::: q
? В логах полно запросов вида «rjatvfibyf», и подсказок к ним нет. Что это и что делать?
+ Русские слова в английской раскладке: перевести и поискать ещё раз
- Боты перебирают случайные слова: поставить ограничитель по адресу
- Опечатки: включить поиск по похожести, он прощает две-три буквы
> «rjatvfibyf» это «кофемашина». Таблица из 33 пар букв закрывает большую часть пустых ответов в русском магазине. Поиск по похожести тут бессилен: общих букв нет ни одной.
:::

# scheme | Собери и сломай
::: design Подсказки в строке поиска
node user 0,1 | Браузер
node cdn 1,0 | CDN | короткие начала | index=ready
node api 1,1 | Подсказчик | в памяти | index=ready
node svc 1,1 | Сервис поиска | | index=like/goods
node db 2,1 | Postgres | фразы | index=like
node es 2,1 | Поиск | по товарам | index=goods
node log 1,2 | Журнал | что искали
node job 2,2 | Сборка | раз в час | fresh=hour
wire user > cdn | | index=ready
wire cdn > api | промах | index=ready
wire user > svc | | index=like/goods
wire svc > db | | index=like
wire svc > es | | index=goods
wire user ~> log | нажал «Найти»
wire log ~> job | | fresh=hour
wire job ~> api | новый набор | fresh=hour, index=ready
wire job ~> db | счётчики | fresh=hour, index=like
wire job ~> es | счётчики | fresh=hour, index=goods
wire log ~> api | сразу | fresh=now, index=ready
wire log ~> svc | сразу | fresh=now, index=like/goods
choice index | Откуда берутся подсказки
- like | Из базы: `like 'ко%' order by hits desc limit 8`
- ready | Готовые восьмёрки для каждого начала, в памяти каждого сервера
- goods | Каждую букву ищем по товарам, как настоящий поиск
choice send | Когда браузер спрашивает
- each | На каждую букву, чтобы не пропустить ни одной
- pause | После паузы в 120 мс
choice late | Что делать с ответами
- any | Показывать каждый, как только пришёл
- last | Показывать только ответ на то, что сейчас в строке
choice fresh | Когда меняется популярность
- now | Сразу: каждый поиск прибавляет единицу
- hour | Раз в час собираем набор заново из журнала
case Одну букву «к» набирают пятьсот раз в секунду
no | index=like | Двести тысяч строк прочитать и отсортировать, и так пятьсот раз в секунду. Полсекунды на подсказку, база занята только ею.
no | index=goods | Под «к» подходит треть каталога. Настоящий поиск слишком хорош и слишком дорог для одной буквы.
yes | index=ready | Ответ давно лежит готовым. Чаще всего его отдаёт CDN, до нас доходят единицы.
case Человек набрал «кроссовки» за секунду
no | send=each | Девять запросов за секунду, восемь из них никому не нужны. На телефоне они стоят в очереди друг за другом, и последний приходит последним.
yes | send=pause | Буквы идут чаще, чем раз в 120 мс, и запрос уходит один, в конце. Кто печатает медленно, спросит на каждой букве, но таких запросов и так немного.
case Ответ на «ко» шёл дольше, чем ответ на «кот»
no | late=any | Под словом «кот» стоят кофемашины. Человек нажал не туда.
yes | late=last | Опоздавший ответ молча выбросили.
case Шутники договорились и тысячу раз искали гадость
no | fresh=now | Через минуту она в подсказках у всех, со снимками экрана в новостях.
yes | fresh=hour | При сборке считаем людей, а не запросы, и прогоняем список запрещённого. Тысяча поисков от десяти человек это десять.
> Подсказчик почти не ищет. Он заранее отвечает на все короткие вопросы, а главная работа происходит в журнале, при сборке и в самом браузере.
:::

::: explain
? Как обновить готовый набор на двадцати серверах, чтобы никто не увидел половину старого и половину нового?
* набор собирается целиком в стороне, это один файл с номером версии
* сервер скачивает его, строит в памяти рядом со старым
* потом одной операцией меняет ссылку
* старый набор соберёт сборщик мусора
* плохой набор: проверить размер до замены и уметь вернуть прежний
> Сборка раз в час кладёт в хранилище файл с номером. Каждый сервер замечает новый номер, скачивает, строит словарь рядом с работающим и меняет одну ссылку: `Volatile.Write`. Запрос видит либо старый набор целиком, либо новый целиком. Между серверами минуту будет разница, для подсказок это неважно. Перед заменой проверка: если фраз вдруг стало вдвое меньше, набор не берём и зовём человека. Памяти на эту минуту нужно вдвое больше, её закладываем заранее.
:::

# quiz | Квиз
::: quiz
? Почему подсказки для одной буквы дороже, чем для пяти?
+ Подходит огромное число фраз, и среди них надо найти самые частые
- Индекс по строкам не работает, пока набрано меньше трёх букв
- Одна буква занимает в индексе столько же места, сколько пять
> Индекс находит начало диапазона мгновенно. Долго потом: диапазон огромный.

? Почему популярность считают по людям, а не по запросам?
- Людей меньше, и журнал получается короче
+ Иначе один упорный человек или программа поднимет что угодно
- Запросы без входа в учётную запись всё равно не посчитать
> Любой счётчик, который влияет на показ, однажды попробуют накрутить.

? Что будет, если показывать каждый пришедший ответ?
- Подсказки начнут мигать, но последними на экране останутся верные
- Ничего страшного: браузер сам расставит ответы по порядку запросов
+ Иногда последним придёт ответ на прошлые буквы и останется на экране
> Порядок ответов не обещает никто. Сверяй с тем, что в строке сейчас.

? Можно ли хранить ответы подсказчика на CDN?
+ Да: для одного начала ответ одинаков у всех, срок жизни десять минут
- Нет: набор меняется каждый час, и с CDN люди увидят старые подсказки
- Нет: в подсказках могут оказаться личные данные из чужих поисков
> Личного в них нет, мы это обещали в требованиях. А устареть на десять минут подсказке не страшно.

? Перед запросом ждём 120 мс, а человек печатает букву за 200 мс. Сколько запросов уйдёт за слово из шести букв?
- Один: пока человек печатает, запрос всё время откладывается
+ Шесть: пауза короче промежутка между буквами
- Два: после первой буквы и после последней
> Пауза отсекает только быстрые серии. Поставишь 300 мс, и запросов станет меньше, но каждая подсказка опоздает на те же 300 мс. Поэтому паузу держат короткой, а лишние запросы отдают кэшу браузера и CDN.
:::

# more | Куда копать дальше
::: sources
статья | англ | The Life of a Typeahead Query, Facebook | https://engineering.fb.com/2010/05/17/web/the-life-of-a-typeahead-query/ | Путь одной буквы от браузера до ответа, по миллисекундам.
видео | рус | Проектирование поиска с автозаполнением, { между скобок } | https://www.youtube.com/watch?v=2zAAZrBAS18 | Глава из книги Алекса Сюя, разобранная вслух.
видео | англ | Design Autocomplete, Tushar Roy | https://www.youtube.com/watch?v=us0qySiUsGU | Дерево начал и как разложить его по серверам.
документация | англ | Suggesters, Elasticsearch | https://www.elastic.co/docs/reference/elasticsearch/rest-apis/search-suggesters | Готовый подсказчик: `completion` держит всё в памяти.
документация | англ | pg_trgm, PostgreSQL | https://www.postgresql.org/docs/current/pgtrgm.html | Поиск по похожести, когда в слове опечатка.
:::
