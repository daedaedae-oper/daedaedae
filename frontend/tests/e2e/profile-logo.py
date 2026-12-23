"""SCRUM-421 fixed-response profile-logo layout and fallback regression."""
import importlib.util
import json
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

spec = importlib.util.spec_from_file_location('bottom_nav_fixed', Path(__file__).with_name('bottom-nav-fixed.py'))
assert spec is not None and spec.loader is not None
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:3320/'
SHOTS = Path('.agents/agent-workflow/frontend-polish-261204/step3/pi-shots')
SHOTS.mkdir(parents=True, exist_ok=True)
NAME = '프로필 · 검증 학생'


def run(browser, width, height, state):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=width < 600, is_mobile=width < 600)
    logo = {'logo': BASE.rstrip('/') + '/favicon.svg', 'null': None, '404': BASE.rstrip('/') + '/missing-profile-logo.png'}[state]

    def api(route):
        if urlsplit(route.request.url).path == '/api/v1/users/me':
            route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': {**fixtures.PROFILE, 'profileImageUrl': logo}})
        else:
            fixtures.fixture(route)

    page.route('**/api/v1/**', api)
    page.route('**/missing-profile-logo.png', lambda route: route.fulfill(status=404, body='missing'))
    try:
        page.goto(BASE, wait_until='networkidle')
        trigger = page.locator('summary.game-profile-trigger')
        expect(trigger).to_have_accessible_name(NAME)
        if state == 'logo':
            img = trigger.locator('img')
            expect(img).to_be_visible()
            expect(img).to_have_attribute('src', logo)
            page.wait_for_function('document.querySelector("summary.game-profile-trigger img")?.naturalWidth > 0')
            assert trigger.locator('svg.lucide-user-round').count() == 0
        else:
            expect(trigger.locator('svg.lucide-user-round')).to_be_visible()
            assert trigger.locator('img').count() == 0
        rect = trigger.bounding_box()
        img = trigger.locator('img')
        logo_rect = img.bounding_box() if img.count() else None
        natural = img.evaluate('(e) => e.naturalWidth') if img.count() else None
        if logo_rect:
            assert abs(logo_rect['width'] - logo_rect['height']) <= 1
            assert logo_rect['x'] >= rect['x'] and logo_rect['y'] >= rect['y']
            assert logo_rect['x'] + logo_rect['width'] <= rect['x'] + rect['width'] + 1
            assert logo_rect['y'] + logo_rect['height'] <= rect['y'] + rect['height'] + 1
            assert natural is not None and natural > 0
        result = {'viewport': [width, height], 'state': state, 'trigger': rect, 'logo': logo_rect,
                  'naturalWidth': natural, 'fallbackSvg': trigger.locator('svg.lucide-user-round').count(),
                  'accessibleName': NAME}
        page.screenshot(path=str(SHOTS / f'{width}-{state}.png'))
        if (width, state) == (393, 'logo'):
            trigger.click()
            page.get_by_role('button', name='내 정보', exact=True).click()
            expect(page.get_by_role('heading', name='도서관 보너스')).to_be_visible()
            page.screenshot(path=str(SHOTS / '393-my-info.png'))
        return result
    finally:
        page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    try:
        for width, height in [(1280, 800), (393, 660), (320, 568)]:
            results = [run(browser, width, height, state) for state in ['logo', 'null', '404']]
            for dimension in ('width', 'height'):
                values = [r['trigger'][dimension] for r in results]
                assert max(values) - min(values) <= 1, (width, dimension, values)
            for result in results:
                print(json.dumps(result, ensure_ascii=False), flush=True)
    finally:
        browser.close()
