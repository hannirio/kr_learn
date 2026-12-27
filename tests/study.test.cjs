const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../www/lessons.js');
const P = require('../www/progress.js');
const S = require('../www/study.js');
const catalog = global.KR_LESSONS;
const first = catalog[0].path;
const second = catalog[1].path;
const at = new Date(2026, 11, 31, 11, 0).getTime();
const report = doc => S.summary(catalog, {doc, events:doc.events}, at);

test('review levels use local calendar days, with minute-level retries and a bounded schedule', () => {
  let previous;
  for (const days of [1, 3, 7, 14, 30, 60, 120, 120]) {
    previous = S.schedule(previous, 2, at);
    assert.equal(previous.due, new Date(2026, 11, 31 + days).getTime());
  }
  assert.equal(S.schedule(previous, 0, at).due, at + 600000);
  assert.equal(S.schedule(previous, 1, at).step, 0);
  assert.equal(S.schedule(null, 3, at).step, 1);
});

test('overdue words come before new words and manually mastered items stay out of the fresh pool', () => {
  const doc = P.empty();
  P.change(doc,'words',first,'v1_1',true);
  P.recordEvent(doc,{id:'v2_1', path:second, at:at-86400000, type:'review', value:2, mode:'kr'});
  P.recordEvent(doc,{id:'v1_3', path:first, at:at-600000, type:'review', value:0, mode:'audio'});
  P.recordEvent(doc,{id:'v1_4', path:first, at, type:'review', value:1, mode:'cn'});
  const summary = report(doc);
  assert.deepEqual(S.plan(summary,catalog[0],4,false).queue.map(w => w.id),['v2_1','v1_3','v1_2','v1_5']);
  assert.deepEqual(S.plan(summary,catalog[0],2,true).queue.map(w => w.id),['v1_3','v1_2']);
  assert.equal(summary.streak,2);
  assert.equal(summary.week[6].reviews,2);
  assert.equal(summary.reviewedToday.size,2);
});

test('retry history remains separate from the main quiz and survives reset, duplicate sync, export and restore', () => {
  const doc=P.empty();
  P.change(doc,'quizzes',first,'e1_1',0);
  P.recordEvent(doc,{type:'answer',at:at-1,path:first,id:'e1_1',value:0});
  assert.equal(report(doc).mistakes[0].latest.correct,false);
  P.recordEvent(doc,{type:'retry',at,path:first,id:'e1_1',value:1});
  assert.equal(P.view(doc,first).answers.e1_1,0);
  P.change(doc,'quizzes',first);
  const imported=P.empty();
  P.fillGaps(imported,P.merge(doc,JSON.parse(JSON.stringify(doc))));
  const summary=report(imported);
  assert.equal(summary.mistakes[0].history.length,2);
  assert.equal(summary.mistakes[0].latest.correct,true);
  assert.equal(summary.week[6].answers,2);
  assert.equal(summary.attempts.length,2);
  assert.deepEqual(P.view(imported,first).answers,{});
});

test('legacy snapshots without a date do not create fake study streaks', () => {
  const {doc} = P.fromLegacy({quiz_scores:{[first]:{answers:{e1_1:0}}}});
  assert.equal(report(doc).streak,0);
  assert.equal(report(doc).attempts.length,1);
  assert.equal(report(doc).mistakes.length,1);
});

test('grammar links resolve in their original lesson and shuffling preserves answer indexes', () => {
  let links=0;
  for (const lesson of catalog) {
    const file=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../www',lesson.path),'utf8'));
    for (const q of file.exercises) {
      const id=S.grammarId(lesson,q.id);
      if (id) {
        assert(file.grammar.some(g=>g.id===id),id);
        links++;
      }
      const indexes=q.options.map((_,i)=>i);
      const shuffled=S.shuffle(indexes,()=>0.9999);
      assert.notDeepEqual(shuffled,indexes);
      assert.deepEqual(shuffled.slice().sort(),indexes);
      assert.equal(shuffled.filter(i=>i===q.answer_index).length,1);
    }
  }
  assert(links>=80);
});
