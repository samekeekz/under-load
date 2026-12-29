import test from 'node:test';
import assert from 'node:assert/strict';
import { overlay, track } from '../src/merge.ts';
import { initial } from '../src/progress.ts';
import { rollout } from '../src/sims/rollout.model.ts';

test('две вкладки: своё несохранённое ложится поверх чужой записи', () => {
  const start = initial(), mine = { ...start, drafts: { 'race/say/explain1': 'мой текст' }, quiz: { race: 60 } }, dirty = new Set(); track(start, mine, dirty);
  const theirs = { ...start, done: { 'race/seat/bug1': 5 }, quiz: { race: 100 }, drafts: { 'race/fix/task1': 'их код' } }, got = overlay(theirs, mine, dirty);
  assert.deepEqual(got.drafts, { 'race/fix/task1': 'их код', 'race/say/explain1': 'мой текст' }); assert.deepEqual(got.done, theirs.done); assert.equal(got.quiz.race, 100);
});
test('две вкладки: удалённый у себя черновик не возвращается', () => {
  const start = { ...initial(), drafts: { a: '1', b: '2' } }, mine = { ...start, drafts: { b: '2' } }, dirty = new Set(); track(start, mine, dirty);
  assert.deepEqual(overlay({ ...start, theme: 'dark' }, mine, dirty).drafts, { b: '2' });
});
test('выкатка: пауза спасает от отказов, терпение от обрывов', () => {
  const base = { spread: 4, longest: 8, rps: 50, grace: 30 };
  assert.deepEqual([rollout({ ...base, pause: 0, wait: 30 }).refused, rollout({ ...base, pause: 4, wait: 30 }).refused], [200, 0]);
  assert.equal(rollout({ ...base, pause: 4, wait: 5 }).cut, 150); assert.equal(rollout({ ...base, pause: 4, wait: 10 }).cut, 0);
  assert.equal(rollout({ ...base, pause: 10, wait: 30, grace: 12 }).cut, 300); assert.equal(rollout({ ...base, pause: 10, wait: 30, grace: 12 }).killed, true);
});
