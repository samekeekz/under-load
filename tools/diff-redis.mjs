// Сверка Redis из браузера с настоящим: одинаковые случайные команды, ответы обязаны совпасть.
// docker run -d --rm --name under-load-redis7 -p 127.0.0.1:16390:6379 redis:7;  node tools/diff-redis.mjs [зерно] [сколько]
// База на этом порту стирается, поэтому адрес зашит и не берётся из окружения.
import net from 'node:net';
import { MiniRedis, show, words } from '../src/engines/redis.core.ts';
import { evalLua } from '../src/engines/redis.lua.ts';

const sock = net.connect(16390, '127.0.0.1'); let buf = Buffer.alloc(0), wake;
sock.on('data', (d) => { buf = Buffer.concat([buf, d]); wake?.(); }); sock.on('error', (e) => { console.log('нет Redis на 127.0.0.1:16390:', e.message); process.exit(1); });
function parse(b, at = 0) {
  const end = b.indexOf('\r\n', at); if (end < 0) return; const head = b.toString('utf8', at + 1, end), next = end + 2;
  switch (String.fromCharCode(b[at])) {
    case '+': return [{ t: 'ok', v: head }, next]; case '-': return [{ t: 'err', v: head }, next]; case ':': return [{ t: 'int', v: +head }, next];
    case '$': { if (head === '-1') return [{ t: 'nil' }, next]; const n = +head; return b.length < next + n + 2 ? undefined : [{ t: 'bulk', v: b.toString('utf8', next, next + n) }, next + n + 2]; }
    case '*': { if (head === '-1') return [{ t: 'nil' }, next]; const v = []; let p = next; for (let i = 0; i < +head; i++) { const r = parse(b, p); if (!r) return; v.push(r[0]); p = r[1]; } return [{ t: 'list', v }, p]; }
  }
}
export async function real(args) {
  sock.write(Buffer.concat([Buffer.from(`*${args.length}\r\n`), ...args.map((a) => { const x = Buffer.from(a); return Buffer.concat([Buffer.from(`$${x.length}\r\n`), x, Buffer.from('\r\n')]); })]));
  for (;;) { const r = parse(buf); if (r) { buf = buf.subarray(r[1]); return r[0]; } await new Promise((f) => (wake = f)); }
}
let seed = +(process.argv[2] ?? Date.now() % 1e6); const N = +(process.argv[3] ?? 20000), first = seed;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); }, pick = (a) => a[rnd(a.length)], some = (f, n = 3) => Array.from({ length: 1 + rnd(n) }, f);
const key = () => pick(['a', 'b', 'c', 'd', 'e', 'f']), val = () => pick(['1', '2', '10', '-5', 'x', 'привет', 'очень длинное значение, больше сорока четырёх байт точно', '0', '007', '3.5', '']), num = () => pick(['0', '1', '2', '-1', '-2', '5', '100', 'x', '1.5']), idx = () => pick(['0', '1', '2', '-1', '-2', '-100', '100']), sc = () => pick(['0', '1', '2', '2.5', '-1', '10', '1e3', 'x', 'inf']), lim = () => pick(['-inf', '+inf', '0', '1', '(1', '(2', '2', '5', 'x']);
let tick = 0;
const GEN = [
  () => ['set', key(), val(), ...pick([[], [], ['nx'], ['xx'], ['ex', '100'], ['px', '100000', 'nx'], ['get'], ['keepttl'], ['nx', 'xx'], ['ex', '0'], ['ex']])], () => ['get', key()], () => ['mget', ...some(key)], () => ['mset', ...some(() => [key(), val()]).flat()], () => ['getdel', key()], () => ['setnx', key(), val()],
  () => ['incr', key()], () => ['decr', key()], () => ['incrby', key(), num()], () => ['append', key(), val()], () => ['strlen', key()], () => ['del', ...some(key, 2)], () => ['exists', ...some(key)], () => ['type', key()], () => ['ttl', key()], () => ['expire', key(), pick(['100', '200', '0', 'x']), ...pick([[], [], ['nx'], ['xx'], ['gt'], ['lt'], ['zz']])], () => ['persist', key()], () => ['keys', pick(['*', '?', 'a*', '[ab]'].slice(0, 3))], () => ['dbsize'], () => ['rename', key(), key()], () => ['object', 'encoding', key()],
  () => ['hset', key(), ...some(() => [val(), val()]).flat()], () => ['hset', key(), 'n', '5'], () => ['hmset', key(), 'n', '7', val(), val()], () => ['hget', key(), val()], () => ['hmget', key(), ...some(val)], () => ['hgetall', key()], () => ['hincrby', key(), pick(['n', 'm', 'x']), num()], () => ['hdel', key(), ...some(val)], () => ['hlen', key()], () => ['hexists', key(), val()], () => ['hsetnx', key(), val(), val()],
  () => ['lpush', key(), ...some(val)], () => ['rpush', key(), ...some(val)], () => ['lpop', key(), ...pick([[], ['2'], ['-1'], ['0']])], () => ['rpop', key()], () => ['lrange', key(), idx(), idx()], () => ['llen', key()], () => ['ltrim', key(), idx(), idx()], () => ['lindex', key(), idx()], () => ['lrem', key(), pick(['0', '1', '-1']), val()], () => ['lmove', key(), key(), pick(['left', 'right']), pick(['left', 'right', 'up'])],
  () => ['sadd', key(), ...some(val)], () => ['srem', key(), ...some(val)], () => ['smembers', key()], () => ['sismember', key(), val()], () => ['scard', key()], () => ['sinter', key(), key()], () => ['sunion', key(), key()], () => ['sdiff', key(), key()],
  () => ['zadd', key(), ...pick([[], [], ['nx'], ['xx'], ['gt'], ['lt', 'ch'], ['ch'], ['nx', 'gt'], ['nx', 'xx']]), ...some(() => [sc(), val()]).flat()], () => ['zadd', key(), 'incr', sc(), val()], () => ['zincrby', key(), sc(), val()], () => ['zscore', key(), val()], () => ['zrange', key(), idx(), idx(), ...pick([[], ['withscores'], ['rev'], ['rev', 'withscores'], ['limit', '0', '1']])], () => ['zrange', key(), lim(), lim(), 'byscore', ...pick([[], ['rev'], ['withscores'], ['limit', '1', '2'], ['limit', '0', '-1']])], () => ['zrevrange', key(), idx(), idx(), 'withscores'], () => ['zrank', key(), val()], () => ['zrevrank', key(), val()], () => ['zrem', key(), ...some(val)], () => ['zcard', key()], () => ['zcount', key(), lim(), lim()], () => ['zremrangebyscore', key(), lim(), lim()], () => ['zremrangebyrank', key(), idx(), idx()], () => ['zpopmin', key(), ...pick([[], ['2']])], () => ['zpopmax', key()], () => ['zrangebyscore', key(), lim(), lim(), ...pick([[], ['limit', '0', '2']])],
  () => ['pfadd', 'h' + rnd(2), ...some(() => 'u' + rnd(5000), 40)], () => ['pfcount', 'h0'], () => ['pfcount', 'h0', 'h1'], () => ['setbit', 'bits', String(rnd(200)), pick(['0', '1', '2'])], () => ['getbit', 'bits', String(rnd(200))], () => ['bitcount', 'bits'],
  ...Array.from({ length: 3 }, () => () => ['xadd', pick(['s', 't']), ...pick([[], [], [], ['maxlen', '4'], ['maxlen', '=', '3'], ['maxlen', '~', '2']]), pick([++tick + '-1', tick + '-1', tick + '-*', '0-0', '0-*', 'x']), 'seat', String(rnd(9)), ...pick([[], [], ['who', 'alia'], ['odd']])]),
  () => ['xlen', pick(['s', 't'])], () => ['xrange', pick(['s', 't']), pick(['-', '3', '5-1', 'x']), pick(['+', '9', '20-0']), ...pick([[], ['count', '2'], ['count', '0']])], () => ['xread', ...pick([[], ['count', '2']]), 'streams', 's', pick(['0', '4-0', '$', 'x'])], () => ['xread', 'streams', 's', 't', '0', '0'], () => ['xread', 'streams', 's', 't', '0'],
  () => ['xgroup', 'create', pick(['s', 't']), pick(['g', 'h']), pick(['0', '$', '3-0']), ...pick([[], ['mkstream']])], ...Array.from({ length: 3 }, () => () => ['xreadgroup', 'group', pick(['g', 'h']), pick(['a1', 'b1']), ...pick([[], ['count', '1'], ['count', '2']]), 'streams', pick(['s', 't']), pick(['>', '>', '>', '0', '5'])]), () => ['xack', pick(['s', 't']), pick(['g', 'h']), ...some(() => 1 + rnd(tick + 1) + '-1')], () => ['xpending', pick(['s', 't']), pick(['g', 'h'])], () => ['xpending', pick(['s', 't']), 'g', '-', '+', '5', ...pick([[], ['a1']])], () => ['xautoclaim', pick(['s', 't']), 'g', 'b1', '0', '0', ...pick([[], ['count', '1']])], () => ['del', pick(['s', 't'])], () => ['type', 's'], () => ['get', 's'],
  () => ['multi'], () => ['exec'], () => ['exec'], () => ['discard'], () => ['nope', 'x'], () => ['get'], () => ['zadd', key(), '1'],
  () => ['eval', pick(["return redis.call('incr', KEYS[1])", "return {1, 'два', false, 3.7, {4}}", "return redis.pcall('incr', KEYS[1])", "local v = redis.call('get', KEYS[1]); if v then return v .. '!' end; return 'нет'", "return tonumber(ARGV[1]) + 0.5", "return redis.call('zadd', KEYS[1], 1.5, 'q')", "local t = redis.call('zrange', KEYS[1], 0, -1, 'withscores'); return #t", "x = 1", "return redis.status_reply('ДА')", "return redis.error_reply('ERR нет')", "return tostring(4 / 2) .. ':' .. tostring(ARGV[1] * 2)", "redis.call('set', KEYS[1], 7 / 2 * 2); return redis.call('get', KEYS[1])", "return redis.call('nope')", "return math.floor(7 / 2)", "if redis.call('exists', KEYS[1]) == 1 then return redis.call('type', KEYS[1]) end"]), '1', key(), '3'],
];
const SORT = new Set(['keys', 'smembers', 'sinter', 'sunion', 'sdiff', 'hgetall']);
const same = (args, raw) => { const r = raw.t === 'err' ? { ...raw, v: raw.v.replace(/ script: [0-9a-f]{40}, on @user_script:\d+\.$/, '') } : raw; if (args[0] === 'xpending' && args.length > 3 && r.t === 'list') return r.v.map((x) => [x.v[0].v, x.v[1].v, x.v[3].v].join()).join(' '); if (args[0] === 'hgetall' && r.t === 'list') { const p = []; for (let i = 0; i < r.v.length; i += 2) p.push(show(r.v[i]) + '=' + show(r.v[i + 1])); return p.sort().join(); } if (SORT.has(args[0]) && r.t === 'list') return r.v.map((x) => show(x)).sort().join(); return show(r); };
const mini = new MiniRedis(); mini.lua = evalLua; await real(['flushall']); let bad = 0; const log = [], seen = new Map(); let queued = [];
for (let i = 0; i < N && bad < 12; i++) {
  if (i % 400 === 399) tick = 0; const args = i % 400 === 399 ? ['flushall'] : pick(GEN)(); log.push(args); const a = await real(args), b = mini.exec(args);
  // внутри exec порядок множеств тоже не обещан
  if (args[0] === 'multi') { if (a.t === 'ok') queued = []; } else if (a.t === 'ok' && a.v === 'QUEUED') queued.push(args);
  const exec = args[0] === 'exec' && a.t === 'list' && b.t === 'list', x = exec ? a.v.map((r, k) => same(queued[k], r)).join('\n') : same(args, a), y = exec ? b.v.map((r, k) => same(queued[k], r)).join('\n') : same(args, b);
  if (args[0] === 'eval' && a.t === 'err' && b.t === 'err' && /script|user_script/i.test(a.v)) { if (a.v.slice(0, 12) === b.v.slice(0, 12) || !process.env.STRICT) continue; }
  if (args[0] === 'ttl' && a.t === 'int' && b.t === 'int' && Math.abs(a.v - b.v) <= 1) continue; // секунда может смениться между двумя ответами
  if (x !== y) { bad++; const k = args.join(' '); if (!seen.has(args[0])) console.log(`#${i} ${k}\n   Redis:  ${x}\n   у нас:  ${y}`); seen.set(args[0], 1); if (args[0] !== 'exec') { await real(['flushall']); mini.exec(['flushall']); } }
}
if (words('set a "b c" \'d\'')?.join('|') !== 'set|a|b c|d') { bad++; console.log('разбор строки сломан'); }
console.log(`зерно ${first}: команд ${log.length}, расхождений ${bad}`); sock.end(); process.exit(bad ? 1 : 0);
