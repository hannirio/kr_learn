"""Isolated UI checks. No real Supabase sessions or remote writes."""
import json
import tempfile
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1] / 'www'
ONE = 'data/book1/lesson1.json'
TWO = 'data/book1/lesson2.json'
THREE = 'data/book1/lesson3.json'
NEXT_BOOK = 'data/book2/lesson1.json'


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == '/' + TWO:
            time.sleep(.6)
        try:
            super().do_GET()
        except (BrokenPipeError, ConnectionResetError):
            pass


# Use the repository's real PostgREST client. Stub only the identity provider and HTTP replies.
FAKE_AUTH = """
;(() => {
 const sdk = window.supabase;
 window.supabase = { createClient() {
   const client = sdk.createClient('https://local.test', 'browser-test', {auth:{persistSession:false}});
   const auth = {
     onAuthStateChange(cb) { window.testSession = id => cb(id?'SIGNED_IN':'SIGNED_OUT',
       id ? { user: { id, email:id+'@example.test' } } : null); },
     async signOut(){ window.testSession(null);return {}; },
     async signInWithPassword(){return {error: {message:'模拟密码错误'}};}
   };
   return {auth,from: client.from.bind(client)};
 }};
})();
"""


def test_app(browser, base, scratch):
    rows, errors, calls = {}, [], []
    ctx = browser.new_context(service_workers='block', viewport={'width': 1440, 'height': 960})

    def route(r):
        req = r.request
        url = urlsplit(req.url)
        if req.url == base + 'vendor/supabase.js':
            code = (ROOT / 'vendor/supabase.js').read_text() + '\n' + FAKE_AUTH
            return r.fulfill(content_type='application/javascript', body=code)
        if req.url.startswith(base):
            return r.continue_()
        if url.hostname != 'local.test' or url.path != '/rest/v1/user_progress':
            return r.abort()
        params = parse_qs(url.query)
        headers = {'Access-Control-Allow-Origin': '*'}
        payload = req.post_data_json or {}
        owner = params.get('user_id', ['eq.' + payload.get('user_id', '')])[0][3:]
        assert owner in ('a', 'b')
        calls.append((owner, req.method))
        if req.method == 'GET':
            return r.fulfill(json=[rows[owner]] if owner in rows else [], headers=headers)
        if req.method == 'PATCH':
            current = rows[owner]['quiz_scores'].get('__kr_v2', {}).get('rev')
            assert params['quiz_scores->__kr_v2->>rev'] == ['eq.' + current if current else 'is.null']
        else:
            assert req.method == 'POST' and owner not in rows
        rows[owner] = dict(payload, user_id=owner)
        return r.fulfill(json=[{'user_id': owner}], headers=headers)

    ctx.route('**/*', route)
    page = ctx.new_page()
    page.set_default_timeout(6000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.goto(base)
    wait = page.wait_for_function
    wait("!!state.lessonData")
    assert not errors, errors

    def select(path):
        page.select_option('#lesson-select', path)
        wait('p=>!!state.lessonData && state.currentLessonPath===p', arg=path)

    def records():
        return page.evaluate('() => ({words:[...state.masteredIds],answers:state.quizAnswers})')

    def click(selector):
        page.locator(selector).first.click()

    def synced():
        wait("document.querySelector('#sync-status').textContent==='已同步' && !profile.local.read().pending")

    def login(user):
        page.evaluate('(id)=>window.testSession(id)', user)
        wait('!!state.lessonData')
        synced()

    raw = {'kr_learn_mastery_lesson_1': '["v1_1","b2_v1_1"]',
           'kr_learn_quiz_scores': json.dumps({ONE: {'answers': {'e1_1': 0}}}),
           'kr_learn_current_lesson': ONE, 'kr_learn_pending_sync': '1'}
    page.evaluate('data=>Object.entries(data).forEach(([k,v])=>localStorage.setItem(k,v))', raw)
    page.reload()
    wait("!!state.lessonData")
    assert records()['words'] == [] and not calls
    click('#legacy-review')
    click('#legacy-import')
    assert records() == {'words': ['v1_1'], 'answers': {'e1_1': 0}}
    assert page.evaluate("()=>Progress.readLegacy(localStorage).raw") == raw
    with page.expect_download() as event:
        click('#backup-export')
    file = Path(scratch) / 'export.json'
    event.value.save_as(file)
    data = json.loads(file.read_text())
    assert data['owner'] == 'guest' and data['originalLocal'] == raw
    assert 'token' not in file.read_text()
    page.keyboard.press('Escape')
    select(NEXT_BOOK)
    assert records()['words'] == ['b2_v1_1']
    click('#reset-vocab-mastery-btn')
    select(ONE)
    assert records()['words'] == ['v1_1']
    select(NEXT_BOOK)
    assert records()['words'] == []
    click('#backup-open')
    page.set_input_files('#backup-file', str(file))
    wait("state.masteredIds.has('b2_v1_1')")
    page.keyboard.press('Escape')
    assert not calls
    print('PASS legacy preservation, identity confirmation, JSON export/restore, cross-book reset', flush=True)

    page.select_option('#lesson-select', TWO)
    select(THREE)
    page.wait_for_timeout(750)
    assert page.input_value('#lesson-select') == THREE
    assert page.evaluate('state.lessonData.lesson_id') == 3
    click('[data-tab=exercises]')
    click('.quiz-option-btn')
    assert records()['answers'] == {'e3_1': 0}
    assert page.inner_text('#quiz-score-number') == '0/1'
    page.reload()
    wait("!!state.lessonData")
    assert page.input_value('#lesson-select') == THREE
    assert records()['answers'] == {'e3_1': 0}
    click('#auth-open-modal-btn')
    page.fill('#auth-email-input', 'tester@example.test')
    page.fill('#auth-password-input', 'example')
    click('#auth-submit-btn')
    assert page.is_visible('#auth-error-box') and '模拟密码错误' in page.inner_text('#auth-error-box')
    click('#auth-close-modal-btn')
    print('PASS delayed selection, quiz resume, login error display',flush=True)

    rows['a'] = {'user_id':'a','mastered_vocab':{'1':['v1_3']},'quiz_scores':{},'last_lesson':ONE}
    login('a')
    assert records() == {'words':['v1_3'],'answers':{}} and calls == [('a','GET')]
    click('#backup-open')
    page.set_input_files('#backup-file', str(file))
    wait("document.getElementById('backup-message').textContent.includes('不匹配')")
    page.keyboard.press('Escape')
    click('[data-tab=exercises]')
    click('.quiz-option-btn')
    click('#auth-sync-btn')
    synced()
    assert rows['a']['quiz_scores'][ONE]['answers'] == {'e1_1':0}
    assert len(rows['a']['quiz_scores']['__kr_v2']['doc']['events']) == 1
    click('#reset-quiz-top-btn')
    synced()
    assert ONE not in rows['a']['quiz_scores']
    click('[data-tab=vocabulary]')
    click('#reset-vocab-mastery-btn')
    synced()
    click('#auth-sync-btn')
    synced()
    assert not records()['words'] and not rows['a']['mastered_vocab']
    click('#toggle-mask-kr-btn')
    assert not page.locator('#vocab-card-v1_1 span[title]').count()
    click('#toggle-mask-kr-btn')
    assert page.locator('#vocab-card-v1_1 span[title]').count()
    print('PASS account read-only login, early quiz sync, reset propagation, concealed hints', flush=True)
    ctx.set_offline(True)
    wait('!navigator.onLine')
    click('.mastery-toggle-btn')
    assert page.evaluate('profile.local.read().pending')
    click('#auth-signout-btn')
    wait("!state.currentUser && !document.getElementById('error-state').classList.contains('hidden')")
    ctx.set_offline(False)
    wait('navigator.onLine && !!state.lessonData')
    login('b')
    assert records() == {'words':[],'answers':{}} and 'b' not in rows
    click('.mastery-toggle-btn')
    synced()
    assert rows['b']['mastered_vocab']['1']==['v1_1']
    login('a')
    assert rows['a']['mastered_vocab']['1']==['v1_1']
    assert page.evaluate("()=>Progress.readLegacy(localStorage).raw") == raw
    assert not errors, errors
    print('PASS disconnected writes, logout, second user and reconnect',flush=True)
    click('#study-open')
    click('#kr-study [data-page=mistakes]')
    assert '1' in page.inner_text('#kr-study')
    wait("!!document.querySelector('#kr-study .ks-question')")
    page.evaluate("window.testSession('b')")
    wait("!!state.lessonData && !document.getElementById('kr-study').open")
    synced()
    assert page.evaluate('Object.keys(KRStudyData.read().events).length') == 0
    assert page.evaluate("KRStudyData.record({at:Date.now(),type:'review',value:2,id:'v1_2',mode:'kr',path:'data/book1/lesson1.json'})")
    synced()
    assert list(rows['b']['quiz_scores']['__kr_v2']['doc']['events'].values())[0]['type']=='review'
    assert list(rows['a']['quiz_scores']['__kr_v2']['doc']['events'].values())[0]['type']=='answer'
    assert not errors, errors
    print('PASS study history sent only to the active account, quiz reset retains mistakes',flush=True)
    # Exercise stages 1, 3, 4 and 5 through the same mocked PostgREST row.
    page.evaluate("KRKnowledge.open({path:'data/book1/lesson1.json',id:'v1_1'})")
    click('[data-kb=favorite]')
    click('.kb-notes summary')
    page.fill('#kb-note','本机测试笔记')
    click('[data-kb=save]')
    click('[data-kb=close]')
    ctx.set_offline(True)
    wait('!navigator.onLine')
    page.evaluate("KRListening.open({mode:'dictation'})")
    page.fill('#kl-answer','안녕하심니까')
    click('#kr-listening [data-do=check]')
    assert page.evaluate('profile.local.read().pending')
    ctx.set_offline(False)
    synced()
    doc = rows['b']['quiz_scores']['__kr_v2']['doc']
    assert sorted(e['type'] for e in doc['events'].values()) == ['listening','review']
    assert '안녕하심니까' not in json.dumps(doc,ensure_ascii=False)
    assert doc['library'][ONE+'#v1_1']['note'][0] == '本机测试笔记'
    login('a')
    assert not page.is_visible('#kr-listening')
    assert page.evaluate('KRStudyData.annotations()') == {}
    assert 'library' not in rows['a']['quiz_scores']['__kr_v2']['doc']
    login('b')
    click('#backup-open')
    with page.expect_download() as export:
        click('#backup-export')
    backup = Path(scratch) / 'extended.json'
    export.value.save_as(backup)
    assert json.loads(backup.read_text())['doc'] == doc
    assert page.evaluate("()=>Progress.readLegacy(localStorage).raw") == raw
    assert not errors, errors
    print('PASS notes, favorites and offline dictation synced to their owner and exported together',flush=True)
    ctx.close()


def test_offline(browser, base):
    ctx = browser.new_context()
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    page = ctx.new_page()
    errors = []
    page.on('pageerror',lambda err: errors.append(str(err)))
    page.set_default_timeout(8000)
    page.goto(base)
    page.wait_for_function('!!navigator.serviceWorker.controller')
    page.reload()
    page.wait_for_function("!!state.lessonData")
    page.wait_for_function("async()=>!!await caches.match('/data/book1/lesson1.json')")
    ctx.set_offline(True)
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("!!state.lessonData")
    assert page.locator('.vocab-card').count()==65
    assert not errors,errors
    for path in page.evaluate('LESSONS'):
        page.select_option('#lesson-select',path)
        page.wait_for_function('p=>state.lessonData && state.currentLessonPath===p',arg=path)
    page.click('#study-open')
    assert page.is_visible('#kr-study')
    assert not errors,errors
    print('PASS offline first visit to every course and study panel',flush=True)
    ctx.close()


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        url = f'http://127.0.0.1:{server.server_port}/'
        with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
            chromium = pw.chromium.launch()
            test_app(chromium,url,tmp)
            test_offline(chromium,url)
            chromium.close()
    finally:
        server.shutdown()
        server.server_close()
