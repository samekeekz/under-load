// Записывает ответы настоящего Postgres на все порядки шагов из tx-scenarios.mjs. Нужна пустая одноразовая база:
//   docker run -d --rm --name under-load-tx -e POSTGRES_PASSWORD=tx -p 127.0.0.1:15433:5432 postgres:18-alpine -c deadlock_timeout=80ms
//   node tools/record-tx.mjs [сценарий …]
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import scenarios from './tx-scenarios.mjs';

const at = process.env.TX_DB ?? 'postgres://postgres:tx@127.0.0.1:15433/postgres', only = process.argv.slice(2), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (v) => (v === null ? null : String(v)), brief = (r) => (r.command === 'SELECT' ? (r.rows.length ? r.rows.map((x) => x.map((v) => (v === null ? 'null' : v)).join(' | ')).join('; ') : 'нет строк') : r.command === 'UPDATE' || r.command === 'INSERT' ? `строк: ${r.rowCount}` : '');
const version = await (async () => { const c = new pg.Client(at); await c.connect(); const v = (await c.query('show server_version')).rows[0].server_version; await c.end(); return v.split(' ')[0]; })();

async function record(name, s) {
  const schema = 'tx_' + name, open = async () => { const c = new pg.Client(at); c.on('error', () => {}); await c.connect(); await c.query(`set client_min_messages = error; set search_path = ${schema}`); c.pid = (await c.query('select pg_backend_pid() p')).rows[0].p; return c; };
  const god = await open(), A = await open(), B = await open(), out = { version, names: s.names ?? ['Транзакция А', 'Транзакция Б'], variants: [] };
  // Один проход: choose(доступные, пройденный путь) решает, кто ходит. Возвращает путь и всё, что случилось после каждого шага.
  async function play(v, choose) {
    await god.query(`drop schema if exists ${schema} cascade; create schema ${schema}; ${s.setup}; ${v.before ?? 'select 1'}`);
    const side = { A: { c: A, steps: v.a, at: 0, vars: {} }, B: { c: B, steps: v.b, at: 0, vars: {} } }, trail = [], done = [];
    const settle = async (events) => {
      for (;;) { // ждём, пока каждый начатый запрос либо ответит, либо встанет в очередь за замком
        const open = Object.entries(side).filter(([, x]) => x.wait); if (!open.length) return;
        await sleep(2);
        const blocked = await Promise.all(open.map(async ([, x]) => (await god.query('select cardinality(pg_blocking_pids($1)) n', [x.c.pid])).rows[0].n > 0)); await sleep(1);
        for (const [k, x] of open) if (x.answer) { const { index, answer } = x; x.wait = x.answer = undefined; x.blocked = false; await finish(k, x, index, answer, events); }
        const still = Object.entries(side).filter(([, x]) => x.wait); if (!still.length) return;
        if (open.every(([, x], i) => !x.wait || blocked[i]) && still.length < 2) { for (const [k, x] of still) if (!x.blocked) { x.blocked = true; events.push([k, x.index, 'wait', '']); } return; }
      }
    };
    const finish = async (k, x, index, answer, events) => {
      if (answer.error) { events.push([k, index, 'error', `${answer.error.code} ${answer.error.message}`]); x.over = true; await x.c.query('rollback'); return; }
      const keep = x.steps[index][1]; if (keep) x.vars[keep] = text(answer.rows[0]?.[0] ?? null);
      events.push([k, index, 'ok', brief(answer)]); if (x.steps[index][0] === 'commit') { x.over = true; done.push(k); }
    };
    for (;;) {
      const free = Object.keys(side).filter((k) => !side[k].over && !side[k].wait); if (!free.length) break;
      const k = choose(free, trail.map((t) => t.who).join('')), x = side[k], index = x.at++, events = [];
      if (!index) await x.c.query('begin isolation level ' + v.level);
      const sql = x.steps[index][0].replace(/:(\w+)/g, (_, n) => (x.vars[n] === null ? 'null' : x.vars[n]));
      x.index = index; x.wait = x.c.query({ text: sql, rowMode: 'array' }).then((r) => { x.answer = r; }, (error) => { x.answer = { error }; });
      await settle(events); trail.push({ who: k, free, events });
    }
    const rows = (await god.query({ text: s.show, rowMode: 'array' })), [kind, say] = s.verdict({ rows: rows.rows, done, vars: { A: side.A.vars, B: side.B.vars } });
    return { trail, end: { kind, say, columns: rows.fields.map((f) => f.name), rows: rows.rows.map((r) => r.map(text)) } };
  }
  for (const v of s.variants) {
    const root = {}, ends = []; let todo = [''], runs = 0;
    while (todo.length) {
      const plan = todo.pop(), r = await play(v, (free, path) => (path.length < plan.length ? plan[path.length] : free[0])); runs++;
      let node = root, way = '';
      for (const t of r.trail) { node.next ??= {}; if (way.length >= plan.length) for (const other of t.free) if (other !== t.who) todo.push(way + other); node = node.next[t.who] ??= {}; node.events ??= t.events; way += t.who; }
      let e = ends.findIndex((x) => JSON.stringify(x) === JSON.stringify(r.end)); if (e < 0) e = ends.push(r.end) - 1; node.end = e;
    }
    out.variants.push({ id: v.id, title: v.title, level: v.level, a: v.a.map((x) => x[0]), b: v.b.map((x) => x[0]), ends, root });
    const count = {}; (function walk(n) { if (n.end !== undefined) count[ends[n.end].kind] = (count[ends[n.end].kind] ?? 0) + 1; for (const c of Object.values(n.next ?? {})) walk(c); })(root);
    console.log(`${name}/${v.id}: порядков ${runs}, итоги ${JSON.stringify(count)}`);
  }
  await Promise.all([god.query(`drop schema ${schema} cascade`), A.end(), B.end()]); await god.end();
  fs.writeFileSync(path.resolve(import.meta.dirname, `../content/tx/${name}.json`), JSON.stringify(out));
}
await Promise.all(Object.entries(scenarios).filter(([n]) => !only.length || only.includes(n)).map(([n, s]) => record(n, s)));
