const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../www/lessons.js');
const P = require('../www/progress.js');
const { compare, letters, speakers, validLesson } = require('../www/listening.js');

test('all 240 dialogue lines have working dictation and role assignments in both books', () => {
  let sections = 0, lines = 0, multi = 0;
  const doc = P.empty();
  for (const entry of KR_LESSONS) {
    const data = require('../www/' + entry.path);
    assert(validLesson(data, entry));
    for (const [section, part] of data.dialogues.entries()) {
      sections++;
      const roles = speakers(part);
      assert(roles.length > 1);
      if (roles.length > 2) multi++;
      for (const [line, item] of part.lines.entries()) {
        lines++;
        assert(roles.includes(item.speaker));
        const tokens = letters(item.korean);
        assert(tokens.length);
        assert.equal(compare(item.korean, tokens.join(' ').normalize('NFD')).errors, 0);
        assert.equal(compare(item.korean, tokens.slice(1).join('')).errors, 1);
        P.recordEvent(doc, { type:'listening', mode:'dictation', at:Date.now(),
          path:entry.path, section, line, correct:true });
      }
    }
  }
  assert.deepEqual([KR_LESSONS.length, sections, lines, multi], [11, 44, 240, 4]);
  assert.equal(Object.keys(P.validate(doc).events).length, 240);
  assert.deepEqual(doc.words, {});
  assert.deepEqual(doc.quizzes, {});
});

test('dictation keeps digits, aligns missing, extra and replaced syllables and ignores punctuation', () => {
  assert.deepEqual(letters('  ０! 가?！'), ['０','가']);
  assert.equal(compare('40분쯤 걸립니다.', ' 40분쯤걸립니다！').errors, 0);
  const edit = (typed) => compare('가나다', typed).parts.filter(p => p.kind !== 'same');
  assert.deepEqual(edit('가다'), [{ kind:'missing', expected:'나', actual:'' }]);
  assert.deepEqual(edit('가나마'), [{ kind:'wrong', expected:'다', actual:'마' }]);
  assert.deepEqual(edit('아가나다'), [{ kind:'extra', expected:'', actual:'아' }]);
  assert.equal(compare('123-456', '123-457').errors, 1);
  assert.equal(compare('안녕', '').errors, 2);
  assert.equal(compare('가', '가'.repeat(200)).errors, 199);
});

test('a stale or malformed lesson cannot silently assign events to a different dialogue', () => {
  const entry = KR_LESSONS[0];
  const file = structuredClone(require('../www/' + entry.path));
  assert(!validLesson(file, KR_LESSONS.at(-1)));
  assert(!validLesson({ ...file, dialogues:[] }, entry));
  file.dialogues[0].lines[0].speaker = '';
  assert(!validLesson(file, entry));
});
