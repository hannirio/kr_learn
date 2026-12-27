// Review schedules and the error book are projections of the current user's event history.
// Nothing here changes the original quiz answers or manual mastery flags.
(() => {
  'use strict';

  const steps = [1, 3, 7, 14, 30, 60, 120];
  const grades = ['忘了', '困难', '记得', '轻松'];
  const itemKey = (path, id) => path + '/' + id;
  function midnight(at, offset = 0) {
    const d = new Date(at);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
  }

  function schedule(previous, grade, at) {
    const priorStep = previous?.step ?? -1;
    if (grade === 0) return { step: -1, due: at + 600000, label: '10 分钟' };
    const step = Math.min(steps.length - 1, grade === 1 ? 0 : priorStep + (grade === 3 ? 2 : 1));
    const days = steps[step];
    return { step, due: midnight(at, days), label: days === 1 ? '明天' : days + ' 天后' };
  }

  // Explicit connections for this edition. No grammar is inferred from word similarity.
  const grammarByQuestion = {
    'book1-01': [2,2,2,4,4,3,5,5,5,0],
    'book1-02': [1,2,3,4,5,6,5,6,4,0],
    'book1-03': [1,1,2,2,3,0,4,5,0,0],
    'book1-04': [1,2,3,4,5,6,7,8,9,0],
    'book1-05': [1,2,0,3,4,5,6,7,9,0],
    'book1-06': [1,2,0,3,4,5,7,7,8,9],
    'book1-07': [1,2,3,4,6,5,7,8,9,0],
    'book1-08': [1,2,3,4,5,6,7,0,1,0],
    'book1-09': [1,1,2,3,4,5,6,7,8,0],
    'book1-10': [1,2,3,3,4,5,6,7,8,0],
    'book2-01': [0,0,0,1,4,7,3,5,8,0]
  };
  function grammarId(lesson, id) {
    const n = Number(id.split('_').at(-1));
    const link = grammarByQuestion[lesson.key]?.[n - 1];
    return link ? id.replace(/e(\d+)_\d+$/, 'g$1_' + link) : null;
  }

  function summary(lessons, { events, doc }, now = Date.now()) {
    const catalog = new Map(lessons.map(l => [l.path, l]));
    const input = Object.entries(events || {}).map(([key, e]) => ({ ...e, key }));
    const originals = new Set(input.filter(e => e.type === 'answer').map(e => itemKey(e.path, e.id)));
    const mastered = new Set();
    for (const l of lessons) {
      const { items } = doc.words[l.key] || {};
      for (const [id, pair] of Object.entries(items || {})) {
        if (pair[0] === true) mastered.add(itemKey(l.path, id));
      }
      // A legacy quiz has a snapshot only. Its update date is not a per-question attempt time.
      for (const [id, [choice]] of Object.entries(doc.quizzes[l.key]?.items || {})) {
        const key = itemKey(l.path, id);
        if (!originals.has(key)) input.push({ key, type: 'answer', path: l.path, id, at: 0, value: choice });
      }
    }

    const words = new Map(), quizzes = new Map(), attempts = [], listening = [], activeDays = new Set();
    const week = Array.from({ length: 7 }, (_, i) => ({ day: midnight(now, i - 6), reviews: 0, answers: 0, listening: 0 }));
    const today = week[6];
    const daily = new Map(week.map(day => [day.day, day]));
    const reviewedToday = new Set();
    for (const event of input.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))) {
      const { path, id, type, at, value } = event;
      const lesson = catalog.get(path);
      if (!lesson) continue;
      const day = at && midnight(at);
      const count = daily.get(day);
      if (type === 'listening') {
        listening.push(event);
        if (count) count.listening++;
        if (day) activeDays.add(day);
        continue;
      }
      if (!Number.isInteger(value) || value < 0 || value > 3) continue;
      const key = itemKey(path, id);
      if (type === 'review' && lesson.words.includes(id)) {
        const prev = words.get(key);
        words.set(key, { path, id, at, ...schedule(prev, value, at), total: (prev?.total || 0) + 1 });
        if (count) count.reviews++;
        if (day === today.day) reviewedToday.add(key);
      } else if ((type === 'answer' || type === 'retry') && Object.hasOwn(lesson.questions, id)) {
        const q = quizzes.get(key) || { path, id, history: [], errors: 0 };
        const correct = value === lesson.questions[id];
        if (!correct) q.errors++;
        q.latest = { ...event, correct };
        q.history.push(q.latest);
        attempts.push(q.latest);
        quizzes.set(key, q);
        if (count) count.answers++;
      } else continue;
      if (day) activeDays.add(day);
    }
    let streak = 0;
    const offset = activeDays.has(today.day) ? 0 : 1;
    while (activeDays.has(midnight(now, -offset - streak))) streak++;
    const mistakes = [...quizzes.values()].filter(q => q.errors)
      .sort((a, b) => b.latest.at - a.latest.at);
    const due = [...words.values()].filter(w => w.due <= now).sort((a, b) => a.due - b.due);
    const favorites = [];
    for (const [key, entry] of Object.entries(doc.library || {})) {
      if (!entry.favorite?.[0]) continue;
      const [path, id] = key.split('#');
      if (!catalog.get(path)?.words.includes(id)) continue;
      const k = itemKey(path, id), review = words.get(k);
      if (review ? review.due <= now : !mastered.has(k)) favorites.push({ path, id, due: review?.due ?? Infinity });
    }
    favorites.sort((a,b) => a.due - b.due);
    return { words, due, mastered, mistakes, attempts, listening, week, streak, reviewedToday, quizzes, favorites };
  }

  function plan(stats, lesson, size, onlySelected) {
    const due = stats.due.filter(w => !onlySelected || w.path === lesson.path);
    const fresh = lesson.words.filter(id => {
      const key = itemKey(lesson.path, id);
      return !stats.words.has(key) && !stats.mastered.has(key);
    }).map(id => ({ id, path: lesson.path }));
    const queue = [...due, ...fresh].slice(0, size);
    return { queue, due, fresh };
  }
  function shuffle(items, random = Math.random) {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    if (out.length > 1 && out.every((item, i) => item === items[i])) out.push(out.shift());
    return out;
  }

  if (typeof module !== 'undefined') {
    module.exports = { summary, schedule, midnight, grammarId, plan, shuffle };
    return;
  }

  const lessons = window.KR_LESSONS;
  const catalog = new Map(lessons.map(l => [l.path, l]));
  const cache = new Map();
  const escape = value => escapeHtml(String(value ?? ''));
  const percent = (good, all) => all ? Math.round(good * 100 / all) + '%' : '—';
  const when = at => at ? new Date(at).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
  }) : '旧版记录';
  const label = l => '第 ' + l.key.match(/book(\d+)/)[1] + ' 册 · 第 ' + l.lesson_id + ' 课 ' + l.title_cn;
  const controls = (action, text, kind = '', extra = '') =>
    '<button type="button" class="ks-button ' + kind + '" data-do="' + action + '" ' + extra + '>' + text + '</button>';
  const option = (value, text, selected) => '<option value="' + escape(value) + '" ' +
    (String(value) === String(selected) ? 'selected' : '') + '>' + escape(text) + '</option>';
  const paths = current => lessons.map(l => option(l.path, label(l), current)).join('');
  let dialog, body, notice, generation = 0, owner, stats, screen, run, prefs, lastSignature;
  const data = () => window.KRStudyData;
  const live = token => dialog.open && generation === token && owner === data().owner();
  const item = () => run.queue[run.index];

  function lessonFile(path) {
    if (cache.has(path)) return cache.get(path);
    const loading = fetchLesson(path).catch(error => {
      cache.delete(path);
      throw error;
    });
    cache.set(path, loading);
    return loading;
  }
  async function fetchLesson(path) {
    const l = catalog.get(path);
    if (!l) throw new Error('未找到课程');
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error('课程暂时不可用');
    const file = await response.json();
    if (file.lesson_id !== l.lesson_id || file.vocabulary.length !== l.words.length ||
        file.vocabulary.some(w => !l.words.includes(w.id)) ||
        file.exercises.length !== Object.keys(l.questions).length ||
        file.exercises.some(q => l.questions[q.id] !== q.answer_index)) throw new Error('课程版本不一致');
    return file;
  }

  function content(html, focus, scroll = true) {
    body.innerHTML = html;
    notice.textContent = '';
    if (scroll) dialog.scrollTop = 0;
    if (focus) body.querySelector(focus)?.focus({ preventScroll: true });
  }
  function read(onlyChanges = false) {
    try {
      const snapshot = data().read();
      // The event keys are immutable. An upload acknowledgement should leave open details alone.
      const signature = JSON.stringify([Object.keys(snapshot.events).sort(), snapshot.doc.words,
        snapshot.doc.quizzes, snapshot.doc.library, screen === 'today' ? Math.floor(Date.now() / 60000) : null]);
      if (onlyChanges && signature === lastSignature) return false;
      lastSignature = signature;
      stats = summary(lessons, snapshot);
      return true;
    } catch {
      notice.textContent = '暂时无法读取进度。请关闭后检查学习备份。';
      return false;
    }
  }
  function save(event) {
    if (!dialog.open || owner !== data().owner()) return false;
    try {
      if (data().record({ ...event, at: Date.now() })) return true;
    } catch { /* keep the card visible so the learner can retry */ }
    notice.textContent = '本次记录未保存。请检查本机存储空间后重试。';
    return false;
  }
  function setPage(page) {
    generation++;
    stopAllSpeech();
    run = null;
    screen = page;
    dialog.querySelector('.ks-nav').hidden = false;
    for (const b of dialog.querySelectorAll('[data-page]')) {
      b.setAttribute('aria-pressed', String(b.dataset.page === page));
    }
    if (read()) showPage();
  }
  function showPage() {
    if (screen === 'today') today();
    if (screen === 'mistakes') mistakes();
    if (screen === 'stats') statistics();
  }
  function choices(field, choices) {
    return '<div class="ks-choices">' + choices.map(([key, text]) =>
      controls('choose', text, '', 'data-field="' + field + '" data-value="' + key +
        '" aria-pressed="' + (String(prefs[field]) === String(key)) + '"')).join('') + '</div>';
  }
  function sizePicker() {
    return '<div class="ks-flex"><span>每组数量</span>' + choices('size', [[5, '5'], [10, '10'], [20, '20']]) + '</div>';
  }

  function today() {
    const lesson = catalog.get(prefs.path);
    const p = plan(stats, lesson, prefs.size, prefs.local);
    const dueCount = Math.min(prefs.size, p.due.length);
    const errors = stats.mistakes.filter(x => !x.latest.correct).length;
    const future = [...stats.words.values()].filter(w => (!prefs.local || w.path === lesson.path)
      && w.due > Date.now()).sort((a,b) => a.due - b.due)[0];
    const hint = p.queue.length ? '这组有 ' + dueCount + ' 个到期词、' + (p.queue.length - dueCount) +
      ' 个新词' : '本组已学完，换一课继续吧。';
    content(`
      <div class="ks-hero">
        <div class="ks-flex"><h3>今天已练 ${stats.reviewedToday.size} 个词</h3>
          <span>已答 ${stats.week[6].answers} 次</span></div>
        <div class="ks-flex ks-pair">
          <span>全部课程到期 <strong>${stats.due.length}</strong></span>
          ${controls('mistakes', '待订正 ' + errors + ' 题 ›', 'ks-link')}
        </div>
      </div>
      <div class="kr-shortcuts" aria-label="学习工具">
        <button data-tool="listening">听说训练</button>
        <button data-tool="knowledge">知识库</button>
        <button data-tool="offline">离线下载</button>
      </div>
      ${stats.favorites.length ? '<div class="ks-flex"><span>跨课收藏词 · 可练 ' + stats.favorites.length +
        ' 个</span>' + controls('favorites','练收藏词 ›','ks-link') + '</div>' : ''}
      <label class="ks-field">新词来源<select data-field="path">${paths(prefs.path)}</select></label>
      <label class="ks-check"><input type="checkbox" data-field="local" ${prefs.local ? 'checked' : ''}>只复习所选课的到期词</label>
      <div class="ks-field">回忆方式${choices('mode', [['kr','看韩文'],['cn','看中文'],['audio','听音写词']])}</div>
      ${sizePicker()}
      <div class="ks-cta">
        <b>${hint}</b>
        <p class="ks-muted">本课还有 ${p.fresh.length} 个未练新词。${future ? '下次到期 ' + when(future.due) + '。' : ''}</p>
        ${controls('start-words', '开始练习', 'ks-primary ks-full', p.queue.length ? '' : 'disabled')}
      </div>
      <details class="ks-info"><summary>复习时间如何安排？</summary>
        <p>优先安排到期词，再加入所选课的新词。手动标为已掌握的词不加入新词，已有复习计划的词继续按期出现。</p>
        <p>“记得”按 1、3、7、14、30、60、120 天逐级延长。“轻松”多进一级，“困难”回到 1 天。“忘了”会在本轮再出现一次，若仍没记住，10 分钟后再练。自评不会改动课内的手动掌握标记。</p>
      </details>
    `);
  }

  function inScope(path, id) {
    const topic = grammarId(catalog.get(path), id) || id === 'e3_9' ? 'grammar' : 'other';
    return (!prefs.filter || prefs.filter === path) && (!prefs.topic || topic === prefs.topic);
  }
  function questionPool() {
    return lessons.flatMap(l => Object.keys(l.questions)
      .filter(id => inScope(l.path,id)).map(id => ({ path:l.path, id })));
  }
  function filteredMistakes() {
    return stats.mistakes.filter(q => inScope(q.path,q.id) &&
      q.latest.correct === (prefs.status === 'done'));
  }
  function attemptsList(history, q) {
    return '<ol class="ks-log">' + [...history].reverse().map(a =>
      '<li><span>' + when(a.at) + ' · ' + (a.type === 'retry' ? '练习' : '随堂') + '</span>' +
      '<strong class="' + (a.correct ? 'ks-good' : 'ks-bad') + '">' + (a.correct ? '✓ ' : '✗ ') +
      escape(q.options[a.value]) + '</strong></li>').join('') + '</ol>';
  }
  function mistakes() {
    const shown = filteredMistakes();
    prefs.offset = Math.min(prefs.offset, Math.floor(Math.max(0, shown.length - 1) / 8) * 8);
    const start = prefs.offset;
    const heading = prefs.status === 'done' ? '已订正' : '待订正';
    const inPage = shown.slice(start, start + 8);
    const card = (q, i) => `
      <article class="ks-mistake" data-card="${i}">
        <div class="ks-flex">
          <span class="ks-muted">${escape(label(catalog.get(q.path)))} · 错 ${q.errors} 次</span>
          ${controls('one-retry', '重做', 'ks-link', 'data-index="' + (start + i) + '"')}
        </div>
        <div data-details>正在读取题目…</div>
      </article>`;
    content(`
      <label class="ks-field">练习范围<select data-field="filter">
        ${option('', '全部课程', prefs.filter)}${paths(prefs.filter)}</select></label>
      ${choices('topic',[['', '全部题型'],['grammar','语法'],['other','词汇与综合']])}
      ${choices('status', [['open','待订正'], ['done','已订正']])}
      ${sizePicker()}
      <div class="ks-choices">
        ${controls('retry', '重做' + heading + '题', 'ks-primary', shown.length ? '' : 'disabled')}
        ${controls('mix', '随机组卷', '', questionPool().length ? '' : 'disabled')}
      </div>
      <p class="ks-muted">选项会重新排序。练习单独记录，不改动随堂测验的答案和得分。</p>
      <h3>${heading} · ${shown.length} 题</h3>
      ${inPage.map(card).join('') || '<p class="ks-muted">这里还没有题目，可以先试试随机组卷。</p>'}
      ${shown.length > 8 ? '<div class="ks-flex">' + controls('previous','上一页','',start ? '' : 'disabled') +
        (Math.floor(start / 8) + 1) + ' / ' + Math.ceil(shown.length / 8) +
        controls('more','下一页','',start + 8 < shown.length ? '' : 'disabled') + '</div>' : ''}
    `);
    const token = ++generation;
    inPage.forEach(async (record, index) => {
      const slot = body.querySelector('[data-card="' + index + '"] [data-details]');
      try {
        const file = await lessonFile(record.path);
        if (!live(token)) return;
        const q = file.exercises.find(e => e.id === record.id);
        slot.innerHTML = '<p class="ks-question" lang="ko">' + escape(q.question) + '</p>' +
          '<details class="ks-info"><summary>答题历史 · ' + record.history.length + ' 次</summary>' +
          attemptsList(record.history, q) + '<p>正确答案　' + escape(q.options[q.answer_index]) +
          '</p><p>' + escape(q.explanation) + '</p></details>';
      } catch {
        if (live(token)) slot.textContent = '题目暂时不可用，请联网后重试。';
      }
    });
  }

  function statistics() {
    const retries = stats.attempts.filter(a => a.type === 'retry');
    const answered = stats.attempts.filter(a => a.type === 'answer');
    const accuracy = list => percent(list.filter(a => a.correct).length, list.length);
    const peak = Math.max(1, ...stats.week.map(d => d.reviews + d.answers + d.listening));
    const dictations = stats.listening.filter(e => e.mode === 'dictation');
    const lastTries = new Map();
    for (const e of dictations) lastTries.set([e.path, e.section, e.line].join(':'), e);
    const wrong = [...lastTries.values()].filter(e => !e.correct).sort((a,b) => b.at - a.at);
    const log = [...stats.attempts].reverse();
    const offset = prefs.historyOffset;
    content(`
      <div class="ks-hero">
        <h3>连续练习 ${stats.streak} 天</h3>
        <div class="ks-flex"><span>已练词条 ${stats.words.size}</span><span>手动掌握 ${stats.mastered.size}</span></div>
      </div>
      <h3>最近七天</h3>
      <div class="ks-week">
        ${stats.week.map(d => {
          const date = new Date(d.day);
          const total = d.reviews + d.answers + d.listening;
          return '<div><strong>' + total + '</strong><div class="ks-column" aria-label="单词 ' + d.reviews + ' 次，答题 ' +
            d.answers + ' 次，听说 ' + d.listening + ' 次"><div class="ks-review" style="height:' + d.reviews / peak * 100 + '%"></div>' +
            '<div class="ks-quiz" style="height:' + d.answers / peak * 100 + '%"></div>' +
            '<div class="ks-audio" style="height:' + d.listening / peak * 100 + '%"></div></div>' +
            '<span>' + (date.getMonth() + 1) + '/' + date.getDate() + '</span></div>';
        }).join('')}
      </div>
      <div class="ks-legend"><span>单词自评</span><span>答题次数</span><span>听说训练</span></div>
      <div class="ks-totals">
        <div>听说训练 <b>${stats.listening.length} 次 · 今日 ${stats.week[6].listening} 次</b></div>
        <div>其中听写 <b>${dictations.length} 次 · 正确率 ${accuracy(dictations)}</b></div>
        <div>随堂答题 <b>${answered.length} 次 · 正确率 ${accuracy(answered)}</b></div>
        <div>独立练习 <b>${retries.length} 次 · 正确率 ${accuracy(retries)}</b></div>
        <div>错题订正 <b>${stats.mistakes.filter(q => q.latest.correct).length} / ${stats.mistakes.length} 题</b></div>
      </div>
      ${wrong.length ? '<details class="ks-info"><summary>听写待订正 · ' + wrong.length + ' 句</summary>' +
        wrong.map(e => '<div class="ks-flex ks-row"><span>' + escape(label(catalog.get(e.path))) +
          ' · 第 ' + (e.section+1) + ' 段第 ' + (e.line+1) + ' 句</span>' +
          controls('dictation','重练','ks-link','data-key="' + escape(e.key) + '"') + '</div>').join('') + '</details>' : ''}
      <p class="ks-muted">按本地日期统计。听说按完成的单句练习或听写提交计次，不评估口语水平。旧版保留的答案计入累计题次，缺少作答日期时不计入每日活动。</p>
      <details class="ks-info"><summary>各课学习进度</summary>
        ${lessons.map(l => {
          const words = l.words.filter(id => stats.words.has(itemKey(l.path, id))).length;
          const qs = Object.keys(l.questions).filter(id => stats.quizzes.has(itemKey(l.path, id))).length;
          return '<div class="ks-flex ks-row"><span>' + escape(label(l)) + '</span><span>练词 ' + words +
            '/' + l.words.length + ' · 答题 ' + qs + '/' + Object.keys(l.questions).length + '</span></div>';
        }).join('')}
      </details>
      <h3>答题记录</h3>
      <ol class="ks-log">${log.slice(offset,offset+10).map(a => '<li><span>' + when(a.at) +
        ' · ' + (a.type === 'retry' ? '练习' : '随堂') + '<br>' + escape(label(catalog.get(a.path))) +
        ' · 第 ' + (Object.keys(catalog.get(a.path).questions).indexOf(a.id) + 1) + ' 题</span>' +
        '<b class="' + (a.correct ? 'ks-good' : 'ks-bad') + '">' + (a.correct ? '正确' : '错误') + '</b></li>').join('') ||
        '<li>暂无答题记录</li>'}</ol>
      ${log.length > 10 ? '<div class="ks-flex">' + controls('prev-log','上一页','',offset ? '' : 'disabled') +
        (offset / 10 + 1) + ' / ' + Math.ceil(log.length / 10) +
        controls('next-log','下一页','',offset + 10 < log.length ? '' : 'disabled') + '</div>' : ''}
    `);
  }

  function start(type, queue) {
    if (!queue.length) return;
    run = { type, queue, index: 0, results: [], page: screen };
    dialog.querySelector('.ks-nav').hidden = true;
    next();
  }
  function exerciseHeading() {
    const current = item();
    return `<div class="ks-flex">
      ${controls('back','‹ 返回','ks-link')}
      <span class="ks-muted">${escape(label(catalog.get(current.path)))}</span>
      <b>${run.index + 1} / ${run.queue.length}</b>
    </div><progress aria-label="本组进度" value="${run.index}" max="${run.queue.length}"></progress>`;
  }
  async function next() {
    stopAllSpeech();
    const token = ++generation;
    if (run.index >= run.queue.length) {
      const forgotten = run.results.filter(r => !r.good);
      const good = run.results.length - forgotten.length;
      const words = run.type === 'review';
      const again = [...new Map(forgotten.map(r => [itemKey(r.path, r.id), r])).values()];
      run.again = again;
      const label = words ? '忘记或困难' : '答错';
      content(`<div class="ks-hero">
        <h3>本组完成</h3>
        <p>${words ? '自评记得或轻松' : '回答正确'} ${good} / ${run.results.length} 次</p>
        ${again.length ? '<p>' + label + '过的' + (words ? '词' : '题') + ' · ' + again.length + '</p>' : ''}
      </div>
      ${again.length ? controls('again','再练一次','ks-primary ks-full') : ''}
      ${controls('back','返回' + (words ? '今日复习' : '错题本'), 'ks-full')}`, 'button');
      return;
    }
    const entry = item();
    content(exerciseHeading() + '<p role="status">正在读取课程…</p>');
    try {
      const file = await lessonFile(entry.path);
      if (!live(token)) return;
      if (run.type === 'review') {
        run.word = file.vocabulary.find(w => w.id === entry.id);
        run.revealed = false;
        showWord();
      } else {
        run.question = file.exercises.find(q => q.id === entry.id);
        run.grammar = file.grammar.find(g => g.id === grammarId(catalog.get(entry.path),entry.id));
        run.order = shuffle(run.question.options.map((_, i) => i));
        run.choice = null;
        showQuiz();
      }
    } catch {
      if (!live(token)) return;
      content(exerciseHeading() + '<p>这课的内容暂时无法读取。联网后可重新加载，已完成的记录会保留。</p>' +
        controls('reload', '重新加载', 'ks-primary'));
    }
  }

  function showWord(typed = '') {
    const w = run.word;
    const mode = prefs.mode;
    const previous = stats.words.get(itemKey(item().path, w.id));
    const listen = controls('listen', '▶ 听发音', 'ks-link');
    let center, footer;
    if (run.revealed) {
      const matches = typed && typed.normalize('NFC') === w.korean.normalize('NFC');
      center = `<h3 class="ks-word" lang="ko">${escape(w.korean)}</h3>
        <p>${escape(w.chinese)}</p>
        ${typed ? '<p class="' + (matches ? 'ks-good' : 'ks-bad') + '">' +
          (matches ? '✓ 拼写一致' : '你的输入　' + escape(typed)) + '</p>' : ''}
        ${w.pronunciation_note ? '<p class="ks-note">' + escape(w.pronunciation_note) + '</p>' : ''}
        ${listen}
        <div class="ks-example">
          <p lang="ko">${escape(w.example_kr)}</p><p class="ks-muted">${escape(w.example_cn)}</p>
          ${w.example_kr ? controls('example','▶ 听例句','ks-link') : ''}
        </div>`;
      footer = '<div class="ks-grades">' + grades.map((grade,i) => controls('grade',
        grade + '<small>' + schedule(previous,i,Date.now()).label + '</small>', '', 'data-value="' + i + '"')).join('') +
        '</div><p class="ks-muted">按回忆情况选择，按钮下方为下次复习时间。</p>';
    } else {
      center = `<p class="ks-muted">${escape(w.pos)} · ${mode === 'kr' ? '回忆中文释义' : '回忆韩文'}</p>`;
      if (mode === 'kr') center += '<h3 class="ks-word" lang="ko">' + escape(w.korean) + '</h3>' + listen;
      else center += (mode === 'cn' ? '<h3 class="ks-word">' + escape(w.chinese) + '</h3>' : listen) +
        '<input type="text" id="ks-answer" lang="ko" autocorrect="off" autocomplete="off" aria-label="输入韩文" placeholder="输入韩文（可选）">';
      footer = controls('reveal','显示答案','ks-primary ks-full');
    }
    content(exerciseHeading() + '<div class="ks-study-card">' + center + '</div>' + footer,
      run.revealed ? null : prefs.mode === 'audio' ? '[data-do="listen"]' : '[data-do="reveal"]');
  }

  function gradeWord(grade) {
    const { path, id, repeated } = item();
    if (!run.revealed || !save({ path, id, type: 'review', value: grade, mode: prefs.mode })) return;
    run.results.push({ path, id, good: grade >= 2 });
    if (!grade && !repeated) {
      run.queue.splice(run.index + 3, 0, { path, id, repeated: true });
    }
    read();
    run.index++;
    next();
  }

  function showQuiz() {
    const q = run.question;
    const done = run.choice !== null;
    const buttons = run.order.map((original, index) => {
      const right = done && original === q.answer_index;
      const wrong = done && original === run.choice && !right;
      const marker = right ? ' ✓' : wrong ? ' ✗' : '';
      return controls('pick', '<b>' + 'ABCD'[index] + '</b><span lang="ko">' +
        escape(q.options[original]) + marker + '</span>', 'ks-option' + (right ? ' ks-right' : wrong ? ' ks-wrong' : ''),
      'data-value="' + original + '"' + (done ? ' disabled' : ''));
    }).join('');
    const correct = run.choice === q.answer_index;
    const g = run.grammar;
    const answer = done ? `<div class="ks-example">
      <b class="${correct ? 'ks-good' : 'ks-bad'}">${correct ? '回答正确' : '已收录到错题本'}</b>
      <p>正确答案　${escape(q.options[q.answer_index])}</p>
      <p>${escape(q.explanation)}</p>
      ${g ? '<details class="ks-info"><summary>相关语法 · ' + escape(g.pattern) + '</summary><p>' +
        escape(g.usage) + '</p><p lang="ko">' + escape(g.examples[0]?.kr) + '</p><p>' +
        escape(g.examples[0]?.cn) + '</p>' + controls('grammar', '回原课查看语法 ›', 'ks-link') + '</details>' : ''}
    </div>${controls('next', run.index + 1 < run.queue.length ? '下一题' : '查看结果', 'ks-primary ks-full')}` : '';
    content(exerciseHeading() + '<h3 class="ks-question" lang="ko">' + escape(q.question) +
      '</h3><div class="ks-options">' + buttons + '</div>' + answer, done ? '[data-do="next"]' : '[data-do="pick"]');
  }

  async function jumpGrammar() {
    const { path } = item(), id = run.grammar.id;
    const user = owner;
    close();
    if (path !== state.currentLessonPath || !state.lessonData) await loadLesson(path);
    if (data().owner() !== user || state.currentLessonPath !== path || !state.lessonData) return;
    if (window.KRMobile?.jump) window.KRMobile.jump('grammar', id);
    else {
      switchTab('grammar');
      state.collapsedGrammarIds.delete(id);
      renderGrammar();
      document.getElementById('grammar-card-' + id)?.scrollIntoView({ block:'center' });
    }
  }

  function handleClick(event) {
    const btn = event.target.closest('button');
    if (!btn || btn.disabled || !dialog.open || owner !== data().owner()) return;
    const { do:action, field, value, page, index } = btn.dataset;
    if (page) return setPage(page);
    switch (action) {
      case 'dictation': {
        const entry = stats.listening.find(e => e.key === btn.dataset.key);
        if (entry) {
          close();
          window.KRListening.open(entry);
        }
        return;
      }
      case 'close': return close();
      case 'mistakes': prefs.status = 'open'; prefs.filter = ''; prefs.topic = ''; prefs.offset = 0; return setPage('mistakes');
      case 'choose':
        prefs[field] = field === 'size' ? Number(value) : value;
        prefs.offset = 0;
        showPage();
        body.querySelector('[data-field="' + field + '"][aria-pressed="true"]')?.focus({ preventScroll:true });
        break;
      case 'more': prefs.offset += 8; return mistakes();
      case 'previous': prefs.offset -= 8; return mistakes();
      case 'next-log': prefs.historyOffset += 10; return statistics();
      case 'prev-log': prefs.historyOffset -= 10; return statistics();
      case 'favorites':
        if (!read()) return;
        return stats.favorites.length ? start('review', stats.favorites.slice(0, prefs.size)) : today();
      case 'start-words': {
        if (!read()) return;
        const p = plan(stats, catalog.get(prefs.path), prefs.size, prefs.local);
        return p.queue.length ? start('review',p.queue) : today();
      }
      case 'retry': return start('retry', shuffle(filteredMistakes()).slice(0,prefs.size));
      case 'one-retry': return start('retry',[filteredMistakes()[Number(index)]]);
      case 'mix': return start('retry', shuffle(questionPool()).slice(0,prefs.size));
      case 'back': return setPage(run.page);
      case 'again': return start(run.type,run.again);
      case 'reload': return next();
      case 'listen':
      case 'example': return speakKorean(action === 'listen' ? run.word.korean : run.word.example_kr, { buttonEl: btn });
      case 'reveal':
        run.revealed = true;
        return showWord(body.querySelector('#ks-answer')?.value.trim());
      case 'grade': return gradeWord(Number(value));
      case 'pick': {
        const { path,id } = item();
        const choice = Number(value);
        if (run.choice !== null || !save({ type:'retry',path,id,value:choice })) return;
        run.choice = choice;
        run.results.push({ path,id,good:choice === run.question.answer_index });
        return showQuiz();
      }
      case 'next': run.index++; return next();
      case 'grammar': return jumpGrammar();
    }
  }

  function open() {
    stopAllSpeech();
    owner = data().owner();
    prefs = { size:10, mode:'kr', path:state.currentLessonPath, local:false,
      filter:'', topic:'', status:'open', offset:0, historyOffset:0 };
    dialog.showModal();
    setPage('today');
  }
  function close() {
    if (!dialog?.open) return;
    generation++;
    stopAllSpeech();
    dialog.close();
    run = stats = prefs = owner = lastSignature = null;
    body.replaceChildren();
  }
  function setup() {
    dialog = document.createElement('dialog');
    dialog.id = 'kr-study';
    dialog.setAttribute('aria-label', '今日学习');
    dialog.innerHTML = `<div class="ks-head"><h2>今日学习</h2>${controls('close','关闭','ks-link')}</div>
      <div class="ks-nav">
        <button type="button" data-page="today">智能复习</button>
        <button type="button" data-page="mistakes">错题本</button>
        <button type="button" data-page="stats">学习统计</button>
      </div>
      <div class="ks-notice" role="alert"></div>
      <div class="ks-body"></div>`;
    document.body.appendChild(dialog);
    body = dialog.querySelector('.ks-body');
    notice = dialog.querySelector('.ks-notice');
    document.getElementById('study-open').addEventListener('click',open);
    dialog.addEventListener('click',handleClick);
    dialog.addEventListener('cancel',e => { e.preventDefault(); close(); });
    dialog.addEventListener('change',e => {
      const field = e.target.dataset.field;
      if (!field) return;
      prefs[field] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      prefs.offset = 0;
      showPage();
      body.querySelector('[data-field="' + field + '"]')?.focus({ preventScroll:true });
    });
    dialog.addEventListener('keydown',e => {
      if (e.target.id === 'ks-answer' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        body.querySelector('[data-do="reveal"]')?.click();
      }
    });
    window.addEventListener('kr:profile',close);
    window.addEventListener('kr:progress', () => {
      if (!dialog.open || run || owner !== data().owner()) return;
      const top = dialog.scrollTop;
      if (read(true)) showPage();
      dialog.scrollTop = top;
    });
  }
  window.KRStudy = { open, close, grammarId };
  document.addEventListener('DOMContentLoaded', setup);
})();
