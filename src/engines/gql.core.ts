// GraphQL-сервер билетного магазина прямо в браузере: настоящий graphql-js, данные в памяти, каждое обращение «к базе» записано.
import { GraphQLError, Kind, buildSchema, execute, getNamedType, isCompositeType, isListType, isNonNullType, parse, validate, type DocumentNode, type GraphQLObjectType, type GraphQLSchema, type SelectionSetNode } from 'graphql';
import { SDL, type GqlOptions } from './gql.schema.ts';


export interface GqlRun { data?: unknown; errors?: { message: string; path?: (string | number)[]; line?: number; col?: number }[]; log: { wave: number; sql: string; rows: number }[]; waves: number; rows: number; cost: number; invalid?: boolean }

const TITLES = ['Полночный джаз', 'Струнный квартет', 'Рок на крыше', 'Опера «Абай»', 'Стендап для своих', 'Вечер романсов', 'Электронный лес', 'Хор мальчиков', 'Симфония № 7', 'Домбра и бас'];
const HALLS = [{ id: 1, name: 'Филармония', capacity: 800 }, { id: 2, name: 'Арена', capacity: 5000 }, { id: 3, name: 'Клуб «Подвал»', capacity: 120 }], NAMES = ['Алия', 'Берик', 'Вера', 'Данияр', 'Ева', 'Жанна', 'Илья', 'Камила'], WORDS = ['Звук отличный', 'Долго искали вход', 'Приду ещё раз', 'Сидел за колонной', 'Лучший вечер года'];
const concerts = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, title: TITLES[i % 10] + (i > 9 ? `, ${Math.floor(i / 10) + 1}-й вечер` : ''), date: new Date(Date.UTC(2027, 0, 9 + i * 2)).toISOString().slice(0, 10), price: 4000 + ((i * 7) % 10) * 1000, hallId: (i % 3) + 1 }));
const users = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, name: NAMES[i % 8] + (i > 7 ? ` ${'АБВГД'[Math.floor(i / 8)]}.` : ''), email: `user${i + 1}@example.com` }));
const reviews = concerts.flatMap((c) => Array.from({ length: 5 }, (_, i) => ({ id: c.id * 10 + i, concertId: c.id, text: WORDS[(c.id + i) % 5], stars: 5 - ((c.id + i) % 3), userId: ((c.id * 3 + i * 7) % 40) + 1 })));

/** Обращения копятся до конца хода и уходят вместе. Один такой поход к базе и обратно это волна. */
class Db {
  log: GqlRun['log'] = []; waves = 0; rows = 0; #due: (() => void)[] = []; #before = new Set<() => void>(); #timer = false;
  orders = [{ id: 501, userId: 1, concertId: 1, seats: 2, status: 'paid' }, { id: 502, userId: 1, concertId: 4, seats: 1, status: 'new' }, { id: 503, userId: 2, concertId: 1, seats: 4, status: 'paid' }];
  #tick() { if (this.#timer) return; this.#timer = true; setTimeout(() => { this.#timer = false; for (const f of this.#before) f(); this.#before.clear(); this.waves++; const go = this.#due; this.#due = []; for (const f of go) f(); }, 0); }
  ask<T>(sql: string, get: () => T): Promise<T> {
    if (this.log.length > 20_000) throw new GraphQLError('Больше 20 000 обращений к базе. Настоящий сервер к этому мигу уже лежит.');
    const line = { wave: 0, sql, rows: 0 }; this.log.push(line); this.#tick();
    return new Promise((ok) => this.#due.push(() => { line.wave = this.waves; const r = get(); line.rows = Array.isArray(r) ? r.length : r ? 1 : 0; this.rows += line.rows; ok(r); }));
  }
  later(f: () => void) { this.#before.add(f); this.#tick(); }
}
/** DataLoader в двадцать строк: собрать ключи за один ход, спросить разом, раздать каждому своё. */
class Loader<V> {
  #cache = new Map<string, Promise<V>>(); #keys: string[] = []; #wait = new Map<string, (v: V) => void>();
  db: Db; load: (keys: string[]) => Promise<Map<string, V>>;
  constructor(db: Db, load: (keys: string[]) => Promise<Map<string, V>>) { this.db = db; this.load = load; }
  #send = async () => { const keys = this.#keys, wait = this.#wait; this.#keys = []; this.#wait = new Map(); const got = await this.load(keys); for (const [k, ok] of wait) ok(got.get(k)!); };
  get(key: string | number) { const k = String(key); let p = this.#cache.get(k); if (!p) { p = new Promise<V>((ok) => this.#wait.set(k, ok)); this.#cache.set(k, p); this.#keys.push(k); this.db.later(this.#send); } return p; }
}
const byKeys = <T,>(keys: string[], f: (k: string) => T) => new Map(keys.map((k) => [k, f(k)])), clamp = (n: number) => { if (n < 0) throw new GraphQLError('first не может быть меньше нуля'); return n; };

function context(o: GqlOptions) {
  const db = new Db(), me = o.user === 'guest' || !o.user ? undefined : o.user === 'admin' ? { id: 0, name: 'Администратор', email: 'admin@example.com' } : users[0];
  const one = <T extends { id: number }>(table: string, all: () => T[]) => {
    const many = new Loader<T | null>(db, async (keys) => { const rows = await db.ask(`select * from ${table} where id in (${keys.join(', ')})`, () => all().filter((x) => keys.includes(String(x.id)))); return byKeys(keys, (k) => rows.find((x) => String(x.id) === k) ?? null); });
    return (id: number | string) => (o.loader ? many.get(id) : db.ask(`select * from ${table} where id = ${Number(id) || 0}`, () => all().find((x) => x.id === Number(id)) ?? null));
  };
  const list = <T extends object>(table: string, column: string, order: string, all: () => T[]) => {
    const loaders = new Map<number, Loader<T[]>>(), pick = (k: string, n: number) => all().filter((x) => String((x as any)[column]) === k).slice(0, n), col = column.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
    return (id: number, first: number) => {
      const n = clamp(first); if (!o.loader) return db.ask(`select * from ${table} where ${col} = ${id} order by ${order} limit ${n}`, () => pick(String(id), n));
      if (!loaders.has(n)) loaders.set(n, new Loader(db, async (keys) => { const rows = await db.ask(`select * from ${table} where ${col} in (${keys.join(', ')}) and n <= ${n}`, () => keys.flatMap((k) => pick(k, n))); return byKeys(keys, (k) => rows.filter((x) => String((x as any)[column]) === k)); }));
      return loaders.get(n)!.get(id);
    };
  };
  return { o, db, me, concert: one('concerts', () => concerts), hall: one('halls', () => HALLS), user: one('users', () => users), order: one('orders', () => db.orders), reviewsOf: list('reviews', 'concertId', 'id', () => reviews), concertsOf: list('concerts', 'hallId', 'date', () => concerts), ordersOf: list('orders', 'userId', 'id', () => db.orders) };
}
type Ctx = ReturnType<typeof context>;
const denied = () => { throw new GraphQLError('Нет прав на это поле', { extensions: { code: 'FORBIDDEN' } }); }, cursor = (id: number) => btoa(`id:${id}`), left = (id: number) => (id % 5 === 0 ? 0 : 3 + (id % 40));
const R: Record<string, Record<string, (row: any, args: any, c: Ctx) => unknown>> = {
  Query: {
    concerts: (_, a, c) => c.db.ask(`select * from concerts order by date limit ${clamp(a.first)}`, () => concerts.slice(0, a.first)),
    concert: (_, a, c) => c.concert(a.id), me: (_, _a, c) => c.me ?? null,
    user: (_, a, c) => (c.me?.id === 0 || String(c.me?.id) === a.id ? c.user(a.id) : denied()),
    catalog: async (_, a, c) => {
      const n = clamp(a.first); let from = 0; if (a.after != null) { let s = ''; try { s = atob(a.after); } catch { /* ниже */ } const m = /^id:(\d+)$/.exec(s); if (!m) throw new GraphQLError('Курсор испорчен. Бери его из pageInfo.endCursor'); from = +m[1]; }
      const rows = await c.db.ask(`select * from concerts where id > ${from} order by id limit ${n + 1}`, () => concerts.filter((x) => x.id > from).slice(0, n + 1)), nodes = rows.slice(0, n);
      return { nodes, edges: nodes.map((node) => ({ node, cursor: cursor(node.id) })), pageInfo: { endCursor: nodes.length ? cursor(nodes.at(-1)!.id) : null, hasNextPage: rows.length > n } };
    },
  },
  Mutation: {
    book: async (_, a, c) => {
      const row = await c.concert(a.concertId); if (!row) throw new GraphQLError('Такого концерта нет');
      if (!c.me) throw new GraphQLError('Сначала войди', { extensions: { code: 'UNAUTHENTICATED' } });
      if (a.seats < 1) throw new GraphQLError('Мест должно быть больше нуля');
      if (row.id === 3) return { __typename: 'SalesClosed', since: '2027-01-05' };
      const free = left(row.id); if (a.seats > free) return { __typename: 'NotEnoughSeats', left: free };
      const order = await c.db.ask(`insert into orders (user_id, concert_id, seats) values (${c.me.id}, ${row.id}, ${a.seats}) returning *`, () => { const o = { id: 504 + c.db.orders.length - 3, userId: c.me!.id, concertId: row.id, seats: a.seats, status: 'new' }; c.db.orders.push(o); return o; });
      return { __typename: 'Booked', order };
    },
    cancel: async (_, a, c) => { const o = await c.order(a.orderId); if (!o) return null; if (c.me?.id !== 0 && o.userId !== c.me?.id) return denied(); return c.db.ask(`update orders set status = 'cancelled' where id = ${o.id} returning *`, () => Object.assign(o, { status: 'cancelled' })); },
  },
  Concert: { hall: (r, _, c) => c.hall(r.hallId), reviews: (r, a, c) => c.reviewsOf(r.id, a.first), seatsLeft: (r) => { if (r.id === 2) throw new GraphQLError('Служба мест не ответила за 2 секунды'); return left(r.id); } },
  Hall: { concerts: (r, a, c) => c.concertsOf(r.id, a.first) },
  Review: { author: (r, _, c) => c.user(r.userId) },
  User: { orders: (r, a, c) => (c.o.guard === 'field' && c.me?.id !== 0 && c.me?.id !== r.id ? denied() : c.ordersOf(r.id, a.first)), email: (r, _, c) => (c.o.guard === 'field' && c.me?.id !== 0 && c.me?.id !== r.id ? denied() : r.email) },
  Order: { concert: (r, _, c) => c.concert(r.concertId), total: async (r, _, c) => (await c.concert(r.concertId))!.price * r.seats },
};
let plain: GraphQLSchema | undefined, strict: GraphQLSchema | undefined;
const schemaOf = (o: GqlOptions) => (o.strict ? (strict ??= buildSchema(SDL.replace('seatsLeft: Int\n', 'seatsLeft: Int!\n'))) : (plain ??= buildSchema(SDL)));

const typeOf = (schema: GraphQLSchema, name: string) => schema.getType(name) as unknown as GraphQLObjectType;
/** Сколько объектов запрос может вернуть, если все списки заполнятся до first. Считается до запуска. */
export function cost(schema: GraphQLSchema, doc: DocumentNode, vars: Record<string, unknown> = {}): number {
  const frags = new Map(doc.definitions.flatMap((d) => (d.kind === Kind.FRAGMENT_DEFINITION ? [[d.name.value, d] as const] : [])));
  const walk = (set: SelectionSetNode, type: GraphQLObjectType, times: number, parent?: number): number => set.selections.reduce((sum, s) => {
    if (s.kind === Kind.FRAGMENT_SPREAD) return sum + walk(frags.get(s.name.value)!.selectionSet, typeOf(schema, frags.get(s.name.value)!.typeCondition.name.value), times, parent);
    if (s.kind === Kind.INLINE_FRAGMENT) return sum + walk(s.selectionSet, s.typeCondition ? typeOf(schema, s.typeCondition.name.value) : type, times, parent);
    const field = type.getFields?.()[s.name.value]; if (!field || !s.selectionSet) return sum;
    let t: any = field.type, many = false; while (isNonNullType(t) || isListType(t)) { many ||= isListType(t); t = t.ofType; }
    const arg = field.args.find((a) => a.name === 'first'), node = s.arguments?.find((a) => a.name.value === 'first')?.value, first = !arg ? undefined : node?.kind === Kind.INT ? +node.value : node?.kind === Kind.VARIABLE ? Number(vars[node.name.value] ?? 3) : Number(/first: Int = (\d+)/.exec(`first: Int = ${field.name === 'reviews' ? 2 : 3}`)![1]);
    const n = times * (many ? first ?? parent ?? 1 : 1); return sum + (isCompositeType(getNamedType(t)) ? n : 0) + walk(s.selectionSet, getNamedType(t) as unknown as GraphQLObjectType, n, many ? undefined : first);
  }, 0);
  const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION); if (!op || op.kind !== Kind.OPERATION_DEFINITION) return 0;
  const root: unknown = schema.getRootType(op.operation); return walk(op.selectionSet, root as GraphQLObjectType, 1);
}
const flat = (e: GraphQLError) => ({ message: e.message, ...(e.path && { path: [...e.path] }), ...(e.locations?.[0] && { line: e.locations[0].line, col: e.locations[0].column }) });

export async function runGql(query: string, o: GqlOptions = {}, vars: Record<string, unknown> = {}): Promise<GqlRun> {
  const empty = { log: [], waves: 0, rows: 0, cost: 0, invalid: true }, schema = schemaOf(o); let doc: DocumentNode;
  try { doc = parse(query); } catch (e) { return { ...empty, errors: [flat(e as GraphQLError)] }; }
  const wrong = validate(schema, doc); if (wrong.length) return { ...empty, errors: wrong.map(flat) };
  if (doc.definitions.some((d) => d.kind === Kind.OPERATION_DEFINITION && d.operation === 'subscription')) return { ...empty, errors: [{ message: 'Подписки в этом окне не запускаются' }] };
  const objects = cost(schema, doc, vars); if (o.limit && objects > o.limit) return { ...empty, cost: objects, errors: [{ message: `Запрос слишком дорогой: до ${objects} объектов при пределе ${o.limit}` }] };
  const c = context(o);
  const r = await execute({ schema, document: doc, contextValue: c, variableValues: vars, fieldResolver: (row, args, ctx, info) => { const f = R[info.parentType.name]?.[info.fieldName]; return f ? f(row, args, ctx as Ctx) : (row as any)?.[info.fieldName]; } });
  return { data: r.data, errors: r.errors?.map(flat), log: c.db.log, waves: c.db.waves, rows: c.db.rows, cost: objects };
}
/** Проходит ли запрос по схеме ученика. */
export function against(sdl: string, query: string): string[] { const schema = buildSchema(sdl); return validate(schema, parse(query)).map((e) => e.message); }
export const problems = (sdl: string): { message: string; line?: number; col?: number } | undefined => { try { buildSchema(sdl); } catch (e) { return e instanceof GraphQLError ? flat(e) : { message: (e as Error).message }; } };
