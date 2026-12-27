document.addEventListener('click', event => {
  const tool = event.target.closest('button[data-tool]')?.dataset.tool;
  if (!tool) return;
  const path = document.querySelector('#kr-study[open] select[data-field=path]')?.value || state.currentLessonPath;
  window.KRStudy.close();
  document.getElementById('reader-settings').close();
  if (tool === 'knowledge') window.KRKnowledge.open({ query: state.searchQuery || '' });
  if (tool === 'listening') window.KRListening.open({ path });
  if (tool === 'offline') window.KROffline.open(path);
});

(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const dialog = document.createElement('dialog');
  dialog.id = 'kr-offline';
  dialog.setAttribute('aria-labelledby', 'offline-title');
  dialog.innerHTML = `
    <div class="settings-heading"><h2 id="offline-title">离线下载</h2>
      <button type="button" id="offline-close">关闭</button></div>
    <p id="offline-text"></p>
    <label>课程<select id="offline-lesson"></select></label>
    <label>语音范围<select id="offline-group">
      <option value="dialogues">课文对话</option><option value="words">生词发音</option>
      <option value="examples">词汇例句</option><option value="grammar">语法例句</option>
      <option value="all">整课语音</option>
    </select></label>
    <div class="offline-meter">
      <div><strong id="offline-count">检查中…</strong><span id="offline-size"></span></div>
      <progress id="offline-progress" max="1" value="0"></progress>
      <p role="status" id="offline-status"></p>
    </div>
    <div class="offline-actions">
      <button id="offline-save">下载语音</button><button id="offline-stop" hidden>暂停</button>
      <button id="offline-remove">清理所选语音</button><button id="offline-refresh">重新检查</button>
    </div>
    <p>仅下载所选课程中的韩语发音，完成后可断网播放。关闭会暂停下载，重新下载只补缺少的文件。</p>
    <p>同一设备的账号共用课程语音。清理时会保留其他已下载课程共用的语音，不影响学习记录。系统可能回收缓存，出发前可再次检查。</p>`;
  document.body.appendChild(dialog);
  window.KRPrepareDialog?.(dialog);
  const lessons = $('offline-lesson'), scope = $('offline-group'), status = $('offline-status');
  for (const l of KR_LESSONS) {
    const book = l.path.match(/book(\d+)/)[1];
    lessons.add(new Option('第 ' + book + ' 册 · 第 ' + l.lesson_id + ' 课　' + l.title_cn, l.path));
  }
  const audio = window.KRAudio;
  const pinKey = 'kr_learn_offline_audio_v1';
  const pins = () => JSON.parse(localStorage.getItem(pinKey) || '{}');
  const remember = data => localStorage.setItem(pinKey, JSON.stringify(data));
  const key = () => lessons.value + '#' + scope.value;
  let token = 0, job, items = [], count = 0, bytes = 0;
  function busy(running) {
    lessons.disabled = scope.disabled = $('offline-refresh').disabled = running;
    $('offline-save').hidden = !!job;
    $('offline-save').disabled = running || !items.length || count === items.length;
    $('offline-stop').hidden = !job;
    $('offline-remove').disabled = running || !count;
  }
  function meter() {
    $('offline-count').textContent = '已保存 ' + count + ' / ' + items.length + ' 条';
    $('offline-size').textContent = bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' :
      Math.ceil(bytes / 1024) + ' KB';
    $('offline-progress').max = items.length || 1;
    $('offline-progress').value = count;
  }

  async function checkText(id) {
    const native = window.Capacitor?.isNativePlatform?.() && location.hostname === 'localhost';
    let label = '尚未确认网页和教材已离线保存，请联网后重新检查。';
    if (native) label = '安装包已内置网页和全部 ' + KR_LESSONS.length + ' 课教材。';
    else if (navigator.serviceWorker?.controller) {
      try {
        const name = (await caches.keys()).filter(key => key.startsWith('kr-learn-app-')).at(-1);
        if (!name) throw Error('教材缓存尚未就绪');
        const urls = (await (await caches.open(name)).keys()).map(r => new URL(r.url).pathname);
        const n = KR_LESSONS.filter(l => urls.includes('/' + l.path)).length;
        const assets = [...document.querySelectorAll('script[src],link[rel="stylesheet"]')];
        if (urls.includes('/index.html') && assets.every(el => urls.includes(new URL(el.src || el.href).pathname))) {
          label = '已缓存网页和 ' + n + ' / ' + KR_LESSONS.length + ' 课教材。';
        }
      } catch {}
    }
    if (id === token) $('offline-text').textContent = label;
  }
  async function scan(message = '') {
    const id = ++token;
    const path = lessons.value, group = scope.value;
    items = []; bytes = count = 0;
    busy(true);
    meter();
    status.textContent = '正在检查本机语音…';
    checkText(id);
    try {
      const file = state.currentLessonPath === path && state.lessonData || await fetch(path).then(r => r.json());
      const list = audio.groups(file)[group];
      if (id !== token) return;
      items = list;
      for (let i = 0; i < list.length; i += 12) {
        const batch = await Promise.all(list.slice(i, i + 12).map(audio.read));
        if (id !== token) return;
        for (const blob of batch) if (blob) { bytes += blob.size; count++; }
      }
      const pinned = pins()[key()];
      if (count === items.length && !pinned) {
        // A complete set can also result from individual playback or another course.
        const data = pins();
        data[key()] = list;
        remember(data);
      }
      status.textContent = message || (count === items.length ? '已全部保存，可离线播放。' :
        count ? '可继续下载缺少的语音。' : '点击下载后即可保存到本机。');
    } catch {
      if (id !== token) return;
      items = []; bytes = count = 0;
      status.textContent = '无法读取课程或音频存储，请检查网络和设备空间。';
    }
    if (id === token) { meter(); busy(false); }
  }

  async function download() {
    if (job || !items.length) return;
    const controller = job = new AbortController();
    busy(true);
    status.textContent = '正在下载…';
    const queue = items.slice();
    let failed = 0, message = '';
    const worker = async () => {
      while (queue.length && !controller.signal.aborted) {
        const text = queue.shift();
        try {
          if (await audio.read(text)) continue;
          const blob = await audio.get(text, { persist: true, signal: controller.signal });
          if (controller !== job) return;
          count++; bytes += blob.size;
          meter();
        } catch (error) {
          if (controller.signal.aborted) return;
          failed++;
          if (!navigator.onLine || failed >= 4 || error.name === 'QuotaExceededError') {
            message = error.name === 'QuotaExceededError' ? '存储空间不足，请清理后重试。' :
              '下载中断，请检查网络或语音服务后重试。';
            controller.abort();
          }
        }
      }
    };
    try {
      const data = pins();
      data[key()] = items;
      remember(data);
      await Promise.all([worker(), worker()]);
    } catch {
      message = '无法保存下载信息，请检查设备空间。';
    }
    if (controller !== job) return;
    job = null;
    await scan(message || (controller.signal.aborted ? '下载已暂停。' :
      failed ? failed + ' 条未能保存，请重试。' : '已全部保存，可离线播放。'));
  }
  async function clearGroup() {
    if (!confirm('清理所选范围的语音？将保留其他课程已下载的共用语音。')) return;
    const id = ++token;
    busy(true);
    status.textContent = '正在清理所选语音…';
    let message = '已清理所选语音。';
    try {
      const data = pins(), keep = new Set(), remove = new Set(items);
      for (const [name, texts] of Object.entries(data)) {
        if (name.startsWith(lessons.value + '#')) {
          data[name] = texts.filter(text => !remove.has(text));
          if (!data[name].length) delete data[name];
        } else for (const text of texts) keep.add(text);
      }
      remember(data);
      let shared = 0;
      for (const text of items) {
        if (id !== token) return;
        if (!keep.has(text)) await audio.remove(text);
        else if (await audio.read(text)) shared++;
      }
      if (shared) message = '清理完成，已保留 ' + shared + ' 条共用语音。';
    } catch {
      message = '部分语音未能清理，请重新检查。';
    }
    if (id === token) await scan(message);
  }
  function close() {
    token++;
    job?.abort();
    job = null;
    if (dialog.open) dialog.close();
  }
  function open(path) {
    stopAllSpeech();
    lessons.value = KR_LESSONS.some(l => l.path === path) ? path : state.currentLessonPath;
    scope.value = 'dialogues';
    dialog.showModal();
    scan();
  }
  lessons.onchange = scope.onchange = $('offline-refresh').onclick = () => scan();
  $('offline-save').onclick = download;
  $('offline-stop').onclick = () => job?.abort();
  $('offline-remove').onclick = clearGroup;
  $('offline-close').onclick = close;
  dialog.oncancel = e => { e.preventDefault(); close(); };
  window.KROffline = { open, close };
})();
