"""Isolated network, real service worker, browser audio decoder and durable test profile."""
import io
import json
import tempfile
import threading
import wave
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / 'www'
ONE = 'data/book1/lesson1.json'
TWO = 'data/book1/lesson2.json'
LESSON = json.loads((ROOT / ONE).read_text())
FIRST = LESSON['dialogues'][0]['lines'][0]['korean']
NUM = sum(len(s['lines']) for s in LESSON['dialogues'])


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass


def verify(pw, base, tmp):
    # A silent PCM fixture lets the real HTMLAudioElement fire onended without
    # recording anyone or sending the course to a speech provider.
    fixture = io.BytesIO()
    with wave.open(fixture, 'wb') as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(16000)
        writer.writeframes(bytes(1600))
    audio = fixture.getvalue()
    calls, errors = [], []
    failures = {FIRST}

    def intercept(route):
        url = route.request.url
        if url.startswith(base):
            route.continue_()
        elif urlparse(url).path == '/api/tts':
            text = parse_qs(urlparse(url).query)['text'][0]
            calls.append(text)
            bad = text in failures
            failures.discard(text)
            route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*'},
                          content_type='audio/wav', body=b'' if bad else audio)
        else:
            route.abort()

    def create(offline=False):
        ctx = pw.chromium.launch_persistent_context(
            tmp, headless=True, viewport={'width': 320, 'height': 568}, offline=offline)
        ctx.route('**/*', intercept)
        page = ctx.pages[0]
        page.set_default_timeout(8000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(base)
        page.wait_for_selector('#vocab-card-v1_1')
        page.wait_for_function('!!navigator.serviceWorker.controller')
        return ctx, page

    ctx, page = create()

    def idle():
        page.wait_for_function('!document.querySelector("#offline-lesson").disabled && !document.querySelector("#offline-refresh").disabled')

    def count(n, total):
        idle()
        assert page.inner_text('#offline-count') == f'已保存 {n} / {total} 条', page.inner_text('#kr-offline')

    page.click('#study-open')
    page.click('#kr-study [data-tool=offline]')
    count(0, NUM)
    page.wait_for_selector('#offline-text:text("11 / 11")')
    assert page.locator('#kr-offline').evaluate('d=>d.scrollWidth<=d.clientWidth+1')
    page.click('#offline-save')
    count(NUM-1, NUM)
    page.click('#offline-save')
    count(NUM, NUM)
    assert len(calls) == NUM + 1
    assert page.is_disabled('#offline-save')
    page.select_option('#offline-group', 'words')
    idle()
    page.click('#offline-save')
    idle()
    count(65,65)
    page.select_option('#offline-lesson', TWO)
    idle()
    page.click('#offline-save')
    idle()
    page.select_option('#offline-lesson', ONE)
    idle()
    page.on('dialog', lambda prompt: prompt.accept())
    page.click('#offline-remove')
    count(1,65)
    assert '共用' in page.inner_text('#offline-status')
    page.select_option('#offline-group', 'all')
    idle()
    page.click('#offline-save')
    page.click('#offline-stop')
    idle()
    assert page.is_enabled('#offline-save')
    page.click('#offline-save')
    count(155,155)
    page.click('#offline-close')
    page.evaluate("KRStudyData.annotate('data/book1/lesson1.json#v1_1',{note:'仅本机测试',favorite:true})")
    page.evaluate("KRListening.open({mode:'dictation'})")
    page.fill('#kl-answer','错误答案')
    page.click('#kr-listening [data-do=check]')
    page.click('#kr-listening [data-do=close]')
    page.click('#study-open')
    page.click('#kr-study [data-page=stats]')
    page.click('#kr-study summary:text("听写待订正")')
    page.click('#kr-study [data-do=dictation]')
    page.fill('#kl-answer',FIRST)
    page.click('#kr-listening [data-do=check]')
    page.click('#kr-listening [data-do=close]')
    page.click('#study-open')
    page.click('#kr-study [data-page=stats]')
    report = page.inner_text('#kr-study')
    assert '听写待订正' not in report and '正确率 50%' in report, report
    ctx.close()
    print('PASS empty audio rejection, retry, cancel, resume, shared deletion and dictation retry from statistics')
    before = len(calls)
    ctx, page = create(True)
    assert not page.evaluate('navigator.onLine')
    page.click('#settings-open')
    page.click('#offline-open')
    count(NUM, NUM)
    page.click('#offline-close')
    page.evaluate("KRListening.open({mode:'blind'})")
    page.click('#kr-listening [data-do=play]')
    page.wait_for_function('Object.keys(KRStudyData.read().events).length === 3')
    page.click('#kr-listening [data-do=close]')
    page.evaluate('KRKnowledge.open()')
    page.wait_for_selector('#kb-query')
    assert '3282' in page.inner_text('#kr-knowledge').replace(',','')
    assert page.evaluate('Object.values(KRStudyData.annotations())[0].note') == '仅本机测试'
    assert len(calls) == before and not errors, (len(calls), before, errors)
    ctx.close()
    print('PASS offline cold restart with actual cached audio, notes, activity history and all 3282 knowledge items')

    browser = pw.chromium.launch()
    ctx = browser.new_context(service_workers='block')
    ctx.route('**/*', intercept)
    ctx.add_init_script('Object.defineProperty(window,"caches",{value:undefined,configurable:true})')
    page = ctx.new_page()
    page.goto(base)
    page.wait_for_selector('#vocab-card-v1_1')
    assert page.evaluate('async t=>(await KRAudio.get(t,{persist:true})).size',FIRST) == len(audio)
    page.reload()
    assert page.evaluate('async t=>(await KRAudio.read(t)).size',FIRST) == len(audio)
    page.evaluate('t=>KRAudio.remove(t)',FIRST)
    assert page.evaluate('t=>KRAudio.read(t)',FIRST) is None
    browser.close()
    print('PASS WebView-compatible IndexedDB audio storage without Cache Storage')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server, tempfile.TemporaryDirectory() as tmp:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with sync_playwright() as pw:
                verify(pw, 'http://127.0.0.1:%d/' % server.server_port, tmp)
        finally:
            server.shutdown()
