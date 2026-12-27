// Build the cross-lesson index from the very same files as the lesson reader.
(() => {
  'use strict';

  const names = { word: '词汇', grammar: '语法', example: '例句', dialogue: '对话', question: '练习题' };
  const tabs = { word: 'vocabulary', grammar: 'grammar', dialogue: 'dialogues', question: 'exercises' };
  const normalize = text => String(text ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const keyOf = (path, id) => path + '#' + id;
  const sameForm = row => row.kind === 'word' ? 'w:' + normalize(row.kr)
    : row.kind === 'grammar' ? 'g:' + normalize(row.kr.replace(/[¹²³]|^V\/A-|^V-|^A-|^N|\s+\(.+?\)$/g, '')).replace(/^-/,'') : '';

  function indexLesson(lesson, file, grammarId) {
    if (file.lesson_id !== lesson.lesson_id || file.title !== lesson.title ||
        file.vocabulary.length !== lesson.words.length || !Array.isArray(file.grammar) ||
        !Array.isArray(file.dialogues) || file.exercises.length !== Object.keys(lesson.questions).length ||
        file.grammar.length !== Object.keys(lesson.grammar).length ||
        file.grammar.some(g => g.examples.length !== lesson.grammar[g.id]) ||
        file.dialogues.length !== lesson.lines.length ||
        file.dialogues.some((d,i) => d.lines.length !== lesson.lines[i]) ||
        file.vocabulary.some(w => !lesson.words.includes(w.id)) ||
        file.exercises.some(q => lesson.questions[q.id] !== q.answer_index)) {
      throw Error('教材与目录版本不一致');
    }
    const rows = [], { path } = lesson;
    const add = (kind, id, kr, cn, extra = {}) => {
      if (!kr || !cn) throw Error('缺少双语内容');
      const row = { path, lesson, kind, id, kr, cn, key: keyOf(path, id), ...extra };
      row.form = sameForm(row);
      row.term = normalize(kr);
      row.gloss = normalize(cn);
      row.more = [row.pos, row.note, row.sectionName, row.speaker, row.usage,
        row.options?.join(' '), row.sourceTitle].filter(Boolean).map(normalize);
      rows.push(row);
      return row;
    };
    for (const w of file.vocabulary) {
      const word = add('word', w.id, w.korean, w.chinese, { pos: w.pos, note: w.pronunciation_note });
      add('example', 'vocab-ex-' + w.id, w.example_kr, w.example_cn, { parent: word, sourceTitle: word.kr });
    }
    for (const g of file.grammar) {
      const rule = add('grammar', g.id, g.pattern, g.meaning, { usage: g.usage });
      g.examples.forEach((e, i) => add('example', 'grammar-ex-' + g.id + '-' + i, e.kr, e.cn,
        { parent: rule, sourceTitle: rule.kr }));
    }
    file.dialogues.forEach((part, section) => part.lines.forEach((d, line) =>
      add('dialogue', 'dialogue-line-' + section + '-' + line, d.korean, d.chinese,
        { section, line, speaker: d.speaker, sectionName: part.section, note: d.pronunciation_note })));
    for (const q of file.exercises) {
      const grammar = grammarId(lesson, q.id);
      add('question', q.id, q.question, q.explanation, {
        options: q.options, answer: q.answer_index, grammar: grammar && keyOf(path, grammar)
      });
    }
    if (new Set(rows.map(r => r.key)).size !== rows.length) throw Error('教材条目重复');
    return rows;
  }

  function makeIndex(rows) {
    const byKey = new Map(rows.map(r => [r.key, r])), examples = new Map(), forms = new Map(), questions = new Map();
    function group(map, key, row) {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    }
    for (const row of rows) {
      if (row.parent) group(examples, row.parent.key, row);
      if (row.form) group(forms, row.form, row);
      if (row.grammar && byKey.has(row.grammar)) group(questions, row.grammar, row);
    }
    return { rows, byKey, examples, forms, questions };
  }

  function search(index, { query, path, kind, filter } = {}) {
    const q = normalize(query), groups = [[], [], [], [], [], []];
    for (const row of index.rows) {
      if ((kind && kind !== row.kind) || (path && path !== row.path) || (filter && !filter(row))) continue;
      const rank = !q || row.term === q || row.gloss === q ? 0
        : row.term.startsWith(q) || row.gloss.startsWith(q) ? 1
        : row.term.includes(q) || row.gloss.includes(q) ? 2
        : row.more.some(t => t.includes(q)) ? 3 : -1;
      // Prefer dictionary entries to example sentences when the match is equally close.
      if (rank >= 0) groups[rank + (q && !row.form ? 2 : 0)].push(row);
    }
    return groups.flat();
  }

  function related(index, row) {
    const source = row.parent || row;
    const examples = index.examples.get(source.key) || [];
    const forms = (index.forms.get(source.form) || []).filter(other => other !== source);
    const grammar = index.byKey.get(source.grammar);
    const direct = [row.parent, grammar, ...(index.questions.get(source.key) || [])].filter(Boolean);
    if (source.kind === 'dialogue') {
      for (const n of [source.line - 1, source.line + 1]) {
        const line = index.byKey.get(keyOf(source.path, 'dialogue-line-' + source.section + '-' + n));
        if (line) direct.push(line);
      }
    }
    // Korean string matches are useful leads, not a claim about the intended sense.
    const matches = { word: [], example: [], dialogue: [], question: [] };
    const texts = [row, ...examples, ...direct].map(r => normalize([r.kr, ...(r.options || [])].join(' ')));
    const ignored = new Set([row, source, ...examples, ...forms, ...direct]);
    for (const r of index.rows) {
      if (ignored.has(r)) continue;
      if (r.kind === 'word' && texts.some(t => t.includes(r.term))) {
        matches.word.push(r);
      } else if (source.kind === 'word' && ['example','dialogue','question'].includes(r.kind) &&
          (r.term.includes(source.term) || r.options?.some(opt => normalize(opt).includes(source.term)))) {
        matches[r.kind].push(r);
      }
    }
    matches.word.sort((a, b) => b.term.length - a.term.length);
    return { examples, forms, direct, matches };
  }

  function practice(index, row, random = Math.random) {
    const question = row.kind === 'question' ? row : index.questions.get((row.parent || row).key)?.[0];
    if (question) return { source: question, prompt: question.kr, options: question.options,
      answer: question.answer, reason: question.cn };
    const example = index.examples.get(row.key)?.[0];
    const source = example || row;
    // Ask for the textbook wording with context, even for words with several meanings.
    const distractors = index.rows.filter(r => r.kind === row.kind && r.term !== row.term && r.gloss !== row.gloss);
    const options = [row.cn];
    while (options.length < 3 && distractors.length) {
      const [r] = distractors.splice(Math.floor(random() * distractors.length), 1);
      if (!options.includes(r.cn)) options.push(r.cn);
    }
    const answer = Math.floor(random() * options.length);
    [options[answer], options[0]] = [options[0], options[answer]];
    return { source: row, prompt: example ? row.kr + '　' + example.kr : row.kr,
      options, answer, reason: row.usage || source.cn };
  }

  if (typeof module !== 'undefined') {
    module.exports = { indexLesson, makeIndex, search, related, practice, keyOf };
    return;
  }

  const lessons = window.KR_LESSONS;
  const data = () => window.KRStudyData;
  const el = id => document.getElementById(id);
  const esc = escapeHtml;
  const label = lesson => '第 ' + lesson.key.slice(4).split('-')[0] + ' 册 · 第 ' + lesson.lesson_id + ' 课';
  const from = row => names[row.kind] + '　' + label(row.lesson);
  const btn = (act, text, key = '', cls = '') =>
    `<button type="button" data-kb="${act}" data-key="${esc(key)}" class="${cls}">${text}</button>`;
  const option = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`;
  const cache = new Map();
  let dialog, view, index, owner, annotations, current, compare, quiz, missing, searchState;
  let session = 0, request = 0;
  const groups = [];
  const trail = [];
  const live = token => dialog.hasAttribute('open') && token === session && data().owner() === owner;
  const active = () => live(session);

  async function getRows(lesson) {
    if (!cache.has(lesson.path)) {
      const loading = fetch(lesson.path, { cache: 'no-cache' }).then(async response => {
        if (!response.ok) throw Error('课文暂不可用');
        return indexLesson(lesson, await response.json(), window.KRStudy.grammarId);
      }).catch(error => { cache.delete(lesson.path); throw error; });
      cache.set(lesson.path, loading);
    }
    return cache.get(lesson.path);
  }

  function setup() {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.id = 'kr-knowledge';
    dialog.setAttribute('aria-labelledby', 'kb-title');
    dialog.innerHTML = `<header>${btn('back','‹ 返回')}<h2 id="kb-title">教材知识库</h2>
      ${btn('close','关闭')}</header>
      <div id="kb-status" role="status"></div>
      <div id="kb-content"></div>`;
    document.body.appendChild(dialog);
    view = el('kb-content');
    window.KRPrepareDialog?.(dialog);
    dialog.addEventListener('cancel', e => { e.preventDefault(); if (canLeave()) close(); });
    dialog.addEventListener('click', handleClick);
    dialog.addEventListener('input', e => {
      if (!active()) return;
      if (e.target.id === 'kb-query') updateList();
      if (e.target.id === 'kb-find') showChoices();
      if (e.target.id === 'kb-note') el('kb-save-info').textContent = noteChanged() ? '尚未保存' : '';
    });
    dialog.addEventListener('change', e => {
      if (!active()) return;
      if (e.target.matches('#kb-filters select')) updateList();
      if (e.target.id === 'kb-task') updatePrompt();
    });
    window.addEventListener('kr:profile', close);
    window.addEventListener('kr:progress', () => {
      if (!active() || !annotations || saving) return;
      try { refreshAnnotations(data().annotations()); }
      catch { el('kb-status').textContent = '无法读取最新笔记，请先保留草稿。'; }
    });
  }

  function noteChanged() {
    return current && el('kb-note') && el('kb-note').value !== (annotations[current.key]?.note || '');
  }
  function canLeave() {
    return !noteChanged() || confirm('笔记尚未保存。要放弃本次修改吗？');
  }

  function close() {
    session++;
    request++;
    if (!dialog?.hasAttribute('open')) return;
    stopAllSpeech();
    dialog.close();
    owner = annotations = current = compare = quiz = null;
    view.replaceChildren();
    trail.length = 0;
  }

  async function open({ path, id, query = '', kind = '' } = {}) {
    setup();
    if (dialog.hasAttribute('open')) close();
    const token = ++session;
    stopAllSpeech();
    owner = data().owner();
    searchState = { path: id ? '' : path || '', query, kind: id ? '' : kind, filter: '', count: 20 };
    view.innerHTML = '';
    el('kb-status').textContent = '正在打开教材…';
    dialog.querySelector('[data-kb=back]').hidden = true;
    dialog.showModal();
    const files = await Promise.allSettled(lessons.map(getRows));
    if (!live(token)) return;
    missing = lessons.filter((l, i) => files[i].status === 'rejected');
    index = makeIndex(files.flatMap(file => file.value || []));
    el('kb-status').innerHTML = missing.length
      ? esc('暂未载入 ' + missing.map(label).join('、')) + ' ' + btn('retry','重新加载') : '';
    const row = id && index.byKey.get(keyOf(path || state.currentLessonPath, id));
    if (row) detail(row);
    else list();
  }

  function readNotes() {
    try { annotations = data().annotations(); }
    catch { annotations = null; }
    if (!annotations) el('kb-status').textContent = '无法读取笔记和收藏，请检查本机学习备份。';
  }

  function switchView(row) {
    stopAllSpeech();
    request++;
    compare = quiz = null;
    current = row;
    groups.length = 0;
    readNotes();
    dialog.querySelector('[data-kb=back]').hidden = !row;
    dialog.scrollTop = 0;
  }

  function list() {
    switchView(null);
    view.innerHTML = `<section id="kb-filters">
      <input id="kb-query" type="search" placeholder="输入韩语或中文，查词、句子或语法" aria-label="搜索教材" autocomplete="off" maxlength="150">
      <div class="kb-filters">
        <select id="kb-kind" aria-label="内容类型">${option('','全部类型')}
          ${Object.entries(names).map(([key,name]) => option(key, name)).join('')}</select>
        <select id="kb-path" aria-label="课次">${option('','全部课次')}
          ${lessons.map(l => option(l.path, label(l) + ' ' + l.title_cn)).join('')}</select>
        <select id="kb-filter" aria-label="我的资料">${option('','全部资料') + option('favorite','我的收藏') + option('note','有笔记')}</select>
      </div>
    </section>
    <div class="kb-bar"><span id="kb-total" role="status"></span>${btn('reset','重置筛选')}</div>
    <div id="kb-results"></div>`;
    for (const k of ['query','kind','path','filter']) el('kb-' + k).value = searchState[k];
    updateList(searchState.count);
  }

  function updateList(count = 20) {
    const [query, kind, path, filter] = ['query','kind','path','filter'].map(k => el('kb-' + k).value);
    searchState = { query, kind, path, filter, count };
    const rows = search(index, { query, kind, path,
      filter: filter ? row => annotations?.[row.key]?.[filter] : null });
    el('kb-total').textContent = `${lessons.length - missing.length} 课 · ${rows.length} 条结果`;
    el('kb-results').innerHTML = rows.length ? rows.slice(0, count).map(row => card(row)).join('') +
      (count < rows.length ? btn('more','再看 20 条','','kb-wide') : '')
      : '<p class="kb-empty">没有匹配的条目，试试更短的词或重置筛选。</p>';
  }

  function card(row, action = 'detail') {
    const saved = annotations?.[row.key];
    const info = row.pos || row.speaker || row.sourceTitle;
    const count = index.forms.get(row.form)?.length;
    const meta = [from(row), info, count > 1 ? '同形 ' + count + ' 条' : '', saved?.note ? '有笔记' : ''].filter(Boolean).join(' · ');
    return btn(action, `<small>${saved?.favorite ? '★ ' : ''}${esc(meta)}</small><b lang="ko">${esc(row.kr)}</b>
      ${row.kind === 'question' ? '' : '<span>' + esc(row.cn) + '</span>'}`, row.key, 'kb-card');
  }

  function group(title, rows, n = 3) {
    if (!rows.length) return '';
    const id = groups.push({ rows, count: n }) - 1;
    return `<section><h4>${title} · ${rows.length}</h4>${rows.slice(0,n).map(r => card(r)).join('')}
      ${rows.length > n ? btn('expand','查看更多',id) : ''}</section>`;
  }

  function detail(row) {
    switchView(row);
    const info = annotations?.[row.key];
    const { examples, forms, direct, matches } = related(index, row);
    const line = row.kind === 'dialogue';
    const question = row.kind === 'question';
    const sample = examples[0];
    const speech = row.kind === 'grammar' ? sample : row;
    const source = [from(row) + ' ' + row.lesson.title_cn, row.pos, row.speaker,
      line && ('第 ' + (row.section + 1) + ' 段 · 第 ' + (row.line + 1) + ' 句')].filter(Boolean).join('　');
    view.innerHTML = `<article>
      <small>${esc(source)}</small>
      <h3 lang="ko" tabindex="-1">${esc(row.kr)}</h3>
      ${question ? '<ol>' + row.options.map(o => '<li lang="ko">' + esc(o) + '</li>').join('') + '</ol>' +
        '<details><summary>查看教材解析</summary>' + esc(row.options[row.answer]) + '　' + esc(row.cn) + '</details>'
        : '<p>' + esc(row.cn) + '</p>'}
      ${row.usage ? '<p class="kb-info">' + esc(row.usage) + '</p>' : ''}
      ${row.note ? '<small>读音　' + esc(row.note) + '</small>' : ''}
      <div class="kb-actions">
        ${!question && speech ? btn('speak', row.kind === 'grammar' ? '朗读首句' : '朗读',speech.key,'kb-primary') : ''}
        ${line && window.KRListening ? btn('listen','从这句听练') : ''}
        ${btn('source','回原课')}
        ${annotations ? btn('favorite',info?.favorite ? '★ 已收藏' : '☆ 收藏') : ''}
        ${btn('tutor','教材练习与 AI')}
      </div>
      ${annotations ? `<details class="kb-notes" ${info?.note ? 'open' : ''}>
        <summary>我的笔记</summary>
        <small>登录后随学习进度同步。笔记不会自动发给 AI。</small>
        <textarea id="kb-note" rows="3" maxlength="2000" aria-label="我的笔记" placeholder="记录自己的理解和记忆方法"></textarea>
        <div id="kb-conflict" hidden>
          <p>其他页面已更新笔记。当前草稿已保留，请核对最新版本。</p>
          <pre id="kb-latest"></pre>
          ${btn('latest','放弃草稿，采用最新版本')}
        </div>
        <div class="kb-actions">${btn('save','保存笔记')}<small id="kb-save-info" role="status"></small></div>
      </details>` : ''}
      <div id="kb-saved" role="status"></div>
    </article>
    ${group('同形条目 · 按课对照', forms)}
    ${group('教材例句', examples, 2)}
    ${group(line ? '上下文' : '教材关联', direct)}
    <section id="kb-tutor">
      <h4>学习助手</h4>
      <div class="kb-actions">${btn('local','教材讲解')}${btn('compare','对照辨析')}${btn('practice','做一道题')}</div>
      <div id="kb-local"></div>
      <details id="kb-ai">
        <summary>在线 AI 助教</summary>
        <p>点击发送后，仅提交本次提问和所选教材原文。请勿填写个人信息。AI 回答可能有误，请核对原课。</p>
        <select id="kb-task" aria-label="提问方式">${option('explain','解释用法') + option('compare','比较区别') + option('quiz','出一道题')}</select>
        <small id="kb-second"></small>
        <textarea id="kb-prompt" maxlength="500" rows="3" aria-label="本次提问"></textarea>
        <details><summary>查看将发送的教材内容</summary><div id="kb-context"></div></details>
        ${btn('ask','发送给在线 AI','','kb-primary')}
        <div id="kb-answer" role="status"></div>
      </details>
    </section>
    ${Object.entries(matches).map(([kind, rows]) => group('字面匹配 · ' + names[kind], rows)).join('')}`;
    if (annotations) el('kb-note').value = info?.note || '';
    updatePrompt();
    view.querySelector('h3').focus({ preventScroll: true });
  }

  // This allowlist is also the material shown to the learner before sending.
  function material(row) {
    const sample = index.examples.get(row.key)?.[0];
    return [from(row), row.kr, row.options?.join(' / '), row.options?.[row.answer], row.cn, row.pos,
      row.usage, row.note, sample?.kr, sample?.cn].filter(Boolean).join('\n');
  }
  function updatePrompt() {
    const prompts = {
      explain: '请用中文解释这段教材的用法，指出初学者容易犯的错误。',
      compare: '请结合两条教材内容，比较含义和使用场合，用例句说明区别。',
      quiz: '请据此出一道新的单选题。把答案和中文解析放在最后。'
    };
    el('kb-prompt').value = prompts[el('kb-task').value];
    if (el('kb-task').value === 'compare' && !compare) comparison();
    updateContext();
  }
  function tutorContext() {
    const second = el('kb-task').value === 'compare' && compare;
    return (material(current) + (second ? '\n\n' + material(second) : '')).slice(0,3000);
  }
  function updateContext() {
    const comparing = el('kb-task').value === 'compare';
    el('kb-second').textContent = !comparing ? '' : compare
      ? '对照条目　' + label(compare.lesson) + ' ' + compare.kr + ' · ' + compare.cn
      : '请在「对照辨析」中选择第二条教材。';
    el('kb-context').textContent = tutorContext();
  }
  function excerpt(row) {
    return `<div class="kb-excerpt"><small>${esc(from(row))}</small>
      <b lang="ko">${esc(row.kr)}</b>
      ${row.options ? '<p>教材答案　' + esc(row.options[row.answer]) + '</p>' : ''}<p>${esc(row.cn)}</p>
      ${row.usage ? '<p>' + esc(row.usage) + '</p>' : ''}
      ${row.note ? '<p>' + esc(row.note) + '</p>' : ''}
      ${(index.examples.get(row.key) || []).slice(0,2).map(r =>
        `<p lang="ko">${esc(r.kr)}</p><p>${esc(r.cn)}</p>`).join('')}
      ${row !== current ? btn('detail','查看条目',row.key) : ''}</div>`;
  }
  function explain() {
    const { forms, direct } = related(index, current);
    el('kb-local').innerHTML = '<small>本地教材 · 原文与参考资料</small>' + excerpt(current) +
      [...forms, ...direct].slice(0,2).map(excerpt).join('');
  }
  function comparison() {
    const forms = (index.forms.get(current.form) || []).filter(r => r !== current);
    compare = compare || forms[0] || null;
    el('kb-local').innerHTML = `<small>本地教材 · 选择第二条内容进行对照</small>
      <input id="kb-find" type="search" placeholder="搜索要比较的另一条词汇、语法或句子" aria-label="搜索对照条目">
      <div id="kb-choices"></div><div id="kb-pair"></div>`;
    if (compare) showPair(compare);
    else el('kb-find').focus({ preventScroll:true });
  }
  function showChoices() {
    const query = el('kb-find').value;
    const choices = search(index, { query, filter: r => r !== current }).slice(0,6);
    el('kb-choices').innerHTML = query ? choices.map(r => card(r,'pair')).join('') || '未找到，请换个关键词。' : '';
  }
  function showPair(row) {
    compare = row;
    el('kb-find').value = '';
    el('kb-choices').innerHTML = '';
    el('kb-pair').innerHTML = excerpt(current) + excerpt(compare);
    updateContext();
  }

  async function ask() {
    if (el('kb-task').value === 'compare' && !compare) {
      comparison();
      el('kb-find').focus();
      el('kb-answer').textContent = '请先选择第二条教材内容。';
      return;
    }
    const question = el('kb-prompt').value.trim();
    const answer = el('kb-answer');
    if (!question) {
      answer.textContent = '请输入本次提问。';
      return;
    }
    const token = ++request;
    const context = tutorContext();
    const submit = dialog.querySelector('[data-kb=ask]');
    submit.disabled = true;
    answer.textContent = '正在等待在线 AI 回答…';
    try {
      if (!navigator.onLine) throw Error('offline');
      const text = await window.KRTutor.ask({ context, question });
      if (token !== request || !active()) return;
      if (typeof text !== 'string' || !text.trim()) throw Error('empty');
      answer.textContent = '在线 AI 生成 · 请核对教材\n提问　' + question + '\n' + text;
    } catch {
      if (token !== request || !active()) return;
      answer.textContent = '在线 AI 暂不可用。以下为本地教材，未收到 AI 回答。\n' + context;
    } finally {
      submit.disabled = false;
    }
  }

  function exercise() {
    quiz = practice(index, current);
    el('kb-local').innerHTML = `<small>本地练习 · ${esc(label(quiz.source.lesson))} · 不计入学习记录</small>
      ${quiz.source.kind === 'question' ? '' : '<p>选出与本课条目对应的中文释义。</p>'}
      <b lang="ko">${esc(quiz.prompt)}</b>
      ${quiz.options.map((option, i) => btn('pick',esc(option),i,'kb-wide')).join('')}
      <p id="kb-feedback" role="status"></p>`;
  }

  let saving = false;
  function refreshAnnotations(latest) {
    if (!current) {
      annotations = latest;
      if (el('kb-query')) updateList(searchState.count);
      return;
    }
    const key = current.key, field = el('kb-note');
    if (!field) return;
    const before = annotations[key]?.note || '', after = latest[key]?.note || '';
    const conflict = before !== after && noteChanged() && field.value !== after;
    el('kb-conflict').hidden = !conflict;
    el('kb-latest').textContent = conflict ? (after || '（已清空）') : '';
    if (conflict) {
      // Keep the draft's original baseline until the learner resolves the conflict.
      latest[key] = { ...latest[key], note:before };
    } else if (before !== after) {
      field.value = after;
      el('kb-save-info').textContent = '已更新到最新版本';
    }
    annotations = latest;
    dialog.querySelector('[data-kb=favorite]').textContent =
      latest[key]?.favorite ? '★ 已收藏' : '☆ 收藏';
  }

  function save(patch) {
    const notice = el('kb-saved');
    try {
      const latest = data().annotations(), key = current.key;
      const old = annotations[key]?.note || '';
      const actual = latest[key]?.note || '';
      refreshAnnotations(latest);
      if ('note' in patch) {
        if (patch.note === old || patch.note === actual) {
          if (old === actual) el('kb-save-info').textContent = '已保存';
          return;
        }
        if (old !== actual && !confirm('其他页面已更新笔记。确定用此处的草稿覆盖最新版本吗？')) return;
      }
      saving = true;
      if (data().annotate(current.key, patch)) {
        annotations[current.key] = { ...annotations[current.key], ...patch };
        notice.textContent = '';
        if ('note' in patch) {
          el('kb-conflict').hidden = true;
          el('kb-latest').textContent = '';
          el('kb-save-info').textContent = patch.note ? '已保存' : '已清空';
        } else {
          dialog.querySelector('[data-kb=favorite]').textContent = patch.favorite ? '★ 已收藏' : '☆ 收藏';
        }
        return;
      }
    } catch { /* leave the note editable */ }
    finally { saving = false; }
    notice.textContent = '本次修改未能保存，请检查存储空间后重试。';
  }

  async function jump() {
    const row = current.parent || current;
    const example = current.parent && current.id + (row.kind === 'grammar' ? '-row' : '');
    const path = row.path, person = owner;
    close();
    const ticket = session;
    if (!state.lessonData || state.currentLessonPath !== path) await loadLesson(path);
    if (ticket !== session || person !== data().owner() || !state.lessonData || state.currentLessonPath !== path) return;
    if (window.KRMobile.jump(tabs[row.kind],row.id) && example) {
      el(example)?.scrollIntoView({ block:'center' });
    }
  }

  function handleClick(event) {
    const button = event.target.closest('[data-kb]');
    if (!active() || !button || button.disabled) return;
    const { kb, key } = button.dataset;
    if (['close','retry','back','detail','source','listen'].includes(kb) && !canLeave()) return;
    const row = index?.byKey.get(key);
    switch (kb) {
      case 'close': close(); break;
      case 'retry': open(current || searchState); break;
      case 'back': {
        const previous = trail.pop();
        if (previous?.row) detail(previous.row);
        else list();
        dialog.scrollTop = previous?.scroll || 0;
        break;
      }
      case 'reset': searchState = { query: '', kind: '', path: '', filter: '', count: 20 }; list(); break;
      case 'more': updateList(searchState.count + 20); break;
      case 'expand': {
        const group = groups[key];
        button.insertAdjacentHTML('beforebegin', group.rows.slice(group.count, group.count + 12).map(r => card(r)).join(''));
        group.count += 12;
        if (group.count >= group.rows.length) button.remove();
        break;
      }
      case 'detail':
        trail.push({ row:current, scroll:dialog.scrollTop });
        detail(row);
        break;
      case 'favorite': save({ favorite: !annotations[current.key]?.favorite }); break;
      case 'save': save({ note: el('kb-note').value }); break;
      case 'latest':
        if (confirm('放弃当前草稿，采用最新笔记吗？')) {
          el('kb-note').value = annotations[current.key]?.note || '';
          refreshAnnotations(data().annotations());
        }
        break;
      case 'source': jump(); break;
      case 'listen': {
        const { path, section, line } = current;
        close();
        window.KRListening.open({ path, section, line, mode:'intensive' });
        break;
      }
      case 'speak':
        if (button.classList.contains('is-speaking')) stopAllSpeech();
        else speakKorean(row.kr, { buttonEl:button });
        break;
      case 'tutor': el('kb-tutor').scrollIntoView({ block:'start' }); break;
      case 'local': explain(); break;
      case 'compare': comparison(); break;
      case 'pair': showPair(row); break;
      case 'practice': exercise(); break;
      case 'pick':
        for (const b of dialog.querySelectorAll('[data-kb=pick]')) b.disabled = true;
        el('kb-feedback').textContent = (+key === quiz.answer ? '回答正确。' : '再想一想。') +
          '教材答案　' + quiz.options[quiz.answer] + '　' + quiz.reason;
        break;
      case 'ask': ask(); break;
    }
  }

  window.KRKnowledge = { open, close };
})();
