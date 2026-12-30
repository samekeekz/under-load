// Теория есть в каждой главе: рассказ с рисунком и вопросами собеседования в начале, конспект в конце.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import course from '../content/course.mjs';
import { parseLesson } from '../tools/parse-lesson.mjs';

const lessons = course.flatMap((t) => t.chapters).map((c) => ({ ...parseLesson(fs.readFileSync(new URL(`../content/lessons/${c.id}.md`, import.meta.url), 'utf8'), c.id), id: c.id }));

test('в каждой главе теория идёт второй, в ней есть рисунок и вопросы', () => {
  assert.ok(lessons.length >= 75);
  const bad = lessons.filter((l) => { const s = l.steps[1], t = s.blocks.map((b) => b.kind); return s.id !== 'theory' || !t.some((k) => k === 'scheme' || k === 'lanes') || t.at(-1) !== 'asked'; });
  assert.deepEqual(bad.map((l) => l.id), []);
});
test('в каждой главе есть конспект на 8–12 пунктов перед источниками', () => {
  const bad = lessons.filter((l) => { const i = l.steps.findIndex((s) => s.id === 'gist'), n = i < 0 ? 0 : l.steps[i].blocks.map((b) => b.text ?? '').join('\n').split('\n').filter((x) => x.startsWith('- ')).length; return n < 8 || n > 12 || l.steps[i + 1]?.id !== 'more'; });
  assert.deepEqual(bad.map((l) => l.id), []);
});
