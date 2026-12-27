// Playback and course downloads share the original URL keys and cached MP3s.
// WebViews without Cache Storage can persist the same blobs in IndexedDB.
(() => {
  'use strict';
  function groups(file) {
    const parts = {
      dialogues: file.dialogues.flatMap(s => s.lines.map(l => l.korean)),
      words: file.vocabulary.map(w => w.korean),
      examples: file.vocabulary.map(w => w.example_kr),
      grammar: file.grammar.flatMap(g => g.examples.map(e => e.kr))
    };
    parts.all = Object.values(parts).flat();
    return Object.fromEntries(Object.entries(parts).map(([name, items]) =>
      [name, [...new Set(items.filter(Boolean))]]));
  }
  function indexedDBStore() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(TTS_CACHE_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('audio');
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error('无法打开本机音频库'));
      request.onsuccess = () => {
        const db = request.result;
        const run = (method, ...args) => new Promise((done, fail) => {
          const tx = db.transaction('audio', method === 'get' ? 'readonly' : 'readwrite');
          const req = tx.objectStore('audio')[method](...args);
          tx.oncomplete = () => done(req.result);
          tx.onabort = () => fail(tx.error);
        });
        resolve({
          read: url => run('get', url),
          write: (url, blob) => run('put', blob, url),
          remove: url => run('delete', url)
        });
      };
    });
  }
  let storage;
  async function openStore() {
    try {
      const cache = await caches.open(TTS_CACHE_NAME);
      return {
        read: async url => (await cache.match(url))?.blob(),
        write: (url, blob) => cache.put(url, new Response(blob)),
        remove: url => cache.delete(url)
      };
    } catch {
      return indexedDBStore();
    }
  }
  const store = () => storage ||= openStore().catch(error => { storage = null; throw error; });
  const usable = blob => blob?.size > 0 && /^audio\//i.test(blob.type);
  async function read(text) {
    const blob = await (await store()).read(getTTSEndpointUrl(text));
    return usable(blob) ? blob : null;
  }
  async function remove(text) {
    await (await store()).remove(getTTSEndpointUrl(text));
  }
  async function get(text, { persist = false, signal } = {}) {
    let cached;
    try { cached = await read(text); }
    catch (err) { if (persist) throw err; }
    if (cached) return cached;
    const url = getTTSEndpointUrl(text);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(cancel, persist ? 15000 : 7000);
    try {
      const res = await fetch(url, { signal: controller.signal, credentials: 'omit' });
      if (!res.ok) throw Error('语音请求失败 (' + res.status + ')');
      const blob = await res.blob();
      if (!usable(blob)) throw Error('语音文件无效');
      try { await (await store()).write(url, blob); }
      catch (err) { if (persist) throw err; }
      return blob;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', cancel);
    }
  }
  if (typeof module !== 'undefined') module.exports = { groups };
  else window.KRAudio = { get, groups, read, remove };
})();
