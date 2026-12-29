import type { SqlResult } from './sql.worker';
import type { SqlCheck } from './plan';
import { Stopped } from './cs';
export type { SqlResult, Table } from './sql.worker';

const LIMIT_MS = 30_000, LOAD_MS = 300_000;
// База живёт, пока открыт блок: индекс, созданный в одном запуске, виден в следующем.
export class Sql {
  #worker?: Worker; #n = 0; #pending = new Set<(e: Error) => void>();
  constructor(readonly set: string, readonly before?: string) {}
  #ask(msg: object): Promise<SqlResult> {
    const w = (this.#worker ??= new Worker(new URL('./sql.worker.ts', import.meta.url), { type: 'module' })), id = ++this.#n;
    return new Promise((done, fail) => {
      const end = (f: () => void) => { clearTimeout(timer); this.#pending.delete(drop); w.removeEventListener('message', got); w.removeEventListener('error', bad); f(); };
      const drop = (e: Error) => end(() => fail(e));
      const lose = (text: string) => { drop(new Error(text)); this.close(); };
      let timer = setTimeout(() => lose('База загружается дольше пяти минут. Проверь интернет и запусти ещё раз.'), LOAD_MS); // сначала качаем сам Postgres
      const got = (e: MessageEvent) => {
        if (e.data.id !== id) return;
        if (e.data.ready) { clearTimeout(timer); timer = setTimeout(() => lose('Запрос шёл дольше 30 секунд, базу пришлось перезапустить.'), LIMIT_MS); }
        else if (e.data.fail) lose(`База не загрузилась: ${e.data.fail}. Проверь интернет и запусти ещё раз.`);
        else end(() => done(e.data.result));
      };
      const bad = () => lose('База не загрузилась. Проверь интернет и запусти ещё раз.');
      this.#pending.add(drop); w.addEventListener('message', got); w.addEventListener('error', bad);
      w.postMessage({ id, set: this.set, before: this.before, ...msg });
    });
  }
  run(sql: string) { return this.#ask({ op: 'run', sql }); }
  check(sql: string, check: SqlCheck) { return this.#ask({ op: 'check', sql, check }); }
  close() { this.#worker?.terminate(); this.#worker = undefined; for (const drop of [...this.#pending]) drop(new Stopped()); }
}
