const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
require('../www/lessons.js');
const P = require('../www/progress.js');
const S = require('../www/study.js');
const { groups } = require('../www/audio.js');
const catalog = global.KR_LESSONS;
const { path } = catalog[0], key = path + '#v1_1';
const at = Date.now();
const entry = { type:'listening', path, mode:'dictation', at, section:0, line:0, correct:false };

test('old v2 progress round trips unchanged, then annotations survive independent edits, deletion and restore', () => {
  const a = P.empty();
  P.change(a, 'words', path, 'v1_1', true);
  const orig = structuredClone(a);
  assert.deepEqual(P.merge(P.decode(P.encode('user', a, null), 'user').doc, P.empty()), orig);
  const b = structuredClone(a);
  P.annotate(a,key,{favorite:true});
  P.annotate(b,key,{note:'谢谢！'});
  P.recordEvent(b,entry);
  const doc = P.merge(a,b);
  assert.deepEqual(P.merge(b,a),doc);
  assert.deepEqual(P.annotations(doc)[key],{favorite:true,note:'谢谢！'});
  assert.deepEqual(P.view(doc,path), P.view(orig,path));
  assert.deepEqual(P.project(doc),P.project(orig));
  const exported = JSON.parse(JSON.stringify(P.encode('user',doc,null)));
  const restored = P.empty();
  P.fillGaps(restored, P.decode(exported,'user').doc);
  P.annotate(restored,key,{favorite:false,note:''});
  P.fillGaps(restored,doc);
  assert.deepEqual(P.annotations(P.merge(doc,restored))[key],{favorite:false,note:''});
  assert.equal(Object.keys(restored.events).length,1);
  assert.throws(()=>P.decode(exported,'other'));
});

test('listening history increments active days and dictation only, rejects out-of-range and private fields', () => {
  const doc = P.empty();
  for (const patch of [{path:'bad'}, {section:99}, {line:-1}, {line:0.5}, {mode:'audio'}, {mode:'role'},
                       {answer:'private'}, {recording:'private'}, {correct:1}]) {
    assert.throws(()=>P.recordEvent(doc,{...entry,...patch}));
  }
  for (const mode of ['intensive','blind','shadow','role']) {
    const {correct,...event} = entry;
    P.recordEvent(doc,{...event,mode});
  }
  P.recordEvent(doc,entry);
  const report = S.summary(catalog,{doc,events:doc.events},at);
  assert.equal(report.listening.length,5);
  assert.equal(report.attempts.length,0);
  assert.equal(report.mistakes.length,0);
  assert.equal(report.streak,1);
  assert.equal(report.week[6].listening,5);
  assert.equal(report.week[6].answers,0);
  assert.deepEqual(P.counts(doc),{words:0,answers:0});
});

test('cross-lesson favorite practice uses existing spacing, skips mastered words and ignores other kinds', () => {
  const doc = P.empty();
  const second = catalog[1].path;
  for (const item of [key,path+'#v1_2',second+'#v2_1',path+'#g1_1',path+'#vocab-ex-v1_1']) {
    P.annotate(doc,item,{favorite:true});
  }
  P.change(doc,'words',path,'v1_2',true);
  P.recordEvent(doc,{type:'review',id:'v2_1',path:second,at:at-86400000,value:0,mode:'kr'});
  const ids = () => S.summary(catalog,{doc,events:doc.events},at).favorites.map(w=>w.id);
  assert.deepEqual(ids(),['v2_1','v1_1']);
  P.recordEvent(doc,{type:'review',id:'v2_1',path:second,at,value:2,mode:'kr'});
  P.annotate(doc,key,{favorite:false});
  assert.deepEqual(ids(),[]);
});

test('notes and favorites accept every indexed lesson item without accepting malformed backups', () => {
  const doc = P.empty();
  for (const lesson of catalog) {
    const file = require('../www/'+lesson.path);
    const ids = [...lesson.words,...lesson.words.map(id=>'vocab-ex-'+id), ...Object.keys(lesson.questions),
      ...file.grammar.flatMap(g=>[g.id,...g.examples.map((_,i)=>'grammar-ex-'+g.id+'-'+i)]),
      ...file.dialogues.flatMap((s,i)=>s.lines.map((_,n)=>'dialogue-line-'+i+'-'+n))];
    for (const id of ids) P.annotate(doc,lesson.path+'#'+id,{favorite:true});
    const plan = groups(file);
    const playable = [...file.vocabulary.flatMap(w=>[w.korean,w.example_kr]),
      ...file.grammar.flatMap(g=>g.examples.map(e=>e.kr)),...file.dialogues.flatMap(s=>s.lines.map(l=>l.korean))];
    assert.deepEqual(new Set(plan.all),new Set(playable));
    assert.equal(plan.all.length,new Set(playable).size);
  }
  assert.equal(Object.keys(P.validate(doc).library).length,3282);
  for (const bad of ['__proto__', path+'#__proto__', path+'#v1_9999', path+'#dialogue-line-0-99']) {
    assert.throws(()=>P.annotate(doc,bad,{favorite:true}));
  }
  assert.throws(()=>P.annotate(doc,key,{note:'a'.repeat(2001)}));
  assert.throws(()=>P.annotate(doc,key,{token:'x'}));
  assert.throws(()=>P.validate({...P.empty(), library:{[key]:{note:[42,'0']}}}));
});

test('all HTML scripts, styles and courses appear in the offline installation list', () => {
  const sw = fs.readFileSync('www/sw.js','utf8');
  const html = fs.readFileSync('www/index.html','utf8');
  for (const [,asset] of html.matchAll(/(?:href|src)="\.\/(.*?\.(?:css|js))"/g)) {
    assert(sw.includes("'/" + asset + "'"),asset);
    assert(fs.existsSync('www/'+asset));
  }
  assert(sw.includes('KR_LESSONS.map'));
  assert(!require('../capacitor.config.json').appId.endsWith('.offline'));
});

test('optional tutor only processes bounded material after explicit request, without credentials or vendor errors', async () => {
  const worker = (await import('../worker/index.mjs')).default;
  const content = { context:'第1课 저는 학생입니다.', question:'如何使用입니다？' };
  const calls = [];
  const env = { AI:{run:async (...args)=>{ calls.push(args); return {response:'教材解答'}; }},
    TUTOR_LIMIT:{ limit:async()=>({success:true}) } };
  const post = (data, config=env, origin='https://app.example') => worker.fetch(
    new Request('https://app.example/api/tutor',{method:'POST',body:JSON.stringify(data),
      headers:{Origin:origin,'Content-Type':'application/json',Authorization:'private'}}),config);
  assert.equal((await post(content,{})).status,503);
  assert.equal((await post({...content,note:'private'})).status,400);
  assert.equal((await post({...content,question:'a'.repeat(501)})).status,400);
  assert.equal((await post({...content,context:'a'.repeat(17000)})).status,413);
  assert.equal((await post(content,env,'https://other.example')).status,403);
  assert.equal((await post(content,{...env,TUTOR_LIMIT:{limit:async()=>({success:false})}})).status,429);
  assert.equal(calls.length,0);
  const response = await post(content,env,'capacitor://localhost');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'),'capacitor://localhost');
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await response.json(),{answer:'教材解答'});
  assert.deepEqual(JSON.parse(calls[0][1].messages[1].content),content);
  assert(!JSON.stringify(calls).includes('private'));
  const failure = await post(content,{...env,AI:{run:async()=>{throw Error('sensitive');}}});
  assert.equal(failure.status,502);
  assert(!(await failure.text()).includes('sensitive'));
});
