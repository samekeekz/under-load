// Робот-ученик: проходит главы целиком и проверяет, что каждую можно закончить. node tools/check-walk.mjs [id …]
// Ответы берёт из урока, код из эталона. В симуляторе ищет цели наугад, но с постоянным зерном. Нужны Chrome и свежая сборка.
import fs from 'node:fs';
import { browser, lesson, ready, saved, site } from './ui-kit.mjs';

const only = process.argv.slice(2), queue = ready.filter((c) => !only.length || only.includes(c.id)).map((c) => c.id), report = [], KEY = 'under-load.v1';
const plain = (page, html) => page.evaluate((h) => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent; }, html);
const value = (q) => q.answer.replace(/ ±.*/, '');
async function choose(page, box, q) {
  if (!q.options) return box.locator('.field').fill(value(q));
  for (const o of q.options.filter((x) => x.ok)) { const text = await plain(page, o.text), at = await box.locator('.option').evaluateAll((els, t) => els.findIndex((e) => e.textContent === t), text); if (at < 0) throw new Error('нет варианта: ' + text.slice(0, 60)); await box.locator('.option input').nth(at).check(); }
}
// Настоящие события на настоящих кнопках и ручках, пока не появится отметка «получилось».
const explore = (box) => box.evaluate(async (el) => {
  const early = el.querySelectorAll('.goals li.ok').length, won = () => el.querySelector('.goal .badge'), end = Date.now() + 45_000; let h = 20261230, n = 0;
  const dice = (k) => { h = Math.imul(h ^ (h >>> 15), 2246822519) + 97; return (h >>> 0) % k; };
  while (!won() && Date.now() < end) {
    const all = [...el.querySelectorAll('.sim button:not(:disabled), .sim input:not(:disabled), .sim select')]; if (!all.length) break; const x = all[dice(all.length)];
    if (x.type === 'range') { const min = +x.min, max = +x.max, step = +x.step || 1, v = [min, max, min + step * dice(Math.floor((max - min) / step) + 1)][dice(3)]; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(x, v); x.dispatchEvent(new Event('input', { bubbles: true })); } else if (x.type !== 'text') x.click();
    n++; await new Promise((r) => setTimeout(r, n % 20 ? 0 : 15));
  }
  return { early, n, won: !!won(), left: [...el.querySelectorAll('.goals li:not(.ok)')].map((x) => x.textContent) };
});
async function block(page, b, box) {
  const press = (name) => box.getByRole('button', { name, exact: true }).click();
  switch (b.kind) {
    case 'predict': await choose(page, box, b.q); return press('Узнать, что будет');
    case 'q': await choose(page, box, b.q); return press('Проверить');
    case 'order': for (const item of b.items) { const text = await plain(page, item), at = await box.locator('.pick').evaluateAll((els, t) => els.findIndex((e) => e.textContent === t && e.getAttribute('aria-pressed') === 'false'), text); await box.locator('.pick').nth(at).click(); } return press('Проверить');
    case 'bug': return box.locator('.lines button').nth(b.rows[0] - 1).click();
    case 'explain': await box.locator('textarea').fill('Объясняю своими словами, как это устроено и почему ломается под нагрузкой.'); return press('Сверить');
    case 'trace': for (const [i, f] of b.frames.entries()) { if (f.q) { if (f.q.options) { const text = await plain(page, f.q.options.find((o) => o.ok).text), at = await box.locator('.option').evaluateAll((els, t) => els.findIndex((e) => e.textContent === t), text); await box.locator('.option').nth(at).click(); } else { await box.locator('.field').fill(value(f.q)); await press('Проверить'); } } if (i < b.frames.length - 1) await press('Дальше'); } return;
    case 'design': { const { every, judge } = await import('../src/blocks/design.model.ts'), good = every(b.choices).find((p) => judge(b.cases, p).every((r) => r.ok)); for (const [i, ch] of b.choices.entries()) { const text = await plain(page, ch.options.find((o) => o.id === good[ch.id]).text), set = box.locator('fieldset').nth(i), at = await set.locator('.option').evaluateAll((els, t) => els.findIndex((e) => e.textContent === t), text); await set.locator('.option input').nth(at).check(); } return press('Испытать схему'); }
    case 'task': { const cm = box.locator('.cm-content'); await cm.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace'); await page.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, b.solution); return press('Проверить'); }
    case 'sim': { if (!b.goal) return;
      if (b.name === 'interleave') { // порядок шагов берём из полного перебора модели
        const m = await import('../src/sims/interleave.model.ts'), list = b.params.programs ?? [b.params.program], name = b.params.in ?? list.find((n) => m.explore(m.PROGRAMS[n]).outcomes.some((o) => o.value === b.params.goal)), way = m.explore(m.PROGRAMS[name]).outcomes.find((o) => o.value === b.params.goal);
        if (!way) throw new Error('к цели нет ни одного порядка'); if (list.length > 1) await box.locator('.tabs button').nth(list.indexOf(name)).click();
        for (const x of way.example) await box.locator(`.thread.t${x.t}`).getByRole('button', { name: x.flush ? 'Буфер в память' : 'Сделать шаг' }).click(); return;
      }
      if (b.name === 'tx') { // порядок запросов берём из записи настоящей базы
        const { outcomes } = await import('../src/sims/tx.model.ts'), tape = JSON.parse(fs.readFileSync(new URL(`../content/tx/${b.params.scenario}.json`, import.meta.url), 'utf8')), list = tape.variants.filter((v) => !b.params.variants || b.params.variants.includes(v.id));
        for (const [id, kind, text] of b.params.goals) { const at = list.findIndex((v) => v.id === id), way = at >= 0 && outcomes(list[at]).list.find((o) => o.kind === kind)?.example; if (!way) throw new Error('к цели нет ни одного порядка: ' + text); await box.locator('.tabs button').nth(at).click(); for (const side of way) await box.locator(`.thread.t${side === 'A' ? 0 : 1} .step`).click(); }
        return;
      }
      if (b.name === 'slots') { for (const [i, k] of ['cart:{42}', 'cart:{42}:promo', 'user:{42}'].entries()) await box.locator('.slots input').nth(i).fill(k); return; }
      if (b.name === 'fsm') { // верная таблица та же, что в tests/sims.test.mjs
        const { EVENTS, naive, STATES } = await import('../src/sims/fsm.model.ts'), good = { new: ['paid', 'cancelled', 'cancelled', 'deny'], paid: ['same', 'refunded', 'same', 'used'], used: ['same', 'deny', 'same', 'deny'], cancelled: ['refunded', 'same', 'same', 'deny'], refunded: ['same', 'same', 'same', 'deny'] };
        for (const [i, from] of Object.keys(STATES).entries()) { await box.locator('.rules .tabs button').nth(i).click(); for (const [k, e] of Object.keys(EVENTS).entries()) if (good[from][k] !== naive[from][e]) await box.locator('.cells select').nth(k).selectOption(good[from][k]); }
        return;
      }
      const r = await explore(box); if (r.early) throw new Error(`целей взято до первого действия: ${r.early}`); if (!r.won) throw new Error(`за ${r.n} действий не взяты цели: ${r.left.join('; ') || 'без списка'}`); }
  }
}
async function walk(id) {
  const data = lesson(id), bad = [], context = await browser.newContext({ viewport: { width: 1280, height: 850 } }), page = await context.newPage(); page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => bad.push('ошибка страницы: ' + e.message)); page.on('console', (m) => m.type() === 'error' && bad.push('консоль: ' + m.text().slice(0, 160)));
  await page.goto(site.url + '#/'); await page.waitForFunction('crossOriginIsolated && document.querySelector("h1")', null, { timeout: 60_000 }); // первый заход перезагружает страницу ради потоков
  for (const s of data.steps) {
    await page.goto(`${site.url}#/lesson/${id}/${s.id}`); await page.getByRole('heading', { level: 1, name: await plain(page, s.title), exact: true }).waitFor({ timeout: 60_000 });
    for (const [i, b] of s.blocks.entries()) {
      const box = page.locator(`main > :nth-child(${i + 3})`), path = `${id}/${s.id}/${b.id}`, need = ['predict', 'q', 'task', 'order', 'bug', 'explain', 'trace', 'design'].includes(b.kind) || (b.kind === 'sim' && b.goal);
      try {
        if (b.kind === 'quiz') { for (const [k, q] of b.list.entries()) await choose(page, box.locator('.question').nth(k), q); await box.getByRole('button', { name: 'Проверить квиз' }).click(); await box.getByText('Квиз сдан.').waitFor(); }
        if (need) { await block(page, b, box); await page.waitForFunction(([k, p]) => JSON.parse(localStorage.getItem(k) ?? '{}').done?.[p], [KEY, path], { timeout: b.kind === 'task' ? 60_000 : 10_000 }); }
      } catch (e) { bad.push(`${path}: ${String(e.message).split('\n')[0]}`); if (await page.getByText('Страница не открылась').count()) await page.reload(); }
    }
    await page.locator('.next .btn').click(); await page.waitForTimeout(350);
  }
  const state = await saved(page); if (!state.lessons?.[id]) bad.push('глава не отмечена решённой'); if (!Object.keys(state.review ?? {}).length) bad.push('в повторение ничего не пришло');
  await context.close(); report.push([id, bad]); console.log(`${bad.length ? 'НЕТ' : 'ок '} ${id}${bad.map((x) => '\n      ' + x).join('')}`);
}
await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => { while (queue.length) { const id = queue.shift(); try { await walk(id); } catch (e) { report.push([id, [e.message]]); console.log(`НЕТ ${id}: ${String(e.message).split('\n')[0]}`); } } }));
await browser.close(); site.close(); const fail = report.filter(([, b]) => b.length).length; console.log(`глав ${report.length}, с бедой ${fail}`); process.exit(fail ? 1 : 0);
