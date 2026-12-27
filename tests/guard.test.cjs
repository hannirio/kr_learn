const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
require('../www/lessons.js');
const P = require('../www/progress.js');

test('optional PostgreSQL guard preserves legacy rows and rejects obsolete writers after upgrade', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const load = name => db.exec(readFileSync('supabase/' + name + '.sql', 'utf8'));
  await db.exec(`create table public.user_progress (
    user_id text primary key, mastered_vocab jsonb, quiz_scores jsonb, last_lesson text
  );
  insert into user_progress values ('u1','{"1":["v1_1"]}', '{}','data/book1/lesson1.json');`);
  const read = async () => (await db.query('select * from user_progress')).rows[0];
  const before = await read();
  await load('protect_progress');
  await load('protect_progress');
  assert.deepEqual(await read(), before);
  const doc = P.decode(before,'u1').doc;
  const update = row => db.query(
    'update user_progress set mastered_vocab=$1, quiz_scores=$2, last_lesson=$3 where user_id=$4',
    [JSON.stringify(row.mastered_vocab), JSON.stringify(row.quiz_scores), row.last_lesson, row.user_id]);
  const first = P.encode('u1',doc,null);
  await update(first);
  const rev = P.decode(await read(),'u1').rev;
  assert.equal(rev,first.quiz_scores.__kr_v2.rev);
  await assert.rejects(update(before),{code:'40001'});
  await assert.rejects(update(first),{code:'40001'});
  await assert.rejects(update(P.encode('u1',doc,'outdated')),{code:'40001'});
  assert.deepEqual(await read(),first);
  P.change(doc,'words',global.KR_LESSONS[0].path,'v1_2',true);
  const latest = P.encode('u1',doc,rev);
  await update(latest);
  await load('remove_protection');
  assert.deepEqual(await read(),latest);
});
