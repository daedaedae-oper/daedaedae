"""Chromium smoke test for the API-mode alliance dialog; use VITE_ALLIANCE_INVITATIONS=true."""

import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


def verify(browser, url, width, height):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=width < 1024, reduced_motion='reduce')
    profile = {'id': 501, 'nickname': '학생', 'email': 'student@example.test', 'role': 'USER', 'status': 'ACTIVE',
               'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
               'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
               'totalContribScore': 1000, 'totalAttackScore': 0}
    alliance = {'id': 25, 'name': '새 연합', 'status': 'ACTIVE', 'durationHours': 24,
                'expiredAt': '2099-01-01T00:00:00Z', 'totalScore': 0}
    invite = {'id': 61, 'alliance': {'id': 25, 'name': '새 연합'}, 'university': profile['university'],
              'status': 'PENDING', 'approvalBlockReason': None, 'createdAt': '2026-11-27T00:00:00Z'}
    patches = []
    creates = []
    joined = False

    def fixture(route):
        nonlocal joined
        path = urlsplit(route.request.url).path.removeprefix('/api/v1')
        method = route.request.method
        data = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': profile,
                '/alliances/me': alliance if joined else None, '/alliances/25/universities': [],
                '/alliances/25/invitations': {'items': [], 'nextCursor': None},
                '/alliances/invitations/me': {'items': [{**invite, 'status': 'ACCEPTED'} if joined else invite], 'nextCursor': None},
                '/map/universities': [], '/clickers': [], '/items/me/active': None,
                '/rankings/universities': {'items': [], 'myUniversity': None, 'hasNext': False, 'page': 0,
                                           'size': 20, 'totalCount': 0}}
        response_status = 200
        if method == 'PATCH' and path == '/alliances/invitations/61/approve':
            patches.append(path)
            joined = True
            result = {'id': 61, 'allianceId': 25, 'universityId': 8, 'status': 'ACCEPTED'}
        elif method == 'POST' and path == '/alliances':
            creates.append(route.request.post_data_json)
            joined = True
            result, response_status = alliance, 201
        elif path in data:
            result = data[path]
        else:
            route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'No browser test fixture'})
            return
        route.fulfill(status=response_status, json={'code': 'SUCCESS', 'message': '', 'data': result})

    try:
        page.route('**/api/v1/**', fixture)
        page.goto(url, wait_until='networkidle')
        if width >= 1024:
            page.get_by_role('complementary', name='전국 경쟁 패널').get_by_role('tab', name='연합 대결').click()
        else:
            page.get_by_role('button', name='연합·대결').click()
        form = page.get_by_role('form', name='연합 만들기')
        name = form.get_by_role('textbox', name='연합 이름')
        name.fill('미완성 이름')
        opener = form.get_by_role('button', name='연합 만들기')
        opener.click()
        dialog = page.get_by_role('dialog', name='연합 만들기 확인')
        expect(dialog.get_by_role('button', name='취소')).to_be_focused()
        page.keyboard.press('Escape')
        expect(dialog).to_be_hidden()
        expect(opener).to_be_focused()
        expect(name).to_have_value('미완성 이름')
        assert not creates

        tabs = page.get_by_role('tablist', name='연합 메뉴')
        expect(tabs.get_by_role('tab')).to_have_count(5)
        assert tabs.get_by_role('tab').all_text_contents() == ['우리 연합', '가입 신청', '대결', '연합 찾기', '초대']
        expect(tabs.get_by_test_id('tab-badge-invitations')).to_be_visible()
        if os.environ.get('ALLIANCE_SHOTS'):
            page.screenshot(path=str(Path(os.environ['ALLIANCE_SHOTS']) / f'alliance-{width}.png'))
        geometry = tabs.evaluate('''list => {
          const bounds = list.getBoundingClientRect();
          return {scrollWidth: list.scrollWidth, clientWidth: list.clientWidth,
            tabs: [...list.querySelectorAll('[role=tab]')].map(tab => {
              const r = tab.getBoundingClientRect();
              const label = tab.lastElementChild;
              return {width:r.width, height:r.height, left:r.left - bounds.left, right:bounds.right - r.right,
                top:r.top, scroll:tab.scrollWidth, client:tab.clientWidth,
                labelScroll:label.scrollWidth, labelClient:label.clientWidth};
            })};
        }''')
        assert geometry['scrollWidth'] <= geometry['clientWidth'], geometry
        assert all(item['width'] >= 44 and item['height'] >= 44 and item['left'] >= 0 and item['right'] >= 0
                   and item['scroll'] <= item['client'] and item['labelScroll'] <= item['labelClient']
                   and abs(item['top'] - geometry['tabs'][0]['top']) < 1 for item in geometry['tabs']), geometry
        for label in ['우리 연합', '가입 신청', '대결', '연합 찾기', '초대']:
            tab = tabs.get_by_role('tab', name=label, exact=True)
            tab.click()
            line = tab.evaluate('''tab => {
              const r = tab.getBoundingClientRect(), label = tab.lastElementChild.getBoundingClientRect();
              const p = getComputedStyle(tab, '::after');
              const top = r.top + tab.clientTop + parseFloat(p.top);
              const left = r.left + tab.clientLeft + parseFloat(p.left);
              return {top, bottom:top + parseFloat(p.height), left, right:left + parseFloat(p.width),
                tabTop:r.top, tabBottom:r.bottom, tabLeft:r.left, tabRight:r.right, labelBottom:label.bottom,
                content:p.content, display:p.display, desktop:!!tab.closest('[data-desktop-game]')};
            }''')
            assert line['desktop'] == (width >= 1024), line
            if line['desktop']:
                assert line['content'] == '\"\"' and line['tabLeft'] <= line['left'] <= line['right'] <= line['tabRight'], line
                assert line['labelBottom'] <= line['top'] and 0 <= line['tabBottom'] - line['bottom'] <= 6, line
            else:
                assert line['content'] in ('none', 'normal') or line['display'] == 'none', line
            page.emulate_media(forced_colors='active')
            forced = tab.evaluate('''tab => {
              const p = getComputedStyle(tab, '::after');
              return {content:p.content, display:p.display, border:p.borderBottomWidth, style:p.borderBottomStyle};
            }''')
            assert forced['content'] == '\"\"' and forced['display'] != 'none' and forced['border'] == '2px' and forced['style'] == 'solid', forced
            page.emulate_media(forced_colors='none')
        tabs.get_by_role('tab', name='초대', exact=True).click()
        expect(page.get_by_role('heading', name='연합 초대', level=2, exact=True)).to_be_visible()
        print(f'PASS {width}x{height} tabs: {geometry}', flush=True)
        received = page.get_by_role('region', name='받은 연합 초대')
        expect(received).to_be_visible()
        if os.environ.get('ALLIANCE_SHOTS'):
            received.scroll_into_view_if_needed()
            page.screenshot(path=str(Path(os.environ['ALLIANCE_SHOTS']) / f'invitations-{width}.png'))
        received.get_by_role('button', name='새 연합 초대 승인').click()
        approval = page.get_by_role('dialog', name='초대 승인 확인')
        expect(approval.get_by_role('button', name='취소')).to_be_focused()
        approval.get_by_role('button', name='초대 승인').click()
        expect(page.get_by_text('연합에 가입했어요.')).to_be_visible()
        expect(page.get_by_role('heading', name='연합 초대', level=2, exact=True)).to_be_focused()
        expect(tabs.get_by_test_id('tab-badge-invitations')).to_have_count(0)
        expect(received.get_by_text('새 연합 · 승인')).to_be_visible()
        expect(page.get_by_role('region', name='보낸 연합 초대')).to_be_visible()
        tabs.get_by_role('tab', name='우리 연합', exact=True).click()
        expect(page.get_by_test_id('alliance-detail').get_by_text('새 연합')).to_be_visible()
        assert len(patches) == 1
        print(f'PASS {width}×{height}: modal focus, Escape/cancel, retained input and invitation approval')
    finally:
        page.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=sys.argv[2] if len(sys.argv) > 2 else None)
        try:
            for viewport in [(1440, 900), (390, 844), (360, 800)]:
                verify(browser, sys.argv[1], *viewport)
        finally:
            browser.close()
