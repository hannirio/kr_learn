/* Shared by the browser and the Node regression tests. No Supabase session is ever exported. */
(() => {
  'use strict';
  const lessons = globalThis.KR_LESSONS;
  const byKey = new Map(lessons.map(l => [l.key, l]));
  const byPath = new Map(lessons.map(l => [l.path, l]));
  const kinds = ['words', 'quizzes'];
  const prefix = 'kr_learn_v2:';
  const legacyPrefix = 'kr_learn_mastery_lesson_';
  const legacyKeys = ['kr_learn_current_lesson', 'kr_learn_quiz_scores', 'kr_learn_pending_sync'];
  const metaKey = '__kr_v2';
  const isMap = x => x && typeof x === 'object' && !Array.isArray(x);
  const empty = () => ({ words: {}, quizzes: {}, last: null, events: {} });
  const group = () => ({ epoch: '', items: {} });
  const validItem = (kind, lesson, id, value) => kind === 'words'
    ? lesson.words.includes(id) && typeof value === 'boolean'
    : Object.hasOwn(lesson.questions, id) && Number.isInteger(value) && value >= 0 && value < 4;

  // Versions advance even when the system clock moves backwards after a remote read.
  const uniqueId = () => crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
  let clock = 0;
  function stamp() {
    clock = Math.max(clock + 1, Date.now());
    return clock + '-' + uniqueId();
  }
  function check(ok) {
    if (!ok) throw new Error('学习记录格式不兼容，已停止覆盖。请保留原记录并导出备份。');
  }
  function observe(version) {
    check(typeof version === 'string' && /^(0|\d{13}-[a-z0-9-]{1,48})$/.test(version));
    clock = Math.max(clock, Number(version.split('-')[0]));
  }
  function validateEvent(event) {
    const l = byPath.get(event?.path);
    if (event?.type === 'listening') {
      check(l && Object.keys(event).every(k => ['type','at','path','mode','section','line','correct'].includes(k)) &&
        Number.isSafeInteger(event.at) && event.at > 0 &&
        ['intensive','blind','shadow','dictation','role'].includes(event.mode) &&
        Number.isInteger(event.section) && Number.isInteger(event.line) &&
        event.line >= 0 && event.line < l.lines[event.section] &&
        (event.mode === 'dictation' ? typeof event.correct === 'boolean' : !Object.hasOwn(event, 'correct')));
      return;
    }
    check(l && Object.keys(event).every(k => ['type','at','path','id','value','mode'].includes(k)) &&
      Number.isSafeInteger(event.at) && event.at >= 0 &&
      ['answer', 'review', 'retry'].includes(event.type) &&
      Number.isInteger(event.value) && event.value >= 0 && event.value < 4 &&
      (event.type === 'review' ? l.words.includes(event.id) : Object.hasOwn(l.questions, event.id)) &&
      (!event.mode || ['cn', 'kr', 'audio'].includes(event.mode)));
  }
  function recordEvent(doc, event) {
    validateEvent(event);
    doc.events[uniqueId()] = event;
  }
  function validKey(key) {
    if (typeof key !== 'string' || key.length > 200) return false;
    const [path, id, extra] = key.split('#'), lesson = byPath.get(path);
    if (!lesson || !id || extra !== undefined) return false;
    if (lesson.words.includes(id.replace(/^vocab-ex-/, '')) ||
        Object.hasOwn(lesson.questions, id) || Object.hasOwn(lesson.grammar, id)) return true;
    const ex = /^grammar-ex-(\w+)-(\d+)$/.exec(id);
    if (ex) return Number(ex[2]) < lesson.grammar[ex[1]];
    const line = /^dialogue-line-(\d+)-(\d+)$/.exec(id);
    return !!line && Number(line[2]) < lesson.lines[line[1]];
  }
  const validField = (field, value) => field === 'favorite' ? typeof value === 'boolean' :
    field === 'note' && typeof value === 'string' && value.length <= 2000;
  function annotate(doc, key, patch) {
    check(validKey(key) && isMap(patch) && Object.keys(patch).length &&
      Object.entries(patch).every(([field, value]) => validField(field, value)));
    const entry = (doc.library ||= {})[key] ||= {};
    for (const [field, value] of Object.entries(patch)) entry[field] = [value, stamp()];
  }
  function annotations(doc) {
    return Object.fromEntries(Object.entries(doc.library || {}).map(([key, entry]) =>
      [key, { favorite: entry.favorite?.[0] ?? false, note: entry.note?.[0] ?? '' }]));
  }
  // Each field has its own version. Empty notes and false favorites are explicit deletions.
  function combineLibrary(target, source, gapsOnly = false) {
    for (const [key, fields] of Object.entries(source.library || {})) {
      const entry = (target.library ||= {})[key] ||= {};
      for (const [field, pair] of Object.entries(fields)) {
        if (gapsOnly && entry[field]) continue;
        entry[field] = newer(entry[field], pair);
      }
    }
  }
  function validate(doc) {
    check(isMap(doc) && Object.keys(doc).every(k => ['words','quizzes','last','events','library'].includes(k)));
    if (Object.hasOwn(doc, 'library')) {
      check(isMap(doc.library));
      for (const [key, fields] of Object.entries(doc.library)) {
        check(validKey(key) && isMap(fields));
        for (const [field, pair] of Object.entries(fields)) {
          check(Array.isArray(pair) && pair.length === 2 && validField(field, pair[0]));
          observe(pair[1]);
        }
      }
    }
    check(isMap(doc.events));
    for (const [id, event] of Object.entries(doc.events)) {
      check(/^[a-z0-9][a-z0-9_:-]{0,100}$/i.test(id));
      validateEvent(event);
    }
    if (doc.last !== null) {
      check(Array.isArray(doc.last) && byPath.has(doc.last[0]));
      observe(doc.last[1]);
    }
    for (const kind of kinds) {
      check(isMap(doc[kind]));
      for (const [key, bucket] of Object.entries(doc[kind])) {
        check(byKey.has(key) && isMap(bucket) && isMap(bucket.items));
        if (bucket.epoch !== '') observe(bucket.epoch);
        for (const [id, pair] of Object.entries(bucket.items)) {
          check(Array.isArray(pair) && pair.length === 2 && validItem(kind, byKey.get(key), id, pair[0]));
          observe(pair[1]);
        }
      }
    }
    return doc;
  }

  // A reset replaces a whole generation. Edits from the old generation never revive it.
  function newer(a, b) {
    if (!a || !b) return a || b;
    if (a[1] !== b[1]) return a[1] > b[1] ? a : b;
    return String(a[0]) >= String(b[0]) ? a : b;
  }
  function merge(a, b) {
    const out = empty();
    out.last = newer(a.last, b.last);
    out.events = { ...a.events, ...b.events };
    combineLibrary(out, a);
    combineLibrary(out, b);
    for (const kind of kinds) {
      for (const key of new Set([...Object.keys(a[kind]), ...Object.keys(b[kind])])) {
        const left = a[kind][key] || group(), right = b[kind][key] || group();
        if (left.epoch !== right.epoch) {
          out[kind][key] = left.epoch > right.epoch ? left : right;
          continue;
        }
        const items = { ...left.items };
        for (const [id, pair] of Object.entries(right.items)) items[id] = newer(items[id], pair);
        out[kind][key] = { epoch: left.epoch, items };
      }
    }
    return out;
  }
  function same(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    return Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every(k => Object.hasOwn(b, k) && same(a[k], b[k]));
  }
  function change(doc, kind, path, id, value) {
    const lesson = byPath.get(path);
    check(lesson);
    if (kind === 'last') {
      doc.last = [path, stamp()];
      return;
    }
    check(kinds.includes(kind));
    if (id === undefined) {
      doc[kind][lesson.key] = { epoch: stamp(), items: {} };
      return;
    }
    check(validItem(kind, lesson, id, value));
    const bucket = doc[kind][lesson.key] ||= group();
    bucket.items[id] = [value, stamp()];
  }
  function view(doc, path) {
    const key = byPath.get(path).key;
    const words = Object.entries(doc.words[key]?.items || {}).filter(([, p]) => p[0]).map(([id]) => id);
    const answers = Object.fromEntries(Object.entries(doc.quizzes[key]?.items || {}).map(([id, p]) => [id, p[0]]));
    return { words, answers };
  }
  function counts(doc) {
    const totals = { words: 0, answers: 0 };
    for (const l of lessons) {
      const { words, answers } = view(doc, l.path);
      totals.words += words.length;
      totals.answers += Object.keys(answers).length;
    }
    return totals;
  }
  // Explicit imports may fill gaps. They never replace an existing answer or a manual unmark.
  function fillGaps(target, source) {
    validate(source);
    combineLibrary(target, source, true);
    target.events = { ...source.events, ...target.events };
    for (const { key, path } of lessons) {
      for (const kind of kinds) {
        for (const [id, [value]] of Object.entries(source[kind][key]?.items || {})) {
          if (value !== false && !target[kind][key]?.items[id]) change(target, kind, path, id, value);
        }
      }
    }
    if (!target.last && source.last) target.last = [...source.last];
  }

  // Legacy rows group words by lesson number across books, but scores by JSON path.
  function fromLegacy(row) {
    const doc = empty();
    let skipped = 0;
    if (row.last_lesson && byPath.has(row.last_lesson)) doc.last = [row.last_lesson, '0'];
    else if (row.last_lesson) skipped++;
    const mastery = row.mastered_vocab ?? {}, scores = row.quiz_scores ?? {};
    if (!isMap(mastery) || !isMap(scores)) skipped++;
    for (const [number, ids] of Object.entries(mastery)) {
      if (!Array.isArray(ids)) { skipped++; continue; }
      for (const id of ids) {
        const matches = lessons.filter(l => String(l.lesson_id) === number && l.words.includes(id));
        if (matches.length !== 1) { skipped++; continue; }
        (doc.words[matches[0].key] ||= group()).items[id] = [true, '0'];
      }
    }
    for (const [path, score] of Object.entries(scores)) {
      if (!isMap(score?.answers)) { skipped++; continue; }
      for (const [id, value] of Object.entries(score.answers)) {
        // v1 could save answers under the wrong path when two lesson requests raced.
        let lesson = byPath.get(path);
        if (!lesson || !validItem('quizzes', lesson, id, value)) {
          const matches = lessons.filter(l => validItem('quizzes', l, id, value));
          if (matches.length !== 1) { skipped++; continue; }
          lesson = matches[0];
        }
        const ms = Date.parse(score.updatedAt);
        const v = ms >= 1e12 && ms < 1e13 ? ms + '-v1' : '0';
        const bucket = doc.quizzes[lesson.key] ||= group();
        const existing = bucket.items[id];
        bucket.items[id] = newer(existing, [value, v]);
        // The old timestamp describes the entire quiz, never a particular attempt.
        const at = 0;
        doc.events[['legacy', lesson.key, id, value, at].join(':')] = { type:'answer', at, path: lesson.path, id, value };
      }
    }
    return { doc: validate(doc), skipped };
  }
  function readLegacy(storage) {
    const raw = {}, mastery = {};
    let errors = 0;
    function parse(key) {
      try { return JSON.parse(raw[key]); } catch { errors++; return null; }
    }
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key.startsWith(legacyPrefix) || legacyKeys.includes(key)) raw[key] = storage.getItem(key);
    }
    for (const key of Object.keys(raw)) {
      if (key.startsWith(legacyPrefix)) mastery[key.slice(legacyPrefix.length)] = parse(key);
    }
    const result = fromLegacy({
      mastered_vocab: mastery,
      quiz_scores: raw.kr_learn_quiz_scores && parse('kr_learn_quiz_scores'),
      last_lesson: raw.kr_learn_current_lesson
    });
    result.skipped += errors;
    return { ...result, raw };
  }

  function store(storage, owner) {
    const key = prefix + owner;
    const read = () => {
      const raw = storage.getItem(key);
      if (raw === null) return { version: 2, owner, doc: empty(), pending: false };
      const record = JSON.parse(raw);
      check(record?.owner === owner && record.version === 2 && typeof record.pending === 'boolean');
      validate(record.doc);
      return record;
    };
    const save = record => {
      validate(record.doc);
      storage.setItem(key, JSON.stringify(record));
      return record;
    };
    const backup = (name, data, once = false) => {
      const target = key + ':' + name;
      if (!once || storage.getItem(target) === null) storage.setItem(target, JSON.stringify(data));
    };
    function edit(update, protect = false) {
      const record = read();
      if (protect) backup('previous', record);
      update(record.doc);
      record.pending = owner !== 'guest';
      return save(record);
    }
    function snapshot(name) {
      return JSON.parse(storage.getItem(key + ':' + name) || 'null');
    }
    return { key, owner, read, save, backup, snapshot, edit };
  }

  // Mirror the old display fields for compatibility. Metadata is never a quiz path.
  function project(doc) {
    const mastered_vocab = {}, quiz_scores = {};
    for (const l of lessons) {
      const { words, answers } = view(doc, l.path);
      if (words.length) (mastered_vocab[l.lesson_id] ||= []).push(...words.sort());
      const answered = Object.keys(answers).length;
      if (!answered) continue;
      const total = Object.keys(l.questions).length;
      const correct = Object.keys(answers).filter(id => answers[id] === l.questions[id]).length;
      const ms = Math.max(...Object.values(doc.quizzes[l.key].items).map(pair => Number(pair[1].split('-')[0])));
      quiz_scores[l.path] = { answers, correct, total, completed: answered === total,
        score: Math.round(100 * correct / total), updatedAt: new Date(ms).toISOString() };
    }
    return { mastered_vocab, quiz_scores, last_lesson: doc.last?.[0] || lessons[0].path };
  }
  function encode(owner, doc, previous) {
    const row = project(doc);
    row.user_id = owner;
    row.quiz_scores[metaKey] = { version: 2, rev: uniqueId(), previous, doc };
    return row;
  }
  function decode(row, owner) {
    if (!row) return { doc: empty(), rev: null };
    check(row.user_id === owner);
    const meta = row.quiz_scores?.[metaKey];
    if (meta === undefined) return { ...fromLegacy(row), rev: null };
    check(meta?.version === 2 && typeof meta.rev === 'string' && /^[a-z0-9-]{1,48}$/.test(meta.rev));
    const doc = validate(meta.doc);
    const mirror = project(doc);
    const scores = { ...row.quiz_scores };
    delete scores[metaKey];
    // Detect stale v1 writers instead of silently replacing their edits.
    check(same(mirror.mastered_vocab, row.mastered_vocab) &&
      same(mirror.quiz_scores, scores) && mirror.last_lesson === row.last_lesson);
    return { doc, rev: meta.rev };
  }
  function cloud(client, owner) {
    const table = () => client.from('user_progress');
    return {
      async read() {
        const { data, error } = await table().select('user_id,mastered_vocab,quiz_scores,last_lesson')
          .eq('user_id', owner).maybeSingle();
        if (error) throw error;
        return data;
      },
      async write(row, exists, rev) {
        const field = 'quiz_scores->' + metaKey + '->>rev';
        let query;
        if (exists) {
          const { user_id, ...fields } = row;
          query = table().update(fields).eq('user_id', owner);
          query = rev ? query.eq(field, rev) : query.is(field, null);
        } else {
          query = table().insert(row);
        }
        const { data, error } = await query.select('user_id');
        if (!exists && error?.code === '23505') return false;
        if (error) throw error;
        return data?.length === 1 && data[0].user_id === owner;
      }
    };
  }
  // Each pass reads before writing. Re-read local storage after every await so that
  // an acknowledgement for an earlier edit cannot clear a newer pending one.
  async function reconcile(local, remote, active) {
    const owner = local.owner;
    check(owner !== 'guest');
    for (let attempt = 0; attempt < 4 && active(); attempt++) {
      const row = await remote.read();
      if (!active()) return;
      if (row) {
        check(row.user_id === owner);
        local.backup('originalCloud', row, true);
      }
      const server = decode(row, owner);
      const current = local.read();
      const doc = merge(current.doc, server.doc);
      const pending = !same(doc, server.doc);
      if (!same(doc, current.doc) && current.pending) local.backup('beforeMerge', current);
      if (server.skipped) {
        local.save({ ...current, doc, pending: true });
        throw new Error('云端有无法识别的旧记录，已保留原件并暂停上传。');
      }
      if (!pending) return local.save({ ...current, doc, pending: false });
      const updated = encode(owner, doc, server.rev);
      if (!await remote.write(updated, !!row, server.rev)) continue;
      if (!active()) return;
      const latest = local.read();
      const merged = merge(latest.doc, doc);
      return local.save({ ...latest, doc: merged, pending: !same(merged, doc) });
    }
    if (active()) throw new Error('云端进度已变化，请稍后重新同步。');
  }
  const api = { byPath, empty, validate, recordEvent, annotations, annotate, merge, change, view, counts, fillGaps, fromLegacy, readLegacy,
    store, project, encode, decode, cloud, reconcile };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.KRProgress = api;
})();
