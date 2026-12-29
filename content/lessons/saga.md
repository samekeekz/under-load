title: Сага
about: Деньги списаны, места нет. Транзакции между сервисами не существует, зато есть способ всё доделать или вернуть.
min: 55
# case | Деньги есть, билета нет
Заказ 41: место 12 занято, 18 000 списано, а заказ «ждёт». Процесс убили при выкатке, ровно между вторым и третьим вызовом. Таких заказов за неделю набралось тридцать. Узнали о них от покупателей.

::: sim crash {"story":"saga","goals":[["calls","bad","Вариант «просто три вызова»: списать деньги и не дать билет"],["state","bad","Вариант «с записью шага»: списать деньги дважды"],["key","all","Вариант «с записью и ключом»: упасть в каждом месте и убедиться, что всё цело"]]}
Три сервиса, у каждого своя база. Выбирай, где упасть.
:::

::: q
? Почему не сделать одну транзакцию на три базы?
+ Пока все не подтвердят, строки заперты у всех, а самый медленный держит остальных
- Postgres так не умеет: подготовленная транзакция живёт только в одной базе данных
  > Умеет, `PREPARE TRANSACTION`. Но банк по HTTP в неё не позовёшь.
- Три базы нельзя держать в одной сети
> Двухфазная фиксация (2PC) существует. Упадёт координатор между фазами, и заблокированные строки будут ждать его. Поэтому между сервисами выбирают сагу.
:::

# idea | Шаг и отмена шага
[[saga|Сага]] это цепочка обычных местных транзакций. У каждой есть [[compensation|обратное действие]]. Сломалось на третьем шаге: отменяем второй, потом первый.

| Шаг | Обратное действие |
|---|---|
| занять место 12 | отпустить место 12 |
| списать 18 000 | вернуть 18 000 |
| подтвердить заказ | не нужно: после него падать нечему |

::: q
? Вернули деньги. Это то же самое, как если бы их не списывали?
+ Нет: человек увидел в банке списание и возврат
- Да: сумма вернулась полностью, для банка след исчез
> Обратное действие это **новое действие**, а не откат. Письмо не разослать обратно, можно лишь послать «извините». Поэтому шаги, которые не вернуть, ставят в конец.
:::

::: order
? Расставь шаги покупки, чтобы отменять было дёшево.
1. Занять место на десять минут
2. Списать деньги
3. Подтвердить заказ
4. Отправить билет письмом
> Сначала то, что отменяется даром. Последним то, что не отменяется совсем. Деньги посередине: вернуть можно, но больно.
:::

Место, занятое в саге, другие видят. Это не изоляция: пока сага идёт, чужие запросы встречают её на полпути. Поэтому состояние называют прямо: `held`, `pending`, а не делают вид, что всё готово.

# who | Кто ведёт
Есть два способа.

**Хореография.** Каждый слушает события и делает своё. «Заказ создан», места заняли и сказали «место занято», оплата услышала и списала. Главного нет.

**Оркестрация.** Есть ведущий, он помнит, на каком шаге каждая покупка, и раздаёт команды.

::: q
? Семь шагов, три ветки, и начальник спрашивает: «на чём застрял заказ 41?» Что удобнее?
+ Оркестрация: ответ лежит в одной таблице
- Хореография: смотреть события всех семи сервисов
> Хореография хороша на двух-трёх шагах. Дальше ход дела нигде не записан целиком, он размазан по подпискам.
:::

::: trace Ведущий отменяет покупку
| Сага | Команда | Ответ |
```sql
select order_id, step, status from sagas where order_id = 41;
```
@ 1 | `41, 1, идёт` | места: занять 12 | занято
Состояние сначала записали, потом послали команду.
@ 1 | `41, 2, идёт` | оплата: списать, ключ `41-pay` | «недостаточно средств»
Банк отказал. Это не сбой, повторять незачем.
? Что теперь делать саге?
+ Записать «отменяем» и пройти шаги назад
- Повторять списание, пока у человека не появятся деньги
- Удалить строку
> Решение об отмене тоже надо записать: процесс могут убить и во время отмены.
@ 1 | `41, 1, отменяем` | места: отпустить 12 | отпущено
Отмена второго шага не нужна: денег он не взял.
@ 1 | `41, 0, отменена` | заказы: «отменён, причина» | готово
Человек видит причину, место снова в продаже.
:::

# code | Напиши ведущего
::: task cs
Допиши `RunAsync`. `state` это строка в базе, она переживает падение. Процесс могут убить в любой миг, после запуска `RunAsync` вызовут снова с той же `state`.

- Иди с того шага, на котором остановились. Сохраняй `state` после каждого шага.
- Шаг бросил `Refused`: это отказ. Запиши, что отменяем, и вызови `Undo` сделанных шагов **от последнего к первому**.
- Шаг бросил что-то другое: это сбой, а не отказ. Повторяй его через `pause` без предела: после десятого сбоя ты по-прежнему не знаешь, ушли деньги или нет.
- Одно исключение: `Killed` изображает убитый процесс. Его не лови, пусть летит наружу.
- `Undo` обязан получиться. Упал с любой ошибкой, даже с `Refused`: повторяй через `pause`.
- Отменяем уже после перезапуска: продолжай отмену, а не покупку.
- Верни `true`, если покупка прошла, и `false`, если отменена.
--- start
public class Refused(string why) : Exception(why);
public record Step(string Name, Func<Task> Do, Func<Task> Undo);
public class State { public int Done; public bool Undoing; }   // Done: сколько шагов сделано

public class Saga(List<Step> steps, Func<State, Task> save, Func<Task> pause)
{
    public async Task<bool> RunAsync(State state)
    {
        foreach (var step in steps) await step.Do();
        return true;
    }
}
--- solution
public class Refused(string why) : Exception(why);
public record Step(string Name, Func<Task> Do, Func<Task> Undo);
public class State { public int Done; public bool Undoing; }   // Done: сколько шагов сделано

public class Saga(List<Step> steps, Func<State, Task> save, Func<Task> pause)
{
    public async Task<bool> RunAsync(State state)
    {
        while (!state.Undoing && state.Done < steps.Count)
        {
            try { await UntilDone(steps[state.Done].Do, e => e is Refused); state.Done++; }
            catch (Refused) { state.Undoing = true; }
            await save(state);
        }
        while (state.Undoing && state.Done > 0)
        {
            await UntilDone(steps[state.Done - 1].Undo, _ => false);      // отмене отказать нельзя
            state.Done--;
            await save(state);
        }
        return !state.Undoing;
    }

    async Task UntilDone(Func<Task> action, Func<Exception, bool> final)
    {
        while (true)
        {
            try { await action(); return; }
            catch (Exception e) when (e is not Killed && !final(e)) { await pause(); }
        }
    }
}
--- tests
List<string> log = []; (int, bool) disk = (0, false); int killAt = -1, moves = 0, pauses = 0;
void Tick() { if (moves++ == killAt) throw new Killed(); }
Step S(string n, Func<int, Exception?>? fail = null, Func<int, Exception?>? undoFail = null) { int a = 0, u = 0; return new(n, () => { Tick(); if (fail?.Invoke(++a) is { } e) throw e; log.Add("+" + n); Tick(); return Task.CompletedTask; }, () => { Tick(); if (undoFail?.Invoke(++u) is { } e) throw e; log.Add("-" + n); Tick(); return Task.CompletedTask; }); }
Saga New(params Step[] s) => new([.. s], st => { Tick(); disk = (st.Done, st.Undoing); return Task.CompletedTask; }, () => { if (++pauses > 60) throw new Killed(); return Task.CompletedTask; });
void Reset(int kill = -1) { log = []; disk = (0, false); killAt = kill; moves = 0; pauses = 0; }
async Task<string> Run(Saga s) { for (int life = 0; life < 5; life++) try { return (await s.RunAsync(new State { Done = disk.Item1, Undoing = disk.Item2 })).ToString(); } catch (Killed) { killAt = -1; if (pauses > 60) return "повторяет без конца"; } catch (Exception e) { return e.GetType().Name; } return "не закончилась"; }
Reset(); T.Equal("всё прошло", "True: +место +деньги +заказ", await Run(New(S("место"), S("деньги"), S("заказ"))) + ": " + string.Join(" ", log));
Reset(); T.Equal("банк отказал: место отпустили", "False: +место -место", await Run(New(S("место"), S("деньги", _ => new Refused("нет денег")), S("заказ"))) + ": " + string.Join(" ", log));
Reset(); T.Equal("отказ на третьем: назад с конца", "False: +место +деньги -деньги -место", await Run(New(S("место"), S("деньги"), S("заказ", _ => new Refused("концерт отменён")))) + ": " + string.Join(" ", log));
Reset(); T.Equal("сбой банка: повторили, а не отменили", "True: +место +деньги +заказ", await Run(New(S("место"), S("деньги", n => n < 13 ? new TimeoutException() : null), S("заказ"))) + ": " + string.Join(" ", log)); T.Equal("с паузой перед каждым повтором", 12, pauses);
Reset(); T.Equal("отмена удалась с девятого раза, среди ответов был и отказ", "False: +место -место", await Run(New(S("место", null, n => n < 9 ? n % 2 == 0 ? new Refused("касса закрыта") : new IOException() : null), S("деньги", _ => new Refused("нет")))) + ": " + string.Join(" ", log));
Reset(); T.Equal("отказ на первом: отменять нечего", "False: ", await Run(New(S("место", _ => new Refused("занято")), S("деньги"))) + ": " + string.Join(" ", log));
string Bare(string path) => string.Join(" ", path.Split(' ', StringSplitOptions.RemoveEmptyEntries).Aggregate(new List<string>(), (l, x) => { if (l.LastOrDefault() != x) l.Add(x); return l; }));
List<string> wrong = []; for (int k = 0; k < 14; k++) { Reset(k); var r = await Run(New(S("место"), S("деньги"), S("заказ"))) + ": " + Bare(string.Join(" ", log)); if (r != "True: +место +деньги +заказ") wrong.Add($"падение {k}: {r}"); }
T.Check("убит в любом месте покупки, доделал", wrong.Count == 0, wrong.FirstOrDefault() ?? "");
wrong = []; for (int k = 0; k < 16; k++) { Reset(k); var r = await Run(New(S("место"), S("деньги"), S("заказ", _ => new Refused("отменён")))) + ": " + Bare(string.Join(" ", log)); if (r != "False: +место +деньги -деньги -место") wrong.Add($"падение {k}: {r}"); }
T.Check("убит в любом месте отмены, вернул всё", wrong.Count == 0, wrong.FirstOrDefault() ?? "");
public class Killed() : Exception("процесс убит");
--- bad
public class Refused(string why) : Exception(why);
public record Step(string Name, Func<Task> Do, Func<Task> Undo);
public class State { public int Done; public bool Undoing; }
public class Saga(List<Step> steps, Func<State, Task> save, Func<Task> pause)
{
    public async Task<bool> RunAsync(State state)
    {
        while (state.Done < steps.Count)
            try { await steps[state.Done].Do(); state.Done++; await save(state); }
            catch (Refused) { while (state.Done > 0) { await steps[state.Done - 1].Undo(); state.Done--; await save(state); } return false; }
            catch (Exception e) when (e is not Killed) { await pause(); }
        return true;
    }
}
--- bad
public class Refused(string why) : Exception(why);
public record Step(string Name, Func<Task> Do, Func<Task> Undo);
public class State { public int Done; public bool Undoing; }
public class Saga(List<Step> steps, Func<State, Task> save, Func<Task> pause)
{
    public async Task<bool> RunAsync(State state)
    {
        while (!state.Undoing && state.Done < steps.Count) { try { await steps[state.Done].Do(); state.Done++; } catch (Exception e) when (e is not Killed) { state.Undoing = true; } await save(state); }
        while (state.Undoing && state.Done > 0) { await steps[state.Done - 1].Undo(); state.Done--; await save(state); }
        return !state.Undoing;
    }
}
--- bad
public class Refused(string why) : Exception(why);
public record Step(string Name, Func<Task> Do, Func<Task> Undo);
public class State { public int Done; public bool Undoing; }   // Done: сколько шагов сделано

public class Saga(List<Step> steps, Func<State, Task> save, Func<Task> pause)
{
    public async Task<bool> RunAsync(State state)
    {
        while (!state.Undoing && state.Done < steps.Count)
        {
            try { await UntilDone(steps[state.Done].Do, e => e is Refused); state.Done++; }
            catch (Refused) { state.Undoing = true; }
            await save(state);
        }
        while (state.Undoing && state.Done > 0)
        {
            await UntilDone(steps[state.Done - 1].Undo, _ => false);      // отмене отказать нельзя
            state.Done--;
            await save(state);
        }
        return !state.Undoing;
    }

    async Task UntilDone(Func<Task> action, Func<Exception, bool> final)
    {
        for (int n = 1; ; n++)
        {
            if (n > 5) throw new Refused("надоело");
            try { await action(); return; }
            catch (Exception e) when (e is not Killed && !final(e)) { await pause(); }
        }
    }
}
--- hint
Два цикла: первый идёт вперёд, пока не отменяем, второй назад, пока отменяем. После перезапуска `state` сама приведёт в нужный.
--- hint
Повтор до победы нужен и шагу, и его отмене. Вынеси его в общий метод. Разница одна: шагу могут отказать, а отмене нет.
:::

В проверках процесс убивают в каждом возможном месте. Шаг при этом может выполниться дважды: его сделали, а записать не успели. Поэтому **каждый шаг обязан терпеть повтор**. Для денег это ключ идемпотентности, для места `on conflict do nothing`.

И опоздание тоже. Ты бросил ждать «занять», повторил, банк отказал, место отпустили. И тут до сервиса мест доходит самый первый запрос. Место занято навсегда, а покупки давно нет. Спасает одно из двух: сервис мест помнит, что покупка 41 отменена, и больше её не слушает, или бронь сама сгорает через десять минут.

::: note Готовые ведущие
Свою таблицу состояний пишут, когда шагов мало. Дальше берут MassTransit: там сага это описанный тобой автомат, который двигают сообщения. Или Temporal: там ведущий это обычный метод на C#, а после падения он продолжается с той же строки.
:::

# stuck | Когда не сходится
Отмена тоже может не получиться: банк не принимает возврат, карта закрыта. Повторы идут третий час.

::: q
? Что должна сделать сага, у которой не проходит возврат?
+ Продолжать повторять редко и позвать человека
- Считаться отменённой, а деньги вернёт поддержка
- Удалить запись
> Деньги чужие, забыть их нельзя. Состояние «нужна помощь» и оповещение: таких случаев единицы, человек разберётся за минуту, если узнает.
:::

::: q
? За чем следить у саг?
+ Сколько незавершённых и сколько минут самой старой
- За числом событий и за временем ответа каждого шага
- За процессором
> Самая старая незавершённая покупка: одно число, которое ловит любую поломку.
:::

И последняя сеть под канатом: **сверка**. Раз в сутки сравнивают списания банка с заказами. Она найдёт то, что проглядели все остальные.

::: explain
? Объясни на собеседовании: «Как сделать покупку, если места, деньги и заказы в разных сервисах?»
* общей транзакции нет, делаем сагу: шаги и обратные действия
* состояние записываем после каждого шага, чтобы продолжить после падения; шаг могут повторить
* шаги идемпотентны, у денег ключ
* отказ ведёт к отмене, сбой к повтору
* порядок: сначала то, что легко отменить
* следим за самой старой незавершённой, раз в день сверка
> Общей транзакции на три базы не будет, поэтому беру сагу с ведущим. Он хранит в своей таблице, на каком шаге покупка: занять место, списать деньги, подтвердить. Перед каждым шагом и после него состояние записано, и после падения он продолжит. Шаг может повториться, поэтому места занимаем через уникальный ключ, а в банк шлём ключ идемпотентности. Если банк отказал, идём назад и отпускаем место. Если банк не ответил, повторяем. Слежу за возрастом самой старой незавершённой покупки, а ночью сверяю списания с заказами.
:::

# quiz | Квиз
::: quiz
? Чем обратное действие отличается от `rollback`?
+ Это новая операция, и первая успела стать видна всем
- Ничем: в обоих случаях всё становится как было
- Оно быстрее
> Между ними другие уже могли увидеть место занятым.

? Банк ответил «недостаточно средств». Что делать саге?
+ Отменять сделанные шаги
- Повторять списание
- Ждать
> Это ответ, а не сбой.

? Банк не ответил вовсе. Что делать?
+ Повторить с тем же ключом
- Отменять
  > Деньги могли списаться. Отменишь, не зная этого, и потеряешь их.
- Считать оплаченным
> «Не знаю» лечится повтором или запросом статуса.

? Почему шаг может выполниться дважды?
+ Процесс упал после шага, но до записи о нём
- Из-за ошибки в базе: она записала состояние дважды
- Так задумано для надёжности
> Записать шаг и отметку одной операцией можно только в одной базе.

? Какой шаг ставить последним?
+ Тот, который нельзя отменить
- Самый быстрый
- Оплату
> Письмо с билетом обратно не попросишь.
:::

# more | Куда копать дальше
::: sources
видео | англ | Caitie McCaffrey, «Applying the Saga Pattern» | https://www.youtube.com/watch?v=xDuwrtwYHu8 | Доклад, после которого сага становится простой.
статья | англ | Chris Richardson, «Saga» | https://microservices.io/patterns/data/saga.html | Два вида, схемы и чем платим.
документация | рус | Microsoft, «Шаблон Saga» | https://learn.microsoft.com/ru-ru/azure/architecture/patterns/saga | Разбор аномалий и как их прятать.
статья | англ | Garcia-Molina, Salem, «Sagas» | https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf | Первая статья, 1987 год, читается легко.
статья | англ | Temporal, «Saga pattern made easy» | https://temporal.io/blog/saga-pattern-made-easy | Как это выглядит, когда состояние хранит движок.
:::
