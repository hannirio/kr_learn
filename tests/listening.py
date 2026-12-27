"""Disposable, local-only Chromium. Use a synthetic tone as microphone input."""
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / 'www'


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass


# No calls to a real media input, text-to-speech provider or account service.
MEDIA = """
window.testMedia = { calls:0, streams:[], played:[], spoken:[], released:[] };
const fake = window.testMedia;
const releaseUrl = URL.revokeObjectURL;
URL.revokeObjectURL = url => { fake.released.push(url); releaseUrl.call(URL, url); };
navigator.mediaDevices.getUserMedia = async opts => {
  if (!opts.audio || opts.video) throw Error('expected audio only');
  fake.calls++;
  if (fake.denied) throw Error('permission denied');
  const ctx = new AudioContext();
  const dest = ctx.createMediaStreamDestination();
  const oscillator = ctx.createOscillator();
  oscillator.connect(dest);
  oscillator.start();
  await ctx.resume();
  fake.streams.push(dest.stream);
  if (fake.delay) await new Promise(resolve => fake.finishPrompt = resolve);
  return dest.stream;
};
window.Audio = class {
  constructor(url) { this.src=url; }
  play() { fake.played.push(this); return Promise.resolve(); }
  pause() { this.paused=true; }
  removeAttribute() { this.src=''; }
};
"""

TTS = """async () => {
const cache = await caches.open(TTS_CACHE_NAME);
for (const text of KRAudio.groups(state.lessonData).dialogues) {
  await cache.put(getTTSEndpointUrl(text), new Response(new Blob(['tts'],{type:'audio/mpeg'})));
}
const readAudio = KRAudio.get;
KRAudio.get = async text => {
  testMedia.spoken.push(text);
  if (testMedia.offline) throw Error('offline');
  return await readAudio(text);
};
Object.defineProperty(window, 'speechSynthesis', {value:{
  getVoices() { return []; }, cancel() {}, speak(utterance) { utterance.onerror(); }
}});
}
"""


def check_listening(browser, base):
    ctx = browser.new_context(service_workers='block', viewport={'width': 1280, 'height': 900})
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    ctx.add_init_script(MEDIA)
    page = ctx.new_page()
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.wait_for_selector('#vocab-card-v1_1')
    page.evaluate(TTS)
    events = lambda: page.evaluate('Object.values(KRStudyData.read().events)')
    panel = page.locator('#kr-listening')
    button = lambda action: panel.locator('[data-do="' + action + '"]')
    mode = lambda name: panel.locator('[data-mode="' + name + '"]').click()
    choose = lambda name, value: panel.locator('[data-field="' + name + '"]').select_option(value)

    def played(n):
        page.wait_for_function('n=>testMedia.played.length===n', arg=n)

    def ended():
        page.evaluate('testMedia.played.at(-1).onended()')

    def layout():
        assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1')

    page.locator('[data-tab=dialogues]').first.click()
    page.click('#listening-open')
    panel.wait_for()
    ctx.set_offline(True)
    layout()
    assert '안녕하십니까?' in panel.inner_text()
    assert page.evaluate('testMedia.calls') == 0
    choose('rate', '0.7')
    choose('repeat', '2')
    button('play').click()
    played(1)
    assert page.evaluate('[state.speechRate, testMedia.played[0].playbackRate]') == [1, 0.7]
    button('play').click()
    assert page.evaluate('testMedia.played[0].paused') and not events()
    button('play').click()
    played(2)
    ended()
    played(3)
    ended()
    assert len(events()) == 1 and events()[0]['mode'] == 'intensive'
    button('next').click()
    assert '第 2 / 4 句' in panel.inner_text()
    button('previous').click()
    mode('blind')
    choose('repeat', '0')
    assert panel.locator('[data-field=auto]').is_disabled()
    choose('repeat', '1')
    assert '안녕하십니까' not in panel.text_content() and '你好。' not in panel.text_content()
    button('reveal').click()
    assert '안녕하십니까?' in panel.inner_text()
    button('reveal').click()
    assert '안녕하십니까' not in panel.text_content()
    page.evaluate('testMedia.offline = true')
    button('play').click()
    page.wait_for_selector('#kl-status:text("暂时无法播放")')
    assert len(events()) == 1
    page.evaluate('testMedia.offline = false')
    panel.locator('[data-field=auto]').check()
    button('play').click()
    played(4)
    ended()
    played(5)
    assert '第 2 / 4 句' in panel.inner_text()
    mode('dictation')
    assert page.evaluate('testMedia.played.at(-1).paused')
    button('previous').click()
    assert '안녕하십니까' not in panel.text_content()
    page.fill('#kl-answer', ' ,。')
    assert button('check').is_disabled()
    page.fill('#kl-answer', '안녕하심니까')
    page.press('#kl-answer', 'Enter')
    assert panel.locator('del').inner_text() == '심'
    assert panel.locator('ins').inner_text() == '십'
    button('retry').click()
    assert not panel.locator('#kl-answer').input_value() and '안녕하십니까' not in panel.text_content()
    page.fill('#kl-answer', ' 안녕 하십니까！')
    button('check').click()
    assert '听写正确' in panel.inner_text()
    assert [e['correct'] for e in events() if e['mode']=='dictation'] == [False, True]
    assert not page.evaluate('JSON.stringify(localStorage).includes("안녕하심니까")')

    page.evaluate("document.documentElement.dataset.theme='dark';document.documentElement.dataset.fontSize='larger'")
    page.set_viewport_size({'width':320, 'height':568})
    layout()
    mode('role')
    layout()
    assert panel.locator('[data-field=role]').input_value() == '웨이'
    button('play').click()
    played(6)
    ended()
    button('turn').wait_for()
    assert '轮到你了' in panel.inner_text() and '第 2 / 4 句' in panel.inner_text()
    assert page.evaluate('testMedia.calls') == 0
    button('turn').click()
    played(7)
    assert events()[-1]['mode'] == 'role'
    choose('section', '3')
    assert panel.locator('[data-field=role] option').count() == 3
    choose('role', '미선')
    mode('shadow')
    choose('gap','3')
    layout()
    button('play').click()
    played(8)
    ended()
    assert '留白 3 秒' in panel.inner_text()
    button('play').click()
    assert '留白已暂停' in panel.inner_text()
    button('play').click()
    played(9)
    assert events()[-1]['mode'] == 'shadow'
    assert page.evaluate('testMedia.calls') == 0

    # A real MediaRecorder, with an isolated Web Audio stream in place of user media.
    button('record').click()
    page.wait_for_selector('#kl-rec-status:text("录音中")')
    page.wait_for_timeout(300)
    button('record').click()
    button('replay').wait_for()
    assert page.evaluate('testMedia.streams.at(-1).getTracks().every(t=>t.readyState==="ended")')
    button('replay').click()
    played(10)
    url = page.evaluate('testMedia.played.at(-1).src')
    assert url.startswith('blob:')
    # Verify the synthetic input also made a decodable recording.
    assert page.evaluate("""url=>new Promise(resolve=>{
        const clip=document.createElement('audio');
        setTimeout(()=>resolve(false), 4000);
        clip.onloadeddata=()=>resolve(true);
        clip.onerror=()=>resolve(false);
        clip.src=url;
    })""", url)
    button('delete').click()
    assert page.evaluate('url=>testMedia.played.at(-1).paused && testMedia.released.includes(url)', url)
    assert button('replay').is_hidden()
    page.evaluate('testMedia.denied=true')
    button('record').click()
    page.wait_for_selector('#kl-rec-status:text("无法录音")')
    assert button('play').is_enabled()
    page.evaluate('testMedia.denied=false;testMedia.delay=true')
    button('record').click()
    page.wait_for_function('!!testMedia.finishPrompt')
    page.evaluate("window.dispatchEvent(new Event('kr:profile')); testMedia.finishPrompt()")
    assert not panel.is_visible()
    page.wait_for_function('testMedia.streams.every(s=>s.getTracks().every(t=>t.readyState==="ended"))')
    assert not page.evaluate('JSON.stringify(localStorage).includes("blob:")')
    ctx.set_offline(False)
    page.evaluate('''() => {
      window.MediaRecorder=undefined;
      return KRListening.open({path:"data/book2/lesson1.json", mode:"shadow", section:3, line:5});
    }''')
    assert '此环境无法录音' in panel.inner_text() and '第 6 / 6 句' in panel.inner_text()
    layout()
    button('source').click()
    page.wait_for_function('state.currentLessonPath==="data/book2/lesson1.json" && state.activeTab==="dialogues"')
    assert not panel.is_visible()
    page.reload()
    page.wait_for_function('!!state.lessonData')
    assert len(events()) == 6
    assert not errors, errors
    ctx.close()
    print('Listening UI OK: transport, five modes, privacy, profile cleanup, source, reload and narrow dark layout')


def check_webview(browser, base):
    ctx = browser.new_context(service_workers='block', is_mobile=True, has_touch=True,
                              viewport={'width': 375, 'height': 667})
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    ctx.add_init_script("""HTMLDialogElement.prototype.showModal = undefined;
        HTMLDialogElement.prototype.close = undefined;
        window.Capacitor = {isNativePlatform:()=>true};""")
    page = ctx.new_page()
    page.set_default_timeout(6000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.wait_for_selector('#vocab-card-v1_1')
    page.evaluate("KRListening.open({mode:'role'})")
    page.wait_for_selector('#kr-listening[data-fallback][open]')
    assert '此环境无法录音' in page.locator('#kr-listening').inner_text()
    page.keyboard.press('Escape')
    assert not page.is_visible('#kr-listening')
    page.evaluate("KRListening.open({path:'no-such-book'})")
    page.locator('#kr-listening [data-do=current]').click()
    assert '안녕하십니까' in page.locator('#kr-listening').inner_text()
    assert not errors, errors
    ctx.close()
    print('Listening WebView fallback OK: touch layout, dialog, native microphone guard and lesson recovery')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as runtime:
            browser = runtime.chromium.launch(args=['--use-fake-device-for-media-stream'])
            check_listening(browser, 'http://127.0.0.1:%d/' % server.server_port)
            check_webview(browser, 'http://127.0.0.1:%d/' % server.server_port)
            browser.close()
        server.shutdown()
