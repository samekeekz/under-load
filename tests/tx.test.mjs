// Каждая цель симулятора транзакций в уроках должна быть достижима: такой вариант есть, и база хоть раз отвечала именно так.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseLesson } from '../tools/parse-lesson.mjs';
import { outcomes } from '../src/sims/tx.model.ts';

const dir = new URL('../content/', import.meta.url), tape = (name) => JSON.parse(fs.readFileSync(new URL(`tx/${name}.json`, dir), 'utf8'));
test('цели симулятора tx достижимы', () => {
  let seen = 0;
  for (const f of fs.readdirSync(new URL('lessons/', dir)).filter((x) => x.endsWith('.md'))) {
    for (const s of parseLesson(fs.readFileSync(new URL('lessons/' + f, dir), 'utf8'), f.slice(0, -3)).steps) for (const b of s.blocks) {
      if (b.kind !== 'sim' || b.name !== 'tx') continue;
      const { variants } = tape(b.params.scenario);
      for (const id of b.params.variants ?? []) assert.ok(variants.some((v) => v.id === id), `${f}: нет варианта ${id}`);
      for (const [id, kind, text] of b.params.goals ?? []) {
        const v = variants.find((x) => x.id === id), kinds = v && outcomes(v).list.map((x) => x.kind); seen++;
        assert.ok(kinds?.includes(kind), `${f}: цель «${text}» недостижима, бывает ${kinds}`);
        assert.ok(!b.params.variants || b.params.variants.includes(id), `${f}: вариант ${id} скрыт`);
      }
    }
  }
  assert.ok(seen > 5);
});
