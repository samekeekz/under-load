// C# на странице: рамка с .NET. Одна на всю вкладку. Зависшую, упавшую и распухшую убираем целиком и заводим новую.
import { judgeSource, type Rule } from './rules';

export interface Diagnostic { file: string; line: number; col: number; endLine: number; endCol: number; error: boolean; id: string; message: string }
export interface TestLine { name: string; ok: boolean; detail: string }
export interface CsResult { diagnostics: Diagnostic[]; output: string; cut?: boolean; tests: TestLine[]; error: string | null; compileMs: number; runMs: number; hung?: boolean; left?: boolean }
interface Api { run(code: string, tests?: string): Promise<string>; phase(): number; output(): string; checks(): string; crash(): string; megabytes(): number; threads(): number }

export const LIMIT_MS = 10_000;
const COMPILE_MS = 60_000, SILENCE_MS = 45_000;
const FULL_MB = 1600, WORN_MB = 600; // каждый созданный поток оставляет в среде около 50 КБ; у предела памяти она намертво вешает вкладку
export class Stopped extends Error {}
let frame: HTMLIFrameElement | undefined, booting: Promise<Api> | undefined, busy = Promise.resolve(), cancel: (() => void) | undefined;
const watchers = new Set<(part: number) => void>();

// Среда .NET с потоками изредка замирает или падает на старте, когда всё уже скачано: под перегрузкой до двух раз из ста. Тогда берём новую рамку.
const START_MS = [12_000, 25_000, 45_000];
class Stuck extends Error { constructor() { super('Компилятор C# скачался, но не запустился. Закрой лишние вкладки и запусти ещё раз.'); } }
let turn = 0; // рамку сменили: прежний запуск больше ничего не решает
function start(limit: number): Promise<Api> {
  return new Promise<Api>((done, fail) => {
    const el = (frame = document.createElement('iframe'));
    let watch = 0, full = false;
    const end = (f: () => void) => { clearTimeout(watch); removeEventListener('message', listen); f(); };
    const lost = (why: string) => end(() => fail(new Error(`Компилятор C# не загрузился: ${why}. Проверь интернет и запусти ещё раз.`)));
    const quiet = (loaded = false) => { clearTimeout(watch); watch = window.setTimeout(() => (loaded ? end(() => fail(new Stuck())) : lost('загрузка остановилась')), loaded ? limit : SILENCE_MS); };
    const listen = (e: MessageEvent) => {
      if (e.source !== el.contentWindow || !e.data?.cs) return;
      if (e.data.cs === 'progress' && e.data.part >= 1) full = true;
      if (e.data.cs === 'crashed') return full ? end(() => fail(new Stuck())) : undefined; // пока качаем, об ошибке скажет сама загрузка
      quiet(full && e.data.cs === 'progress');
      if (e.data.cs === 'progress') watchers.forEach((f) => f(e.data.part));
      else if (e.data.cs === 'ready') end(() => done((el.contentWindow as unknown as { cs: Api }).cs));
      else if (e.data.cs === 'failed') lost(e.data.message);
    };
    el.hidden = true; el.title = 'Исполнитель C#'; el.src = new URL('cs/index.html', document.baseURI).href;
    el.onload = () => { let title = ''; try { title = el.contentDocument?.title ?? ''; } catch { /* страница ошибки браузера */ } if (title !== el.title) lost('нет связи'); };
    addEventListener('message', listen); quiet(); document.body.append(el);
  });
}
async function boots(): Promise<Api> {
  if (!crossOriginIsolated) throw new Error('Браузер не дал странице потоки. Обнови страницу; если не помогло, открой сайт в обычном окне, не в приватном.');
  const mine = turn;
  for (let i = 0; ; i++) try { return await start(START_MS[i]); } catch (e) {
    if (mine !== turn) throw e;
    if (!(e instanceof Stuck) || i + 1 === START_MS.length) { stop(); throw e; }
    frame?.remove();
  }
}
export function boot(onProgress?: (part: number) => void): Promise<Api> {
  if (onProgress) watchers.add(onProgress);
  return (booting ??= boots()).finally(() => onProgress && watchers.delete(onProgress));
}
export function stop() { turn++; frame?.remove(); frame = undefined; booting = undefined; }
// Новую рамку готовим заранее, пока ученик читает результат.
const renew = () => { stop(); boot().catch(() => undefined); };
export const cancelRun = () => cancel?.();

const readChecks = (raw: string): TestLine[] => raw.split('\u0001').filter(Boolean).map((x) => { const [state, name, detail] = x.split('\u0002'); return { ok: state === 'ok', name, detail: detail ?? '' }; });
const pause = (ms: number) => new Promise<undefined>((r) => setTimeout(() => r(undefined), ms));

async function execute(code: string, tests: string | undefined, onProgress?: (part: number) => void): Promise<CsResult> {
  let stopped = false, wake = () => {};
  const halt = new Promise<undefined>((r) => { wake = () => r(undefined); });
  cancel = () => { stopped = true; wake(); };
  try {
    const api = await Promise.race([boot(onProgress), halt]);
    if (stopped || !api) throw new Stopped();
    const base = api.threads(), begun = performance.now(), answer = api.run(code, tests).catch(() => null);
    let started = 0;
    for (;;) {
      const got = await Promise.race([answer, pause(100), halt]);
      if (typeof got === 'string') {
        const { checks, busy: tasks, ...r } = JSON.parse(got), left = tasks > 0 || api.threads() > base + 12;
        if (left || api.megabytes() > WORN_MB) renew();
        return { ...r, tests: readChecks(checks), left };
      }
      const phase = api.phase(), now = performance.now();
      if (phase === 2 && !started) started = now;
      const seen = (extra: Partial<CsResult>): CsResult => { const r = { diagnostics: [], output: api.output(), tests: readChecks(api.checks()), error: null, compileMs: 0, runMs: Math.round(now - (started || begun)), ...extra }; renew(); return r; };
      if (stopped) { renew(); throw new Stopped(); }
      if (phase === 3 || got === null) return seen({ error: api.crash() || 'Среда .NET остановилась' });
      if (api.megabytes() > FULL_MB) return seen({ error: 'Программе не хватило памяти: создано слишком много потоков или объектов' });
      if (started ? now - started > LIMIT_MS : now - begun > COMPILE_MS) return seen({ hung: true });
    }
  } finally { cancel = undefined; if (onProgress) watchers.delete(onProgress); } // остановили во время загрузки: кнопкам о ней больше не сообщаем
}
export function runCs(code: string, tests?: string, onProgress?: (part: number) => void, rules?: Rule[]): Promise<CsResult> {
  // правила по коду показываем, только если до проверок дошло
  const next = busy.then(() => execute(code, tests, onProgress)).then((r) => (rules && r.tests.length ? { ...r, tests: [...r.tests, ...judgeSource(code, rules)] } : r));
  busy = next.then(() => undefined, () => undefined);
  return next;
}
// Задание решено, когда программа дошла до конца и все проверки зелёные.
export const solved = (r: CsResult) => !r.hung && !r.error && !r.diagnostics.some((d) => d.error) && r.tests.length > 0 && r.tests.every((t) => t.ok);
