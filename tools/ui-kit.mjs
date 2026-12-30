// Общее для проверок сайта в Chrome: сервер как у GitHub Pages, вкладка с чистым профилем, учёт итогов.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const root = path.resolve(import.meta.dirname, '..');
export const lesson = (id) => JSON.parse(fs.readFileSync(`${root}/src/generated/lessons/${id}.json`, 'utf8'));
export const ready = JSON.parse(fs.readFileSync(`${root}/src/generated/index.json`, 'utf8')).course.flatMap((t) => t.chapters).filter((c) => c.ready);
const LIMIT = +(process.env.LIMIT_MIN ?? 8); setTimeout(() => { console.log(`НЕТ: сценарии не уложились в ${LIMIT} мин`); process.exit(1); }, LIMIT * 60_000).unref();
export const site = await serve();
export const browser = await chromium.launch({ channel: 'chrome' });
const fails = []; let passed = 0;
export async function open(hash = '#/', { w = 1280, scheme = 'light', state } = {}) {
  const context = await browser.newContext({ viewport: { width: w, height: 850 }, colorScheme: scheme }), page = await context.newPage();
  page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && page.errors.push(m.text()));
  if (state) await page.addInitScript((s) => { if (!localStorage.getItem('under-load.v1')) localStorage.setItem('under-load.v1', s); }, JSON.stringify(state));
  await page.goto(site.url + hash); await page.waitForFunction('crossOriginIsolated && document.querySelector("h1")', null, { timeout: 60_000 });
  return page;
}
// Не больше шести сценариев сразу: на занятой машине двадцать семь вкладок не успевают даже открыться.
let free = 6; const queue = [];
const turn = () => (free > 0 ? (free--, Promise.resolve()) : new Promise((go) => queue.push(go))), pass = () => { const next = queue.shift(); if (next) next(); else free++; };
export async function scenario(name, run) { await turn(); try { await run(); passed++; console.log('ок  ' + name); } catch (e) { fails.push(name); console.log(`НЕТ ${name}: ${String(e.message).split('\n').slice(0, 3).join(' ')}`); } finally { pass(); } }
export const must = (ok, text) => { if (!ok) throw new Error(text); };
export const write = async (page, code, n = 0) => { const box = page.locator('.cm-content').nth(n); await box.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace'); await page.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, code); };
export const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('under-load.v1') ?? '{}'));
/** По нескольку сразу: полтора десятка вкладок с .NET разом душат машину, и сценарии падают по времени. */
export const few = (jobs, n) => { const left = [...jobs]; return Array.from({ length: n }, async () => { for (let job; (job = left.shift()); ) await job(); }); };
export async function finish(all) {
  await Promise.all(all); await browser.close(); site.close();
  console.log(`сценариев ${passed}, упало ${fails.length}`); process.exit(fails.length ? 1 : 0);
}
