// Небольшой Redis в браузере: команды, типы, сроки жизни, транзакции, скрипты. Часы свои, их можно проматывать.
// Поведение сверено с redis:7 случайными последовательностями команд: tools/diff-redis.mjs.
export type Reply = { t: 'ok'; v: string } | { t: 'int'; v: number } | { t: 'bulk'; v: string } | { t: 'nil' } | { t: 'err'; v: string } | { t: 'list'; v: Reply[] };
type ZSet = Map<string, number>;
type Id = [ms: number, seq: number];
/** pending: кому выдано, когда и сколько раз. */
interface Group { last: Id; pending: Map<string, { who: string; at: number; times: number }> }
interface Stream { items: { id: Id; fields: string[] }[]; last: Id; groups: Map<string, Group> }
interface Kinds { stream: Stream; string: string; hash: Map<string, string>; list: string[]; set: Set<string>; zset: ZSet }
type Value = { k: 'string'; v: string } | { k: 'hash'; v: Map<string, string> } | { k: 'list'; v: string[] } | { k: 'set'; v: Set<string> } | { k: 'zset'; v: ZSet } | { k: 'stream'; v: Stream };
/** big и text: Redis укрупняет хранение один раз и обратно не возвращает. raw: строку меняли на месте. */
interface Entry { value: Value; until?: number; big?: boolean; text?: boolean; raw?: boolean }
export type Lua = (script: string, keys: string[], args: string[], call: (args: string[]) => Reply) => Reply;

const OK: Reply = { t: 'ok', v: 'OK' }, NIL: Reply = { t: 'nil' };
const int = (v: number): Reply => ({ t: 'int', v }), bulk = (v: string | undefined): Reply => (v === undefined ? NIL : { t: 'bulk', v }), list = (v: (string | undefined)[]): Reply => ({ t: 'list', v: v.map(bulk) });
class Fail extends Error {}
const fail = (m: string): never => { throw new Fail(m); };
const WRONG = 'WRONGTYPE Operation against a key holding the wrong kind of value', NOTINT = 'ERR value is not an integer or out of range', NOTFLOAT = 'ERR value is not a valid float', SYNTAX = 'ERR syntax error';
const toInt = (s: string) => (/^-?(0|[1-9]\d*)$/.test(s) && Number.isSafeInteger(+s) ? +s : fail(NOTINT));
const toFloat = (s: string, what = NOTFLOAT) => { const m = /^[+-]?inf(inity)?$/i.exec(s); if (m) return s[0] === '-' ? -Infinity : Infinity; return s.trim() === s && s !== '' && !Number.isNaN(+s) ? +s : fail(what); };
const score = (n: number) => (n === Infinity ? 'inf' : n === -Infinity ? '-inf' : String(n));
const idText = (i: Id) => `${i[0]}-${i[1]}`, later = (a: Id, b: Id) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]), BADID = 'ERR Invalid stream ID specified as stream command argument';
const toId = (s: string, seq = 0): Id => { const m = /^(\d+)(?:-(\d+))?$/.exec(s); return m ? [+m[1], m[2] === undefined ? seq : +m[2]] : fail(BADID); };
const glob = (p: string) => new RegExp('^' + p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]') + '$');
const order = (z: ZSet) => [...z].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const slice = <T,>(a: T[], from: number, to: number) => { const n = a.length, s = Math.max(0, from < 0 ? n + from : from), e = Math.min(n - 1, to < 0 ? n + to : to); return s > e ? [] : a.slice(s, e + 1); };
const bound = (s: string) => { const open = s[0] === '(', v = toFloat(open ? s.slice(1) : s, 'ERR min or max is not a float'); return { v, open }; };
const within = (min: string, max: string) => { const a = bound(min), b = bound(max); return (s: number) => (a.open ? s > a.v : s >= a.v) && (b.open ? s < b.v : s <= b.v); };

// Минимум слов в команде вместе с её именем; отрицательное число значит «столько или больше», как в таблице команд Redis.
const ARITY: Record<string, number> = { ping: -1, hmset: -4, echo: 2, set: -3, get: 2, mget: -2, mset: -3, setnx: 3, getdel: 2, getset: 3, incr: 2, decr: 2, incrby: 3, decrby: 3, append: 3, strlen: 2, del: -2, unlink: -2, exists: -2, type: 2, expire: -3, pexpire: -3, ttl: 2, pttl: 2, persist: 2, keys: 2, dbsize: 1, flushall: -1, rename: 3, setex: 4,
  hset: -4, hsetnx: 4, hget: 3, hmget: -3, hgetall: 2, hincrby: 4, hdel: -3, hlen: 2, hexists: 3, hkeys: 2, hvals: 2, lpush: -3, rpush: -3, lpop: -2, rpop: -2, lrange: 4, llen: 2, ltrim: 4, lindex: 3, lrem: 4, lmove: 5, sadd: -3, srem: -3, sismember: 3, smembers: 2, scard: 2, sinter: -2, sunion: -2, sdiff: -2,
  zadd: -4, zincrby: 4, zscore: 3, zrange: -4, zrevrange: -4, zrangebyscore: -4, zrank: -3, zrevrank: -3, zrem: -3, zcard: 2, zcount: 4, zremrangebyscore: 4, zremrangebyrank: 4, zpopmin: -2, zpopmax: -2, pfadd: -2, pfcount: -2, setbit: 4, getbit: 3, bitcount: -2, object: -2, multi: 1, exec: 1, discard: 1, eval: -3, publish: 3, time: 1,
  xadd: -5, xlen: 2, xrange: -4, xread: -4, xgroup: -2, xreadgroup: -7, xack: -4, xpending: -3, xautoclaim: -6 };

export class MiniRedis {
  private db = new Map<string, Entry>();
  private queue?: { args: string[] }[];
  private dirty = false;
  private frozen?: number;
  shift = 0;
  lua?: Lua;
  now: () => number = () => Date.now() + this.shift;

  private at() { return this.frozen ?? this.now(); }
  private live(key: string) { const e = this.db.get(key); if (e?.until !== undefined && e.until <= this.at()) { this.db.delete(key); return undefined; } return e; }
  private read<K extends keyof Kinds>(key: string, k: K): Kinds[K] | undefined { const e = this.live(key); if (e && e.value.k !== k) fail(WRONG); return e?.value.v as Kinds[K] | undefined; }
  private open<K extends keyof Kinds>(key: string, k: K, make: () => Kinds[K]): Kinds[K] { const v = this.read(key, k); if (v !== undefined) return v; const fresh = make(); this.db.set(key, { value: { k, v: fresh } as Value }); return fresh; }
  private write(key: string, v: string, keep = true) { const e = this.live(key); this.db.set(key, { value: { k: 'string', v }, ...(keep && e?.until !== undefined && { until: e.until }) }); }
  private tidy(key: string, size: number) { if (!size) this.db.delete(key); }
  private add(key: string, by: number) { const was = this.read(key, 'string') as string | undefined, n = was === undefined ? 0 : toInt(was), sum = n + by; if (!Number.isSafeInteger(sum)) fail('ERR increment or decrement would overflow'); this.write(key, String(sum)); return int(sum); }
  private expire(key: string, ms: number, how?: string) {
    const e = this.live(key); if (!e) return int(0); const until = this.at() + ms;
    if (how === 'NX' && e.until !== undefined) return int(0); if (how === 'XX' && e.until === undefined) return int(0);
    if (how === 'GT' && (e.until === undefined || until <= e.until)) return int(0); if (how === 'LT' && e.until !== undefined && until >= e.until) return int(0);
    if (ms <= 0) this.db.delete(key); else e.until = until; return int(1);
  }

  exec(args: string[]): Reply {
    const name = args[0].toLowerCase();
    if (!(name in ARITY)) { this.dirty = true; return { t: 'err', v: `ERR unknown command '${args[0]}', with args beginning with: ${args.slice(1).map((a) => `'${a}' `).join('')}` }; }
    const n = ARITY[name]; if (n > 0 ? args.length !== n : args.length < -n) { this.dirty = true; return { t: 'err', v: `ERR wrong number of arguments for '${name}' command` }; }
    if (name === 'multi') { if (this.queue) return { t: 'err', v: 'ERR MULTI calls can not be nested' }; this.queue = []; this.dirty = false; return OK; }
    if (name === 'discard') { if (!this.queue) return { t: 'err', v: 'ERR DISCARD without MULTI' }; this.queue = undefined; return OK; }
    if (name === 'exec') {
      if (!this.queue) return { t: 'err', v: 'ERR EXEC without MULTI' }; const q = this.queue; this.queue = undefined;
      if (this.dirty) { this.dirty = false; return { t: 'err', v: 'EXECABORT Transaction discarded because of previous errors.' }; }
      this.frozen = this.now(); try { return { t: 'list', v: q.map((c) => this.one(c.args)) }; } finally { this.frozen = undefined; }
    }
    if (this.queue) { this.queue.push({ args }); return { t: 'ok', v: 'QUEUED' }; }
    return this.one(args);
  }
  private one(args: string[]): Reply {
    try {
      const name = args[0].toLowerCase(), had = name === 'append' || name === 'setbit' ? this.live(args[1]) : undefined, r = this.run(name, args.slice(1));
      if (/^(hset|hmset|hsetnx|hincrby|sadd|zadd|zincrby|append|setbit)$/.test(name)) {
        const e = this.live(args[1]); if (!e) return r; if (e.value.k === 'string') { if (had || name === 'setbit') e.raw = true; return r; }
        if ('size' in e.value.v && e.value.v.size > (e.value.k === 'set' && !e.text && [...e.value.v].every(whole) ? 512 : e.value.k === 'hash' ? 512 : 128) || args.slice(2).some((x) => bytes(x) > 64)) e.big = true;
        if (e.value.k === 'set' && args.slice(2).some((x) => !whole(x))) e.text = true;
      }
      return r;
    } catch (e) { if (e instanceof Fail) return { t: 'err', v: e.message }; throw e; } }

  private run(name: string, a: string[]): Reply {
    const [key] = a;
    switch (name) {
      case 'ping': return a.length ? bulk(a[0]) : { t: 'ok', v: 'PONG' };
      case 'echo': return bulk(a[0]);
      case 'time': { const t = this.at(); return list([String(Math.floor(t / 1000)), String((t % 1000) * 1000)]); }
      case 'publish': return int(0);
      case 'dbsize': for (const k of [...this.db.keys()]) this.live(k); return int(this.db.size);
      case 'flushall': this.db.clear(); return OK;
      case 'keys': { const re = glob(key); return list([...this.db.keys()].filter((k) => this.live(k) && re.test(k)).sort()); }
      case 'type': return { t: 'ok', v: this.live(key)?.value.k ?? 'none' };
      case 'del': case 'unlink': return int(a.filter((k) => this.live(k) && this.db.delete(k)).length);
      case 'exists': return int(a.filter((k) => this.live(k)).length);
      case 'rename': { const e = this.live(key) ?? fail('ERR no such key'); this.db.delete(key); this.db.set(a[1], e); return OK; }
      case 'expire': case 'pexpire': { const how = a[2]?.toUpperCase(); if (how && !['NX', 'XX', 'GT', 'LT'].includes(how)) fail(`ERR Unsupported option ${a[2]}`); return this.expire(key, toInt(a[1]) * (name === 'expire' ? 1000 : 1), how); }
      case 'ttl': case 'pttl': { const e = this.live(key); return int(!e ? -2 : e.until === undefined ? -1 : name === 'ttl' ? Math.floor((e.until - this.at() + 500) / 1000) : e.until - this.at()); }
      case 'persist': { const e = this.live(key); if (e?.until === undefined) return int(0); delete e.until; return int(1); }

      case 'get': return bulk(this.read(key, 'string'));
      case 'mget': return { t: 'list', v: a.map((k) => { const e = this.live(k); return e?.value.k === 'string' ? bulk(e.value.v) : NIL; }) };
      case 'mset': if (a.length % 2) fail("ERR wrong number of arguments for 'mset' command"); for (let i = 0; i < a.length; i += 2) this.write(a[i], a[i + 1], false); return OK;
      case 'setnx': if (this.live(key)) return int(0); this.write(key, a[1], false); return int(1);
      case 'setex': { const s = toInt(a[1]); if (s <= 0) fail("ERR invalid expire time in 'setex' command"); this.write(key, a[2], false); this.db.get(key)!.until = this.at() + s * 1000; return OK; }
      case 'getdel': { const v = this.read(key, 'string'); this.db.delete(key); return bulk(v); }
      case 'getset': { const v = this.read(key, 'string'); this.write(key, a[1], false); return bulk(v); }
      case 'set': {
        let nx = false, xx = false, get = false, keep = false, until: number | undefined;
        for (let i = 2; i < a.length; i++) {
          const o = a[i].toUpperCase();
          if (o === 'NX' && !xx) nx = true; else if (o === 'XX' && !nx) xx = true; else if (o === 'GET') get = true; else if (o === 'KEEPTTL' && until === undefined) keep = true;
          else if ((o === 'EX' || o === 'PX') && until === undefined && !keep && i + 1 < a.length) { const ms = toInt(a[++i]) * (o === 'EX' ? 1000 : 1); if (ms <= 0) fail("ERR invalid expire time in 'set' command"); until = this.at() + ms; } else fail(SYNTAX);
        }
        const was = this.live(key), old = get ? bulk(this.read(key, 'string')) : OK;
        if ((nx && was) || (xx && !was)) return get ? old : NIL;
        this.write(key, a[1], keep); if (until !== undefined) this.db.get(key)!.until = until; return old;
      }
      case 'incr': return this.add(key, 1); case 'decr': return this.add(key, -1); case 'incrby': return this.add(key, toInt(a[1])); case 'decrby': return this.add(key, -toInt(a[1]));
      case 'append': { const v = (this.read(key, 'string') ?? '') + a[1]; this.write(key, v); return int(bytes(v)); }
      case 'strlen': return int(bytes(this.read(key, 'string') ?? ''));

      case 'hset': { if (a.length % 2 === 0) fail("ERR wrong number of arguments for 'hset' command"); const h = this.open(key, 'hash', () => new Map()); let n = 0; for (let i = 1; i < a.length; i += 2) { if (!h.has(a[i])) n++; h.set(a[i], a[i + 1]); } return int(n); }
      case 'hmset': this.run('hset', a); return { t: 'ok', v: 'OK' };
      case 'hsetnx': { const h = this.open(key, 'hash', () => new Map()); if (h.has(a[1])) return int(0); h.set(a[1], a[2]); return int(1); }
      case 'hget': return bulk(this.read(key, 'hash')?.get(a[1]));
      case 'hmget': { const h = this.read(key, 'hash'); return list(a.slice(1).map((f) => h?.get(f))); }
      case 'hgetall': return list([...(this.read(key, 'hash') ?? [])].flat());
      case 'hkeys': return list([...(this.read(key, 'hash')?.keys() ?? [])]); case 'hvals': return list([...(this.read(key, 'hash')?.values() ?? [])]);
      case 'hlen': return int(this.read(key, 'hash')?.size ?? 0); case 'hexists': return int(+!!this.read(key, 'hash')?.has(a[1]));
      case 'hdel': { const h = this.read(key, 'hash'); if (!h) return int(0); const n = a.slice(1).filter((f) => h.delete(f)).length; this.tidy(key, h.size); return int(n); }
      case 'hincrby': { const by = toInt(a[2]), was = this.read(key, 'hash')?.get(a[1]); if (was !== undefined && !/^-?(0|[1-9]\d*)$/.test(was)) fail('ERR hash value is not an integer'); const v = +(was ?? 0) + by; this.open(key, 'hash', () => new Map()).set(a[1], String(v)); return int(v); }

      case 'lpush': case 'rpush': { const l = this.open(key, 'list', () => []); for (const v of a.slice(1)) name === 'lpush' ? l.unshift(v) : l.push(v); return int(l.length); }
      case 'lpop': case 'rpop': {
        const n = a[1] === undefined ? undefined : toInt(a[1]); if (n !== undefined && n < 0) fail('ERR value is out of range, must be positive');
        const l = this.read(key, 'list'); if (!l) return NIL; const take = () => (name === 'lpop' ? l.shift() : l.pop());
        if (n === undefined) { const v = take(); this.tidy(key, l.length); return bulk(v); } const got: string[] = []; while (got.length < n && l.length) got.push(take()!); this.tidy(key, l.length); return list(got);
      }
      case 'lrange': { const [s, e] = [toInt(a[1]), toInt(a[2])]; return list(slice(this.read(key, 'list') ?? [], s, e)); }
      case 'llen': return int(this.read(key, 'list')?.length ?? 0);
      case 'lindex': { const i = toInt(a[1]); return bulk((this.read(key, 'list') ?? []).at(i)); }
      case 'ltrim': { const [s, e] = [toInt(a[1]), toInt(a[2])], l = this.read(key, 'list'); if (l) { const v = slice(l, s, e); l.splice(0, l.length, ...v); this.tidy(key, l.length); } return OK; }
      case 'lrem': { let n = toInt(a[1]); const l = this.read(key, 'list'); if (!l) return int(0); let done = 0; const limit = Math.abs(n) || Infinity; if (n < 0) l.reverse(); for (let i = 0; i < l.length && done < limit; ) if (l[i] === a[2]) { l.splice(i, 1); done++; } else i++; if (n < 0) l.reverse(); this.tidy(key, l.length); return int(done); }
      case 'lmove': { const [f, t] = [a[2].toUpperCase(), a[3].toUpperCase()]; if (![f, t].every((x) => x === 'LEFT' || x === 'RIGHT')) fail(SYNTAX); const l = this.read(key, 'list'); if (!l) return NIL; this.read(a[1], 'list'); const v = (f === 'LEFT' ? l.shift() : l.pop())!; const to = this.open(a[1], 'list', () => []); t === 'LEFT' ? to.unshift(v) : to.push(v); this.tidy(key, l.length); return bulk(v); }

      case 'sadd': { const s = this.open(key, 'set', () => new Set()), was = s.size; a.slice(1).forEach((v) => s.add(v)); return int(s.size - was); }
      case 'srem': { const s = this.read(key, 'set'); if (!s) return int(0); const n = a.slice(1).filter((v) => s.delete(v)).length; this.tidy(key, s.size); return int(n); }
      case 'sismember': return int(+!!this.read(key, 'set')?.has(a[1])); case 'scard': return int(this.read(key, 'set')?.size ?? 0);
      case 'smembers': case 'sinter': case 'sunion': case 'sdiff': {
        const all = a.map((k) => this.read(k, 'set') ?? new Set<string>()), [first, ...rest] = all;
        return list((name === 'sunion' ? [...new Set(all.flatMap((s) => [...s]))] : name === 'sinter' ? [...first].filter((v) => rest.every((s) => s.has(v))) : name === 'sdiff' ? [...first].filter((v) => rest.every((s) => !s.has(v))) : [...first]).sort());
      }

      case 'zadd': {
        let i = 1; const o = new Set<string>(); for (; i < a.length && ['NX', 'XX', 'GT', 'LT', 'CH', 'INCR'].includes(a[i].toUpperCase()); i++) o.add(a[i].toUpperCase());
        const rest = a.slice(i); if (!rest.length || rest.length % 2) fail(SYNTAX); if (o.has('NX') && o.has('XX')) fail('ERR XX and NX options at the same time are not compatible'); if ([o.has('NX'), o.has('GT'), o.has('LT')].filter(Boolean).length > 1) fail('ERR GT, LT, and/or NX options at the same time are not compatible');
        if (o.has('INCR') && rest.length > 2) fail('ERR INCR option supports a single increment-element pair');
        const pairs: [number, string][] = []; for (let k = 0; k < rest.length; k += 2) pairs.push([toFloat(rest[k]), rest[k + 1]]);
        let z = this.read(key, 'zset'); if (!z && o.has('XX')) return o.has('INCR') ? NIL : int(0); z ??= this.open(key, 'zset', () => new Map()); let added = 0, changed = 0, last: number | undefined;
        for (const [n, m] of pairs) { const was = z.get(m); if ((was !== undefined && o.has('NX')) || (was === undefined && o.has('XX'))) continue; const v = o.has('INCR') ? (was ?? 0) + n : n; if (was !== undefined && ((o.has('GT') && v <= was) || (o.has('LT') && v >= was))) continue; if (was === undefined) added++; else if (was !== v) changed++; z.set(m, v); last = v; }
        this.tidy(key, z.size); return o.has('INCR') ? bulk(last === undefined ? undefined : score(last)) : int(added + (o.has('CH') ? changed : 0));
      }
      case 'zincrby': { const by = toFloat(a[1]), z = this.open(key, 'zset', () => new Map()), v = (z.get(a[2]) ?? 0) + by; z.set(a[2], v); return bulk(score(v)); }
      case 'zscore': { const v = this.read(key, 'zset')?.get(a[1]); return bulk(v === undefined ? undefined : score(v)); }
      case 'zcard': return int(this.read(key, 'zset')?.size ?? 0);
      case 'zcount': { const ok = within(a[1], a[2]); return int(order(this.read(key, 'zset') ?? new Map()).filter(([, s]) => ok(s)).length); }
      case 'zrank': case 'zrevrank': { const o = order(this.read(key, 'zset') ?? new Map()); if (name === 'zrevrank') o.reverse(); const i = o.findIndex(([m]) => m === a[1]); return i < 0 ? NIL : int(i); }
      case 'zrem': { const z = this.read(key, 'zset'); if (!z) return int(0); const n = a.slice(1).filter((m) => z.delete(m)).length; this.tidy(key, z.size); return int(n); }
      case 'zremrangebyscore': { const ok = within(a[1], a[2]), z = this.read(key, 'zset'); if (!z) return int(0); const out = [...z].filter(([, s]) => ok(s)); out.forEach(([m]) => z.delete(m)); this.tidy(key, z.size); return int(out.length); }
      case 'zremrangebyrank': { const [s, e] = [toInt(a[1]), toInt(a[2])], z = this.read(key, 'zset'); if (!z) return int(0); const out = slice(order(z), s, e); out.forEach(([m]) => z.delete(m)); this.tidy(key, z.size); return int(out.length); }
      case 'zpopmin': case 'zpopmax': { const n = a[1] === undefined ? 1 : toInt(a[1]); if (n < 0) fail('ERR value is out of range, must be positive'); const z = this.read(key, 'zset'); if (!z) return list([]); const o = order(z); if (name === 'zpopmax') o.reverse(); const out = o.slice(0, n); out.forEach(([m]) => z.delete(m)); this.tidy(key, z.size); return list(out.flatMap(([m, s]) => [m, score(s)])); }
      case 'zrange': case 'zrevrange': case 'zrangebyscore': {
        let rev = name === 'zrevrange', by = name === 'zrangebyscore', scores = false, limit: [number, number] | undefined;
        for (let i = 3; i < a.length; i++) { const o = a[i].toUpperCase(); if (o === 'WITHSCORES') scores = true; else if (o === 'REV' && name === 'zrange') rev = true; else if (o === 'BYSCORE' && name === 'zrange') by = true; else if (o === 'LIMIT' && i + 2 < a.length && name !== 'zrevrange') { limit = [toInt(a[i + 1]), toInt(a[i + 2])]; i += 2; } else fail(SYNTAX); }
        if (limit && !by) fail('ERR syntax error, LIMIT is only supported in combination with either BYSCORE or BYLEX');
        let out: [string, number][];
        if (by) { const ok = rev ? within(a[2], a[1]) : within(a[1], a[2]); out = order(this.read(key, 'zset') ?? new Map()).filter(([, s]) => ok(s)); if (rev) out.reverse(); if (limit) out = limit[0] < 0 ? [] : out.slice(limit[0], limit[1] < 0 ? undefined : limit[0] + limit[1]); }
        else { const [s, e] = [toInt(a[1]), toInt(a[2])], o = order(this.read(key, 'zset') ?? new Map()); if (rev) o.reverse(); out = slice(o, s, e); }
        return list(out.flatMap(([m, s]) => (scores ? [m, score(s)] : [m])));
      }

      case 'pfadd': { const e = this.live(key); if (e && !(e.value.k === 'string' && e.value.v.startsWith('HYLL'))) fail(e.value.k === 'string' ? 'WRONGTYPE Key is not a valid HyperLogLog string value.' : WRONG); const r = e ? decode((e.value as { v: string }).v) : new Uint8Array(REGS); let changed = !e; for (const v of a.slice(1)) changed = put(r, v) || changed; if (changed) this.write(key, encode(r)); return int(+changed); }
      case 'pfcount': { const sum = new Uint8Array(REGS); for (const k of a) { const v = this.read(k, 'string'); if (v === undefined) continue; if (!v.startsWith('HYLL')) fail('WRONGTYPE Key is not a valid HyperLogLog string value.'); decode(v).forEach((x, i) => { if (x > sum[i]) sum[i] = x; }); } return int(estimate(sum)); }
      case 'setbit': { const at = toInt(a[1]); if (at < 0 || at >= 2 ** 32) fail('ERR bit offset is not an integer or out of range'); if (a[2] !== '0' && a[2] !== '1') fail('ERR bit is not an integer or out of range'); const s = [...(this.read(key, 'string') ?? '')].map((c) => c.charCodeAt(0)), b = at >> 3; while (s.length <= b) s.push(0); const mask = 128 >> (at & 7), was = +!!(s[b] & mask); s[b] = a[2] === '1' ? s[b] | mask : s[b] & ~mask; this.write(key, String.fromCharCode(...s)); return int(was); }
      case 'getbit': { const at = toInt(a[1]), s = this.read(key, 'string') ?? ''; return int(+!!((s.charCodeAt(at >> 3) || 0) & (128 >> (at & 7)))); }
      case 'bitcount': { let n = 0; for (const c of this.read(key, 'string') ?? '') for (let b = c.charCodeAt(0); b; b &= b - 1) n++; return int(n); }
      case 'xadd': {
        let i = 1, max: number | undefined, rough = false;
        if (a[i].toUpperCase() === 'MAXLEN') { i++; if (a[i] === '~' || a[i] === '=') rough = a[i++] === '~'; max = toInt(a[i++]); if (max < 0) fail('ERR The MAXLEN argument must be >= 0.'); }
        const raw = a[i++], fields = a.slice(i); if (raw !== undefined && raw !== '*' && !/^\d+-\*$/.test(raw)) toId(raw); if (raw === undefined || !fields.length || fields.length % 2) fail("ERR wrong number of arguments for 'xadd' command");
        const was = this.read(key, 'stream'), last: Id = was?.last ?? [0, 0]; let id: Id;
        if (raw === '*') { const ms = Math.max(this.at(), last[0]); id = [ms, ms === last[0] ? last[1] + 1 : 0]; }
        else { const m = /^(\d+)-\*$/.exec(raw); id = m ? [+m[1], +m[1] === last[0] ? last[1] + 1 : +m[1] ? 0 : 1] : toId(raw); if (!id[0] && !id[1]) fail('ERR The ID specified in XADD must be greater than 0-0'); if (!later(id, last)) fail('ERR The ID specified in XADD is equal or smaller than the target stream top item'); }
        const s = was ?? this.open(key, 'stream', () => ({ items: [], last: [0, 0], groups: new Map() })); s.items.push({ id, fields }); s.last = id;
        if (max !== undefined && s.items.length > max) s.items.splice(0, rough ? Math.floor((s.items.length - max) / 100) * 100 : s.items.length - max);
        return bulk(idText(id));
      }
      case 'xlen': return int(this.read(key, 'stream')?.items.length ?? 0);
      case 'xrange': {
        const from = a[1] === '-' ? ([0, 0] as Id) : toId(a[1]), to = a[2] === '+' ? ([Infinity, Infinity] as Id) : toId(a[2], Infinity); let n = Infinity;
        if (a.length > 3) { if (a[3].toUpperCase() !== 'COUNT' || a.length !== 5) fail(SYNTAX); n = Math.max(0, toInt(a[4])); }
        const s = this.read(key, 'stream'); if (s && n === 0) return NIL; return { t: 'list', v: (s?.items ?? []).filter((x) => !later(from, x.id) && !later(x.id, to)).slice(0, n).map(entry) };
      }
      case 'xgroup': {
        if (key.toUpperCase() !== 'CREATE' || a.length < 4) fail(`ERR unknown subcommand or wrong number of arguments for '${key}'. Try XGROUP HELP.`);
        const make = a[4]?.toUpperCase() === 'MKSTREAM', id = a[3] === '$' ? undefined : toId(a[3]); let s = this.read(a[1], 'stream');
        if (!s) { if (!make) fail('ERR The XGROUP subcommand requires the key to exist. Note that for CREATE you may want to use the MKSTREAM option to create an empty stream automatically.'); s = this.open(a[1], 'stream', () => ({ items: [], last: [0, 0], groups: new Map() })); }
        if (s!.groups.has(a[2])) fail('BUSYGROUP Consumer Group name already exists'); s!.groups.set(a[2], { last: id ?? s!.last, pending: new Map() }); return OK;
      }
      case 'xread': case 'xreadgroup': {
        let i = 0, n = Infinity, group = '', who = ''; const grouped = name === 'xreadgroup';
        for (; i < a.length && a[i].toUpperCase() !== 'STREAMS'; i++) { const o = a[i].toUpperCase(); if (o === 'GROUP' && grouped && i + 2 < a.length) { group = a[++i]; who = a[++i]; } else if (o === 'COUNT' && i + 1 < a.length) n = toInt(a[++i]) || Infinity; else fail(SYNTAX); }
        const rest = a.slice(i + 1); if (!rest.length || (grouped && !group)) fail(SYNTAX); if (rest.length % 2) fail(`ERR Unbalanced '${name}' list of streams: for each stream key an ID or '${grouped ? '>' : '$'}' must be specified.`);
        const out: Reply[] = [], half = rest.length / 2, asks = rest.slice(0, half).map((k, j) => ({ k, id: rest[half + j], s: this.read(k, 'stream') }));
        for (const { k, id, s } of asks) if (grouped && !s?.groups.has(group)) fail(`NOGROUP No such key '${k}' or consumer group '${group}' in XREADGROUP with GROUP option`); else if (id !== '>' && id !== '$') toId(id);
        for (const { k, id, s } of asks) {
          const reply = (v: Reply[]) => out.push({ t: 'list', v: [bulk(k), { t: 'list', v }] });
          if (!grouped) { if (!s) continue; const from = id === '$' ? s.last : toId(id), got = s.items.filter((x) => later(x.id, from)).slice(0, n); if (got.length) reply(got.map(entry)); continue; }
          const g = s!.groups.get(group)!;
          if (id !== '>') { const from = toId(id); reply(pend(g).filter(([p, x]) => x.who === who && later(p, from)).slice(0, n).map(([p, x]) => { x.at = this.at(); x.times++; const it = s!.items.find((y) => idText(y.id) === idText(p)); return it ? entry(it) : { t: 'list', v: [bulk(idText(p)), NIL] }; })); continue; }
          const got = s!.items.filter((x) => later(x.id, g.last)).slice(0, n); if (!got.length) continue;
          for (const x of got) g.pending.set(idText(x.id), { who, at: this.at(), times: 1 }); g.last = got.at(-1)!.id; reply(got.map(entry));
        }
        return out.length ? { t: 'list', v: out } : NIL;
      }
      case 'xack': { const s = this.read(key, 'stream'), ids = a.slice(2).map((x) => idText(toId(x))), g = s?.groups.get(a[1]); return int(g ? ids.filter((x) => g.pending.delete(x)).length : 0); }
      case 'xpending': {
        const g = this.read(key, 'stream')?.groups.get(a[1]) ?? fail(`NOGROUP No such key '${key}' or consumer group '${a[1]}'`), all = pend(g);
        if (a.length === 2) { if (!all.length) return { t: 'list', v: [int(0), NIL, NIL, NIL] }; const by = new Map<string, number>(); for (const [, x] of all) by.set(x.who, (by.get(x.who) ?? 0) + 1); return { t: 'list', v: [int(all.length), bulk(idText(all[0][0])), bulk(idText(all.at(-1)![0])), { t: 'list', v: [...by].sort(([x], [y]) => (x < y ? -1 : 1)).map(([w, n]) => list([w, String(n)])) }] }; }
        if (a.length < 5 || a.length > 6) fail(SYNTAX); const n = toInt(a[4]), from = a[2] === '-' ? ([0, 0] as Id) : toId(a[2]), to = a[3] === '+' ? ([Infinity, Infinity] as Id) : toId(a[3], Infinity);
        return { t: 'list', v: all.filter(([p, x]) => !later(from, p) && !later(p, to) && (!a[5] || x.who === a[5])).slice(0, Math.max(0, n)).map(([p, x]) => ({ t: 'list', v: [bulk(idText(p)), bulk(x.who), int(this.at() - x.at), int(x.times)] })) };
      }
      case 'xautoclaim': {
        const s = this.read(key, 'stream'), idle = Math.max(0, toInt(a[3])), from = a[4] === '-' ? ([0, 0] as Id) : toId(a[4]); let n = 100; if (a.length > 5) { if (a[5].toUpperCase() !== 'COUNT' || a.length !== 7) fail(SYNTAX); n = toInt(a[6]); if (n <= 0) fail('ERR COUNT must be > 0'); }
        const g = s?.groups.get(a[1]) ?? fail(`NOGROUP No such key '${key}' or consumer group '${a[1]}'`), got: Reply[] = [], gone: string[] = []; let next = '0-0';
        for (const [p, x] of pend(g)) { if (later(from, p)) continue; if (got.length + gone.length >= n) { next = idText(p); break; } if (this.at() - x.at < idle) continue; const it = s!.items.find((y) => idText(y.id) === idText(p)); if (!it) { g.pending.delete(idText(p)); gone.push(idText(p)); continue; } x.who = a[2]; x.at = this.at(); x.times++; got.push(entry(it)); }
        return { t: 'list', v: [bulk(next), { t: 'list', v: got }, list(gone)] };
      }
      case 'object': { if (key.toLowerCase() !== 'encoding' || a.length !== 2) fail(`ERR unknown subcommand or wrong number of arguments for '${key}'. Try OBJECT HELP.`); const e = this.live(a[1]); return e ? bulk(encoding(e)) : NIL; }
      case 'eval': {
        const n = toInt(a[1]); if (n < 0) fail("ERR Number of keys can't be negative"); if (n > a.length - 2) fail("ERR Number of keys can't be greater than number of args"); if (!this.lua) fail('ERR скрипты не загружены');
        this.frozen = this.now(); try { return this.lua!(a[0], a.slice(2, 2 + n), a.slice(2 + n), (c) => { const cmd = c[0]?.toLowerCase(); if (!(cmd in ARITY)) return { t: 'err', v: 'ERR Unknown Redis command called from script' }; const k = ARITY[cmd]; if (k > 0 ? c.length !== k : c.length < -k) return { t: 'err', v: 'ERR Wrong number of args calling Redis command from script' }; if (['multi', 'exec', 'discard', 'eval'].includes(cmd)) return { t: 'err', v: 'ERR This Redis command is not allowed from script' }; return this.one(c); }); } finally { this.frozen = undefined; }
      }
    }
    return fail('ERR unknown command');
  }
}
const enc = new TextEncoder(), bytes = (s: string) => enc.encode(s).length;
const whole = (x: string) => /^-?(0|[1-9]\d{0,17})$/.test(x);
const entry = (x: { id: Id; fields: string[] }): Reply => ({ t: 'list', v: [bulk(idText(x.id)), list(x.fields)] });
const pend = (g: Group) => [...g.pending].map(([p, x]) => [toId(p), x] as const).sort((a, b) => (later(a[0], b[0]) ? 1 : -1));
const encoding = ({ value: v, big, text, raw }: Entry) => {
  switch (v.k) { case 'stream': return 'stream'; case 'string': return raw ? 'raw' : whole(v.v) ? 'int' : bytes(v.v) <= 44 ? 'embstr' : 'raw'; case 'hash': return big ? 'hashtable' : 'listpack'; case 'zset': return big ? 'skiplist' : 'listpack'; case 'set': return big ? 'hashtable' : text ? 'listpack' : 'intset'; case 'list': return v.v.reduce((n, x) => n + bytes(x) + 2, 0) <= 8192 ? 'listpack' : 'quicklist'; }
};

// HyperLogLog как в Redis: 2^14 регистров, MurmurHash64A, оценка Эртля. Поэтому ошибка здесь такая же, как у настоящего.
const REGS = 16384, M = 0xc6a4a7935bd1e995n, MASK = (1n << 64n) - 1n;
function murmur(s: string) {
  const d = enc.encode(s), view = new DataView(d.buffer, d.byteOffset, d.length); let h = 0xadc83b19n ^ ((BigInt(d.length) * M) & MASK), i = 0;
  for (; i + 8 <= d.length; i += 8) { let k = (view.getBigUint64(i, true) * M) & MASK; k ^= k >> 47n; k = (k * M) & MASK; h = ((h ^ k) * M) & MASK; }
  if (i < d.length) { let k = 0n; for (let j = d.length - 1; j >= i; j--) k = (k << 8n) | BigInt(d[j]); h = ((h ^ k) * M) & MASK; }
  h ^= h >> 47n; h = (h * M) & MASK; return h ^ (h >> 47n);
}
function put(r: Uint8Array, s: string) { const h = murmur(s), i = Number(h & 16383n); let rest = (h >> 14n) | (1n << 50n), n = 1; while (!(rest & 1n)) { rest >>= 1n; n++; } if (n <= r[i]) return false; r[i] = n; return true; }
const encode = (r: Uint8Array) => { let s = 'HYLL'; for (const x of r) s += String.fromCharCode(x + 1); return s; }, decode = (s: string) => Uint8Array.from(s.slice(4), (c) => c.charCodeAt(0) - 1);
function estimate(r: Uint8Array) {
  const q = 50, m = REGS, hist = new Array(64).fill(0); for (const x of r) hist[x]++;
  const tau = (x: number) => { if (x === 0 || x === 1) return 0; let y = 1, z = 1 - x, was; do { x = Math.sqrt(x); was = z; y *= 0.5; z -= (1 - x) ** 2 * y; } while (was !== z); return z / 3; }, sigma = (x: number) => { if (x === 1) return Infinity; let y = 1, z = x, was; do { x *= x; was = z; z += x * y; y += y; } while (was !== z); return z; };
  let z = m * tau((m - hist[q + 1]) / m); for (let j = q; j >= 1; j--) z = (z + hist[j]) * 0.5; z += m * sigma(hist[0] / m); return Math.round((0.721347520444481703680 * m * m) / z);
}

/** Разбор строки как в redis-cli: слова, "строки" с экранированием, 'строки'. undefined, если кавычки не закрыты. */
export function words(line: string): string[] | undefined {
  const out: string[] = []; let i = 0;
  while (i < line.length) {
    while (/\s/.test(line[i] ?? '')) i++; if (i >= line.length) break; let w = '';
    if (line[i] === '"' || line[i] === "'") { const q = line[i++]; for (;;) { if (i >= line.length) return; if (line[i] === '\\' && q === '"') { const c = line[i + 1]; w += { n: '\n', t: '\t', r: '\r' }[c] ?? c; i += 2; } else if (line[i] === q) { i++; break; } else w += line[i++]; } if (i < line.length && !/\s/.test(line[i])) return; }
    else while (i < line.length && !/\s/.test(line[i])) w += line[i++];
    out.push(w);
  }
  return out;
}
const quote = (s: string) => `"${[...s].map((c) => (c === '"' || c === '\\' ? '\\' + c : c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : c < ' ' ? '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0') : c)).join('')}"`;
/** Как это напечатал бы redis-cli. */
export function show(r: Reply, pad = ''): string {
  switch (r.t) {
    case 'ok': return r.v; case 'int': return `(integer) ${r.v}`; case 'bulk': return quote(r.v); case 'nil': return '(nil)'; case 'err': return `(error) ${r.v}`;
    case 'list': { if (!r.v.length) return '(empty array)'; const w = String(r.v.length).length; return r.v.map((x, i) => `${i ? pad : ''}${String(i + 1).padStart(w)}) ${show(x, pad + ' '.repeat(w + 2))}`).join('\n'); }
  }
}
