"""Exercise the responsive reader using a temporary Chromium profile and only local content."""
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


def test_reader(browser, base):
    context = browser.new_context(viewport={'width': 390, 'height': 844},
                                  is_mobile=True, has_touch=True, service_workers='block')
    context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    page.goto(base)
    wait = page.wait_for_function
    click = page.click
    wait('!!state.lessonData')

    def tab(name):
        click('[data-tab=' + name + ']')
        wait('t=>state.activeTab===t', arg=name)

    def select(path):
        page.select_option('#lesson-select', path)
        wait('p=>!!state.lessonData && state.currentLessonPath===p', arg=path)

    def jump(name, record):
        assert page.evaluate('([tab,id])=>window.KRMobile.jump(tab,id)', [name, record])

    def resumed(selector):
        wait("""s => {
            const element = document.querySelector(s);
            const bottom = document.getElementById('lesson-header').getBoundingClientRect().bottom;
            const y = element?.getBoundingClientRect().top;
            return y >= bottom && y < bottom+35;
        }""", arg=selector)

    for width, height, minimum in [(320, 568, 1), (375, 667, 2), (390, 844, 3)]:
        page.set_viewport_size({'width': width, 'height': height})
        measurements = page.evaluate("""() => {
            const visible = el => el.getBoundingClientRect().bottom <= innerHeight;
            return {
              header:document.getElementById('lesson-header').offsetHeight,
              tabs:[...document.querySelectorAll('.tab-nav-btn')].filter(e=>
                e.offsetWidth && e.getBoundingClientRect().right <= innerWidth).length,
              cards:[...document.querySelectorAll('.vocab-card')].filter(visible).length
            }
        }""")
        assert measurements['header'] <= 110 and measurements['tabs'] == 4, measurements
        assert measurements['cards'] >= minimum, measurements
        print('PASS compact', width, height, measurements)

    click('#settings-open')
    click('#backup-open')
    assert page.is_visible('#backup-dialog') and not page.is_visible('#reader-settings')
    with page.expect_file_chooser():
        click('#backup-file-label')
    page.keyboard.press('Escape')
    click('#settings-open')
    click('#auth-open-modal-btn')
    assert page.is_visible('#auth-modal') and not page.is_visible('#reader-settings')
    click('#auth-close-modal-btn')
    click('#settings-open')
    click('[data-theme-choice=dark]')
    click('[data-font-choice=larger]')
    click('#rate-slow-btn')
    click('#reader-settings [type=submit]')
    page.reload()
    wait('!!state.lessonData')
    assert page.evaluate("state.speechRate===0.7 && document.documentElement.dataset.theme==='dark'")
    assert page.evaluate("parseFloat(getComputedStyle(document.querySelector('#vocab-grid h4')).fontSize)>26")
    click('#filters-toggle')
    click('#toggle-mask-kr-btn')
    assert not page.locator('#vocab-card-v1_1 span[title]').count()
    page.fill('#vocab-search-input', '正式问候语')
    assert page.locator('.vocab-card').count() == 1
    click('#filters-clear')
    assert page.locator('.vocab-card').count() == 65
    click('#filters-toggle')
    print('PASS mobile account, backup, display, speech rate, filtering and masking')

    jump('vocabulary', 'v1_19')
    resumed('#vocab-card-v1_19')
    click('#item-next')
    resumed('#vocab-card-v1_20')
    click('#item-prev')
    resumed('#vocab-card-v1_19')
    page.reload()
    wait('!!state.lessonData')
    resumed('#vocab-card-v1_19')
    jump('dialogues', 'dialogue-line-1-1')
    resumed('#dialogue-line-1-1')
    tab('vocabulary')
    resumed('#vocab-card-v1_19')
    tab('dialogues')
    resumed('#dialogue-line-1-1')
    jump('exercises', 'e1_4')
    page.reload()
    wait("!!state.lessonData && state.activeTab==='exercises'")
    resumed('#exercises-list article:nth-child(4)')
    jump('grammar', 'g1_3')
    resumed('#grammar-card-g1_3')
    select('data/book2/lesson1.json')
    jump('vocabulary', 'b2_v1_11')
    select('data/book1/lesson1.json')
    resumed('#grammar-card-g1_3')
    select('data/book2/lesson1.json')
    resumed('#vocab-card-b2_v1_11')
    click('#item-top')
    assert page.evaluate('scrollY===0')
    print('PASS one-handed navigation and restoring all four modules across reloads and books')

    # The only account transitions occur in this isolated, in-memory test browser.
    page.evaluate("""() => {
      Progress.cloud = () => ({read:async()=>null});
      activateProfile({id:'mock-a', email:'long-email-address-for-layout@example.test'});
    }""")
    wait("!!state.lessonData && profile.local.owner==='mock-a'")
    jump('vocabulary', 'v1_12')
    page.evaluate("activateProfile({id:'mock-b',email:'test-b@example.test'})")
    wait("!!state.lessonData && profile.local.owner==='mock-b'")
    assert page.evaluate('scrollY===0')
    jump('vocabulary', 'v1_34')
    page.evaluate("activateProfile({id:'mock-a',email:'long-email-address-for-layout@example.test'})")
    wait("!!state.lessonData && profile.local.owner==='mock-a'")
    resumed('#vocab-card-v1_12')
    click('#settings-open')
    assert page.is_visible('#auth-user-panel')
    assert page.evaluate("document.getElementById('reader-settings').scrollWidth <= document.getElementById('reader-settings').clientWidth")
    click('#resume-enabled')
    click('#reader-settings [type=submit]')
    tab('dialogues')
    tab('vocabulary')
    assert page.evaluate('scrollY===0')
    print('PASS profile-specific resume, opt-out and signed-in settings')

    # Keep the first utterance pending to test controls without contacting any TTS provider.
    page.evaluate('() => { fetchOrGetCachedTTSBlob = () => new Promise(()=>{}); }')
    tab('dialogues')
    click('#play-all-dialogues-btn')
    click('#playback-pause')
    assert page.evaluate('state.isDialoguePaused')
    click('#playback-rate')
    assert page.evaluate('state.speechRate===1')
    click('#playback-pause')
    assert not page.evaluate('state.isDialoguePaused')
    click('#global-stop-tts-btn')
    assert not page.is_visible('#reader-play')
    print('PASS floating playback, pause, resume, speed and stop')

    page.set_viewport_size({'width': 320, 'height': 568})
    for path in page.evaluate('LESSONS'):
        select(path)
        for name in ['vocabulary', 'grammar', 'dialogues', 'exercises']:
            page.evaluate('name => switchTab(name)', name)
            assert page.evaluate('document.documentElement.scrollWidth <= 320'), (path, name)
    page.set_viewport_size({'width': 1280, 'height': 900})
    page.wait_for_selector('#desktop-account #backup-open')
    assert page.is_visible('#rate-controls')
    assert not errors, errors
    print('PASS 11 lessons × 4 modules at 320px with largest content font and return to desktop')
    context.close()


def test_legacy_dialogs(browser, base):
    context = browser.new_context(viewport={'width': 375, 'height': 667}, service_workers='block')
    context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    context.add_init_script('''
        delete HTMLDialogElement.prototype.showModal;
        delete HTMLDialogElement.prototype.close;
        delete HTMLDialogElement.prototype.open;
    ''')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(5000)
    page.goto(base)
    page.wait_for_selector('.vocab-card')
    page.click('#settings-open')
    page.click('#reader-settings [type=submit]')
    assert not page.is_visible('#reader-settings')
    page.click('#settings-open')
    page.click('#backup-open')
    assert page.is_visible('#backup-dialog')
    page.keyboard.press('Escape')
    assert not page.is_visible('#reader-backdrop')
    page.click('#study-open')
    assert page.is_visible('#kr-study')
    page.click('#kr-study [data-do=close]')
    assert not page.is_visible('#kr-study')
    assert not page.is_visible('#reader-backdrop')
    assert not errors, errors
    print('PASS settings, backup and study without native dialog APIs')
    context.close()


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                chromium = pw.chromium.launch()
                test_reader(chromium, f'http://127.0.0.1:{server.server_port}/')
                test_legacy_dialogs(chromium, f'http://127.0.0.1:{server.server_port}/')
                chromium.close()
        finally:
            server.shutdown()
