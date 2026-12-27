const test = require('node:test');
const assert = require('node:assert/strict');

require('../www/lessons.js');
const Progress = require('../www/progress.js');
const { grammarId } = require('../www/study.js');
const { indexLesson, makeIndex, search, related, practice, keyOf } = require('../www/knowledge.js');

const files = KR_LESSONS.map(l => require('../www/' + l.path));
const index = makeIndex(KR_LESSONS.flatMap((l, i) => indexLesson(l, files[i], grammarId)));
const get = (lessonNo, id) => index.byKey.get(keyOf(KR_LESSONS[lessonNo - 1].path, id));

test('knowledge covers the published bilingual edition with stable per-account annotation keys', () => {
  const counts = {};
  const doc = Progress.empty();
  for (const row of index.rows) {
    counts[row.kind] = (counts[row.kind] || 0) + 1;
    assert.ok(row.kr && row.cn);
    assert.equal(index.byKey.get(row.key), row);
    Progress.annotate(doc, row.key, { favorite: true });
  }
  assert.deepEqual(counts, { word:1211, grammar:85, dialogue:240, example:1636, question:110 });
  assert.equal(Object.keys(Progress.annotations(doc)).length, index.rows.length);
  assert.deepEqual(doc.words, {});
  assert.deepEqual(doc.quizzes, {});
  assert.deepEqual(doc.events, {});
});

test('Korean, Chinese, normalized Hangul and lesson filtering separate three senses of 일', () => {
  const senses = search(index, {query:' 일 '}).slice(0,3);
  assert.deepEqual(senses.map(r => r.kr), ['일','일','일']);
  assert.deepEqual(senses.map(r => r.id), ['v3_7','v4_84','v5_32']);
  assert.deepEqual(related(index,senses[0]).forms, senses.slice(1));
  assert.equal(search(index, {query:'汉字数词 1', kind:'word', path:senses[1].path})[0], senses[1]);
  assert.deepEqual(search(index, {query:'무역'.normalize('NFD')}).slice(0,2).map(r=>r.id), ['v8_58','b2_v1_1']);
  assert.equal(search(index, {query:'일', filter:r => r.id==='v5_32'})[0], senses[2]);
  assert.ok(search(index, {query:'때문에',kind:'grammar'})[0].kr.includes('때문에'));
});

test('source examples, grammar exercises, dialogue neighbors and Korean text matches resolve in both directions', () => {
  let mapped = 0;
  for (const row of index.rows) {
    if (row.kind === 'example') assert.ok(index.examples.get(row.parent.key).includes(row));
    if (row.grammar) {
      assert.equal(index.byKey.get(row.grammar).kind, 'grammar');
      assert.ok(index.questions.get(row.grammar).includes(row));
      mapped++;
    }
  }
  assert.equal(mapped, 92);
  const first = get(1,'dialogue-line-0-0');
  assert.deepEqual(related(index,first).direct, [get(1,'dialogue-line-0-1')]);
  assert.ok(related(index, get(1,'v1_1')).matches.dialogue.includes(first));
  assert.equal(related(index,get(1,'grammar-ex-g1_2-0')).direct[0], get(1,'g1_2'));
  assert.equal(related(index,get(1,'e1_1')).direct[0], get(1,'g1_2'));
  assert.ok(related(index,get(2,'g2_5')).forms.some(g => g.kr==='N에²'));
  assert.equal(related(index, get(11,'b2_e1_4')).direct[0], get(11,'b2_g1_1'));
});

test('offline quizzes use original explanations or translations with context, without mutating the reader', () => {
  const before = JSON.stringify(files);
  for (const row of [get(3,'v3_7'),get(1,'dialogue-line-0-0'),get(1,'grammar-ex-g1_2-0'),
      get(1,'g1_2'),get(11,'b2_e1_1')]) {
    const quiz = practice(index,row,()=>.99);
    assert.equal(new Set(quiz.options).size, quiz.options.length);
    if (quiz.source.kind === 'question') {
      assert.equal(quiz.answer, quiz.source.answer);
      assert.equal(quiz.reason, quiz.source.cn);
    } else {
      assert.equal(quiz.options[quiz.answer], row.cn);
      assert.ok(quiz.prompt.includes(row.kr));
    }
    if (row.kind === 'word') assert.ok(quiz.prompt.includes('아버지'));
  }
  assert.equal(JSON.stringify(files), before);
});

test('inconsistent course files are not indexed under a current lesson key', () => {
  const lesson = KR_LESSONS[0], data = files[0];
  for (const field of ['grammar','dialogues','vocabulary','exercises']) {
    assert.throws(() => indexLesson(lesson, {...data, [field]:data[field].slice(1)}, grammarId));
  }
});
