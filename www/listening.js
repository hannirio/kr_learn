// Practice a dialogue without changing the selected lesson, quiz answers or word mastery.
(() => {
  'use strict';

  const modes = { intensive:'精听', blind:'盲听', shadow:'跟读', dictation:'听写', role:'角色' };
  const letters = text => Array.from(text.normalize('NFC').replace(/[\s\p{P}]/gu, ''));

  // Align at the syllable level. A single omitted syllable should not mark the rest wrong.
  function compare(target, input) {
    const answer = letters(target), typed = letters(input);
    const rows = Array.from({ length:answer.length + 1 }, () => new Uint16Array(typed.length + 1));
    for (let i = 0; i <= answer.length; i++) rows[i][0] = i;
    for (let j = 0; j <= typed.length; j++) rows[0][j] = j;
    for (let i = 1; i <= answer.length; i++) {
      for (let j = 1; j <= typed.length; j++) {
        rows[i][j] = Math.min(rows[i-1][j] + 1, rows[i][j-1] + 1,
          rows[i-1][j-1] + Number(answer[i-1] !== typed[j-1]));
      }
    }
    const parts = [];
    let i = answer.length, j = typed.length;
    const errors = rows[i][j];
    while (i || j) {
      if (i && j && answer[i-1] === typed[j-1]) {
        parts.push({ kind:'same', expected:answer[--i], actual:typed[--j] });
      } else if (i && j && rows[i][j] === rows[i-1][j-1] + 1) {
        parts.push({ kind:'wrong', expected:answer[--i], actual:typed[--j] });
      } else if (i && rows[i][j] === rows[i-1][j] + 1) {
        parts.push({ kind:'missing', expected:answer[--i], actual:'' });
      } else {
        parts.push({ kind:'extra', expected:'', actual:typed[--j] });
      }
    }
    return { errors, parts:parts.reverse() };
  }

  function speakers(section) {
    return Array.from(new Set(section.lines.map(line => line.speaker)));
  }

  function validLesson(data, entry) {
    return data?.lesson_id === entry.lesson_id && data.title === entry.title &&
      Array.isArray(data.dialogues) && data.dialogues.length === entry.lines.length &&
      data.dialogues.every((s,i) => typeof s?.section === 'string' && Array.isArray(s.lines) &&
        s.lines.length === entry.lines[i] && s.lines.every(line => [line?.korean, line?.speaker, line?.chinese]
          .every(t => typeof t === 'string' && t.trim().length > 0)));
  }

  if (typeof module !== 'undefined') {
    module.exports = { letters, compare, speakers, validLesson };
    return;
  }

  const lessons = new Map(window.KR_LESSONS.map(entry => [entry.path, entry]));
  const cached = new Map();
  const data = () => window.KRStudyData;
  let dialog, body, session, request;
  const find = selector => dialog.querySelector(selector);
  const active = () => session && dialog.open && session.owner === data().owner();
  const section = () => session.dialogues[session.section];
  const current = () => section().lines[session.line];
  const mine = () => session.mode === 'role' && current().speaker === session.role;
  const last = () => session.line + 1 === section().lines.length;
  const sourceId = () => 'dialogue-line-' + session.section + '-' + session.line;
  // The native shells currently lack platform microphone permission declarations.
  const canRecord = () => !!(window.isSecureContext && navigator.mediaDevices?.getUserMedia &&
    window.MediaRecorder && !window.Capacitor?.isNativePlatform?.());
  const button = (action, label, extra = '') =>
    '<button type="button" data-do="' + action + '" ' + extra + '>' + label + '</button>';
  const option = (value, text, selected) =>
    '<option value="' + escapeHtml(value) + '"' + (value === selected ? ' selected' : '') + '>' +
      escapeHtml(text) + '</option>';
  const select = (name, label, options) =>
    '<select data-field="' + name + '" aria-label="' + label + '">' + options.join('') + '</select>';
  const choices = (name, label, values, format) =>
    select(name, label, values.map(n => option(n, format(n), session[name])));

  // Never send speech, an answer string or a recording to the progress service.
  function mark(correct) {
    if (!active() || session.recorded) return;
    const { path, mode, section, line } = session;
    const event = { type:'listening', at:Date.now(), path, mode, section, line };
    if (mode === 'dictation') event.correct = correct;
    session.recorded = data().record(event);
    find('.kl-notice').textContent = session.recorded ? '' : '这次练习未保存，请检查本地学习记录。';
  }

  function selectors() {
    const paths = Array.from(lessons.values(), entry => {
      const book = entry.key.match(/^book(\d+)/)[1];
      return option(entry.path, book + ' 册 · ' + entry.lesson_id + ' 课 ' + entry.title_cn, session.path);
    });
    // Section headings often contain an entire sentence, so keep them out of hidden modes.
    const parts = session.dialogues.map((s, i) => option(i,
      ['intensive','shadow'].includes(session.mode) ? s.section :
        '第 ' + (i + 1) + ' 段 · ' + s.lines.length + ' 句', session.section));
    return '<div class="kl-grid">' + select('path', '选择课程', paths) +
      select('section', '选择段落', parts) + '</div>';
  }

  function card() {
    const { speaker, korean, chinese, pronunciation_note:note } = current();
    const { mode, line, revealed } = session;
    const hide = !revealed && (mode === 'blind' || mode === 'dictation' || mine());
    const count = section().lines.length;
    const prompt = mine() ? '轮到你了，试着用韩语回答' :
      mode === 'dictation' ? '听一听，写出这句话' : '先听一句，想想它的意思';
    const caption = hide ?
      '<p class="kl-prompt">' + prompt + '</p>' + (mine() ? '<p>' + escapeHtml(chinese) + '</p>' : '') :
      '<p lang="ko" class="kl-ko">' + escapeHtml(korean) + '</p><p>' + escapeHtml(chinese) + '</p>' +
      (note ? '<p class="kl-note" lang="ko">' + escapeHtml(note) + '</p>' : '');
    const reveal = mode === 'blind' || mine() ?
      button('reveal', revealed ? '隐藏原文' : '查看原文') : '';
    const previous = mine() && section().lines[line - 1];
    const cue = previous && previous.speaker !== speaker ?
      '<p class="kl-note" lang="ko">' + escapeHtml(previous.speaker + ' · ' + previous.korean) + '</p>' : '';
    return '<div class="kl-row"><strong lang="ko">' + escapeHtml(speaker) +
      (mine() ? ' · 我' : '') + '</strong><span>第 ' + (line + 1) + ' / ' + count + ' 句</span></div>' +
      '<progress max="' + count + '" value="' + (line + 1) + '" aria-label="本段位置"></progress>' +
      cue + caption + reveal;
  }

  function playbackOptions() {
    const { mode, auto } = session;
    const rate = choices('rate', '语速', [0.7,0.85,1,1.2], n => n + ' 倍速');
    const repeat = choices('repeat', '单句循环', [1,2,3,0], n => n ? '读 ' + n + ' 遍' : '单句循环');
    let extra = '';
    if (mode === 'shadow') extra = choices('gap', '跟读留白', [3,5,8,12], n => '留 ' + n + ' 秒');
    if (mode === 'role') {
      extra = choices('role', '选择扮演角色', speakers(section()), name => '我演 ' + name);
    } else if (mode !== 'dictation') {
      extra += '<label><input type="checkbox" data-field="auto"' +
        (session.repeat === 0 ? ' disabled' : auto ? ' checked' : '') +
        '>本段连播</label>';
    }
    return '<div class="kl-settings">' + rate + (mode === 'role' ? '' : repeat) + extra + '</div>';
  }

  function practice() {
    const { mode } = session;
    if (mode === 'dictation') {
      return '<div class="kl-stack"><textarea id="kl-answer" lang="ko" aria-label="听写答案" ' +
        'placeholder="输入韩语" rows="2" maxlength="200" autocomplete="off" spellcheck="false"></textarea>' +
        '<p class="kl-note">忽略空格和标点，数字按课文写法核对。按回车提交。</p>' +
        button('check', '核对答案', 'disabled') + '<div role="status" id="kl-result"></div></div>';
    }
    if (mode === 'shadow' || mode === 'role') {
      const instructions = mode === 'shadow' ? '听完示范，趁留白跟读。也可以单独录一句，与示范对比。' :
        '对方说完会停下来等你。照着中文提示回答，再点「我说完了」。';
      const turn = mine() ? button('turn', '我说完了', 'class="kl-primary"') : '';
      const recorder = canRecord() ?
        '<div class="kl-row kl-recorder">' + button('record', '开始录音') +
        button('replay', '回放录音', 'hidden') + button('delete', '删除录音', 'hidden') + '</div>' +
        '<p role="status" id="kl-rec-status"></p>' +
        '<p class="kl-note">点击录音才会申请麦克风。最长 30 秒，仅在本页临时回放，不上传。换句、切换模式或关闭会删除录音。</p>' :
        '<p class="kl-note">此环境无法录音，可以直接开口练习。录音需使用支持麦克风的 HTTPS 网页或本机浏览器。</p>';
      return '<div class="kl-stack"><p class="kl-note">' + instructions + '</p>' + turn + recorder + '</div>';
    }
    return '';
  }

  function render(focus = '') {
    const { mode } = session;
    const switches = Object.entries(modes).map(([key, label]) =>
      '<button type="button" data-mode="' + key + '" aria-pressed="' + (key === mode) + '">' +
        label + '</button>').join('');
    body.innerHTML = selectors() + '<div class="kl-modes" role="group" aria-label="练习模式">' +
      switches + '</div>' + '<article class="kl-card">' + card() + '</article>' +
      '<div class="kl-grid kl-transport">' + button('previous', '上一句', session.line === 0 ? 'disabled' : '') +
      button('play', mine() ? '听示范' : '播放', 'class="kl-primary"') +
      button('next', last() ? '第一句' : '下一句') + '</div>' +
      '<p id="kl-status" role="status"></p>' + playbackOptions() + practice() +
      '<div class="kl-row kl-links">' + button('source', '回到课文') +
      (window.KRKnowledge ? button('knowledge', '查看知识库') : '') + '</div>';
    if (focus) find(focus)?.focus({ preventScroll:true });
  }

  function reveal() {
    session.revealed = !session.revealed;
    find('.kl-card').innerHTML = card();
    find('[data-do="reveal"]')?.focus({ preventScroll:true });
  }

  function check() {
    const input = find('#kl-answer');
    if (!input || input.readOnly || !letters(input.value).length) return;
    stopPlayback();
    input.readOnly = true;
    const { errors, parts } = compare(current().korean, input.value);
    reveal();
    const feedback = find('#kl-result');
    const diff = parts.map(({ kind, expected, actual }) => {
      const text = escapeHtml(expected || actual);
      if (kind === 'same') return text;
      if (kind === 'missing') return '<ins>' + text + '</ins>';
      if (kind === 'extra') return '<del>' + text + '</del>';
      return '<del>' + escapeHtml(actual) + '</del><ins>' + text + '</ins>';
    }).join('');
    feedback.innerHTML = errors ?
      '<strong>有 ' + errors + ' 处需要订正</strong><p class="kl-diff" lang="ko">' + diff +
        '</p><p class="kl-note">划掉的是错写或多写的字，下划线是应补的字。</p>' :
      '<strong class="kl-correct">听写正确</strong>';
    const btn = find('[data-do="check"]');
    btn.dataset.do = 'retry';
    btn.textContent = '重新听写';
    btn.focus({ preventScroll:true });
    mark(!errors);
    feedback.scrollIntoView({ block:'nearest' });
  }

  // Hold the repeat index and remaining silence across a pause. Resume speech from
  // the current sentence so MP3, browser speech and native TTS work consistently.
  let playback;

  function status(message) {
    const label = find('#kl-status');
    if (!label) return;
    label.textContent = message;
    find('[data-do="play"]').textContent = playback ? (playback.paused ? '继续' : '暂停') :
      mine() ? '听示范' : '播放';
  }

  function stopPlayback(message = '') {
    if (playback) {
      clearTimeout(playback.timer);
      playback = null;
      stopAllSpeech();
    }
    status(message);
  }

  function waitFor(run, ms, next) {
    run.next = next;
    run.until = Date.now() + ms;
    run.timer = setTimeout(() => {
      if (playback !== run || run.paused || !active()) return;
      run.next = null;
      next();
    }, ms);
  }

  function pause() {
    if (!playback || playback.paused) return;
    const run = playback;
    run.paused = true;
    clearTimeout(run.timer);
    if (run.next) run.remaining = Math.max(0, run.until - Date.now());
    else {
      run.attempt++;
      stopAllSpeech();
    }
    status(run.next ? '留白已暂停' : '已暂停，继续时从本句重读');
  }

  function afterLine(run) {
    const { mode, repeat, auto } = session;
    if (mode !== 'role' && mode !== 'dictation') mark();
    if (mode !== 'role' && (!repeat || run.index < repeat)) {
      run.index++;
      return waitFor(run, 400, () => speak(run));
    }
    const advance = mode === 'role' ? !mine() : mode !== 'dictation' && auto;
    if (!advance || last()) return stopPlayback(advance ? '本段已播完' : '');
    waitFor(run, 500, () => move(session.line + 1, true));
  }

  function speak(run) {
    const attempt = ++run.attempt;
    const valid = () => playback === run && attempt === run.attempt && !run.paused && active();
    const failed = () => {
      if (valid()) stopPlayback('暂时无法播放。请检查网络或系统韩语语音，再点播放。');
    };
    const { mode, repeat, gap, rate } = session;
    status(mode === 'role' || repeat === 1 ? '正在播放' :
      '正在播放 · 第 ' + run.index + (repeat ? ' / ' + repeat : '') + ' 遍');
    run.timer = setTimeout(failed, 35000);
    try {
      speakKorean(current().korean, {
        rate,
        onError:failed,
        onEnd() {
          if (!valid()) return;
          clearTimeout(run.timer);
          run.attempt++;
          if (mode !== 'shadow') return afterLine(run);
          status('轮到你跟读 · 留白 ' + gap + ' 秒');
          waitFor(run, gap * 1000, () => afterLine(run));
        }
      });
    } catch { failed(); }
  }

  function play() {
    if (playback && !playback.paused) return pause();
    if (capture) return;
    stopReplay();
    if (!playback) playback = { index:1, attempt:0 };
    playback.paused = false;
    if (playback.next) {
      status('继续留白');
      waitFor(playback, playback.remaining, playback.next);
    } else speak(playback);
  }

  function move(index, start = false, focus = '[data-do="play"]') {
    stopPlayback();
    discardRecording();
    session.line = index;
    session.revealed = session.recorded = false;
    render(focus);
    if (start && !mine()) play();
    if (mine()) status('现在由你回答');
  }

  function turn() {
    stopPlayback();
    mark();
    if (!last()) return move(session.line + 1, true);
    discardRecording();
    status('本段对话完成');
    find('[data-do="turn"]').disabled = true;
  }

  // Audio exists only as an in-memory blob URL. A capture object also guards the
  // asynchronous permission prompt against closing, switching users and navigating.
  let capture, recordingUrl, replay;
  const release = stream => stream?.getTracks().forEach(track => track.stop());

  function recorderUI(message = '') {
    const record = find('[data-do="record"]');
    if (!record) return;
    record.textContent = capture ? (capture.device ? '停止录音' : '取消录音') :
      recordingUrl ? '重新录音' : '开始录音';
    record.disabled = !!capture?.stopping;
    find('[data-do="play"]').disabled = !!capture;
    const listen = find('[data-do="replay"]');
    listen.hidden = !recordingUrl;
    listen.textContent = replay ? '停止回放' : '回放录音';
    find('[data-do="delete"]').hidden = !recordingUrl;
    find('#kl-rec-status').textContent = message;
  }

  function stopReplay(message = '') {
    if (!replay) return;
    replay.onended = replay.onerror = null;
    replay.pause();
    replay.removeAttribute('src');
    replay = null;
    recorderUI(message);
  }

  function playRecording() {
    if (replay) return stopReplay();
    if (!recordingUrl) return;
    stopPlayback();
    const audio = replay = new Audio(recordingUrl);
    const failed = () => {
      if (audio === replay) stopReplay('录音回放失败，请重试。');
    };
    audio.onended = () => stopReplay();
    audio.onerror = failed;
    recorderUI('正在回放本句录音');
    audio.play()?.catch(failed);
  }

  function finishCapture(keep) {
    const job = capture;
    if (!job) return;
    clearTimeout(job.limit);
    if (keep && job.device) job.stopping = true;
    else capture = null;
    if (job.device?.state === 'recording') {
      try { job.device.stop(); }
      catch { capture = null; }
    }
    release(job.stream);
    recorderUI(capture ? '正在准备回放…' : '');
  }

  function discardRecording() {
    finishCapture(false);
    stopReplay();
    if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    recordingUrl = null;
    recorderUI();
  }

  async function record() {
    if (capture) return finishCapture(true);
    if (!canRecord()) return;
    stopPlayback();
    discardRecording();
    const job = capture = {};
    recorderUI('等待麦克风许可…');
    const failed = () => {
      if (capture !== job) return;
      finishCapture(false);
      recorderUI('无法录音，请检查麦克风权限。可以继续开口练习。');
    };
    try {
      job.stream = await navigator.mediaDevices.getUserMedia({ audio:true });
      if (job !== capture || !active()) return release(job.stream);
      const recorder = job.device = new MediaRecorder(job.stream);
      const chunks = [];
      recorder.ondataavailable = e => {
        if (job === capture && e.data.size) chunks.push(e.data);
      };
      recorder.onerror = failed;
      recorder.onstop = () => {
        if (job !== capture || !active()) return;
        clearTimeout(job.limit);
        release(job.stream);
        capture = null;
        if (!chunks.length) return recorderUI('没有录到声音，请重试。');
        const type = recorder.mimeType || chunks[0].type;
        recordingUrl = URL.createObjectURL(new Blob(chunks, { type }));
        recorderUI('录音完成，可回放对比');
      };
      recorder.start();
      job.limit = setTimeout(() => { if (job === capture) finishCapture(true); }, 30000);
      recorderUI('录音中 · 最长 30 秒');
    } catch { failed(); }
  }

  async function load(path, sectionIndex = 0, line = 0) {
    stopPlayback();
    discardRecording();
    request?.abort();
    const pending = request = new AbortController();
    const entry = lessons.get(path);
    session.path = path;
    session.requested = { section:sectionIndex, line };
    session.dialogues = [];
    body.innerHTML = '<p role="status">正在读取对话…</p>';
    try {
      if (!entry) throw new Error();
      let file = state.currentLessonPath === path ? state.lessonData : null;
      if (!file) file = cached.get(path);
      if (!file) {
        const response = await fetch(path, { cache:'no-cache', signal:pending.signal });
        if (!response.ok) throw new Error();
        file = await response.json();
      }
      if (!active() || pending !== request) return;
      if (!validLesson(file, entry)) throw new Error();
      cached.set(path, file);
      session.dialogues = file.dialogues;
      session.section = Number.isInteger(sectionIndex) && file.dialogues[sectionIndex] ? sectionIndex : 0;
      session.role = speakers(section())[1] || speakers(section())[0];
      move(Number.isInteger(line) && section().lines[line] ? line : 0, false, '');
      dialog.scrollTop = 0;
    } catch {
      if (!active() || pending !== request) return;
      body.innerHTML = '<p role="alert">暂时无法读取对话，请检查课程版本或网络后重试。</p>' +
        button('reload', '重试') + button('current', '回到当前课程');
    }
  }

  async function source(knowledge) {
    const { path, owner } = session;
    const id = sourceId();
    close();
    if (knowledge) return window.KRKnowledge.open({ path, id, kind:'dialogue' });
    if (state.currentLessonPath !== path || !state.lessonData) await loadLesson(path);
    if (owner === data().owner() && state.currentLessonPath === path && state.lessonData && !dialog.open) {
      window.KRMobile.jump('dialogues', id);
    }
  }

  function handleClick(e) {
    const btn = e.target.closest('button');
    if (!active() || !btn || btn.disabled) return;
    const { do:action, mode } = btn.dataset;
    if (mode && Object.hasOwn(modes, mode) && mode !== session.mode) {
      session.mode = mode;
      return move(session.line, false, '[data-mode="' + mode + '"]');
    }
    switch (action) {
      case 'close': return close();
      case 'reload': return load(session.path, session.requested.section, session.requested.line);
      case 'current': return load(state.currentLessonPath);
      case 'reveal': return reveal();
      case 'previous': return move(session.line - 1);
      case 'next': return move(last() ? 0 : session.line + 1);
      case 'play': return play();
      case 'check': return check();
      case 'retry': return move(session.line, false, '#kl-answer');
      case 'turn': return turn();
      case 'record': return record();
      case 'replay': return playRecording();
      case 'delete': return discardRecording();
      case 'source': return source(false);
      case 'knowledge': return source(true);
    }
  }

  function change(e) {
    const { field } = e.target.dataset;
    if (!active() || !field) return;
    const { value } = e.target;
    if (field === 'path') return load(value);
    if (field === 'section') return load(session.path, Number(value));
    if (field === 'role') {
      session.role = value;
      return move(0, false, '[data-field="role"]');
    }
    if (field === 'auto') session.auto = e.target.checked;
    if (['rate','repeat','gap'].includes(field)) {
      const restart = playback && !playback.paused;
      stopPlayback();
      session[field] = Number(value);
      const auto = find('[data-field="auto"]');
      if (auto && field === 'repeat') {
        auto.disabled = session.repeat === 0;
        auto.checked = !auto.disabled && session.auto;
      }
      if (restart) play();
    }
  }

  function open({ path = state.currentLessonPath, mode = 'intensive', section = 0, line = 0 } = {}) {
    close();
    stopAllSpeech();
    session = {
      owner:data().owner(), mode:Object.hasOwn(modes, mode) ? mode : 'intensive',
      rate:[0.7,0.85,1,1.2].includes(state.speechRate) ? state.speechRate : 1,
      repeat:1, auto:false, gap:5
    };
    find('.kl-notice').textContent = '';
    dialog.showModal();
    return load(path, section, line);
  }

  function close() {
    if (!session) return;
    request?.abort();
    request = null;
    stopPlayback();
    discardRecording();
    session = null;
    body.replaceChildren();
    if (dialog.open) dialog.close();
  }

  function setup() {
    dialog = document.createElement('dialog');
    dialog.id = 'kr-listening';
    dialog.setAttribute('aria-label', '听说训练');
    dialog.innerHTML = '<div class="kl-row kl-head"><h2>听说训练</h2>' +
      button('close','关闭') + '</div><p role="alert" class="kl-notice"></p><div class="kl-stack kl-body"></div>';
    document.body.appendChild(dialog);
    window.KRPrepareDialog?.(dialog);
    body = find('.kl-body');
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    dialog.addEventListener('close', () => { if (!dialog.open) close(); });
    dialog.addEventListener('click', handleClick);
    dialog.addEventListener('change', change);
    dialog.addEventListener('input', e => {
      if (e.target.id === 'kl-answer' && !e.target.readOnly) {
        find('[data-do="check"]').disabled = !letters(e.target.value).length;
      }
    });
    dialog.addEventListener('keydown', e => {
      if (e.target.id === 'kl-answer' && e.key === 'Enter' && !e.isComposing && !e.shiftKey) {
        e.preventDefault();
        check();
      }
    });
    window.addEventListener('kr:profile', close);
    window.addEventListener('pagehide', close);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden || !active()) return;
      pause();
      stopReplay();
      if (capture) finishCapture(false);
    });
  }

  window.KRListening = { open, close };
  document.addEventListener('DOMContentLoaded', setup);
})();
