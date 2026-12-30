// Сценарии сайта на собранном dist/, без заголовков и из подпапки, как на GitHub Pages. Номера A… из CONTRACT-K1.md.
import fs from 'node:fs';
import path from 'node:path';
import { finish, must, open, ready, saved, scenario, site, write, lesson } from './ui-kit.mjs';
import { every, judge } from '../src/blocks/design.model.ts';
import course from '../content/course.mjs';

const soon = course.flatMap((t) => t.chapters).find((c) => !fs.existsSync(path.resolve(import.meta.dirname, `../content/lessons/${c.id}.md`)))?.id; // первая ненаписанная глава, если такие ещё есть

const all = [
  scenario('A2 бесконечный цикл снимается, вывод до него виден, следующий запуск работает', async () => {
    const p = await open('#/lesson/race/lost');
    await write(p, 'Console.WriteLine("до цикла");\nwhile (true) { }'); await p.getByRole('button', { name: 'Запустить' }).click();
    await p.getByText('Программа не закончилась за 10 секунд').waitFor({ timeout: 30000 }); must((await p.locator('.console').innerText()).includes('до цикла'), 'нет вывода до цикла');
    await write(p, 'Console.WriteLine(6 * 7);'); await p.getByRole('button', { name: 'Запустить' }).click(); await p.locator('.console', { hasText: '42' }).waitFor({ timeout: 20000 });
  }),
  scenario('A2 взаимная блокировка снимается', async () => {
    const p = await open('#/lesson/race/lost');
    await write(p, 'var a = new object(); var b = new object(); using var both = new Barrier(2);\nvoid Go(object x, object y) { lock (x) { both.SignalAndWait(); lock (y) { } } }\nvar t1 = new Thread(() => Go(a, b)); var t2 = new Thread(() => Go(b, a));\nt1.Start(); t2.Start(); Console.WriteLine("ждём"); t1.Join(); t2.Join(); Console.WriteLine("дождались");');
    await p.getByRole('button', { name: 'Запустить' }).click(); await p.getByText('Программа не закончилась за 10 секунд').waitFor({ timeout: 30000 });
    const out = await p.locator('.console').innerText(); must(out.includes('ждём') && !out.includes('дождались'), out);
  }),
  scenario('A3 ошибка компиляции показана на своей строке', async () => {
    const p = await open('#/lesson/race/lost');
    await write(p, 'int a = 1;\nint b = "два";\nConsole.WriteLine(a + b);'); await p.getByRole('button', { name: 'Запустить' }).click();
    await p.locator('.errors', { hasText: 'Строка 2' }).waitFor({ timeout: 20000 }); must(await p.locator('.cm-lintRange-error').count() === 1, 'ошибка не подчёркнута');
  }),
  scenario('Задание C#: заготовка не проходит, решение засчитано и сохранено', async () => {
    const p = await open('#/lesson/race/fix'); await p.getByRole('button', { name: 'Проверить' }).click(); await p.locator('.checks .no').first().waitFor({ timeout: 25000 });
    await p.getByRole('button', { name: 'Подсказка' }).click(); await p.getByRole('button', { name: 'Ещё подсказка' }).click(); await p.getByRole('button', { name: 'Показать решение' }).click();
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../content/lessons/race.md'), 'utf8').split('--- solution\n')[1].split('--- tests')[0];
    await write(p, src); await p.getByRole('button', { name: 'Проверить' }).click(); await p.getByText('Решено.', { exact: true }).waitFor({ timeout: 25000 });
    await p.waitForTimeout(500); must((await saved(p)).done['race/fix/task1'], 'не сохранено');
    await p.reload(); await p.locator('.badge', { hasText: 'решено' }).waitFor(); must((await p.locator('.cm-content').first().innerText()).includes('lock (gate)'), 'черновик потерян');
  }),
  scenario('Задание SQL: ошибка на месте, решение засчитано', async () => {
    const p = await open('#/lesson/indexes/create'); await p.getByRole('button', { name: 'Проверить' }).click(); await p.locator('.output .bad-text').waitFor({ timeout: 30000 });
    await write(p, 'create index orders_user on orders (user_id);'); await p.getByRole('button', { name: 'Проверить' }).click(); await p.getByText('Решено.', { exact: true }).waitFor({ timeout: 30000 });
    await p.getByRole('button', { name: 'Вернуть запрос и базу' }).click(); must((await p.locator('.cm-content').innerText()).includes('orders ()'), 'заготовка не вернулась');
  }),
  scenario('Симулятор: ручной порядок засчитан, показ готового порядка нет', async () => {
    const p = await open('#/lesson/race/three'), step = (n) => p.locator('.thread .step').nth(n);
    await p.getByRole('button', { name: 'Перебрать все порядки' }).click(); await p.locator('.outcomes button', { hasText: 'sold = 1' }).click(); await p.locator('.verdict', { hasText: 'sold = 1' }).waitFor({ timeout: 8000 });
    must(!(await p.locator('.goal .badge').count()), 'засчитан чужой показ'); await p.getByRole('button', { name: 'Сначала' }).click();
    for (const n of [0, 1, 0, 0, 1, 1]) await step(n).click(); await p.locator('.goal .badge').waitFor();
  }),
  scenario('Дерево, порядок шагов, поиск ошибки, объяснение', async () => {
    const p = await open('#/lesson/indexes/tree');
    for (let level = 0; level < 3; level++) { const page = p.locator('.tree .page').nth(level); for (let i = 3; i >= 0; i--) { await page.locator('button').nth(i).click(); if (await page.locator('.on').count()) break; } }
    await p.locator('.goal .badge').waitFor();
    await p.goto(site.url + '#/lesson/race/seat'); await p.locator('.lines button').nth(7).click(); await p.getByText('Не строка 8').waitFor(); await p.locator('.lines button').nth(4).click(); await p.getByText('Она.', { exact: true }).waitFor();
    await p.goto(site.url + '#/lesson/race/say'); must(await p.getByRole('button', { name: 'Сверить' }).isDisabled(), 'сверка открыта без текста');
    await p.getByLabel('Твоё объяснение').fill('Это три действия: прочитать, прибавить, записать. Между ними успевает другой поток.'); await p.getByRole('button', { name: 'Сверить' }).click(); await p.getByText('Отметь, что прозвучало').waitFor();
    for (const t of ['Поток А проверяет', 'Поток Б проверяет', 'Поток А списывает', 'Поток Б списывает']) await p.locator('.pick', { hasText: t }).click();
    await p.getByRole('button', { name: 'Проверить' }).click(); await p.locator('.answer', { hasText: 'Верно.' }).waitFor();
  }),
  scenario('A8 квиз, запись в повторение, ответ в повторении двигает срок', async () => {
    const p = await open('#/lesson/race/quiz'), lesson = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../src/generated/lessons/race.json'), 'utf8')), list = lesson.steps.find((s) => s.id === 'quiz').blocks.find((b) => b.kind === 'quiz').list;
    const strip = (h) => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    for (const [i, q] of list.entries()) for (const o of q.options.filter((x) => (i === 1 ? !x.ok : x.ok))) await p.locator('.quiz > ol > li').nth(i).locator('.option').filter({ has: p.locator(`xpath=.//span/span[1][normalize-space(.)=${JSON.stringify(strip(o.text)).replace(/\\"/g, "'")}]`) }).click();
    await p.getByRole('button', { name: 'Проверить квиз' }).click(); await p.getByText(`${list.length - 1} из ${list.length}`).waitFor(); await p.waitForTimeout(500);
    const s = await saved(p); must(Object.keys(s.review).length === list.length && Object.values(s.review).every((r) => r.box === 0), 'вопросы не ушли в повторение'); must(s.quiz.race === Math.round(((list.length - 1) / list.length) * 100), 'процент квиза');
    const key = `race/quiz/${list[0].key}`, q = await open('#/review', { state: { ...s, review: { [key]: { due: '2026-01-01', box: 1 } } } });
    for (const o of list[0].options.filter((x) => x.ok)) await q.locator('.option').filter({ hasText: strip(o.text) }).first().click();
    await q.getByRole('button', { name: 'Проверить' }).click(); await q.getByRole('button', { name: 'Закончить' }).click(); await q.getByText('На сегодня всё').waitFor(); await q.waitForTimeout(500); must((await saved(q)).review[key].box === 2, 'срок не сдвинулся');
  }),
  scenario('A9 прогресс: выгрузка, загрузка, чужой файл', async () => {
    const state = { theme: 'auto', done: { 'race/lost/predict1': 1 }, quiz: { race: 100 }, lessons: { race: 1 }, drafts: {}, review: {} }, p = await open('#/progress', { state });
    const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Сохранить в файл' }).click()]), data = await file.path();
    const q = await open('#/progress', { state: { ...state, quiz: {}, lessons: { indexes: 1, race: 1 } } }); await q.locator('input[type=file]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') }); await q.getByText('Это не файл прогресса').waitFor();
    must((await q.locator('.lead').innerText()).includes('Решено глав: 2'), 'чужой файл изменил прогресс');
    await q.locator('input[type=file]').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: fs.readFileSync(data) }); await q.getByText('Прогресс загружен').waitFor(); must((await q.locator('.lead').innerText()).includes('Решено глав: 1'), 'прогресс не тот'); await q.reload(); await q.getByText('Решено глав: 1').waitFor();
  }),
  scenario('A12 клавиатура: поиск, стрелки, запуск, выход из редактора', async () => {
    const [first, second] = lesson('race').steps, p = await open(`#/lesson/race/${first.id}`); await p.keyboard.press('ArrowRight'); await p.getByRole('heading', { level: 1, name: second.title }).waitFor(); await p.keyboard.press('ArrowLeft'); await p.getByRole('heading', { level: 1, name: first.title }).waitFor();
    await p.keyboard.press('/'); await p.keyboard.type('b-дерево'); await p.keyboard.press('Enter'); await p.getByRole('heading', { level: 1, name: 'Термины' }).waitFor();
    await p.goto(site.url + '#/lesson/race/lost'); await p.locator('.cm-content').click(); await p.keyboard.press('ControlOrMeta+Enter'); await p.locator('.console', { hasText: 'Продано' }).waitFor({ timeout: 20000 });
    await p.locator('.cm-content').click(); await p.keyboard.press('Escape'); await p.keyboard.press('Tab'); must(await p.evaluate(() => document.activeElement.textContent) === 'Запустить', 'Tab не вышел из редактора: ' + await p.evaluate(() => document.activeElement.className));
  }),
  scenario('Симуляторы Redis и Kafka: цели достижимы руками', async () => {
    const goals = async (p, n) => { await p.waitForFunction((n) => document.querySelectorAll('.goals li').length === n && document.querySelectorAll('.goals li.ok').length === n, n, { timeout: 8000 }); }, tab = (p, name) => p.locator('.sim .tabs button', { hasText: name }).first().click(), dial = (p, name, v) => p.locator('.sim .slider', { hasText: name }).locator('input').fill(String(v));
    let p = await open('#/lesson/producer/acks'); await p.getByRole('button', { name: 'Отправить сообщение' }).click(); await p.locator('.brokers button').first().click(); await p.getByText('пропали, ошибки никто не увидел').waitFor(); await tab(p, 'acks=all'); await p.locator('.brokers button').nth(1).click(); await p.locator('.brokers button').nth(2).click(); await p.getByRole('button', { name: 'Отправить сообщение' }).click(); await goals(p, 2);
    p = await open('#/lesson/log/key'); await tab(p, 'номер заказа'); await dial(p, 'Партиций', 4); await p.getByText('Добавить ещё одну').click(); await goals(p, 2);
    p = await open('#/lesson/consumer/case'); await dial(p, 'Обработчиков', 9); await dial(p, 'Партиций', 12); await dial(p, 'Обработчиков', 12); await goals(p, 2);
    p = await open('#/lesson/consumer/rebalance'); await tab(p, 'только переезжающие'); await tab(p, 'новый протокол'); await goals(p, 1);
    p = await open('#/lesson/dlq/rules'); await tab(p, 'повторять на месте'); await tab(p, 'банк лежит'); await tab(p, '3 попытки'); await goals(p, 2);
    for (const [lesson, names] of [['delivery/crash', ['сначала смещение', 'сначала работа', 'с таблицей inbox']], ['outbox/case', ['база, потом Kafka', 'Kafka, потом база', 'outbox']]]) { p = await open('#/lesson/' + lesson); for (const n of names) { await tab(p, n); for (const b of await p.locator('.code-steps button').all()) await b.click(); } await goals(p, 3); must(await p.locator('.code-steps .sad').count() === 0, 'в последнем варианте есть плохое место'); }
    p = await open('#/lesson/cluster/cluster'); for (const [i, k] of ['cart:{42}', 'cart:{42}:promo', 'user:{42}'].entries()) await p.locator('.slots input').nth(i).fill(k); await goals(p, 1);
    p = await open('#/lesson/ratelimit/case'); await dial(p, 'Первая пачка', 55); await dial(p, 'Вторая пачка', 60); await dial(p, 'Запросов в пачке', 10); await goals(p, 1);
    p = await open('#/lesson/stampede/case'); await dial(p, 'Запросов ключа', 2000); await tab(p, 'один на процесс'); await goals(p, 2);
  }),
  scenario('Симуляторы микросервисов: цели достижимы руками', async () => {
    const goals = async (p, n) => { await p.waitForFunction((n) => document.querySelectorAll('.goals li').length === n && document.querySelectorAll('.goals li.ok').length === n, n, { timeout: 8000 }); };
    const pick = (p, group, name) => p.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click();
    let p = await open('#/lesson/boundaries/draw'); const put = (m, s) => p.getByRole('button', { name: `${m}: сервис ${s}` }).click();
    await put('Каталог', 'Б'); await put('Места', 'В'); await put('Оплата', 'Г'); await p.locator('.verdict', { hasText: 'Распределённый монолит' }).waitFor(); for (const m of ['Каталог', 'Места', 'Оплата']) await put(m, 'А'); await put('Письма', 'Б'); await put('Отчёты', 'В'); await goals(p, 2);
    p = await open('#/lesson/sync-async/case'); const box = (name) => p.locator('.links > div', { hasText: name }); await box('Письма').getByText('Уронить').click(); await box('Бонусы').getByText('Уронить').click(); for (const n of ['Письма', 'Бонусы']) await box(n).getByRole('button', { name: 'событие' }).click(); await goals(p, 2);
    p = await open('#/lesson/resilience/case'); await p.locator('.sim .slider', { hasText: 'Повторов' }).locator('input').fill('3'); await pick(p, 'Защита', 'предохранитель'); await goals(p, 2);
    p = await open('#/lesson/saga/case'); for (const n of ['просто три вызова', 'с записью шага', 'с записью и ключом']) { await pick(p, 'Как написан код', n); for (const b of await p.locator('.code-steps button').all()) await b.click(); } await goals(p, 3);
    p = await open('#/lesson/kubernetes/case'); await pick(p, /livenessProbe/, 'сам и база'); await pick(p, /livenessProbe/, 'сам жив'); await pick(p, /readinessProbe/, 'сам жив'); await goals(p, 2);
  }),
  scenario('Симуляторы масштабирования: цели достижимы руками', async () => {
    const goals = async (p, n) => { await p.waitForFunction((n) => document.querySelectorAll('.goals li').length === n && document.querySelectorAll('.goals li.ok').length === n, n, { timeout: 8000 }); }, dial = (p, name, v) => p.locator('.sim .slider', { hasText: name }).locator('input').fill(String(v));
    const pick = (p, group, name) => p.getByRole('group', { name: group }).getByRole('button', { name, exact: true }).click();
    let p = await open('#/lesson/latency/queue').then(async (x) => { if (!(await x.locator('.sim').count())) await x.goto(site.url + '#/lesson/latency/' + lesson('latency').steps.find((s) => s.blocks.some((b) => b.name === 'queue')).id); return x; });
    await pick(p, 'Дела', 'разные, в среднем 10 мс'); await dial(p, 'Нагрузка', 98); await pick(p, 'Дела', 'одно из ста по 200 мс'); await dial(p, 'Нагрузка', 90); await pick(p, 'Обработчиков (нагрузка на каждого та же)', '8'); await pick(p, 'Дела', 'разные, в среднем 10 мс'); await goals(p, 2);
    const at = (id, sim) => open(`#/lesson/${id}/${lesson(id).steps.find((s) => s.blocks.some((b) => b.name === sim)).id}`);
    p = await at('balancing', 'balance'); await pick(p, 'Кому отдать запрос', 'самому свободному'); await pick(p, 'Сервер 1', 'мгновенно отвечает 500'); await pick(p, 'Выводить того, кто ошибается', 'да, на 30 секунд'); await pick(p, 'Сервер 1', 'впятеро медленнее'); await goals(p, 3);
    p = await at('replication', 'reads'); await dial(p, 'Копия Б отстаёт', 5); await pick(p, 'Откуда читаем', 'копия не старше моей записи'); await goals(p, 2);
    p = await at('sharding', 'ring'); await dial(p, 'Было серверов', 9); await pick(p, 'Как выбираем сервер для ключа', 'кольцо'); await pick(p, 'Точек на кольце у каждого сервера', '200'); await goals(p, 2);
    p = await at('consensus', 'raft'); for (const n of [1, 2]) await pick(p, `Где узел ${n}`, 'справа'); await p.getByRole('button', { name: 'Записать справа' }).click(); await p.getByRole('button', { name: 'Записать слева' }).click(); for (const n of [1, 2]) await pick(p, `Где узел ${n}`, 'слева'); for (const n of [3, 4, 5]) await pick(p, `Где узел ${n}`, 'упал'); await goals(p, 3);
    p = await at('backpressure', 'shed'); await dial(p, 'Приходит', 200); await pick(p, 'Что делать с лишними', 'короткая очередь, покупки вперёд'); await goals(p, 2);
    p = await at('capacity', 'plan'); await dial(p, 'Людей в день', 2); await dial(p, 'Запросов на человека', 10); await dial(p, 'Пик выше', 30); await dial(p, 'Процессора на запрос', 1); await dial(p, 'Людей в день', 3); await goals(p, 2);
  }),
  scenario('Диагностика: прервать, вернуться, увидеть пробелы; главы не закрыты', async () => {
    const list = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../src/generated/check.json'), 'utf8')), p = await open('#/check'), weak = list[4].track;
    const reply = async (x, know) => { if (!know) return p.getByRole('button', { name: 'Не знаю' }).click(); if (x.q.options) { const n = await p.locator('.option').evaluateAll((els, html) => { const d = document.createElement('div'); d.innerHTML = html; return els.findIndex((e) => e.textContent === d.textContent); }, x.q.options.find((o) => o.ok).text); await p.locator('.option input').nth(n).check(); } else await p.locator('.field').fill(x.q.answer.replace(/ ±.*/, '')); await p.getByRole('button', { name: 'Ответить' }).click(); await p.locator('.answer .ok-text').waitFor(); };
    for (const [i, x] of list.entries()) {
      if (i === 6) { await p.waitForTimeout(400); await p.reload(); await p.getByText('Вопрос 7 из 40').waitFor(); }
      await reply(x, x.track !== weak); await p.getByRole('button', { name: i < 39 ? 'Дальше' : 'Показать, где пробелы' }).click();
    }
    await p.getByText('Верно 36 из 40').waitFor(); must(await p.locator('.advice li').count() === 10 && await p.locator('.advice li.weak').count() === 1 && (await p.locator('.advice li').first().getAttribute('class')) === 'weak', 'порядок разделов');
    await p.waitForTimeout(400); const s = await saved(p); must(Object.keys(s.check).length === 40 && !Object.keys(s.lessons).length && !Object.keys(s.done).length, 'диагностика закрыла главу');
    await p.goto(site.url + '#/'); await p.locator('.hero .btn.primary', { hasText: 'Начать' }).waitFor(); must((await p.locator('.hero .btn.primary').getAttribute('href')) === '#/lesson/' + list[4].chapter, 'главная не предлагает пробел'); must(!p.errors.length, p.errors[0]);
  }),
  scenario('Схемы system design: слабая ломается, крепкая засчитана, во всех главах', async () => {
    for (const c of ready) for (const step of lesson(c.id).steps) for (const b of step.blocks.filter((x) => x.kind === 'design')) {
      const all = every(b.choices), good = (p) => judge(b.cases, p).every((r) => r.ok), p = await open(`#/lesson/${c.id}/${step.id}`), box = p.locator('.design');
      const build = async (picks) => { for (const [i, ch] of b.choices.entries()) { const html = ch.options.find((o) => o.id === picks[ch.id]).text, set = box.locator('fieldset').nth(i), n = await set.locator('.option').evaluateAll((els, html) => { const d = document.createElement('div'); d.innerHTML = html; return els.findIndex((e) => e.textContent === d.textContent); }, html); await set.locator('.option input').nth(n).check(); } await box.getByRole('button', { name: 'Испытать схему' }).click(); };
      await build(all.find((x) => !good(x))); await box.getByText('Сломалось').waitFor(); must(await box.locator('.trials li.bad').count() > 0 && !(await box.locator('.badge').count()), c.id + ': слабая схема засчитана');
      await build(all.find(good)); await box.getByText('Выдержала все').waitFor(); await box.locator('.badge').waitFor(); must(await box.locator('.trials li.bad').count() === 0, c.id + ': испытания'); must(!p.errors.length, c.id + ': ' + p.errors[0]); await p.context().close();
    }
  }),
  scenario('Задание GraphQL: заготовка не проходит, решение засчитано, журнал обращений виден', async () => {
    const p = await open('#/lesson/gqlexec/tree'); await p.getByRole('button', { name: 'Запустить' }).first().click(); await p.locator('.output', { hasText: 'обращений' }).first().waitFor({ timeout: 15000 });
    const md = fs.readFileSync(path.resolve(import.meta.dirname, '../content/lessons/dataloader.md'), 'utf8'), at = md.indexOf('::: task gql'), step = md.slice(0, at).match(/^# \w+ \|/gm).at(-1).match(/\w+/)[0];
    const q = await open(`#/lesson/dataloader/${step}`), task = q.locator('.task').first(); await task.getByRole('button', { name: 'Проверить' }).click(); await task.locator('.checks .no').first().waitFor({ timeout: 15000 });
    await write(q, md.slice(at).split('--- solution\n')[1].split('\n---')[0], await q.locator('.cm-content').evaluateAll((all) => all.findIndex((x) => x.closest('.task')))); await task.getByRole('button', { name: 'Проверить' }).click(); await task.getByText('Решено.', { exact: true }).waitFor({ timeout: 15000 });
  }),
  scenario('Кнопки под редактором видны целиком и нажимаются, номера строк напротив строк', async () => {
    for (const [hash, w] of [['#/lesson/payments/ledger', 390], ['#/lesson/race/lost', 1280], ['#/lesson/indexes/slow', 390], ['#/lesson/ratelimit/log', 390], ['#/lesson/gqlexec/tree', 1280]]) {
      const p = await open(hash, { w }); await p.locator('.cm-content').first().waitFor(); await p.waitForTimeout(500);
      const bad = await p.evaluate(async () => { const out = []; for (const b of document.querySelectorAll('.pane .btn')) { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); for (const [x, y] of [[r.left + 8, r.top + 4], [r.right - 8, r.bottom - 4]]) if (!b.contains(document.elementFromPoint(x, y))) out.push(b.textContent + ' закрыта'); }
        for (const e of document.querySelectorAll('.cm-editor')) { e.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 300)); const g = [...e.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].filter((x) => x.style.visibility !== 'hidden'), l = [...e.querySelectorAll('.cm-line')]; for (let i = 0; i < Math.min(g.length, l.length); i++) if (Math.abs(g[i].getBoundingClientRect().top - l[i].getBoundingClientRect().top) > 2) { out.push('номер строки ' + (i + 1)); break; } } return out; });
      must(!bad.length, `${hash}: ${bad.join(', ')}`); await p.context().close();
    }
  }),
  scenario('Двойной щелчок по «Удалить прогресс» ничего не стирает', async () => {
    const p = await open('#/progress', { state: { theme: 'auto', done: { 'race/lost': 1 }, quiz: {}, lessons: { race: 1 }, drafts: {}, review: {}, check: {} } }); await p.getByRole('button', { name: 'Удалить прогресс' }).dblclick(); await p.waitForTimeout(400); must((await saved(p)).lessons.race, 'двойной щелчок стёр прогресс');
    const ask = p.getByRole('button', { name: 'Удалить прогресс', exact: true }); if (await ask.count()) { await ask.focus(); await p.keyboard.press('Enter'); await p.keyboard.press('Enter'); await p.waitForTimeout(400); must((await saved(p)).lessons.race, 'два Enter стёрли прогресс'); await ask.click(); }
    await p.getByRole('button', { name: 'Да, удалить прогресс' }).click(); await p.getByText('Прогресс удалён.').waitFor(); await p.waitForTimeout(400); must(!(await saved(p)).lessons.race, 'не удалилось');
  }),
  scenario('Число со словом это верный ответ, два числа нет', async () => {
    const list = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../src/generated/check.json'), 'utf8')), at = list.findIndex((x) => x.q.answer === '201');
    for (const [text, good] of [['201 запрос', true], [' 201 ', true], ['200 или 201', false], ['двести', false]]) { const p = await open('#/check', { state: { theme: 'auto', done: {}, quiz: {}, lessons: {}, drafts: {}, review: {}, check: Object.fromEntries(list.slice(0, at).map((x) => [x.chapter, 1])) } }); await p.locator('.field').fill(text); await p.getByRole('button', { name: 'Ответить' }).click(); await p.locator(`.answer .${good ? 'ok' : 'bad'}-text`).waitFor(); await p.context().close(); }
  }),
  scenario('Поиск понимает падежи и как говорят', async () => {
    const p = await open(); for (const [q, want] of [['дедлок', 'взаимная блокировка'], ['шардинг', 'Шардирование'], ['саги', 'Сага'], ['кеш', 'Кэш'], ['кубернетес', 'Kubernetes'], ['транзакция', 'изоляции'], ['кворум', 'Кворум']]) { await p.keyboard.press('/'); await p.locator('.search input').fill(q); await p.locator('#hits li', { hasText: want }).first().waitFor({ timeout: 3000 }); await p.keyboard.press('Escape'); await p.locator('.search').waitFor({ state: 'detached' }); }
  }),
  scenario('Термин открывается и закрывается', async () => { const p = await open('#/lesson/race/three'); await p.locator('.term').first().click(); await p.locator('.term-card:popover-open', { hasText: 'Двое прочитали' }).waitFor(); await p.keyboard.press('Escape'); must(!(await p.locator('.term-card:popover-open').count()), 'не закрылся'); }),
  scenario('Главная: перегрузка и починка', async () => {
    const p = await open(); await p.locator('.slider input').fill('4'); await p.getByText('Продажа встала').waitFor(); for (const b of await p.locator('.fixes input').all()) await b.check(); await p.getByText('Система держит до').waitFor();
  }),
  scenario('Неизвестный адрес и будущая глава', async () => { const p = await open('#/lesson/nope'); await p.getByText('Такой главы нет').waitFor(); if (soon) { await p.goto(site.url + '#/lesson/' + soon); await p.getByText('Глава ещё пишется').waitFor(); } await p.goto(site.url + '#/%E0%A4%A'); await p.locator('.hero').waitFor(); must(!p.errors.length, p.errors.join('; ')); }),
  ...[[390, 'light'], [390, 'dark'], [1280, 'light'], [1280, 'dark']].map(([w, scheme]) => scenario(`A10 все страницы, ширина ${w}, ${scheme}: нет ошибок и прокрутки вбок`, async () => {
    const p = await open('#/', { w, scheme }), list = ['#/', '#/check', '#/review', '#/terms', '#/progress', ...ready.flatMap((c) => c.ready.steps.map((s) => `#/lesson/${c.id}/${s.id}`))], wide = [];
    for (const h of list) { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(120); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wide.push(h); }
    must(!wide.length, 'шире экрана: ' + wide.join(', ')); must(!p.errors.length, p.errors.join('; '));
  })),
];
await finish(all);
