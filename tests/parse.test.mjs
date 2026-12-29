import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBlock, parseLesson, parseQuestions } from '../tools/parse-lesson.mjs';

test('вопрос: варианты, пояснения, код', () => {
  const [q] = parseQuestions('? Что выведет?\n```cs\nint x;\n```\n+ 1\n  > да\n- 2\n> потому', 'x');
  assert.equal(q.code, 'int x;');
  assert.deepEqual(q.options, [{ ok: true, text: '1', why: 'да' }, { ok: false, text: '2' }]);
  assert.equal(q.why, 'потому');
});
test('вопрос без верного варианта или объяснения не проходит', () => {
  assert.throws(() => parseQuestions('? A\n- 1\n- 2\n> x', 'x'), /нет верного/);
  assert.throws(() => parseQuestions('? A\n+ 1\n- 2', 'x'), /нет объяснения/);
});
test('задание: части и подсказки', () => {
  const t = parseBlock('task cs', 'Условие\n--- start\na\n--- solution\nb\n--- tests\nc\n--- hint\n1\n--- hint\n2', 'x');
  assert.deepEqual([t.text, t.start, t.solution, t.tests, t.hints], ['Условие', 'a', 'b', 'c', ['1', '2']]);
  assert.throws(() => parseBlock('task cs', 'У\n--- start\na\n--- tests\nc', 'x'), /solution/);
});
test('поиск ошибки: строка вне кода не проходит', () => {
  assert.equal(parseBlock('bug', '? Где?\n```cs\na\nb\n```\n= 2\n> вот', 'x').rows[0], 2);
  assert.throws(() => parseBlock('bug', '? Где?\n```cs\na\nb\n```\n= 3\n> вот', 'x'));
});
test('директива C# внутри блока кода не считается шагом, незакрытый блок ловится', () => {
  const head = 'title: A\nabout: b\nmin: 5\n# one | Раз\n';
  assert.throws(() => parseLesson(head + '::: run cs\n# region | x\n', 'l'), /не закрыт/);
  assert.throws(() => parseLesson(head + 'текст', 'l'), /трёх видов действий/);
});
