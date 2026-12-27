const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('@supabase/supabase-js');
require('../www/lessons.js');
const P = require('../www/progress.js');
const [one, two] = global.KR_LESSONS.map(l => l.path);
const nextBook = 'data/book2/lesson1.json';
const owner = 'user-a';
function memory() {
  const values = new Map();
  return {
    get length() { return values.size; }, key: i => [...values.keys()][i],
    getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,String(v))
  };
}
const device = () => P.store(memory(), owner);
function server(initial = null) {
  return {
    row: initial,
    writes: 0,
    async read() { return structuredClone(this.row); },
    async write(row, exists, rev) {
      if (exists !== !!this.row || rev !== P.decode(this.row, owner).rev) return false;
      this.row = structuredClone(row);
      this.writes++;
      return true;
    }
  };
}
const sync = (d, s) => P.reconcile(d, s, () => true);
const edit = (d, ...args) => d.edit(doc => P.change(doc, ...args));
const read = (d, path = one) => P.view(d.read().doc, path);

test('every catalog word and quiz migrates to its exact book and survives a round trip', () => {
  const row = {mastered_vocab:{}, quiz_scores:{}, last_lesson: nextBook};
  for (const l of global.KR_LESSONS) {
    (row.mastered_vocab[l.lesson_id] ||= []).push(...l.words);
    row.quiz_scores[l.path] = {answers:l.questions};
  }
  const {doc,skipped} = P.fromLegacy(row);
  assert.equal(skipped,0);
  assert.equal(doc.last[0],nextBook);
  for (const l of global.KR_LESSONS) {
    assert.deepEqual(P.view(doc,l.path).words,l.words);
    assert.equal(P.project(doc).quiz_scores[l.path].score,100);
  }
  assert.deepEqual(P.decode(JSON.parse(JSON.stringify(P.encode(owner,doc,null))),owner).doc,doc);
});

test('unknown records and malformed legacy JSON stay recoverable and never count as answers', () => {
  const storage = memory();
  storage.setItem('kr_learn_mastery_lesson_1','["v1_1","b2_v1_1","unknown"]');
  storage.setItem('kr_learn_mastery_lesson_2','{broken');
  storage.setItem('kr_learn_quiz_scores', JSON.stringify({[one]:{answers:{e1_1:0,e2_1:1,e1_2:8}}}));
  storage.setItem('sb-test-auth-token','private');
  const {doc,raw,skipped} = P.readLegacy(storage);
  assert(skipped >= 4);
  assert.deepEqual(P.view(doc,one),{words:['v1_1'],answers:{e1_1:0}});
  assert.deepEqual(P.view(doc,nextBook).words,['b2_v1_1']);
  assert.deepEqual(P.view(doc,two).answers,{e2_1:1});
  assert.equal(raw.kr_learn_mastery_lesson_2,'{broken');
  assert(!JSON.stringify(raw).includes('private'));
  assert.equal(storage.length,4);
});

test('same browser isolates accounts and guest. Import is additive and repeatable', () => {
  const storage = memory();
  const a = P.store(storage,owner), b = P.store(storage,'user-b'), guest = P.store(storage,'guest');
  edit(a,'words',one,'v1_1',true);
  edit(a,'quizzes',one,'e1_1',0);
  edit(a,'last',two);
  assert.equal(b.read().doc.last,null);
  assert.equal(a.read().pending,true);
  assert.equal(b.read().pending,false);
  assert.deepEqual(read(guest).words,[]);
  edit(guest,'quizzes',one,'e1_1',1);
  edit(guest,'words',one,'v1_2',true);
  const apply = () => a.edit(doc=>P.fillGaps(doc,guest.read().doc),true);
  const first = apply();
  assert.deepEqual(apply(),first);
  assert.deepEqual(read(a),{words:['v1_1','v1_2'],answers:{e1_1:0}});
  assert.equal(guest.read().pending,false);
  assert.deepEqual(read(b).words,[]);
});

test('legacy cloud row is read without a write and backed up before changes', async () => {
  const original = {user_id:owner,mastered_vocab:{1:['v1_1','b2_v1_1']},quiz_scores:{[one]:{answers:{e1_1:0}}}};
  const s=server(original),d=device();
  await sync(d,s);
  assert.equal(s.writes,0);
  edit(d,'words',nextBook);
  await sync(d,s);
  assert.deepEqual(d.snapshot('originalCloud'),original);
  assert.deepEqual(read(d).words,['v1_1']);
  assert.deepEqual(read(d,nextBook).words,[]);
  assert.deepEqual(s.row.mastered_vocab[1],['v1_1']);
  assert.equal(s.row.quiz_scores[one].answers.e1_1,0);
});

test('concurrent first inserts and updates retry without dropping different answers', async () => {
  const a=device(),b=device(),s=server();
  edit(a,'quizzes',one,'e1_1',0);
  edit(b,'quizzes',one,'e1_2',1);
  await Promise.all([sync(a,s),sync(b,s)]);
  edit(a,'quizzes',one,'e1_3',2);
  edit(b,'words',one,'v1_2',true);
  await Promise.all([sync(a,s),sync(b,s)]);
  await sync(a,s);await sync(b,s);
  assert.deepEqual(read(a),read(b));
  assert.deepEqual(read(a),{words:['v1_2'],answers:{e1_1:0,e1_2:1,e1_3:2}});
  assert.equal(a.read().pending,false);
  assert.equal(s.row.quiz_scores[one].completed,false);
});

test('stale device cannot restore old quiz or mastery generation, even after later offline edits',async()=>{
  const a=device(),b=device(),s=server();
  edit(a,'words',one,'v1_1',true);
  edit(a,'quizzes',one,'e1_1',2);
  await sync(a,s);await sync(b,s);
  edit(a,'words',one);
  edit(a,'quizzes',one);
  edit(a,'quizzes',one,'e1_1',0);
  await sync(a,s);
  edit(b,'words',one,'v1_2',true);
  edit(b,'quizzes',one,'e1_2',3);
  edit(b,'words',nextBook,'b2_v1_1',true);
  await sync(b,s);await sync(a,s);
  assert.deepEqual(read(b),{words:[],answers:{e1_1:0}});
  assert.deepEqual(read(a,nextBook).words,['b2_v1_1']);
  assert.equal(P.view(b.snapshot('beforeMerge').doc,one).answers.e1_2,3);
});

test('unmark survives independent edits on a second device',async()=>{
  const a=device(),b=device(),s=server();
  edit(a,'words',one,'v1_1',true);await sync(a,s);await sync(b,s);
  edit(a,'words',one,'v1_1',false);
  edit(b,'words',one,'v1_2',true);
  await sync(a,s);await sync(b,s);
  assert.deepEqual(read(b).words,['v1_2']);
});

test('network failures, overlapping edits and stale auth callbacks never acknowledge unsaved data',async()=>{
  const a=device(),s=server();
  edit(a,'quizzes',one,'e1_1',0);
  await assert.rejects(sync(a,{read:async()=>{throw Error('offline');}}));
  assert(a.read().pending);
  const write = s.write.bind(s);
  s.write=async(...args)=>{edit(a,'quizzes',one,'e1_2',2);return write(...args);};
  await sync(a,s);
  assert(a.read().pending);
  assert.equal(read(a).answers.e1_2,2);
  s.write=write;
  await sync(a,s);
  assert(!a.read().pending);
  let active=true;
  const other=device();
  await P.reconcile(other,{read:async()=>{active=false;return s.row;}},()=>active);
  assert.deepEqual(read(other).answers,{});
});

test('incompatible cloud data, mismatched users and repeated CAS conflicts cannot overwrite records',async()=>{
  const d=device(),s=server();
  edit(d,'words',one,'v1_1',true);
  const row=P.encode(owner,P.empty(),null);
  row.mastered_vocab[1]=['v1_3'];
  await assert.rejects(sync(d,server(row)));
  await assert.rejects(sync(d,server({user_id:'user-b'})));
  s.write=async()=>false;
  await assert.rejects(sync(d,s));
  assert(d.read().pending);
  assert.deepEqual(read(d).words,['v1_1']);
});

test('quota and corrupted local state do not destroy the last stored snapshot',()=>{
  const storage=memory(),d=P.store(storage,owner);
  edit(d,'words',one,'v1_1',true);
  const saved=d.read();
  const put=storage.setItem;
  storage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>edit(d,'words',one));
  assert.deepEqual(d.read(),saved);
  put(d.key,'<invalid>');
  assert.throws(()=>edit(d,'words',one));
  assert.equal(storage.getItem(d.key),'<invalid>');
});

test('real Supabase SDK produces scoped requests and conditional writes without network access',async()=>{
  const calls=[];
  const client=createClient('https://example.test','test-only',{auth:{persistSession:false},
    global:{fetch:async(url,opts)=>{
      calls.push({url:new URL(url),opts});
      return Response.json(opts.method==='GET'?[]:[{user_id:owner}]);
    }}
  });
  const adapter=P.cloud(client,owner);
  assert.equal(await adapter.read(),null);
  const row=P.encode(owner,P.empty(),null);
  assert(await adapter.write(row,false,null));
  assert(await adapter.write(row,true,null));
  assert(await adapter.write(row,true,'prev'));
  assert.deepEqual(calls.map(c=>c.opts.method),['GET','POST','PATCH','PATCH']);
  assert.equal(calls[2].url.searchParams.get('quiz_scores->__kr_v2->>rev'),'is.null');
  assert.equal(calls[3].url.searchParams.get('quiz_scores->__kr_v2->>rev'),'eq.prev');
  for(const i of [0,2,3])assert.equal(calls[i].url.searchParams.get('user_id'),'eq.'+owner);
});

test('new study events merge exactly once, survive quiz resets and remain distinct from mastery',async()=>{
  const a=device(),b=device(),s=server();
  const event={at:Date.now(),path:one,id:'v1_1',type:'review',value:1,mode:'audio'};
  a.edit(doc=>P.recordEvent(doc,event));
  b.edit(doc=>P.recordEvent(doc,{at:Date.now(),path:one,id:'e1_1',type:'retry',value:2}));
  await sync(a,s);await sync(b,s);await sync(a,s);
  edit(b,'quizzes',one);await sync(b,s);await sync(a,s);
  const before=a.read();
  assert.equal(Object.keys(before.doc.events).length,2);
  assert.deepEqual(before.doc.events,b.read().doc.events);
  assert.deepEqual(read(a),{words:[],answers:{}});
  assert.throws(()=>a.edit(doc=>P.recordEvent(doc,{...event,path:nextBook})));
  assert.deepEqual(a.read(),before);
});

test('legacy import and repeated restore never double-count old quiz attempts',()=>{
  const d=device();
  const {doc}=P.fromLegacy({quiz_scores:{[one]:{answers:{e1_2:1,e1_3:3}}}});
  d.edit(target=>P.fillGaps(target,doc));
  edit(d,'quizzes',one);
  d.edit(target=>P.fillGaps(target,doc));
  assert.equal(Object.keys(d.read().doc.events).length,2);
});
