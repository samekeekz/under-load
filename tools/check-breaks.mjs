// Поломки, которые уже находили: каждая здесь сценарием, чтобы не вернулась. Сайт собранный, как на GitHub Pages.
import { serve } from './serve.mjs';
import { browser, few, finish, lesson, must, open, saved, scenario, site, write } from './ui-kit.mjs';

const only = process.argv[2], press = (p, name) => p.getByRole('button', { name }).click();
const list = {
  'Печать ученика не прячет проваленные проверки': async () => {
    const p = await open('#/lesson/race/fix'), start = lesson('race').steps.find((s) => s.id === 'fix').blocks.find((b) => b.kind === 'task').start;
    must(start.includes('public bool TryBuy()\n    {'), 'заготовка изменилась'); await write(p, start.replace('public bool TryBuy()\n    {', 'public bool TryBuy()\n    {\n        Console.WriteLine("проверяю место");'));
    await press(p, 'Проверить'); await p.locator('.checks .no').first().waitFor({ timeout: 30000 }); must(!(await p.getByText('Решено.', { exact: true }).count()), 'сломанное решение засчитано');
    await p.getByText('Программа напечатала больше').waitFor();
  },
  'Длинное сообщение проверки не прячет следующие': async () => {
    const p = await open('#/lesson/metrics/squeeze'); await p.getByRole('region', { name: 'Задание с кодом' }).getByRole('button', { name: 'Проверить' }).click(); await p.locator('.checks .no', { hasText: '740 байт' }).waitFor({ timeout: 30000 }); must(!(await p.getByText('Решено.', { exact: true }).count()), 'сломанное решение засчитано');
  },
  'Десятки тысяч потоков подряд не вешают страницу': async () => {
    const p = await open('#/lesson/race/lost'); await write(p, 'for (int r = 0; r < 2500; r++) { var t = Enumerable.Range(0, 4).Select(_ => new Thread(() => { })).ToArray(); foreach (var x in t) x.Start(); foreach (var x in t) x.Join(); }\nConsole.WriteLine("готово");');
    for (let k = 0; k < 6; k++) { await press(p, 'Запустить'); await p.waitForTimeout(150); await p.locator('.console', { hasText: 'готово' }).waitFor({ timeout: 25000 }); }
  },
  'Забытый цикл в фоне не копится, вывод в чужой запуск не попадает': async () => {
    const p = await open('#/lesson/race/lost');
    for (let k = 0; k < 8; k++) { await write(p, `_ = Task.Run(() => { while (true) { } });\n_ = Task.Run(async () => { await Task.Delay(300); Console.WriteLine("из прошлого"); });\nConsole.WriteLine("запуск ${k}");`); await press(p, 'Запустить'); await p.locator('.console', { hasText: `запуск ${k}` }).waitFor({ timeout: 25000 }); }
    await p.getByText('её потоки ещё работали').waitFor(); await write(p, 'Thread.Sleep(900); Console.WriteLine("чисто");'); await press(p, 'Запустить'); await p.locator('.console', { hasText: 'чисто' }).waitFor({ timeout: 25000 }); must(!(await p.locator('.console').innerText()).includes('прошлого'), 'вывод прошлого запуска');
  },
  // Сначала прогрев: девять секунд отводятся падению, а не первому запуску .NET на занятом компьютере.
  'Падение в потоке названо падением, а не зависанием': async () => {
    const p = await open('#/lesson/race/lost'); await write(p, 'Console.WriteLine("прогрев");'); await press(p, 'Запустить'); await p.locator('.console', { hasText: 'прогрев' }).waitFor({ timeout: 60000 });
    for (const [code, text] of [['var t = new Thread(() => throw new InvalidOperationException("бум")); t.Start(); t.Join(); Thread.Sleep(3000);', 'InvalidOperationException: бум'], ['Environment.Exit(3);', 'Environment.Exit']]) { await write(p, code); await press(p, 'Запустить'); await p.locator('.output .bad-text', { hasText: text }).waitFor({ timeout: 9000 }); }
    await write(p, 'Console.WriteLine(6 * 7);'); await press(p, 'Запустить'); await p.locator('.console', { hasText: '42' }).waitFor({ timeout: 20000 });
  },
  'Таймеры и Lock под спором потоков': async () => {
    const p = await open('#/lesson/race/lost'); await write(p, 'var g = new Lock(); int n = 0;\nawait Task.WhenAll(Enumerable.Range(0, 400).Select(i => Task.Run(async () => { for (int k = 0; k < 5; k++) { await Task.Delay(1 + i % 7); lock (g) n++; } })));\nConsole.WriteLine($"итого {n}");');
    for (let k = 0; k < 4; k++) { await press(p, 'Запустить'); await p.waitForTimeout(150); await p.locator('.console', { hasText: 'итого 2000' }).waitFor({ timeout: 15000 }); }
  },
  // В одиночку остановка занимает до 0,2 с; здесь запас на то, что все сценарии идут разом.
  'Остановить: кнопки сразу живые, C# и SQL работают дальше': async () => {
    const p = await open('#/lesson/race/lost'); await write(p, 'while (true) { }'); await press(p, 'Запустить'); await p.waitForTimeout(2500); await press(p, 'Остановить'); await p.locator('.btn[aria-disabled="false"]', { hasText: 'Запустить' }).waitFor({ timeout: 5000 }); must(!(await p.locator('.output .bad-text').count()), 'остановка показана ошибкой');
    await write(p, 'Console.WriteLine(6 * 7);'); await press(p, 'Запустить'); await p.locator('.console', { hasText: '42' }).waitFor({ timeout: 20000 });
    await p.goto(site.url + '#/lesson/indexes/create'); await write(p, 'select count(*) from generate_series(1, 200000000);'); await press(p, 'Запустить'); await p.waitForTimeout(4000); await press(p, 'Остановить'); await p.locator('.btn[aria-disabled="false"]', { hasText: 'Запустить' }).waitFor({ timeout: 5000 });
    await write(p, 'select 6 * 7 as x;'); await press(p, 'Запустить'); await p.locator('.result td', { hasText: '42' }).waitFor({ timeout: 25000 });
  },
  'SQL: одинаковые имена колонок, время и большие числа без искажений': async () => {
    const p = await open('#/lesson/indexes/create'); await write(p, "select 1 as id, 2 as id, timestamp '2026-01-01 10:00' as t, 9007199254740993::bigint as big, array[9007199254740993::bigint] as list, 1.10::numeric as money;"); await press(p, 'Запустить'); await p.locator('.result td').first().waitFor({ timeout: 30000 });
    const row = await p.locator('.result td').allInnerTexts(); must(row[0] === '1' && row[1] === '2' && row[2].startsWith('2026-01-01 10:00') && row[3] === '9007199254740993' && row[4].includes('9007199254740993') && row[5] === '1.10', row.join(' | '));
  },
  'Две вкладки: ни текст, ни решение не теряются': async () => {
    const a = await open('#/lesson/race/say'), b = await a.context().newPage(); await b.goto(site.url + '#/lesson/race/seat'); await b.waitForSelector('.lines button');
    const text = 'Это три действия: прочитать, прибавить, записать. Между ними успевает другой поток.', typing = a.getByLabel('Твоё объяснение').pressSequentially(text, { delay: 25 });
    await b.waitForTimeout(700); await b.locator('.lines button').nth(4).click(); await b.getByText('Она.', { exact: true }).waitFor(); await typing; await a.waitForTimeout(700);
    const s = await saved(a); must(await a.getByLabel('Твоё объяснение').inputValue() === text, 'текст на экране потерян'); must(Object.values(s.drafts).includes(text), 'текст не сохранён'); must(Object.keys(s.done).some((k) => k.startsWith('race/seat/bug')), 'решение потеряно');
  },
  'Место кончилось: предупреждение видно на любой странице': async () => {
    const p = await open('#/lesson/race/seat'); await p.evaluate(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'under-load.v1') throw new DOMException('x', 'QuotaExceededError'); return set.call(this, k, v); }; });
    await p.locator('.lines button').nth(4).click(); await p.locator('.alarm', { hasText: 'Прогресс не сохраняется' }).waitFor({ timeout: 3000 });
  },
  'Обрыв сети при загрузке C#: понятная ошибка, потом работает': async () => {
    const p = await open('#/lesson/race/lost'); for (const file of ['**/cs/index.html', '**/_framework/dotnet.js', '**/refs/*/System.Runtime.dll']) {
      await p.context().route(file, (r) => (file.includes('refs') ? r.fulfill({ status: 503, body: '' }) : r.abort())); await press(p, 'Запустить'); await p.locator('.output .bad-text', { hasText: 'Компилятор C# не загрузился' }).waitFor({ timeout: 20000 }); await p.context().unroute(file); }
    await press(p, 'Запустить'); await p.locator('.console', { hasText: 'Продано' }).waitFor({ timeout: 25000 });
  },
  'Среда .NET замерла или упала на старте: сайт сам берёт новую рамку': async () => {
    for (const [how, trick] of [['замерла', 'await new Promise(() => {});'], ['упала', "setTimeout(() => { throw new Error('unreachable'); }); await new Promise(() => {});"]]) {
      const p = await open('#/lesson/race/lost'); let asked = 0; await p.context().route('**/cs/main.js', async (r) => { asked++; const got = await r.fetch(), body = await got.text(); await r.fulfill({ response: got, body: asked > 1 ? body : body.replace("say({ cs: 'started' });", trick) }); });
      const from = Date.now(); await press(p, 'Запустить'); await p.locator('.console', { hasText: 'Продано' }).waitFor({ timeout: 30000 }); must(asked === 2, `${how}: рамок ${asked}`); must(how === 'замерла' || Date.now() - from < 11000, `упала, а ждали ${Date.now() - from} мс`); must(!(await p.getByText('Проверь интернет').count()), 'сайт винит интернет'); await p.context().close();
    }
  },
  'Большой файл затих на полпути: дозагрузился сам': async () => {
    const own = await serve(); own.stall.set('System.Private.CoreLib', 1); own.stall.set('pglite', 1);
    try { const c = await browser.newContext(), p = await c.newPage(); await p.goto(own.url + '#/lesson/race/lost'); await p.waitForFunction('crossOriginIsolated && document.querySelector("h1")'); await press(p, 'Запустить'); await p.locator('.console', { hasText: 'Продано' }).waitFor({ timeout: 40000 });
      await p.goto(own.url + '#/lesson/indexes/create'); await p.getByRole('heading', { level: 1, name: lesson('indexes').steps.find((s) => s.id === 'create').title }).waitFor(); await write(p, 'select 6 * 7 as x;'); await press(p, 'Запустить'); await p.locator('.result td', { hasText: '42' }).waitFor({ timeout: 40000 }); must([...own.stall.values()].every((n) => !n), 'обрыва не было, сценарий ничего не проверил'); await c.close();
    } finally { own.close(); }
  },
  'Остановить во время загрузки C#: кнопки не умирают': async () => {
    const p = await open('#/lesson/race/lost'); let n = 0; await p.context().route('**/_framework/*.wasm', async (r) => { await new Promise((f) => setTimeout(f, 150 * ++n)); await r.continue().catch(() => {}); });
    await press(p, 'Запустить'); await p.getByText(/Загружаю компилятор C#/).first().waitFor({ timeout: 20000 }); await press(p, 'Остановить'); await p.locator('.btn[aria-disabled="false"]', { hasText: 'Запустить' }).first().waitFor({ timeout: 1500 });
    for (let i = 0; i < 20; i++) { await p.waitForTimeout(150); must(await p.locator('.btn[aria-disabled="false"]', { hasText: 'Запустить' }).count(), `через ${i * 150} мс кнопка снова мёртвая`); }
    await press(p, 'Запустить'); await p.locator('.console', { hasText: 'Продано' }).waitFor({ timeout: 60000 });
  },
  'Квиз: стрелка не уносит с начатых ответов; повторение без сети говорит об этом': async () => {
    const p = await open('#/lesson/race/quiz'); await p.locator('.quiz .option').first().click(); await p.locator('.quiz legend').first().click(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(300); must(p.url().endsWith('/quiz'), 'ушли из квиза');
    const q = await open('#/', { state: { theme: 'auto', done: {}, quiz: {}, lessons: {}, drafts: {}, review: { [`race/quiz/${lesson('race').steps.find((s) => s.id === 'quiz').blocks.find((b) => b.kind === 'quiz').list[0].key}`]: { due: '2026-01-01', box: 0 } } } });
    await q.context().route('**/assets/race-*.js', (r) => r.abort()); await q.evaluate(() => { sessionStorage.setItem('renewed', String(Date.now())); location.hash = '#/review'; }); await q.getByText('Вопрос не загрузился').waitFor({ timeout: 8000 });
  },
};
await browser.version(); await finish(few(Object.entries(list).filter(([name]) => !only || name.includes(only)).map(([name, run]) => () => scenario(name, run)), 4));
