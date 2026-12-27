// This dialog only operates on the active identity. It never reads auth tokens.
const legacyClaim = 'kr_learn_v2:legacy-owner';
const backupEl = id => document.getElementById(id);

function showLegacyNotice() {
  const legacy = Progress.readLegacy(localStorage);
  const count = Progress.counts(legacy.doc);
  const claimed = localStorage.getItem(legacyClaim);
  backupEl('legacy-note').hidden = !!claimed || !(count.words || count.answers || legacy.skipped);
  return { legacy, claimed };
}

function countLabel(doc) {
  const count = Progress.counts(doc);
  const library = Object.values(Progress.annotations(doc));
  const extra = library.length ? ' · 收藏 ' + library.filter(a => a.favorite).length +
    ' 项 · 笔记 ' + library.filter(a => a.note).length + ' 条' : '';
  return '已掌握 ' + count.words + ' 个词 · 已答 ' + count.answers + ' 题 · 学习记录 ' + Object.keys(doc.events).length + ' 条' + extra;
}

function ownerLabel() {
  return state.currentUser?.email || (state.currentUser ? '当前登录账号' : '本机游客');
}

function downloadBackup(data, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  link.download = filename + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function initBackups() {
  const dialog = backupEl('backup-dialog');
  const message = backupEl('backup-message');
  const guest = Progress.store(localStorage, 'guest');
  function display() {
    const local = profile.local;
    backupEl('backup-owner').textContent = ownerLabel();
    backupEl('backup-count').textContent = countLabel(local.read().doc);
    backupEl('backup-previous').hidden = !local.snapshot('previous');
    backupEl('backup-guest').hidden = !state.currentUser || !localStorage.getItem(guest.key);
    const { legacy, claimed } = showLegacyNotice();
    backupEl('backup-legacy').hidden = !Object.keys(legacy.raw).length || !!(claimed && claimed !== local.owner);
    backupEl('legacy-import').hidden = !!claimed;
    backupEl('legacy-count').textContent = countLabel(legacy.doc) +
      (legacy.skipped ? ' · 有未识别项，请先导出原件' : '') + (claimed ? ' · 已导入' : '');
  }
  function open() {
    message.textContent = '';
    backupEl('backup-file').value = '';
    try {
      display();
    } catch (err) {
      storageError(err);
      if (confirm('无法读取本机进度。要导出当前身份的原始记录以便修复吗？')) {
        const local = profile.local;
        const raw = {};
        for (const suffix of ['', ':previous', ':originalCloud', ':originalLocal', ':beforeMerge']) {
          raw[local.key + suffix] = localStorage.getItem(local.key + suffix);
        }
        downloadBackup({ owner: local.owner, raw }, 'KR-Learn-rescue');
      }
      return;
    }
    dialog.showModal();
  }
  function restore(source, label, legacy = false) {
    Progress.validate(source);
    if (!confirm(label + '（' + countLabel(source) + '）将合并到“' + ownerLabel() +
        '”。请确认这些记录属于你。继续导入？')) return;
    const local = profile.local;
    if (legacy) local.backup('originalLocal', Progress.readLegacy(localStorage).raw, true);
    const result = local.edit(doc => Progress.fillGaps(doc, source), true);
    if (legacy) localStorage.setItem(legacyClaim, local.owner);
    const path = result.doc.last?.[0];
    if (path && path !== requestedPath) loadLesson(path, false);
    else refreshRecords();
    window.dispatchEvent(new Event('kr:progress'));
    scheduleSync(0);
    display();
    message.textContent = '已补入缺失记录。原件已保留。';
  }
  backupEl('backup-open').onclick = open;
  backupEl('legacy-review').onclick = open;
  backupEl('backup-export').onclick = () => {
    const local = profile.local;
    downloadBackup({ ...local.read(), exportedAt: new Date().toISOString(),
      previous: local.snapshot('previous'), originalCloud: local.snapshot('originalCloud'),
      beforeMerge: local.snapshot('beforeMerge'), originalLocal: local.snapshot('originalLocal')
    }, 'KR-Learn');
  };
  backupEl('legacy-export').onclick = () => {
    const { legacy, claimed } = showLegacyNotice();
    if (!claimed || claimed === profile.local.owner) {
      downloadBackup({ version: 1, raw: legacy.raw }, 'KR-Learn-legacy');
    }
  };
  backupEl('backup-file').onchange = async e => {
    const current = profile;
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (current !== profile || !dialog.open) return;
      if (data.version === 2 && data.owner === current.local.owner) {
        restore(data.doc, '备份文件');
      } else if (data.version === 1 && data.raw) {
        const keys = Object.keys(data.raw);
        const legacy = Progress.readLegacy({ length: keys.length, key: i => keys[i], getItem: k => data.raw[k] });
        restore(legacy.doc, '旧版文件');
      } else {
        message.textContent = '备份版本或账号不匹配，未导入。';
      }
    } catch {
      if (current === profile) message.textContent = '无法读取备份，请检查文件格式和本机剩余空间。';
    }
  };
  backupEl('legacy-import').onclick = () => {
    try {
      const { legacy, claimed } = showLegacyNotice();
      if (claimed) return;
      restore(legacy.doc, '未分账号的旧版记录', true);
    } catch (err) { storageError(err); }
  };
  backupEl('backup-guest').onclick = () => {
    try { restore(guest.read().doc, '本机游客进度'); } catch (err) { storageError(err); }
  };
  backupEl('backup-previous').onclick = () => {
    try { restore(profile.local.snapshot('previous').doc, '上次操作前的记录'); } catch (err) { storageError(err); }
  };
}
