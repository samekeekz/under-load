import test from 'node:test';
import assert from 'node:assert/strict';
import { split } from '../src/engines/split.ts';
const texts = (s) => split(s).map((p) => p.text);
test('скрипт делится на команды, как в psql', () => {
  assert.deepEqual(texts('vacuum orders; select 1;\n'), ['vacuum orders', 'select 1']);
  assert.deepEqual(texts("select ';', 'it''s;' ; select \"a;b\""), ["select ';', 'it''s;'", 'select "a;b"']);
  assert.deepEqual(texts('-- a; b\nselect 1 /* x; y */; -- конец;'), ['-- a; b\nselect 1 /* x; y */']);
  assert.deepEqual(texts('do $$ begin perform 1; end $$; select $q$a;$q$'), ['do $$ begin perform 1; end $$', 'select $q$a;$q$']);
  assert.deepEqual(texts('  ;; -- пусто\n'), []);
});
test('место ошибки считается от начала скрипта', () => { const [, b] = split('select 1;\n  select oops'); assert.equal('select 1;\n  select oops'.slice(b.from), 'select oops'); });
