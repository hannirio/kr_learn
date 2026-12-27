"""Study dialog and lesson handoff using a local-only, disposable Chromium context."""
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


def test_study(browser, base):
    ctx = browser.new_context(viewport={'width': 390, 'height': 844},
                              is_mobile=True, has_touch=True, service_workers='block')
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    page = ctx.new_page()
    page.set_default_timeout(4500)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base)
    page.wait_for_selector('#vocab-card-v1_1')
    panel = page.locator('#kr-study')
    def button(action):
        return panel.locator('[data-do="' + action + '"]')

    def tab(name):
        panel.locator('[data-page="' + name + '"]').click()

    def check_width():
        assert panel.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

    page.click('#study-open')
    check_width()
    panel.locator('[data-field=size][data-value="5"]').click()
    panel.locator('[data-field=mode][data-value=cn]').click()
    button('start-words').click()
    page.wait_for_selector('#ks-answer')
    assert not panel.locator('.ks-nav').is_visible()
    assert '안녕하십니까' not in panel.inner_text()
    page.fill('#ks-answer','안녕하십니까')
    page.press('#ks-answer','Enter')
    assert '拼写一致' in panel.inner_text()
    check_width()
    for grade in [0,1,2,3,2,2]:
        if grade or not panel.locator('.ks-grades').count():
            button('reveal').click()
        panel.locator(f'[data-do=grade][data-value="{grade}"]').click()
    assert '本组完成' in panel.inner_text()
    button('back').click()
    assert '今天已练 5 个词' in panel.inner_text()
    button('close').click()
    page.locator('[data-tab=exercises]').first.click()
    page.locator('.quiz-option-btn[data-exercise-id=e1_1][data-option-index="0"]').click()
    page.click('#study-open')
    tab('mistakes')
    panel.locator('[data-field=topic][data-value=other]').click()
    assert '待订正 · 0 题' in panel.inner_text()
    panel.locator('[data-field=topic][data-value=grammar]').click()
    button('one-retry').first.click()
    button('pick').first.wait_for()
    order = button('pick').evaluate_all('buttons=>buttons.map(b=>Number(b.dataset.value))')
    assert sorted(order)==[0,1,2,3] and order != [0,1,2,3]
    panel.locator('[data-do=pick][data-value="1"]').click()
    assert '回答正确' in panel.inner_text()
    assert page.evaluate("state.quizAnswers.e1_1") == 0
    button('next').click()
    button('back').click()
    assert '待订正 · 0 题' in panel.inner_text()
    panel.locator('[data-field=status][data-value=done]').click()
    panel.locator('[data-details] summary').first.click()
    page.evaluate("window.dispatchEvent(new Event('kr:progress'))")
    assert panel.locator('[data-details] details').first.evaluate('e=>e.open')
    assert '答题历史 · 2 次' in panel.inner_text()
    tab('stats')
    assert '随堂答题' in panel.inner_text() and '独立练习' in panel.inner_text()
    check_width()
    page.evaluate("document.documentElement.dataset.theme='dark';document.documentElement.dataset.fontSize='larger'")
    page.set_viewport_size({'width':320,'height':568})
    check_width()
    tab('today')
    check_width()
    tab('mistakes')
    check_width()
    button('one-retry').first.click()
    panel.locator('[data-do=pick][data-value="0"]').click()
    check_width()
    panel.locator('.ks-example summary').click()
    button('grammar').click()
    page.wait_for_selector('#grammar-card-g1_2')
    assert not panel.is_visible()
    page.reload()
    page.wait_for_function('!!state.lessonData')
    page.click('#study-open')
    assert '今天已练 5 个词' in panel.inner_text()
    tab('mistakes')
    assert '待订正 · 1 题' in panel.inner_text()
    button('mix').click()
    button('pick').first.wait_for()
    page.evaluate("window.dispatchEvent(new Event('kr:profile'))")
    assert not panel.is_visible()
    assert not errors, errors
    print('Study UI: active recall, retry queue, scoring, history, statistics, grammar links, reload and profile close OK')
    ctx.close()


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        with sync_playwright() as runtime:
            chromium=runtime.chromium.launch()
            test_study(chromium,'http://127.0.0.1:%d/' % server.server_port)
            chromium.close()
        server.shutdown()
