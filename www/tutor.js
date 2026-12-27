// Never attach a login token, learning data or a note. Only the explicit question
// and the selected public course material are sent to the teaching endpoint.
window.KRTutor = {
  async ask({ context, question }) {
    if (!navigator.onLine) throw Error('当前离线');
    if (typeof context !== 'string' || !context.trim() || context.length > 3000 ||
        typeof question !== 'string' || !question.trim() || question.length > 500) {
      throw Error('教材或问题长度超出范围');
    }
    const native = window.Capacitor?.isNativePlatform?.();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch((native ? CLOUD_TTS_ORIGIN : '') + '/api/tutor', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context, question }), signal: controller.signal,
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer'
      });
      if (!res.ok) throw Error(res.status === 429 ? '请求较多，请稍后再试' : '在线助教暂不可用');
      const data = await res.json();
      if (typeof data.answer !== 'string' || !data.answer.trim()) throw Error('没有收到解答');
      return data.answer.trim();
    } finally {
      clearTimeout(timeout);
    }
  }
};
