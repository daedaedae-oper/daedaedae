"""Profile admin navigation on dev and production builds with fixed API responses."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def verify(browser, url, mode, role, width, out):
    height = 900 if width == 1280 else 844 if width == 390 else 740
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=width < 500, reduced_motion='reduce')
    profile = {'id': 501, 'nickname': '검증 학생', 'email': 'student@example.test', 'role': role, 'status': 'ACTIVE',
               'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
               'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
               'totalContribScore': 1000, 'totalAttackScore': 0}
    admin_requests = []

    def fixture(route):
        path = urlsplit(route.request.url).path.removeprefix('/api/v1')
        if path.startswith('/admin/'):
            admin_requests.append(path)
        data = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': profile,
                '/map/universities': [], '/clickers': [], '/items/me/active': None, '/alliances/me': None,
                '/admin/supports': {'items': [], 'page': 0, 'size': 1, 'totalCount': 0, 'hasNext': False},
                '/rankings/universities': {'items': [], 'myUniversity': None, 'hasNext': False, 'page': 0, 'size': 20, 'totalCount': 0}}
        if path in data:
            route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': data[path]})
        else:
            route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'No fixture'})

    try:
        page.route('**/api/v1/**', fixture)
        page.goto(url, wait_until='networkidle')
        trigger = page.locator('.game-profile summary')
        trigger.click()
        menu = page.locator('.game-profile-actions')
        names = ['내 정보', '문의', '닉네임 변경', '비밀번호 변경']
        visible = mode == 'dev' or role == 'ADMIN'
        if visible:
            names.append('관리자 메뉴')
        names += ['회원 탈퇴', '로그아웃']
        buttons = menu.get_by_role('button')
        expect(buttons).to_have_count(len(names))
        for index, name in enumerate(names):
            expect(buttons.nth(index)).to_have_accessible_name(name)
        if visible:
            assert menu.locator('hr').evaluate("el => el.previousElementSibling.textContent.includes('관리자 메뉴')")
            expect(menu.get_by_role('button', name='관리자 메뉴').locator('span[aria-hidden="true"]')).to_have_text('🛠️')
        if width == 390:
            page.screenshot(path=str(out / f'pi-5b-{mode}-{role.lower()}-menu.png'))
        if visible:
            menu.get_by_role('button', name='관리자 메뉴').click()
            if width >= 1024:
                dialog = page.get_by_role('dialog', name='관리자')
                expect(dialog).to_be_visible()
                assert 'bottom-sheet-dialog--center' in (dialog.get_attribute('class') or '')
                assert 'bottom-sheet-dialog--wide' in (dialog.get_attribute('class') or '')
                expect(dialog.get_by_role('heading', name='관리자', level=1)).to_be_visible()
                expect(dialog.get_by_role('button', name='캠퍼스로 돌아가기')).to_have_count(0)
                if role == 'USER':
                    expect(dialog.get_by_test_id('admin-denied')).to_be_visible()
                    assert admin_requests == [], admin_requests
                else:
                    expect(dialog.get_by_role('navigation', name='관리자 메뉴')).to_be_visible()
                page.screenshot(path=str(out / f'pi-5b-{mode}-{role.lower()}-modal-{width}.png'))
                dialog.get_by_role('button', name='✕ 닫기').click()
                expect(dialog).to_have_count(0)
                expect(trigger).to_be_focused()
                expect(page.locator('[data-game-layout="my-campus"]')).to_be_visible()
            else:
                expect(page.get_by_role('heading', name='관리자', level=1)).to_be_visible()
                nav = page.get_by_role('navigation', name='주요 메뉴')
                expect(nav).to_be_visible()
                expect(nav.get_by_role('button')).to_have_count(5)
                expect(nav.locator('[aria-current="page"]')).to_have_count(0)
                if role == 'USER':
                    expect(page.get_by_test_id('admin-denied')).to_be_visible()
                    assert admin_requests == [], admin_requests
                else:
                    expect(page.get_by_role('navigation', name='관리자 메뉴')).to_be_visible()
                page.get_by_role('button', name='캠퍼스로 돌아가기').click()
                campus = page.locator('[data-game-layout="my-campus"]')
                expect(campus).to_be_visible()
                expect(campus.get_by_role('main')).to_be_focused()
        print(f'PASS {mode} {role} {width} admin={visible} adminRequests={len(admin_requests)}')
    finally:
        page.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('url')
    parser.add_argument('mode', choices=['dev', 'prod'])
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path='/usr/bin/chromium')
        try:
            for role in ('USER', 'ADMIN'):
                for width in ([1280, 390, 320] if args.mode == 'dev' else [390]):
                    verify(browser, args.url, args.mode, role, width, args.out)
        finally:
            browser.close()
