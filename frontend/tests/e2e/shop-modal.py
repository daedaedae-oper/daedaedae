"""API shop modal and nested confirmation, using fixed responses and keyboard navigation."""
import argparse
import importlib.util
import json
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location('nav', ROOT / 'frontend/tests/e2e/bottom-nav-fixed.py')
assert spec is not None and spec.loader is not None
nav = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nav)


def tab_to(page, locator):
    for _ in range(150):
        if locator.evaluate('(e) => e === document.activeElement'):
            return
        page.keyboard.press('Tab')
    raise AssertionError('Cannot reach target by Tab: ' + str(locator))


def visit(page, desktop):
    if desktop:
        panel = page.get_by_role('complementary', name='전국 경쟁 패널')
        panel.get_by_role('tab', name='순위', exact=True).click()
        button = panel.get_by_role('button', name='테스트대학교1 학교 메뉴').first
        button.click()
        page.get_by_role('region', name='테스트대학교1 학교 메뉴').get_by_role('button', name='캠퍼스 방문').click()
        expect(page.get_by_test_id('visit-tag')).to_be_visible()
    else:
        nav.open_route(page, '방문')


def run(browser, url, width, visiting, out):
    desktop = width >= 1024
    height = 900 if width == 1440 else 720 if desktop else 844 if width == 390 else 740
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=not desktop, reduced_motion='reduce')
    def fixture(route):
        if '/items/me/history' in route.request.url:
            data = {'items': [], 'page': 0, 'size': 20, 'totalCount': 0, 'hasNext': False}
            route.fulfill(status=200, json={'code': 'SUCCESS', 'message': '', 'data': data})
        elif '/map/universities' in route.request.url:
            data = [{'rank': 1, 'universityId': 5, 'name': '서울대학교', 'logoUrl': None,
                     'totalScore': 1000, 'latitude': None, 'longitude': None}]
            route.fulfill(status=200, json={'code': 'SUCCESS', 'message': '', 'data': data})
        else:
            nav.fixture(route)

    try:
        page.route('**/api/v1/**', fixture)
        page.goto(url, wait_until='networkidle')
        if visiting:
            visit(page, desktop)
        if desktop and not visiting:
            panel = page.get_by_role('complementary', name='전국 경쟁 패널')
            panel.get_by_role('textbox', name='학교 검색').fill('서울대학교')
            panel.get_by_role('region', name='학교 목록').get_by_text('서울대학교', exact=True).click()
        underlying = page.locator('[data-game-layout="visit"]' if visiting else '[data-game-layout="my-campus"]')
        expect(underlying).to_be_visible()
        menu = page.get_by_role('navigation', name='캠퍼스 메뉴' if desktop else '주요 메뉴')
        opener = menu.get_by_role('button', name='상점', exact=True)
        tab_to(page, opener)
        page.keyboard.press('Enter')
        shop = page.get_by_role('dialog', name='캠퍼스 잡화점')
        expect(shop).to_be_visible()
        assert underlying.count() == 1
        assert shop.locator('nav[aria-label="주요 메뉴"]').count() == 0
        rect = shop.bounding_box()
        assert rect is not None
        if desktop:
            assert abs(rect['x'] + rect['width']/2 - width/2) <= 1, rect
            assert abs(rect['y'] + rect['height']/2 - height/2) <= 1, rect
            assert abs(rect['width'] - 576) <= 1, rect
        else:
            assert abs(rect['y'] + rect['height'] - (height - 8)) <= 1, rect
            assert opener.evaluate('''e => {
              const r=e.getBoundingClientRect(), top=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
              return !e.contains(top);
            }''')
        page.screenshot(path=str(out / f'pi-{width}-shop{"-visit" if visiting else ""}.png'))
        card = shop.get_by_role('button', name='검증 음료 1 구매 선택')
        tab_to(page, card)
        page.keyboard.press('Enter')
        confirm = page.get_by_role('dialog', name='구매 확인 · 검증 음료 1')
        expect(confirm).to_be_visible()
        reason = page.get_by_text('아이템 구매 확인을 닫은 뒤 방문할 수 있습니다.', exact=True)
        menu_button = page.locator('button[aria-label="선택한 학교 서울대학교 메뉴"]')
        if desktop and not visiting:
            expect(reason).to_have_count(1)
            assert menu_button.get_attribute('aria-describedby')
            expect(menu_button).to_be_enabled()
        page.screenshot(path=str(out / f'pi-{width}-confirm{"-visit" if visiting else ""}.png'))
        page.keyboard.press('Escape')
        expect(confirm).to_be_hidden()
        if desktop and not visiting:
            expect(reason).to_have_count(0)
            assert menu_button.get_attribute('aria-describedby') is None
            expect(menu_button).to_be_enabled()
        expect(shop).to_be_visible()
        page.keyboard.press('Escape')
        expect(shop).to_be_hidden()
        expect(opener).to_be_focused()
        expect(underlying).to_be_visible()
        if visiting:
            expect(page.get_by_test_id('visit-tag')).to_be_visible()
        # Test inner dialog backdrop pointer events cannot close the outer shop.
        opener.press('Enter')
        card.click()
        expect(confirm).to_be_visible()
        page.mouse.click(1, 1)
        expect(confirm).to_be_visible()
        expect(shop).to_be_visible()
        page.keyboard.press('Escape')
        if not desktop:
            last = shop.get_by_role('button', name='검증 음료 20 구매 선택')
            last.scroll_into_view_if_needed()
            expect(last).to_be_visible()
            assert last.evaluate('''e => { const r=e.getBoundingClientRect(), p=e.closest('dialog').getBoundingClientRect();
                return r.bottom <= p.bottom + 1 && r.top >= p.top - 1; }''')
        page.keyboard.press('Escape')
        expect(shop).to_be_hidden()
        tab_to(page, opener)
        page.keyboard.press('Enter')
        expect(shop).to_be_visible()
        history_button = shop.get_by_role('button', name='구매 내역', exact=True)
        button_rect = history_button.bounding_box()
        assert button_rect is not None and button_rect['width'] >= 44 and button_rect['height'] >= 44, button_rect
        heading_rect = shop.get_by_role('heading', name='캠퍼스 잡화점').bounding_box()
        assert heading_rect is not None
        balance = shop.get_by_text('보유 기여도 1,000점', exact=True)
        balance_rect = balance.bounding_box()
        balance_row = balance.locator('..')
        action_row = history_button.locator('..')
        right_group = balance_row.locator('..')
        balance_row_rect = balance_row.bounding_box()
        action_row_rect = action_row.bounding_box()
        group_rect = right_group.bounding_box()
        assert balance_rect is not None and balance_row_rect is not None and action_row_rect is not None and group_rect is not None
        assert action_row_rect['y'] >= balance_row_rect['y'] + balance_row_rect['height'], (balance_row_rect, action_row_rect)
        if width == 320:
            assert group_rect['y'] >= heading_rect['y'] + heading_rect['height'], (group_rect, heading_rect)
        if width == 1440:
            assert heading_rect['x'] + heading_rect['width'] <= group_rect['x'], (heading_rect, group_rect)
        if not visiting:
            shop.locator('header').screenshot(path=str(out / f'pi-4b-{width}-shop-header.png'))
        tab_to(page, history_button)
        page.keyboard.press('Enter')
        expect(shop).to_be_hidden()
        expect(page.get_by_role('heading', name='아이템 구매 내역', level=1)).to_be_visible()
        back = page.get_by_role('button', name='상점으로 돌아가기')
        tab_to(page, back)
        page.keyboard.press('Enter')
        expect(shop).to_be_visible()
        expect(shop.get_by_role('button', name='✕ 닫기' if desktop else '▼ 터치하여 닫기')).to_be_focused()
        expect(page.locator('[data-game-layout="my-campus"]')).to_have_count(1)
        expect(page.get_by_test_id('visit-tag')).to_have_count(0)
        page.keyboard.press('Escape')
        expect(shop).to_be_hidden()
        expect(page.get_by_role('navigation', name='캠퍼스 메뉴' if desktop else '주요 메뉴').get_by_role('button', name='상점', exact=True)).to_be_focused()
        print(json.dumps({'width': width, 'height': height, 'visiting': visiting, 'rect': rect, 'history_button': button_rect, 'balance': balance_rect, 'group': group_rect, 'keyboard': 'PASS'}, ensure_ascii=False), flush=True)
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    out = args.out if args.out else Path(tempfile.mkdtemp(prefix='shop-modal-'))
    out.mkdir(parents=True, exist_ok=True)
    print(f'Output directory: {out.resolve()}', flush=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium')
        try:
            for width in (1440, 1024, 390, 320):
                for visiting in (False, True):
                    run(browser, args.url, width, visiting, out)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
