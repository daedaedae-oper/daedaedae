"""Chromium regression for the shared profile bar (Vite API mode, stubbed HTTP)."""

import os
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

NICKNAME = '아주긴닉네임' * 7
BRAND = '대대대 / 대학교 대 대학교 - 캠퍼스 대항전'
ITEMS = [('👤', '내 정보'), ('💬', '문의'), ('✏️', '닉네임 변경'), ('🔑', '비밀번호 변경'), ('⚠️', '회원 탈퇴'), ('🚪', '로그아웃')]
SHOTS = Path(os.environ['PROFILE_BAR_SHOTS']) if 'PROFILE_BAR_SHOTS' in os.environ else Path(tempfile.mkdtemp(prefix='profile-bar-'))
SHOTS.mkdir(parents=True, exist_ok=True)


def verify_service_brand(page, header, trigger, activate, tools):
    brand = header.get_by_role('button', name='대대대 내 캠퍼스')
    expect(brand).to_have_text(BRAND, use_inner_text=True)
    logo = brand.locator('img[alt=""]')
    expect(logo).to_have_attribute('src', '/favicon.svg')
    expect(logo).to_be_visible()
    assert logo.evaluate('image => image.complete && image.naturalWidth > 0')
    expect(trigger).to_have_accessible_name(f'프로필 · {NICKNAME}')
    expect(brand).to_have_attribute('title', BRAND)
    expect(trigger.locator('svg[aria-hidden="true"]')).to_be_visible()
    tool_button = header.get_by_role('button', name='테스트 도구', exact=True)
    if tools:
        expect(tool_button.locator('svg[aria-hidden="true"]')).to_be_visible()
        activate(tool_button)
        expect(page.get_by_role('dialog', name='테스트 도구')).to_be_visible()
        page.keyboard.press('Escape')
        expect(tool_button).to_be_focused()
    else:
        expect(tool_button).to_have_count(0)
    page.evaluate('document.fonts.ready')
    assert header.evaluate('''header => {
        const brand = header.querySelector('.game-brand').getBoundingClientRect();
        const actions = header.querySelector('.game-top-bar-actions').getBoundingClientRect();
        const copy = header.querySelector('.game-brand-copy');
        return brand.right <= innerWidth && actions.right <= innerWidth &&
            (brand.right <= actions.left || brand.bottom <= actions.top) && header.scrollWidth <= header.clientWidth;
    }''')


def verify_back_and_guestbook(page, activate, guestbook_reads, touch, height):
    activate(page.get_by_role('button', name='캠퍼스로 돌아가기'))
    campus = page.locator('[data-game-layout="my-campus"]')
    expect(campus).to_be_visible()
    expect(campus.get_by_role('main')).to_be_focused()
    expect(page.get_by_text('로그인 · 서버 연동')).to_have_count(0)
    if touch and height > 480:
        assert page.locator('[data-phone-shell="full"]').evaluate('shell => Math.abs(shell.getBoundingClientRect().bottom - innerHeight) <= 1')

    activate(page.get_by_role('button', name='우리 학교 방명록 보기'))
    expect(page.get_by_role('button', name='방명록 새로고침', exact=True)).to_have_count(0)
    expect(page.get_by_text('불러온 글 0개')).to_be_visible()
    assert guestbook_reads == ['GET']
    if touch:
        activate(page.get_by_role('button', name='방명록 닫기'))


def verify(browser, url, width, height, touch=False, tools=False):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=touch, reduced_motion='reduce')
    profile = {'id': 501, 'nickname': NICKNAME, 'email': 'student@example.test', 'role': 'USER', 'status': 'ACTIVE',
               'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
               'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
               'totalContribScore': 1000, 'totalAttackScore': 0}
    writes = []
    guestbook_reads = []

    def fixture(route):
        path = urlsplit(route.request.url).path.removeprefix('/api/v1')
        data = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': profile,
                '/map/universities': [], '/clickers': [], '/items/me/active': None,
                '/rankings/universities': {'items': [], 'myUniversity': None, 'hasNext': False, 'page': 0,
                                           'size': 20, 'totalCount': 0},
                '/supports/me': {'items': [], 'page': 0, 'size': 20, 'totalCount': 0, 'hasNext': False}}
        if path == '/universities/8/guestbooks':
            guestbook_reads.append(route.request.method)
            data[path] = {'items': [], 'nextCursor': None, 'hasNext': False}
        if path == '/auth/logout':
            writes.append(route.request.method)
            if len(writes) == 1:
                route.fulfill(status=500, json={'code': 'COMMON_INTERNAL_SERVER_ERROR', 'message': 'Fixture failure'})
                return
            route.fulfill(status=204)
        elif path in data:
            route.fulfill(status=200, json={'code': 'SUCCESS', 'message': '', 'data': data[path]})
        else:
            route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'No browser test fixture'})

    def activate(control):
        control.tap() if touch else control.press('Enter')

    try:
        page.route('**/api/v1/**', fixture)
        page.goto(url, wait_until='networkidle')
        header = page.get_by_role('banner').filter(has=page.get_by_role('button', name='대대대 내 캠퍼스'))
        trigger = header.locator('summary')
        verify_service_brand(page, header, trigger, activate, tools)

        def typography():
            return trigger.evaluate('''trigger => {
                const {fontFamily, fontSize, fontWeight, lineHeight} = getComputedStyle(trigger);
                const label = trigger.querySelector('.game-profile-label');
                const name = trigger.querySelector('.game-profile-name');
                const rect = trigger.getBoundingClientRect();
                const center = el => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
                return {fontFamily, fontSize, fontWeight, lineHeight,
                        inBounds: rect.height >= 44 && rect.left >= 0 && rect.right <= window.innerWidth,
                        centered: Math.abs(center(trigger) - center(label)) < 1 && Math.abs(center(trigger) - center(name)) < 1,
                        fitsLabel: label.clientWidth >= label.scrollWidth,
                        clippedName: name.clientWidth < name.scrollWidth,
                        ellipsis: getComputedStyle(name).textOverflow};
            }''')

        def header_styles():
            return header.evaluate('''header => {
                const elements = [header.querySelector('.game-brand'), header.querySelector('.game-profile-trigger'),
                    header.querySelector('.game-workspace-action')].filter(Boolean);
                return elements.map(el => {
                    const s = getComputedStyle(el), r = el.getBoundingClientRect();
                    return {fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight,
                            visible: r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth};
                });
            }''')

        def assert_shell():
            shell = page.locator('[data-phone-shell]')
            expect(shell).to_have_count(1)
            expect(shell.locator('[data-phone-status-bar]')).to_have_count(0)
            if shell.get_attribute('data-phone-shell') == 'framed':
                expect(shell.locator('[data-phone-home-bar]')).to_have_count(1)
                gap = shell.evaluate('''shell => shell.firstElementChild.getBoundingClientRect().top
                    - shell.getBoundingClientRect().top - parseFloat(getComputedStyle(shell).borderTopWidth)''')
                assert abs(gap) <= 1, gap
            else:
                expect(shell.locator('[data-phone-home-bar]')).to_have_count(0)

        styles = header_styles()
        assert len(styles) == (3 if tools else 2), styles
        assert all(style == styles[0] for style in styles), styles
        assert all(style['visible'] for style in styles), styles
        before = typography()
        assert before['inBounds'], before
        assert before['fontSize'] == '17px' and before['fontWeight'] == '700' and before['lineHeight'] == '21.25px', before
        if width > 576:
            assert before['centered'] and before['fitsLabel'] and before['ellipsis'] == 'ellipsis', before
            expect(trigger.locator('.game-profile-label')).to_be_visible()
            expect(trigger.locator('.game-profile-name')).to_be_visible()
            if tools:
                expect(header.locator('.game-top-bar-text')).to_be_visible()
        else:
            geometry = header.evaluate('''header => {
                const rect = el => el.getBoundingClientRect();
                const brand = header.querySelector('.game-brand'), copy = brand.querySelector('.game-brand-copy');
                const prefix = copy.firstElementChild, caption = copy.querySelector('.game-brand-caption');
                const buttons = [...header.querySelectorAll('.game-workspace-action, .game-profile-trigger')];
                const hiddenLabels = [...header.querySelectorAll('.game-top-bar-text, .game-profile-label, .game-profile-name')];
                return {height: rect(header).height, brand: rect(brand).toJSON(), prefix: rect(prefix).toJSON(),
                    prefixFits: prefix.scrollWidth <= prefix.clientWidth,
                    hiddenLabels: hiddenLabels.map(el => ({width: rect(el).width, height: rect(el).height, clip: getComputedStyle(el).clipPath})),
                    caption: {client: caption.clientWidth, scroll: caption.scrollWidth, overflow: getComputedStyle(caption).textOverflow},
                    buttons: buttons.map(button => rect(button).toJSON()), wrap: getComputedStyle(header).flexWrap,
                    gap: getComputedStyle(header.querySelector('.game-top-bar-actions')).gap,
                    arrow: getComputedStyle(header.querySelector('summary'), '::after').display};
            }''')
            assert geometry['height'] <= 60 and geometry['wrap'] == 'nowrap', geometry
            assert geometry['gap'] == '4px' and geometry['arrow'] == 'none', geometry
            assert geometry['prefix']['right'] <= geometry['brand']['right'] and geometry['prefixFits'], geometry
            assert len(geometry['hiddenLabels']) == (3 if tools else 2), geometry
            assert all(label['width'] == 1 and label['height'] == 1 and label['clip'] == 'inset(50%)' for label in geometry['hiddenLabels']), geometry
            if geometry['caption']['scroll'] > geometry['caption']['client']:
                assert geometry['caption']['overflow'] == 'ellipsis', geometry
            if width == 320 and tools:
                assert geometry['caption']['scroll'] > geometry['caption']['client'], geometry
            for box in geometry['buttons']:
                assert box['width'] >= 44 and box['height'] >= 44 and abs(box['width'] - box['height']) <= 1, geometry
                assert abs(box['top'] - geometry['brand']['top']) <= 1, geometry
            print(f'GEOMETRY {width} tools={tools}: {geometry}')

        menu = header.locator('.game-profile-actions')
        expect(menu).to_be_hidden()
        activate(trigger)
        expect(menu).to_be_visible()
        menu_name = menu.locator('.game-profile-menu-name')
        expect(menu_name).to_have_text(NICKNAME)
        if width <= 576:
            expect(menu_name).to_be_visible()
            assert menu_name.evaluate("el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'")
        else:
            expect(menu_name).to_be_hidden()
        buttons = menu.get_by_role('button')
        items = ITEMS[:4] + ([('🛠️', '관리자 메뉴')] if tools else []) + ITEMS[4:]
        expect(buttons).to_have_count(len(items))
        expect(menu.locator('hr')).to_have_count(1)
        assert menu.get_by_role('button', name='회원 탈퇴').evaluate("el => getComputedStyle(el).color") == 'rgb(185, 28, 28)'
        measurement = menu.evaluate('el => ({height: el.clientHeight, scrollHeight: el.scrollHeight, bottom: el.getBoundingClientRect().bottom, overflow: getComputedStyle(el).overflowY})')
        print(f'MENU {width}x{height}: {measurement}')
        if width == 320:
            assert measurement['bottom'] <= height, measurement
            assert measurement['scrollHeight'] <= measurement['height'], measurement
        if width in (390, 1280):
            page.screenshot(path=str(SHOTS / f'pi-{width}-menu.png'))
        icon_lefts = []
        for index, (emoji, accessible_name) in enumerate(items):
            button = buttons.nth(index)
            expect(button).to_have_accessible_name(accessible_name)
            icon = button.locator('span[aria-hidden="true"]')
            expect(icon).to_have_text(emoji)
            icon_box, button_box = icon.bounding_box(), button.bounding_box()
            assert button_box['height'] >= 44
            assert abs(icon_box['y'] + icon_box['height'] / 2 - button_box['y'] - button_box['height'] / 2) < 1
            icon_lefts.append(icon_box['x'])
        assert len(set(icon_lefts)) == 1
        menu_box = menu.bounding_box()
        assert menu_box['x'] >= 0 and menu_box['x'] + menu_box['width'] <= width

        if not touch:
            page.keyboard.press('Tab')
            expect(buttons.first).to_be_focused()
            page.keyboard.press('Escape')
            expect(menu).to_be_hidden()
            expect(trigger).to_be_focused()
            activate(trigger)
        wide_pc = width >= 1024
        if wide_pc:
            activate(menu.get_by_role('button', name='내 정보', exact=True))
            dialog = page.get_by_role('dialog', name='내 정보')
            expect(dialog).to_be_visible()
            assert 'bottom-sheet-dialog--center' in (dialog.get_attribute('class') or '')
            assert 'bottom-sheet-dialog--auto' in (dialog.get_attribute('class') or '')
            expect(page.locator('[data-game-layout="my-campus"]')).to_be_visible()
            expect(dialog.get_by_role('heading', name='내 정보', exact=True)).to_be_visible()
            expect(dialog.get_by_role('region', name='내 프로필')).to_be_visible()
            expect(dialog.get_by_role('form')).to_have_count(0)
            expect(dialog.get_by_role('button', name='캠퍼스로 돌아가기')).to_have_count(0)
            expect(menu).to_be_hidden()
            page.screenshot(path=str(SHOTS / f'pi-{width}-my_info.png'))

            dialog.get_by_role('button', name='✕ 닫기').click()
            expect(dialog).to_have_count(0)
            expect(trigger).to_be_focused()

            assert header_styles() == styles
            after = typography()
            for key in ('fontFamily', 'fontSize', 'fontWeight', 'lineHeight'):
                assert after[key] == before[key], (key, before, after)
            assert after['inBounds'] and after['centered'] and after['fitsLabel'], after

            activate(page.get_by_role('button', name='우리 학교 방명록 보기'))
            expect(page.get_by_role('button', name='방명록 새로고침', exact=True)).to_have_count(0)
            expect(page.get_by_text('불러온 글 0개')).to_be_visible()
            assert guestbook_reads == ['GET']

            for item, title, slug in [('문의', '내 문의', 'support'), ('닉네임 변경', '닉네임 변경', 'nickname'),
                                      ('비밀번호 변경', '비밀번호 변경', 'password'), ('회원 탈퇴', '회원 탈퇴', 'withdrawal')]:
                activate(trigger)
                activate(menu.get_by_role('button', name=item, exact=True))
                modal = page.get_by_role('dialog', name=title)
                expect(modal).to_be_visible()
                assert 'bottom-sheet-dialog--center' in (modal.get_attribute('class') or '')
                assert 'bottom-sheet-dialog--auto' in (modal.get_attribute('class') or '')
                expect(modal.get_by_role('button', name='캠퍼스로 돌아가기')).to_have_count(0)
                expect(menu).to_be_hidden()
                if slug == 'nickname':
                    box = modal.bounding_box()
                    assert box and box['height'] < 450 and box['height'] < height * 0.9, box
                    bottom_margin = height - (box['y'] + box['height'])
                    assert abs(box['y'] - bottom_margin) <= 2, (box, height)
                if slug != 'support':
                    page.screenshot(path=str(SHOTS / f'pi-{width}-{slug}.png'))
                page.keyboard.press('Escape')
                expect(modal).to_have_count(0)
                expect(trigger).to_be_focused()
        else:
            activate(menu.get_by_role('button', name='내 정보', exact=True))
            expect(page.get_by_role('heading', name='내 정보', exact=True)).to_be_focused()
            expect(page.get_by_role('region', name='내 프로필')).to_be_visible()
            expect(page.get_by_role('form')).to_have_count(0)
            nav = page.get_by_role('navigation', name='주요 메뉴')
            expect(nav).to_be_visible()
            expect(nav.get_by_role('button')).to_have_count(5)
            expect(nav.locator('[aria-current="page"]')).to_have_count(0)
            if width == 390:
                page.screenshot(path=str(SHOTS / f'pi-{width}-my_info.png'))
            assert_shell()
            assert header_styles() == styles
            expect(menu).to_be_hidden()
            after = typography()
            for key in ('fontFamily', 'fontSize', 'fontWeight', 'lineHeight'):
                assert after[key] == before[key], (key, before, after)
            assert after['inBounds'], after
            if width > 576:
                assert after['centered'] and after['fitsLabel'], after

            verify_back_and_guestbook(page, activate, guestbook_reads, touch, height)

            for item, title, slug in [('문의', '내 문의', 'support'), ('닉네임 변경', '닉네임 변경', 'nickname'),
                                      ('비밀번호 변경', '비밀번호 변경', 'password'), ('회원 탈퇴', '회원 탈퇴', 'withdrawal')]:
                activate(trigger)
                activate(menu.get_by_role('button', name=item, exact=True))
                expect(page.get_by_role('heading', name=title, level=1, exact=True)).to_be_focused()
                nav = page.get_by_role('navigation', name='주요 메뉴')
                expect(nav).to_be_visible()
                expect(nav.get_by_role('button')).to_have_count(5)
                expect(nav.locator('[aria-current="page"]')).to_have_count(0)
                assert_shell()
                assert header_styles() == styles
                expect(menu).to_be_hidden()
                if width == 390 and slug != 'support':
                    page.screenshot(path=str(SHOTS / f'pi-{width}-{slug}.png'))
                if slug == 'withdrawal':
                    activate(nav.get_by_role('button', name='캠퍼스', exact=True))
                else:
                    activate(page.get_by_role('button', name='캠퍼스로 돌아가기'))
                campus = page.locator('[data-game-layout="my-campus"]')
                expect(campus).to_be_visible()
                expect(campus.get_by_role('main')).to_be_focused()
        activate(trigger)
        activate(menu.get_by_role('button', name='로그아웃', exact=True))
        expect(menu.get_by_role('alert')).to_contain_text('로그아웃하지 못했어요.')
        activate(menu.get_by_role('button', name='로그아웃', exact=True))
        expect(trigger).to_have_count(0)
        assert writes == ['POST', 'POST']
        print(f'PASS {width}×{height}: brand, typography, menu, campus return, guestbook and logout')
        return before['fontFamily']
    finally:
        page.close()


def verify_guest(browser, url, width, height):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=width < 500)
    def fixture(route):
        path = urlsplit(route.request.url).path
        if path.endswith('/auth/reissue'):
            route.fulfill(status=401, json={'code': 'AUTH_INVALID_REFRESH_TOKEN', 'message': 'signed out'})
        else:
            route.fulfill(status=200, json={'code': 'SUCCESS', 'message': '', 'data': {'items': [], 'hasNext': False, 'page': 0, 'size': 20, 'totalCount': 0}})
    try:
        page.route('**/api/v1/**', fixture)
        page.goto(url, wait_until='networkidle')
        page.get_by_role('button', name='비회원 문의').click()
        expect(page.get_by_role('heading', name='비회원 문의')).to_be_visible()
        shell = page.locator('[data-phone-shell]')
        expect(shell).to_have_attribute('data-phone-shell', 'full')
        expect(shell.locator('[data-phone-status-bar], [data-phone-home-bar]')).to_have_count(0)
        gap = shell.evaluate('''shell => shell.firstElementChild.getBoundingClientRect().top
            - shell.getBoundingClientRect().top - parseFloat(getComputedStyle(shell).borderTopWidth)''')
        assert abs(gap) <= 1, gap
        page.get_by_label('받을 이메일').fill('guest@example.com')
        page.get_by_label('제목').fill('문의 제목')
        page.get_by_label('본문').fill('문의 내용')
        assert page.get_by_label('제목').input_value() == '문의 제목'
        print(f'PASS guest {width}×{height}: shell and form')
    finally:
        page.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=sys.argv[2] if len(sys.argv) > 2 else None)
        try:
            tools = len(sys.argv) > 3 and sys.argv[3] == 'dev'
            fonts = {verify(browser, sys.argv[1], *viewport, tools=tools) for viewport in [(1280, 900), (390, 844, True), (360, 800, True), (320, 740, True), (667, 375, True)]}
            assert len(fonts) == 1, fonts
            for width, height in [(1440, 900), (320, 740)]:
                verify_guest(browser, sys.argv[1], width, height)
        finally:
            browser.close()
