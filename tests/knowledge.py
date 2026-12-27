"""Exercise the real knowledge library with temporary profiles and a mocked tutor."""
import json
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


def test_knowledge(browser, base):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 870}, service_workers='block')
    requests, errors = [], []

    def intercept(route):
        req = route.request
        if req.url == base + 'api/tutor':
            requests.append(req)
            route.fulfill(status=200, content_type='application/json',
                          body=json.dumps({'answer': '<img src=x onerror=alert(1)> 测试答案'}))
        elif req.url.startswith(base):
            route.continue_()
        else:
            route.abort()

    ctx.route('**/*', intercept)
    page = ctx.new_page()
    page.set_default_timeout(5500)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.wait_for_selector('#vocab-card-v1_1')
    panel = page.locator('#kr-knowledge')
    click = page.click
    wait = page.wait_for_function

    def action(name):
        return panel.locator(f'[data-kb="{name}"]')

    def open_item(path, item):
        page.evaluate('([path,id]) => KRKnowledge.open({path,id})', [path,item])
        panel.locator('h3').wait_for()

    def check_width():
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

    missing = base + 'data/book2/lesson1.json'
    ctx.route(missing, lambda r: r.abort())
    click('#knowledge-open')
    page.wait_for_selector('#kb-query')
    assert '10 课' in page.inner_text('#kb-total')
    ctx.unroute(missing)
    action('retry').click()
    wait("document.getElementById('kb-total')?.textContent.includes('3282')")
    check_width()
    page.fill('#kb-query', '일')
    assert panel.locator('#kb-results b').first.inner_text() == '일'
    action('detail').first.click()
    assert '工作' in panel.inner_text() and '数词' in panel.inner_text() and '日，号，天' in panel.inner_text()
    action('favorite').click()
    click('.kb-notes summary')
    note = '私人学习笔记 <img src=x onerror=alert(2)>'
    page.fill('#kb-note',note)
    action('save').click()
    assert '已保存' in page.inner_text('#kb-save-info')
    action('tutor').click()
    action('compare').click()
    assert panel.locator('#kb-pair .kb-excerpt').count() == 2
    page.fill('#kb-find','日，号，天')
    action('pair').first.click()
    assert '日，号，天' in page.inner_text('#kb-pair')
    check_width()
    click('#kb-ai > summary')
    page.select_option('#kb-task','compare')
    page.fill('#kb-prompt','两种用法怎么区分？')
    assert not requests
    action('ask').click()
    wait("document.getElementById('kb-answer').textContent.includes('测试答案')")
    assert not panel.locator('img').count()
    assert len(requests) == 1 and requests[0].method == 'POST'
    payload = requests[0].post_data_json
    assert set(payload) == {'question','context'} and payload['question'] == '两种用法怎么区分？'
    assert '工作' in payload['context'] and '日，号，天' in payload['context']
    assert '私人' not in payload['context'] and 'guest' not in payload['context']
    assert not {'authorization','cookie','referer'}.intersection(requests[0].all_headers())
    print('PASS partial-course retry, desktop search, comparisons, explicit isolated tutor request and text-only answer')

    page.set_viewport_size({'width':320,'height':568})
    page.evaluate("document.documentElement.dataset.theme='dark';document.documentElement.dataset.fontSize='larger'")
    check_width()
    ctx.set_offline(True)
    action('ask').click()
    assert '本地教材' in page.inner_text('#kb-answer')
    action('practice').click()
    action('pick').first.click()
    assert '教材答案' in page.inner_text('#kb-feedback') and len(requests) == 1
    check_width()
    action('back').click()
    page.select_option('#kb-filter','note')
    assert action('detail').count() == 1
    page.select_option('#kb-filter','favorite')
    assert action('detail').count() == 1
    check_width()
    action('close').click()
    page.evaluate("KRKnowledge.open({query:'때문에',kind:'grammar'})")
    action('detail').first.click()
    assert '때문에' in panel.locator('h3').inner_text()
    action('compare').click()
    page.fill('#kb-find','지만')
    action('pair').first.click()
    check_width()
    assert page.evaluate("JSON.stringify(KRStudyData.read().events)==='{}'")
    ctx.set_offline(False)
    print('PASS offline search, comparison, practice without progress mutation, dark theme and 320px large type')

    page.reload()
    page.wait_for_selector('#vocab-card-v1_1')
    open_item('data/book1/lesson3.json','v3_7')
    assert page.input_value('#kb-note') == note and not panel.locator('img').count()
    assert '已收藏' in action('favorite').inner_text()
    page.fill('#kb-note',note + '未保存')
    page.once('dialog',lambda d: d.dismiss())
    action('back').click()
    assert page.input_value('#kb-note') == note + '未保存'
    page.fill('#kb-note',note)
    action('source').click()
    page.wait_for_selector('#vocab-card-v3_7')
    assert page.evaluate("state.currentLessonPath==='data/book1/lesson3.json' && state.activeTab==='vocabulary'")
    open_item('data/book1/lesson1.json','e1_1')
    action('local').click()
    assert 'N은/는' in page.inner_text('#kb-local')
    action('source').click()
    page.wait_for_selector('[data-exercise-id=e1_1]')
    assert page.evaluate("state.activeTab==='exercises'")
    open_item('data/book1/lesson1.json','grammar-ex-g1_2-4')
    action('source').click()
    page.wait_for_selector('#grammar-ex-g1_2-4-row')
    assert page.locator('#grammar-ex-g1_2-4-row').evaluate('e=>e.getBoundingClientRect().bottom<innerHeight')
    open_item('data/book2/lesson1.json','dialogue-line-1-3')
    sentence = panel.locator('h3').inner_text()
    action('listen').click()
    page.wait_for_selector('#kr-listening .kl-ko')
    assert page.inner_text('#kr-listening .kl-ko') == sentence
    click('#kr-listening [data-do=knowledge]')
    panel.locator('h3').wait_for()
    assert panel.locator('h3').inner_text() == sentence
    action('source').click()
    page.wait_for_selector('#dialogue-line-1-3')
    assert page.evaluate("state.currentLessonPath==='data/book2/lesson1.json' && state.activeTab==='dialogues'")
    print('PASS annotations after reload, exact cross-lesson locations, and a round trip to listening')

    click('#study-open')
    click('#kr-study [data-do=favorites]')
    page.wait_for_selector('#kr-study .ks-word')
    assert page.inner_text('#kr-study .ks-word') == '일'
    click('#kr-study [data-do=reveal]')
    click('#kr-study [data-do=grade][data-value="2"]')
    click('#kr-study [data-do=back]')
    assert not page.locator('#kr-study [data-do=favorites]').count()
    click('#kr-study [data-do=close]')
    print('PASS favorite word from another lesson enters the shared review schedule')

    open_item('data/book1/lesson3.json','v3_7')
    other = ctx.new_page()
    other.goto(base)
    other.wait_for_function('!!state.lessonData')
    other.evaluate("KRKnowledge.open({path:'data/book1/lesson3.json',id:'v3_7'})")
    other.wait_for_selector('#kb-note')
    page.fill('#kb-note','新笔记')
    action('save').click()
    other.wait_for_function("document.getElementById('kb-note').value==='新笔记'")
    other.click('[data-kb=save]')
    assert page.evaluate("KRStudyData.annotations()['data/book1/lesson3.json#v3_7'].note") == '新笔记'
    other.fill('#kb-note','另一页的草稿')
    page.fill('#kb-note','再次更新')
    action('save').click()
    other.wait_for_selector('#kb-conflict')
    assert other.inner_text('#kb-latest') == '再次更新'
    other.once('dialog', lambda d: d.dismiss())
    other.click('[data-kb=save]')
    assert other.input_value('#kb-note') == '另一页的草稿'
    assert page.evaluate("KRStudyData.annotations()['data/book1/lesson3.json#v3_7'].note") == '再次更新'
    other.once('dialog', lambda d: d.accept())
    other.click('[data-kb=latest]')
    assert other.input_value('#kb-note') == '再次更新'
    assert not other.is_visible('#kb-conflict')
    other.close()
    print('PASS two-tab updates, unsaved draft conflict and explicit resolution')
    click('#kb-ai > summary')
    page.evaluate('''() => {
      KRTutor.ask = () => new Promise(resolve=>{window.oldAnswer=resolve});
      Progress.cloud = () => ({read:async()=>null});
    }''')
    action('ask').click()
    page.evaluate("activateProfile({id:'mock-knowledge',email:'private@example.test'})")
    wait("!!state.lessonData && profile.local.owner==='mock-knowledge'")
    assert not panel.is_visible()
    open_item('data/book1/lesson3.json','v3_7')
    page.evaluate("oldAnswer('旧账号回答')")
    assert page.input_value('#kb-note') == '' and '已收藏' not in action('favorite').inner_text()
    assert '旧账号回答' not in panel.text_content() and '私人学习笔记' not in panel.text_content()
    page.keyboard.press('Escape')
    assert not panel.is_visible()
    assert not errors, errors
    print('PASS account-specific notes, profile change while waiting for tutor, and close')
    ctx.add_init_script('''
        delete HTMLDialogElement.prototype.showModal;
        delete HTMLDialogElement.prototype.close;
        delete HTMLDialogElement.prototype.open;
    ''')
    page.reload()
    wait("!!state.lessonData")
    page.evaluate("switchTab('vocabulary')")
    click('#knowledge-open')
    page.wait_for_selector('#kb-query')
    assert panel.get_attribute('data-fallback') == 'true'
    page.keyboard.press('Escape')
    assert not panel.is_visible() and not page.is_visible('#reader-backdrop')
    assert not errors, errors
    print('PASS older WebView dialog fallback')
    ctx.close()


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as runtime:
            chromium = runtime.chromium.launch()
            test_knowledge(chromium, 'http://127.0.0.1:%d/' % server.server_port)
            chromium.close()
        server.shutdown()
