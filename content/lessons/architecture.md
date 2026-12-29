title: Clean Architecture, срезы, модульный монолит
about: Куда положить новый код, чтобы через год его не бояться. Слои, срезы и границы, которые проверяет тест, а не совесть.
min: 50
# case | Где тут покупка билета
Новичок открыл проект: `Controllers`, `Services`, `Repositories`, `Dtos`, `Validators`, `Mappers`. В каждой папке по шестьдесят файлов. Он ищет, как работает покупка билета, и находит семь кусков в семи папках.

::: predict
? По чему лучше раскладывать файлы, если работа приходит задачами вроде «добавь промокод в покупку»?
- По видам классов: сервисы к сервисам
+ По действиям: всё про покупку рядом
- По алфавиту
> Файлы, которые меняются вместе, должны лежать вместе. Папка `Services` собирает классы, у которых общего только слово в названии.
:::

# rule | Единственное правило Clean Architecture
Чистая, луковая, гексагональная: рисунки разные, правило одно. **Зависимости смотрят внутрь.** Правила бизнеса не знают ни о базе, ни о HTTP. База и HTTP знают о правилах.

::: order
? Расставь от центра наружу.
1. Заказ и его правила: не больше четырёх билетов
2. Действие «купить билет» и описание того, что ему нужно: `IPayments`, `IOrders`
3. HTTP-методы, EF Core и клиент банка, которые эти описания выполняют
> Поменялся банк, и правишь только внешний круг. Поменялось правило, и правишь центр, а внешний круг не заметит.
:::

::: q
? Где в этой схеме нарушение?
- HTTP-метод создаёт команду `BuyTicket` сам, а не получает её готовой из слоя приложения
- Репозиторий возвращает `Order`
+ В классе `Order` стоит атрибут `[JsonPropertyName("ord_id")]`
> Заказ узнал, как его показывают снаружи. Завтра появится вторая версия API с другим именем, и сущность придётся делить.
:::

Что проверяется глазами, то однажды пропустят. Поэтому правило отдают тесту.

::: task cs
Напиши сторожа границы. Верни имена типов из `Shop.Domain`, которые знают о `Shop.Infrastructure`: через параметры конструктора, поля или свойства. По алфавиту, без повторов.
--- start
using System.Reflection;

public static class Boundary
{
    const BindingFlags All = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;

    public static string[] Violations(Type[] types) => [];
}
--- solution
using System.Reflection;

public static class Boundary
{
    const BindingFlags All = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;

    public static string[] Violations(Type[] types) =>
        [.. types.Where(t => t.Namespace == "Shop.Domain" && Uses(t).Any(u => u.Namespace == "Shop.Infrastructure")).Select(t => t.Name).Order()];

    static IEnumerable<Type> Uses(Type t) =>
        t.GetConstructors(All).SelectMany(c => c.GetParameters()).Select(p => p.ParameterType)
            .Concat(t.GetFields(All).Select(f => f.FieldType))
            .Concat(t.GetProperties(All).Select(p => p.PropertyType));
}
--- tests
var all = new[] { typeof(Shop.Domain.Order), typeof(Shop.Domain.Pricing), typeof(Shop.Domain.Refund), typeof(Shop.Domain.Hall), typeof(Shop.Domain.Report), typeof(Shop.Infrastructure.SqlOrders), typeof(Shop.Web.Api) };
var found = Boundary.Violations(all);
T.Check("конструктор", found.Contains("Order"), string.Join(", ", found));
T.Check("закрытое поле", found.Contains("Pricing"), string.Join(", ", found));
T.Check("свойство", found.Contains("Refund"), string.Join(", ", found));
T.Check("чистый класс не обвинён", !found.Contains("Hall"), "Hall ни от кого не зависит");
T.Check("наружным слоям можно", !found.Contains("Api") && !found.Contains("SqlOrders"), "внешний слой имеет право знать о базе");
T.Check("вычисляемое свойство без поля", found.Contains("Report"), string.Join(", ", found));
T.Equal("по алфавиту и без повторов", "Order, Pricing, Refund, Report", string.Join(", ", found));
namespace Shop.Domain { using Shop.Infrastructure; class Order { public Order(SqlOrders db) { } } class Pricing { static SqlOrders? cache = null; public object? Get() => cache; } class Refund { public SqlOrders? Store { get; set; } } class Report { public SqlOrders? Last => null; } class Hall(int seats) { public int Seats => seats; } }
namespace Shop.Infrastructure { class SqlOrders { } }
namespace Shop.Web { using Shop.Infrastructure; class Api(SqlOrders db) { public object Db => db; } }
--- hint
У типа есть `GetConstructors(All)`, `GetFields(All)` и `GetProperties(All)`. Собери все типы, которые там встречаются.
--- hint
Потом отфильтруй: сам тип из `Shop.Domain`, а хотя бы один из найденных из `Shop.Infrastructure`.
:::

Готовый инструмент для этого `NetArchTest`. Ещё надёжнее разные проекты: `Domain.csproj` без ссылки на EF Core просто не соберётся.

# slices | Срезы
Clean Architecture отвечает, **куда смотрят зависимости**. Она не говорит, как раскладывать папки. Вертикальный срез раскладывает по действиям:

```text
Features/
  BuyTicket/      запрос, проверка, обработчик, тест
  CancelOrder/
  ConcertPage/    один SQL-запрос и модель ответа
Domain/           Order, Ticket: правила, общие для срезов
```

::: trace Добавляем промокод
| Слои | Срезы |
```text
1. поле в запросе
2. проверка промокода
3. расчёт цены
4. сохранение
5. тест
```
@ 1 | Dtos/BuyDto.cs | BuyTicket/Buy.cs
Начинаем одинаково.
@ 2 | Validators/BuyValidator.cs | BuyTicket/Buy.cs
Слева уже второй файл и вторая папка.
@ 3 | Services/PriceService.cs, Services/IPriceService.cs | Domain/Order.cs
Цена это правило, оно общее для всех срезов и лежит в центре.
@ 4 | Repositories/OrderRepository.cs, Mappers/OrderMapper.cs | BuyTicket/Buy.cs
Новое поле проходит ещё через два класса, которые его просто перекладывают.
@ 5 | Tests/Services/PriceServiceTests.cs | BuyTicket/BuyTests.cs
Итого семь файлов в шести папках против трёх в двух.
? Ревьюер смотрит оба варианта. В чём разница для него?
+ Срез читается подряд, слои надо собирать в голове из семи файлов
- Никакой, код тот же
- Слои понятнее: у каждого файла одно назначение, и его легко узнать по папке
> Строк почти поровну. Разница в том, сколько мест держать в памяти.
:::

Срезы разрешают быть **разными**. Странице концерта не нужны ни сущности, ни правила: один запрос с проекцией. Покупке нужны. В слоях обоим пришлось бы идти одной дорогой.

::: q
? Два среза повторяют пять строк расчёта комиссии. Что делать?
+ Если это правило бизнеса, перенести в `Domain`
- Завести общий `CommonService` и складывать туда всё, что повторилось дважды
  > Туда же через год сложат всё остальное.
- Пусть один срез зовёт другой
  > Тогда они перестанут быть независимыми: правка одного сломает второй.
> Правило принадлежит заказу. А если это просто похожие строки, оставь как есть.
:::

# modular | Модульный монолит
Микросервисы дают границы. Но вместе с ними сеть, частичные отказы и распределённые данные. Границы можно получить и без этого: одно приложение, одна выкладка, а внутри модули, которые **не лезут друг к другу в таблицы**.

::: q
? Модулю «Отчёты» нужны заказы. Как ему можно?
- `select … from sales.orders` прямо из своего кода
  > Быстро. А потом модуль продаж не сможет поменять ни одной колонки.
+ Через открытый интерфейс модуля продаж
+ Держать свою копию нужных полей и обновлять её по событиям
> Таблица без хозяина это общая глобальная переменная, только побольше.
:::

Границы проверяются тем же способом: схема в базе на каждый модуль, свой `DbContext`, всё `internal`, кроме папки `Contracts`.

::: bug
? Модули разделены. Какая строка связывает их намертво?
```cs
public class SalesDb : DbContext
{
    public DbSet<Order> Orders => Set<Order>();
    protected override void OnModelCreating(ModelBuilder model)
    {
        model.HasDefaultSchema("sales");
        model.Entity<Order>().HasOne<Catalog.Concert>().WithMany().HasForeignKey(o => o.ConcertId);
    }
}
```
= 7
* Чей это `Concert`?
> Продажи привязались к чужой сущности. EF заведёт её копию в своей схеме, `sales."Concert"`, а если указать настоящую таблицу, получится внешний ключ в чужую схему. Тогда каталог не переехать, не очистить и не вынести в отдельный сервис. Между модулями хранят только номер, а целостность держат событиями: «концерт отменён». Цена: база больше не поймает ссылку в пустоту.
:::

# choose | Что взять
| Ситуация | С чего начать |
|---|---|
| Пять таблиц, правил почти нет | методы API и EF Core напрямую |
| Много правил, одна команда | срезы и общий `Domain` |
| Несколько команд, одна выкладка | модульный монолит |
| Части живут под разной нагрузкой и выкладываются порознь | микросервисы, по одному |

::: explain
? Начинаешь новый продукт, команда три человека. Кто-то предлагает сразу микросервисы, «чтобы потом не переписывать». Что ответишь?
* границы сейчас угаданы плохо, а передвигать их между сервисами дорого
* три человека будут чинить сеть и выкладку вместо продукта
* модульный монолит даёт границы без сети
* что сделать заранее: свои таблицы у модуля, общение через контракты и события
* признак, что пора выносить: разная нагрузка, разный ритм выкладки, отдельная команда
> Мы пока не знаем, где проходят границы, и первые угадаем неверно. Внутри одного приложения передвинуть границу это переименовать папку, между сервисами это миграция данных и месяц работы. Поэтому беру монолит с жёсткими модулями: своя схема, свой контекст, общение только через контракты, и тест, который за этим следит. Тогда вынести модуль потом несложно. А повод вынести появится сам: он будет мешать остальным нагрузкой или выкладкой.
:::

# quiz | Квиз
::: quiz
? В чём суть Clean Architecture?
+ Зависимости направлены к правилам бизнеса
- Ровно четыре проекта в решении, и каждый ссылается только на соседний
- Интерфейс у каждого класса
> Остальное это рисунки.

? Чем срезы лучше папок по видам классов?
+ Одна задача меняет один каталог
- В них меньше строк: общий код не приходится писать дважды
- Они быстрее
> Вместе меняется, вместе лежит.

? Как удержать границу между модулями через два года?
+ Тестом архитектуры, отдельными проектами, `internal`
- Записать правила в документации и показывать каждому новому человеку в команде
- Договориться на ретро
> Договорённости забывают, а сборка нет.

? Модуль читает таблицу соседа. Чем это плохо?
+ Хозяин таблицы больше не может её менять
- Это медленно
- Ничем, база же одна
> Схема таблицы стала чужим API без версии и без ведома хозяина.

? Проект из пяти таблиц почти без правил. Нужны ли ему четыре слоя?
+ Нет: каждый слой будет просто перекладывать данные
- Да, на вырост: потом разделять код будет намного дороже
> Слой окупается, когда ему есть что прятать.
:::

# more | Куда копать дальше
::: sources
статья | англ | Jimmy Bogard, Vertical Slice Architecture | https://www.jimmybogard.com/vertical-slice-architecture/ | Короткая заметка автора MediatR, с которой пошёл термин.
статья | англ | Herberto Graça, DDD, Hexagonal, Onion, Clean, CQRS | https://herbertograca.com/2017/11/16/explicit-architecture-01-ddd-hexagonal-onion-clean-cqrs-how-i-put-it-all-together/ | Все рисунки сведены в один. Полезно, чтобы перестать спорить о словах.
видео | рус | Listen IT, «Что такое чистая архитектура» | https://www.youtube.com/watch?v=Rn7iWURsohY | Двадцать пять минут от идеи до папок.
инструмент | англ | NetArchTest | https://github.com/BenMorris/NetArchTest | Правила зависимостей в виде обычных тестов.
документация | рус | .NET: распространённые архитектуры веб-приложений | https://learn.microsoft.com/ru-ru/dotnet/architecture/modern-web-apps-azure/common-web-application-architectures | Официальный взгляд с картинками, от «всё в одном» до чистой.
:::
