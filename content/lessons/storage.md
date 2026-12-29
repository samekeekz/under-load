title: Файловое хранилище
about: Десять гигабайт через домашний вайфай. Связь рвётся раз в десять минут, а начинать сначала никто не согласен.
min: 55
# ask | Требования
Диск для рабочих файлов: папка на ноутбуке, та же папка в браузере, ссылка коллеге. Договорились:

- файл до 10 ГБ, обрыв связи не отбрасывает к началу;
- поправил один слайд, и по сети уходит слайд, а не вся презентация;
- удалённое можно вернуть тридцать дней;
- переименовать папку мгновенно, сколько бы в ней ни было;
- не делаем: совместную правку документа вдвоём.

::: q
? У человека 20 мегабит в секунду на отправку. Сколько минут грузится 10 ГБ? Считай гигабайт за тысячу мегабайт.
= 67 ±2
* В байте восемь бит: 20 мегабит это 2,5 мегабайта.
> 10 000 МБ : 2,5 МБ/с = 4 000 секунд, час и семь минут.
:::

::: predict
? Связь рвётся в среднем раз в десять минут. Файл отправляем одним запросом. Через сколько он загрузится?
- Часа через полтора: добавятся повторы оборванных запросов
- Через семь часов: придётся сделать семь попыток
+ Скорее всего, никогда
> Чтобы получилось, связь должна продержаться 67 минут подряд, когда обычно держится десять. Шанс примерно один к восьмистам. В среднем на это уйдёт пять с половиной суток попыток: каждый обрыв возвращает в самое начало.
:::

# parts | Куски
Режем файл на куски и помним, какие дошли. Обрыв стоит одного куска.

::: q
? Кусок 8 МБ. Сколько их в файле на 10 ГБ?
= 1250
> Кусок уходит за три с небольшим секунды. Столько мы и теряем при обрыве.
:::

Байты при этом идут **мимо наших серверов**. Сервис выдаёт подписанный адрес: «этому человеку можно положить сюда восемь мегабайт в ближайшие полчаса». Дальше браузер говорит прямо с объектным хранилищем.

::: order
? Собери загрузку по шагам.
1. Клиент режет файл, считает хеш каждого куска и называет их серверу
2. Сервер отвечает, каких кусков у него нет, и даёт на них подписанные адреса
3. Клиент кладёт куски прямо в хранилище, по нескольку сразу
4. После обрыва спрашивает снова: чего ещё не хватает?
5. Клиент говорит «всё»
6. Сервер сам проверяет, что куски на месте и целы
7. В базе появляется строка, и файл виден в папке
> Файл становится виден последним действием, одной короткой транзакцией. До неё никто не увидит половину.
:::

Хеш куска служит и именем. Одинаковые куски получают одно имя, и второй раз хранить их не нужно. Поправил слайд, изменились один-два куска, остальные сервер уже знает.

::: task cs
Напиши отправку и сборку. Имя куска это `Convert.ToHexString(SHA256.HashData(кусок))`.

- `Plan` режет файл по `size` байт. `Recipe` это имена всех кусков по порядку, `Send` это что отправить.
- `missing(имена)` это поход на сервер: вернёт те имена, которых у него нет. Сходи **один раз** и спроси каждое имя один раз. Пустой файл: не ходи вовсе.
- Одинаковый кусок отправь один раз, сколько бы раз он ни встретился.
- `Restore` собирает файл обратно и сверяет хеш **каждого** куска. Не сошёлся: `InvalidDataException`.
--- start
using System.Security.Cryptography;

public record Part(string Name, byte[] Data);

public static class Parts
{
    public static (List<string> Recipe, List<Part> Send) Plan(byte[] file, int size, Func<IReadOnlyCollection<string>, ISet<string>> missing)
    {
        var name = Convert.ToHexString(SHA256.HashData(file));
        return ([name], [new Part(name, file)]);
    }

    public static byte[] Restore(IEnumerable<string> recipe, Func<string, byte[]> load) =>
        recipe.SelectMany(load).ToArray();
}
--- solution
using System.Security.Cryptography;

public record Part(string Name, byte[] Data);

public static class Parts
{
    static string Name(byte[] data) => Convert.ToHexString(SHA256.HashData(data));

    public static (List<string> Recipe, List<Part> Send) Plan(byte[] file, int size, Func<IReadOnlyCollection<string>, ISet<string>> missing)
    {
        var recipe = new List<string>();
        var unique = new Dictionary<string, byte[]>();
        foreach (var piece in file.Chunk(size))
        {
            var name = Name(piece);
            recipe.Add(name);
            unique.TryAdd(name, piece);
        }
        if (unique.Count == 0) return (recipe, []);
        var need = missing(unique.Keys);
        return (recipe, unique.Where(p => need.Contains(p.Key)).Select(p => new Part(p.Key, p.Value)).ToList());
    }

    public static byte[] Restore(IEnumerable<string> recipe, Func<string, byte[]> load)
    {
        using var file = new MemoryStream();
        foreach (var name in recipe)
        {
            var piece = load(name);
            if (Name(piece) != name) throw new InvalidDataException($"кусок {name[..8]} повреждён");
            file.Write(piece);
        }
        return file.ToArray();
    }
}
--- tests
var disk = new Dictionary<string, byte[]>(); int trips = 0, asked = 0; ISet<string> Missing(IReadOnlyCollection<string> names) { trips++; asked += names.Count; return names.Where(n => !disk.ContainsKey(n)).ToHashSet(); }
void Put(List<Part> send) { foreach (var p in send) disk[p.Name] = p.Data; }
var file = new byte[1050]; new Random(7).NextBytes(file);
var (recipe, send) = Parts.Plan(file, 100, Missing); T.Equal("1050 байт по сто: одиннадцать кусков", 11, recipe.Count); T.Equal("последний кусок короткий", 1, send.Count(p => p.Data.Length == 50)); T.Equal("на сервер сходили один раз", 1, trips); Put(send);
T.Check("файл собрался обратно", Parts.Restore(recipe, n => disk[n]).SequenceEqual(file), "байты другие");
var (again, none) = Parts.Plan(file, 100, Missing); T.Equal("тот же файл: слать нечего", 0, none.Count); T.Check("а рецепт такой же", again.SequenceEqual(recipe), "рецепт другой");
var edited = file.ToArray(); edited[555] ^= 1; var (r2, one) = Parts.Plan(edited, 100, Missing); T.Equal("поправили байт: уходит один кусок", 1, one.Count); Put(one); T.Check("обе версии целы", Parts.Restore(r2, n => disk[n]).SequenceEqual(edited) && Parts.Restore(recipe, n => disk[n]).SequenceEqual(file), "версии перемешались");
asked = 0; var zeros = new byte[1000]; var (rz, sz) = Parts.Plan(zeros, 100, Missing); T.Equal("десять одинаковых кусков: рецепт из десяти", 10, rz.Count); T.Equal("отправлен один", 1, sz.Count); T.Equal("и спросили об одном имени", 1, asked);
trips = 0; var (re, se) = Parts.Plan([], 100, Missing); T.Equal("пустой файл", "0 0 0", $"{re.Count} {se.Count} {trips}"); T.Equal("и собирается пустым", 0, Parts.Restore(re, n => disk[n]).Length);
string Try(Action f) { try { f(); return "молчит"; } catch (Exception e) { return e.GetType().Name; } } T.Equal("битый кусок замечен", "InvalidDataException", Try(() => Parts.Restore(recipe, n => n == recipe[3] ? disk[recipe[4]] : disk[n])));
--- bad
using System.Security.Cryptography;

public record Part(string Name, byte[] Data);
public static class Parts
{
    public static (List<string> Recipe, List<Part> Send) Plan(byte[] file, int size, Func<IReadOnlyCollection<string>, ISet<string>> missing)
    {
        var all = file.Chunk(size).Select(p => new Part(Convert.ToHexString(SHA256.HashData(p)), p)).ToList();
        return (all.Select(p => p.Name).ToList(), all.Where(p => missing([p.Name]).Contains(p.Name)).ToList());
    }
    public static byte[] Restore(IEnumerable<string> recipe, Func<string, byte[]> load) => recipe.SelectMany(load).ToArray();
}
--- hint
`file.Chunk(size)` сам нарежет массив, последний кусок выйдет короче.
--- hint
Словарь «имя, данные» убирает повторы. Рецепт при этом хранит все имена по порядку.
:::

# shift | Один байт в начале
::: predict
? Человек вставил одну букву в самое начало текстового файла на 100 МБ. Куски ровно по 8 МБ. Сколько из них придётся отправить заново?
- Один, первый: изменился только он
- Два: первый и последний, который стал длиннее
+ Все
> Буква сдвинула всё на один байт. Границы остались на прежних местах, и в каждый кусок попали чуть другие байты. Новые хеши у всех.
:::

Выход красивый: пусть границу выбирают **сами данные**. Идём по файлу, считаем число от последних нескольких десятков байт, и режем там, где в нём случайно оказались нулями тринадцать старших бит. Сдвинулся текст, сдвинулась вместе с ним и граница.

::: run cs
using System.Security.Cryptography;

// Две нарезки одного и того же: до вставки байта и после
var file = new byte[1 << 20]; new Random(1).NextBytes(file);
byte[] edited = [42, .. file];

uint[] gear = new uint[256]; var rnd = new Random(2);
for (int i = 0; i < 256; i++) gear[i] = (uint)rnd.NextInt64(1L << 32);

List<int> ByContent(byte[] data)               // границы там, где 13 старших бит нулевые
{
    var cuts = new List<int>(); uint h = 0;
    for (int i = 0; i < data.Length; i++)
    {
        h = (h << 1) + gear[data[i]];          // старый байт сам уезжает из числа за 32 шага
        if ((h >> 19) == 0) cuts.Add(i + 1);
    }
    cuts.Add(data.Length); return cuts;
}
List<int> BySize(byte[] data) => Enumerable.Range(1, data.Length / 8192 + 1).Select(i => Math.Min(i * 8192, data.Length)).Distinct().ToList();

HashSet<string> Names(byte[] data, List<int> cuts)
{
    var names = new HashSet<string>(); int from = 0;
    foreach (var to in cuts) { names.Add(Convert.ToHexString(SHA256.HashData(data.AsSpan(from, to - from)))); from = to; }
    return names;
}
foreach (var (title, cut) in new (string, Func<byte[], List<int>>)[] { ("по 8 КБ", BySize), ("по содержимому", ByContent) })
{
    var old = Names(file, cut(file)); var now = Names(edited, cut(edited));
    Console.WriteLine($"{title}: кусков {now.Count}, отправить {now.Count(n => !old.Contains(n))}");
}
--- match
^по 8 КБ: кусков 129, отправить 129\nпо содержимому: кусков 1\d\d, отправить [12]$
:::

С презентацией это тоже работает. `.pptx` это ZIP, но каждый слайд и каждая картинка сжаты в нём отдельно. Изменился один слайд, остальные байты остались прежними и только сдвинулись.

# scheme | Собери и сломай
::: design Диск для файлов
node user 0,1 | Браузер
node api 1,0 | Сервис | права, папки
node store 1,2 | Хранилище | куски
node db 2,0 | Postgres | файлы, версии | tree=db
node check 2,1 | Проверка | размер, хеш | done=check
wire user > api | можно?
wire user > store | куски | way=direct
wire api > store | куски | way=through
wire api ~> store | адреса | way=direct
wire api > db | | tree=db
wire api ~> check | «всё» | done=check
wire check > store | сверить | done=check
choice way | Как байты попадают в хранилище
- through | Через наш сервис: он всё видит и всё проверит
- direct | Прямо из браузера, по подписанному адресу
choice cut | Какими кусками
- whole | Одним запросом, протокол сам довезёт
- big | Примерно по 8 МБ, границы выбирают данные; помним, какие дошли
- tiny | По 64 КБ, чтобы терять при обрыве поменьше
choice tree | Где живут имена и папки
- names | В именах хранилища: `отчёты/2026/май.pptx`
- db | В Postgres: дерево папок, а у файла список кусков
choice done | Когда файл появляется в папке
- trust | Когда браузер сказал «всё»
- check | Когда сервер сам сверил куски
case Связь рвётся раз в десять минут
no | cut=whole | Час без единого обрыва не случится. Файл не загрузится никогда.
yes | * | Потеряли один кусок, остальные уже на месте.
case Понедельник, тысяча человек грузит видео по 20 мегабит
no | way=through | Двадцать гигабит в секунду проходят через сервисы дважды: внутрь и наружу. Обычные запросы стоят в той же трубе.
yes | way=direct | Через сервис прошли только подписи, по сотне байт каждая.
case Файл на 10 ГБ
no | cut=tiny | Сто шестьдесят тысяч кусков, запросов и строк в базе. Дорога на каждый дольше, чем сама отправка.
yes | cut=big | Тысяча двести пятьдесят кусков, по четыре сразу.
no | cut=whole | Хранилище откажет: одним запросом S3 берёт не больше 5 ГБ. Остальное только частями.
case Переименовали папку, в ней пять тысяч файлов
no | tree=names | В хранилище папок нет, есть длинные имена. Переименовать значит скопировать пять тысяч файлов и удалить старые.
yes | tree=db | Изменилась одна строка: имя папки. Куски о ней и не знали.
case Браузер сказал «всё», а один кусок записался битым
no | done=trust | Файл стоит в папке, у него верный размер и мусор посередине. Узнает об этом коллега через месяц.
yes | done=check | Хеш не сошёлся, попросили этот кусок ещё раз. В папке файла пока нет.
> Большое и тупое отделилось от маленького и умного. Байты лежат кусками в хранилище и ничего не знают о папках. Имена, права и версии лежат в базе и весят копейки.
:::

::: q
? Начали загрузку и бросили на середине. Куски лежат, строки в папке нет. Кто их уберёт?
+ Уборщик: удаляет куски, на которые дольше суток никто не ссылается
- Браузер: он обязан прислать отмену, когда закрывают вкладку
- Никто: место стоит копейки, а удалять опасно
> Вкладку закрывают без предупреждения. Срок нужен с запасом: кусок только что положили, а строка на него появится через секунду. У S3 для брошенных загрузок есть готовое правило.
:::

::: explain
? Два человека загрузили один и тот же фильм. Куски совпали, храним один раз. Первый удалил файл. Расскажи, что должно произойти и чего бояться.
* строка первого исчезла, куски остались: на них ссылается второй
* куски чистит уборщик, когда ссылок не осталось
* гонка: уборщик решил удалить, а в этот миг кто-то сослался
* знание хеша не даёт права прочесть кусок
* по ответу «такой кусок уже есть» можно узнать, есть ли файл у других
> Удаляем только запись первого. Кусок живёт, пока на него ссылается хоть один рецепт, а рецепт второго на месте. Убирает уборщик, и не сразу: он помечает кусок, ждёт сутки и проверяет ссылки ещё раз, иначе можно удалить то, на что секунду назад сослался третий. И ещё две ловушки. Хеш это имя, а не пропуск: права проверяются по файлу. А быстрый ответ «такое уже есть» выдаёт, что файл с таким содержимым у кого-то лежит, поэтому многие ищут повторы только внутри одной учётной записи.
:::

# quiz | Квиз
::: quiz
? Зачем подписанный адрес имеет срок и размер?
+ Чтобы утёкшая ссылка не дала залить что угодно и когда угодно
- Чтобы хранилище заранее подготовило место и не отказало на полпути
- Чтобы браузер не держал соединение открытым дольше получаса
> Подпись это право на одно конкретное действие. Чем оно уже, тем дешевле утечка.

? Почему отправляют по четыре куска сразу, а не по одному?
- Так хранилище быстрее сверяет хеши: считает их вчетвером
+ Пока один ждёт подтверждения, канал занимают остальные
- Чтобы соседние куски пришли по порядку и легли рядом
> И один медленный кусок не тормозит всех. А по сто сразу нельзя: они начнут мешать друг другу и остальному интернету в доме.

? Чем хорош хеш в качестве имени куска?
- По нему можно восстановить содержимое, если кусок пропал
- Он короче, чем номер файла и номер куска вместе
+ Одинаковое хранится один раз, а повреждение видно сразу
> И повторная отправка безвредна: то же имя, те же байты.

? Человек вернул вчерашнюю версию презентации. Что произошло внутри?
+ Файл снова указывает на старый список кусков
- Сервер скопировал вчерашние куски поверх сегодняшних
- Сервер применил правки в обратном порядке
> Версия это рецепт, сотня строк. Поэтому история на тридцать дней почти ничего не стоит.

? Второй ноутбук узнаёт об изменениях. Как лучше?
- Раз в минуту скачивает список всех файлов и сравнивает
+ Помнит номер последней правки и просит всё, что после него
- Сервер шлёт ему сами файлы, как только они изменились
> Тот же приём, что в чате: журнал правок с номерами. Был выключен неделю, догонит с нужного места.
:::

# more | Куда копать дальше
::: sources
статья | англ | Streaming File Synchronization, Dropbox | https://dropbox.tech/infrastructure/streaming-file-synchronization | Как куски начинают скачиваться раньше, чем файл догрузился.
статья | англ | Design a File Storage Service Like Dropbox, Hello Interview | https://www.hellointerview.com/learn/system-design/problem-breakdowns/dropbox | Тот же разбор по уровням.
видео | рус | Проектируем Dropbox, NowInterview | https://www.youtube.com/watch?v=Zw5A33rTlL0 | Час у доски на русском.
документация | англ | Multipart upload, Amazon S3 | https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html | Пределы, правила уборки брошенных загрузок, проверка целостности.
инструмент | англ | tus, протокол докачки | https://tus.io/protocols/resumable-upload | Открытый протокол и готовые клиенты, в том числе сервер для .NET.
:::
