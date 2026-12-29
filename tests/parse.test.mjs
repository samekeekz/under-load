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

test('схема: перебор сочетаний ловит дыры в испытаниях', () => {
  const nodes = 'node a 0,0 | Клиент | |\nnode b 1,0 | Сервис | |\nnode c 2,0 | База | |\nwire a > b\nwire b > c\n', pick = (id) => `choice ${id} | Что?\n- x | Первое\n- y | Второе\n- z | Третье\n`;
  const cases = ['k', 'l', 'm'].map((id) => `case Проверка ${id}\nno | ${id}=x | сломалось\nyes | * | держит\n`), last = 'case Вместе\nno | k=y/z, l=y | сломалось\nno | m=y | сломалось\nyes | * | держит\n';
  const make = (c, n = nodes) => parseBlock('design Имя', n + ['k', 'l', 'm'].map(pick).join('') + c.join('') + '> вывод', 'x'), ok = make([...cases, last]);
  assert.equal(ok.nodes.length, 3); assert.equal(ok.cases[3].rules.length, 3);
  assert.throws(() => make(cases), /четыре испытания/);
  assert.throws(() => make([...cases, 'case Дыра\nno | k=x | сломалось\n']), /не знает ответа/);
  assert.throws(() => make([...cases, 'case Легко\nyes | * | держит\n']), /слишком легко/);
  assert.throws(() => make([...cases, last.replace('yes | * | держит', 'yes | * | держит\nno | k=x | не увидит никто')]), /не дойти/);
  assert.throws(() => make([...cases, last.replace('k=y/z', 'k=нет')]), /условие/);
  assert.throws(() => make([...cases, last], nodes + 'node d 3,0 | Лишний | |\n'), /висит один/);
  assert.throws(() => make([...cases, last], nodes + 'wire a > c\n'), /идёт через b/);
});
