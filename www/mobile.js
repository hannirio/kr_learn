/* The responsive lesson reader remembers positions locally, never in the cloud progress row. */
(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const compact = matchMedia('(max-width: 1023px)');
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const settings = $('reader-settings');
  // Some embedded browsers expose <dialog> without the modal methods. Keep
  // this fallback local to our sheets so profile startup can still close them.
  if (!settings.showModal || !settings.close) {
    const backdrop = document.createElement('div');
    backdrop.id = 'reader-backdrop';
    backdrop.hidden = true;
    document.body.appendChild(backdrop);
    let active;
    function prepare(dialog) {
      if (!dialog || dialog.dataset.fallback) return;
      dialog.dataset.fallback = 'true';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.tabIndex = -1;
      if (!('open' in dialog)) {
        Object.defineProperty(dialog, 'open', { get: () => dialog.hasAttribute('open') });
      }
      let returnFocus;
      dialog.showModal = () => {
        if (active) active.close();
        active = dialog;
        returnFocus = document.activeElement;
        backdrop.hidden = false;
        dialog.setAttribute('open', '');
        dialog.focus({ preventScroll: true });
      };
      dialog.close = () => {
        if (dialog !== active) return;
        dialog.removeAttribute('open');
        active = null;
        backdrop.hidden = true;
        returnFocus?.focus({ preventScroll: true });
        dialog.dispatchEvent(new Event('close'));
      };
      dialog.addEventListener('submit', e => {
        if (e.target.getAttribute('method') === 'dialog') {
          e.preventDefault();
          dialog.close();
        }
      });
    }
    prepare(settings);
    prepare($('backup-dialog'));
    const sheets = ['kr-study', 'kr-offline', 'kr-knowledge', 'kr-listening'];
    const observer = new MutationObserver(() => {
      for (const id of sheets) prepare($(id));
      if (sheets.every(id => $(id))) observer.disconnect();
    });
    for (const id of sheets) prepare($(id));
    observer.observe(document.body, { childList: true });
    window.KRPrepareDialog = prepare;
    document.addEventListener('focusin', e => {
      if (active && !active.contains(e.target)) active.focus({ preventScroll: true });
    });
    document.addEventListener('keydown', e => {
      if (active && e.key === 'Escape') {
        const dialog = active;
        if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
      }
    });
  }

  const selectors = {
    vocabulary: '#vocab-grid .vocab-card',
    grammar: '#grammar-list article',
    dialogues: '#dialogues-container .dialogue-bubble',
    exercises: '#exercises-list article'
  };
  const read = key => {
    try { return localStorage.getItem(key); } catch { return null; }
  };
  function put(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // A full quota should not prevent reading or navigating.
    }
  }

  const preferences = {
    theme: read('kr_reader_theme') || 'auto',
    font: read('kr_reader_font') || 'normal',
    resume: read('kr_reader_resume') !== 'off',
    nav: read('kr_reader_nav') !== 'off'
  };

  function applyPreferences() {
    const root = document.documentElement;
    root.dataset.theme = preferences.theme === 'auto' ? (systemDark.matches ? 'dark' : 'light') : preferences.theme;
    root.dataset.fontSize = preferences.font;
    for (const key of ['font', 'theme']) {
      for (const btn of settings.querySelectorAll('[data-' + key + '-choice]')) {
        btn.setAttribute('aria-pressed', String(btn.dataset[key + 'Choice'] === preferences[key]));
      }
    }
    $('resume-enabled').checked = preferences.resume;
    $('nav-enabled').checked = preferences.nav;
    $('reader-jump').toggleAttribute('data-simple', !preferences.nav);
  }

  // Move the original controls rather than duplicating their IDs or auth listeners.
  function placeControls() {
    const zone = compact.matches ? 'compact-' : 'desktop-';
    $(zone + 'account').append($('account-controls'));
    $(zone + 'rate').append($('rate-controls'));
    $('filters-toggle').setAttribute('aria-expanded', String(!compact.matches || $('vocab-toolbar').hasAttribute('data-expanded')));
    updateQuickStatus();
  }

  function updateQuickStatus() {
    const label = $('sync-status').textContent;
    const dot = $('quick-sync-state');
    dot.hidden = !compact.matches || $('auth-user-panel').classList.contains('hidden') ||
      !label || label === '已同步';
    dot.toggleAttribute('data-error', label.includes('失败'));
    const accessible = '学习设置与账号' + (dot.hidden ? '' : '，' + label);
    $('settings-open').setAttribute('aria-label', accessible);
    $('settings-open').title = accessible;
  }

  function filterStatus() {
    const states = [state.maskChinese, state.maskKorean, state.unmasteredOnly];
    ['toggle-mask-cn-btn', 'toggle-mask-kr-btn', 'toggle-unmastered-only-btn'].forEach((id, i) => {
      $(id).setAttribute('aria-pressed', String(states[i]));
    });
    const total = [...states, state.selectedPos !== 'ALL', state.searchQuery.trim()].filter(Boolean).length;
    $('filters-toggle').querySelector('span').textContent = total ? '已启用 ' + total + ' 项' : '筛选与遮罩';
    $('filters-clear').disabled = !total;
    $('vocab-search-clear').classList.toggle('hidden', !state.searchQuery);
  }

  function clearFilters() {
    state.maskChinese = state.maskKorean = state.unmasteredOnly = false;
    state.searchQuery = '';
    state.selectedPos = 'ALL';
    $('vocab-search-input').value = '';
    updateVocabToolbarButtonsUI();
    renderPosFilters();
    renderVocabulary();
    filterStatus();
  }

  // Use identifiers, not pixel offsets. A delayed callback always checks the same
  // identity, lesson and tab that were active when the user scrolled.
  let session = null;
  let pendingSave;
  let nextFrame;
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  function itemId(node, tab) {
    if (tab === 'exercises') return node.querySelector('[data-exercise-id]')?.dataset.exerciseId;
    return node.id.replace(/^(vocab|grammar)-card-/, '');
  }

  function items() {
    return document.querySelectorAll(selectors[session.tab]);
  }

  function headerHeight() {
    const header = $('lesson-header');
    return getComputedStyle(header).position === 'sticky' ? header.offsetHeight : 0;
  }

  function currentIndex(list) {
    if (session.pin && Math.abs(session.pin.y - scrollY) < 5) {
      const idx = Array.prototype.findIndex.call(list, n => itemId(n, session.tab) === session.pin.id);
      if (idx >= 0) return idx;
    }
    const line = headerHeight() + 42;
    let low = 0, high = list.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (list[mid].getBoundingClientRect().bottom < line) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function remember() {
    clearTimeout(pendingSave);
    if (!preferences.resume || !session || session.owner !== profile.local.owner ||
        session.tab !== state.activeTab || !state.lessonData) return;
    const list = items();
    if (!list.length) return;
    const playing = session.tab === 'dialogues' && state.isDialoguePlaying;
    const id = playing ? state.dialogueQueue[state.dialogueQueueIndex]?.domId :
      itemId(list[currentIndex(list)], session.tab);
    const onTop = scrollY <= 10 && !playing && !session.pin;
    put(session.key, onTop ? null : id);
  }

  function updateNav() {
    const nav = $('reader-jump');
    nav.hidden = !session || scrollY < 90 || !$('reader-play').hidden;
    if (nav.hidden || !compact.matches || !preferences.nav) return;
    const list = items();
    const index = currentIndex(list);
    $('item-counter').textContent = (list.length ? index + 1 : 0) + ' / ' + list.length;
    $('item-prev').disabled = index === 0;
    $('item-next').disabled = index + 1 >= list.length;
  }

  function pin(id) {
    session.pin = { id, y: scrollY };
    if (preferences.resume) put(session.key, id);
    updateNav();
  }

  function locate(id) {
    const target = Array.prototype.find.call(items(), n => itemId(n, session.tab) === id);
    if (!target) return false;
    const top = target.getBoundingClientRect().top + scrollY - headerHeight() - 12;
    window.scrollTo(0, Math.max(0, top));
    pin(id);
    return true;
  }

  function resume(tab) {
    if (!state.lessonData || !selectors[tab]) return;
    clearTimeout(pendingSave);
    const key = profile.local.key + ':reader:' + Progress.byPath.get(state.currentLessonPath).key;
    session = { owner: profile.local.owner, key: key + ':' + tab, tab, pin: null };
    if (preferences.resume) put(key, tab);
    const id = preferences.resume && read(session.key);
    if (!id || !locate(id)) window.scrollTo(0, 0);
    updateNav();
  }

  // Used by the study dialog for links back to the source lesson.
  function jump(tab, id) {
    if (!state.lessonData || !Object.hasOwn(selectors, tab)) return false;
    if (tab === 'grammar' && state.collapsedGrammarIds.delete(id)) renderGrammar();
    if (tab === 'vocabulary' && !document.getElementById('vocab-card-' + id)) clearFilters();
    switchTab(tab);
    return locate(id);
  }
  window.KRMobile = { jump };

  function step(direction) {
    const list = items();
    const target = list[currentIndex(list) + direction];
    if (target) locate(itemId(target, session.tab));
  }

  function updatePlayer() {
    const loop = state.isDialoguePlaying;
    const player = $('reader-play');
    player.hidden = $('global-stop-tts-btn').classList.contains('hidden');
    $('reader-play-label').textContent = loop
      ? (state.dialogueQueueIndex + 1) + ' / ' + state.dialogueQueue.length
      : '朗读中';
    $('playback-pause').hidden = !loop;
    $('playback-pause').textContent = state.isDialoguePaused ? '继续' : '暂停';
    $('playback-rate').textContent = state.speechRate.toFixed(1) + '×';
    for (const button of document.querySelectorAll('.rate-toggle-btn')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.rate) === state.speechRate));
    }
    updateNav();
  }

  function updateLessonLabel() {
    const path = $('lesson-select').value;
    const meta = Progress.byPath.get(path);
    if (!meta) return;
    const label = $('lesson-label');
    label.querySelector('span').textContent = '第 ' + path.match(/book(\d+)/)[1] + ' 册 · 第 ' + meta.lesson_id + ' 课 · ' + meta.title_cn;
    label.querySelector('strong').textContent = meta.title;
    label.parentElement.classList.add('has-caption');
  }

  applyPreferences();
  placeControls();
  $('lesson-select').addEventListener('change', updateLessonLabel);
  new MutationObserver(updateLessonLabel).observe($('lesson-select'), { childList: true });
  compact.addEventListener('change', placeControls);
  systemDark.addEventListener('change', applyPreferences);
  $('settings-open').addEventListener('click', () => settings.showModal());
  settings.addEventListener('click', e => {
    if (e.target.closest('#auth-open-modal-btn, #backup-open, #auth-signout-btn')) settings.close();
    for (const key of ['theme', 'font']) {
      const value = e.target.dataset[key + 'Choice'];
      if (value) {
        const list = session && items();
        const id = list?.length && scrollY > 10 && itemId(list[currentIndex(list)], session.tab);
        preferences[key] = value;
        put('kr_reader_' + key, value);
        applyPreferences();
        if (id) locate(id);
      }
    }
  }, true);
  for (const key of ['resume', 'nav']) {
    $(key + '-enabled').addEventListener('change', e => {
      preferences[key] = e.target.checked;
      put('kr_reader_' + key, preferences[key] ? 'on' : 'off');
      applyPreferences();
      updateNav();
    });
  }
  new MutationObserver(updateQuickStatus).observe($('sync-status'), { childList: true });
  $('filters-toggle').addEventListener('click', e => {
    const open = $('vocab-toolbar').toggleAttribute('data-expanded');
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
  $('filters-clear').addEventListener('click', clearFilters);
  $('filters-body').addEventListener('click', filterStatus);
  $('filters-body').addEventListener('input', filterStatus);
  $('item-prev').addEventListener('click', () => step(-1));
  $('item-next').addEventListener('click', () => step(1));
  $('item-top').addEventListener('click', () => {
    session.pin = null;
    window.scrollTo(0, 0);
    remember();
    updateNav();
  });
  $('playback-rate').addEventListener('click', () => {
    $(state.speechRate === 1 ? 'rate-slow-btn' : 'rate-normal-btn').click();
    if (activeAudio) activeAudio.playbackRate = state.speechRate;
  });
  $('playback-pause').addEventListener('click', () => {
    if (state.isDialoguePaused) resumeDialogueSequence();
    else pauseDialogueSequence();
  });
  const audioObserver = new MutationObserver(updatePlayer);
  audioObserver.observe($('global-stop-tts-btn'), { attributes: true, attributeFilter: ['class'] });
  audioObserver.observe($('dialogue-playing-status'), { childList: true });
  $('rate-controls').addEventListener('click', updatePlayer);

  window.addEventListener('kr:beforeload', () => {
    remember();
    session = null;
    updateNav();
  });
  window.addEventListener('kr:profile', () => {
    session = null;
    settings.close();
    state.unmasteredOnly = false;
    updateVocabToolbarButtonsUI();
    updateQuickStatus();
  });
  window.addEventListener('kr:lesson', () => {
    updateLessonLabel();
    const key = profile.local.key + ':reader:' + Progress.byPath.get(state.currentLessonPath).key;
    const tab = preferences.resume && read(key);
    if (tab && Object.hasOwn(selectors, tab) && tab !== state.activeTab) switchTab(tab, false);
    filterStatus();
    resume(state.activeTab);
  });
  window.addEventListener('kr:tab', ({ detail }) => {
    for (const btn of document.querySelectorAll('.tab-nav-btn')) {
      btn.setAttribute('aria-current', btn.dataset.tab === detail.tab ? 'page' : 'false');
    }
    if (detail.manual) resume(detail.tab);
  });
  window.addEventListener('scroll', () => {
    if (!session) return;
    if (session.pin && Math.abs(session.pin.y - scrollY) >= 5) session.pin = null;
    clearTimeout(pendingSave);
    pendingSave = setTimeout(remember, 150);
    if (!nextFrame) nextFrame = requestAnimationFrame(() => {
      nextFrame = null;
      updateNav();
    });
  }, { passive: true });
  document.addEventListener('click', e => {
    if (e.target.closest('.tab-nav-btn')) remember();
    if (!session) return;
    const node = e.target.closest(selectors[session.tab]);
    if (node) pin(itemId(node, session.tab));
  }, true);
  window.addEventListener('pagehide', remember);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) remember();
  });
})();
