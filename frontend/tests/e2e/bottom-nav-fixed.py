"""Mobile service bottom-navigation regression with fixed API responses.

Run against Vite API mode: .venv/bin/python frontend/tests/e2e/bottom-nav-fixed.py http://127.0.0.1:3320/
"""
import sys
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

PROFILE = {'id': 501, 'nickname': '검증 학생', 'email': 'student@example.test', 'role': 'USER', 'status': 'ACTIVE',
           'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
           'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
           'totalContribScore': 1000, 'totalAttackScore': 0}
RANKS = [{'rank': i + 1, 'universityId': 100 + i, 'name': f'테스트대학교{i + 1}', 'logoUrl': None,
          'totalScore': 100000 - i * 997, 'rankChange': 0} for i in range(30)]
ITEMS = [{'id': i + 1, 'name': f'검증 음료 {i + 1}', 'content': '검증용 효과', 'type': 'MULTIPLIER',
          'payType': 'CONTRIBUTION', 'price': 250, 'durationSeconds': 60} for i in range(20)]


def fixture(route):
    path = urlsplit(route.request.url).path.removeprefix('/api/v1')
    data = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': PROFILE,
            '/map/universities': [], '/clickers': [], '/items/me/active': None, '/alliances/me': None, '/items': ITEMS,
            '/rankings/universities': {'items': RANKS, 'myUniversity': None, 'hasNext': False, 'page': 0, 'size': 30, 'totalCount': 30}}
    if path.startswith('/universities/') and path.count('/') == 2:
        data[path] = {'id': int(path.split('/')[-1]), 'name': '서울대학교', 'logoUrl': None, 'totalScore': 0,
                      'rank': 1, 'memberCount': 0, 'topDepartments': [], 'topContributors': [],
                      'isMyUniversity': False, 'isMyAlly': False, 'rankChange': None}
    if path in data:
        route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': data[path]})
    else:
        route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'No fixture'})


def tab(page, name):
    page.get_by_role('navigation', name='주요 메뉴').get_by_role('button', name=name, exact=True).tap()


def open_route(page, name):
    if name in ('상점', '순위', '연합·대결', '지도'):
        tab(page, name)
    elif name.startswith('연합 '):
        tab(page, '연합·대결')
        if name == '연합 대결 이력':
            page.get_by_role('tab', name='대결', exact=True).tap()
            page.get_by_role('tablist', name='대결 메뉴').get_by_role('tab', name='이력').tap()
        else:
            page.get_by_role('tab', name=name.removeprefix('연합 '), exact=True).tap()
    elif name in ('방문', '방문 순위', '전국 지도'):
        tab(page, '지도')
        expect(page.get_by_test_id('map-area')).to_have_attribute('data-region', '전체')
        if name != '전국 지도':
            page.get_by_role('textbox', name='학교 검색').fill('서울대학교')
            page.get_by_role('list', name='학교 목록').get_by_text('서울대학교', exact=True).tap()
            page.get_by_role('region', name='서울대학교 학교 메뉴').get_by_role('button', name='캠퍼스 방문').tap()
            expect(page.get_by_test_id('visit-tag')).to_be_visible()
            if name == '방문 순위':
                tab(page, '순위')
    page.wait_for_timeout(350)


MEASURE = '''() => {
 const nav = [...document.querySelectorAll('nav[aria-label="주요 메뉴"]')].find(e => e.getClientRects().length);
 if (!nav) throw Error('visible nav missing');
 const r = nav.getBoundingClientRect();
 const scrollers = [...document.querySelectorAll('*')].filter(e => {
   const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1;
 });
 return {top:r.top,bottom:r.bottom,vh:innerHeight,doc:document.scrollingElement.scrollHeight,
   scrollers:scrollers.map(e=>({tag:e.tagName,cls:String(e.className).slice(0,100),sh:e.scrollHeight,ch:e.clientHeight,top:e.scrollTop}))};
}'''
SCROLL_END = '''() => {
 document.scrollingElement.scrollTop = 999999;
 for (const e of document.querySelectorAll('*')) {
   const s=getComputedStyle(e); if (/(auto|scroll)/.test(s.overflowY)) e.scrollTop=999999;
 }
}'''
END_REACHABLE = '''() => {
 const nav = [...document.querySelectorAll('nav[aria-label="주요 메뉴"]')].find(e => e.getClientRects().length);
 const scrollers = [...document.querySelectorAll('*')].filter(e => {
   const s=getComputedStyle(e), r=e.getBoundingClientRect();
   return e !== document.body && e !== document.documentElement && r.width > 0 && r.height > 0 &&
     /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1;
 });
 return scrollers.map(e => {
   const leaves=[...e.querySelectorAll('*')].filter(x => !x.children.length && x.getBoundingClientRect().height > 0 &&
     getComputedStyle(x).visibility !== 'hidden' && !x.closest('nav'));
   const last=leaves.at(-1), box=e.getBoundingClientRect(), r=last?.getBoundingClientRect();
   return {cls:String(e.className).slice(0,100), end:e.scrollHeight-e.clientHeight-e.scrollTop,
     last:last?.textContent?.trim().slice(0,40), lastBottom:r?.bottom, boxBottom:box.bottom,
     visible:!!r && r.bottom <= box.bottom+2 && r.top >= box.top-2 && r.bottom <= nav.getBoundingClientRect().top+2};
 });
}'''


def run_case(browser, url, width, height, name):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=True, is_mobile=True, reduced_motion='reduce')
    try:
        page.route('**/api/v1/**', fixture)
        if name == '연합 대결 이력':
            page.route('**/api/v1/alliances/me', lambda route: route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': {
                'id': 25, 'name': '우리 연합', 'status': 'ACTIVE', 'durationHours': 24, 'expiredAt': '2099-01-01T00:00:00Z', 'totalScore': 0}}))
        page.goto(url, wait_until='networkidle')
        open_route(page, name)
        if name == '상점':
            dialog = page.get_by_role('dialog', name='캠퍼스 잡화점')
            expect(dialog).to_be_visible()
            covered = page.evaluate('''() => {
              const nav = document.querySelector('nav[aria-label="주요 메뉴"]');
              const r = nav.getBoundingClientRect();
              const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
              return !nav.contains(top);
            }''')
            assert covered, '상점 모달이 하단 메뉴를 가려야 합니다'
            page.keyboard.press('Escape')
            expect(dialog).to_be_hidden()
        before = page.evaluate(MEASURE)
        page.evaluate(SCROLL_END)
        page.wait_for_timeout(200)
        # Scrolling a ranking can reveal a pinned bar, reducing the scrollport; continue to its new end.
        page.evaluate(SCROLL_END)
        page.wait_for_timeout(200)
        after = page.evaluate(MEASURE)
        ends = page.evaluate(END_REACHABLE)
        ok = (before['bottom'] <= height + 1 and abs(before['bottom'] - after['bottom']) <= 1
              and all(end['end'] <= 2 and end['visible'] for end in ends))
        print(f'{"PASS" if ok else "FAIL"} {width}x{height} {name} before={before} after={after} ends={ends}', flush=True)
        return ok
    finally:
        page.close()


def main():
    failures = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path='/usr/bin/chromium')
        for width, height in [(320, 568), (360, 640), (390, 844)]:
            for name in ['캠퍼스', '상점', '순위', '연합·대결', '지도', '방문', '방문 순위', '전국 지도',
                         '연합 가입 신청', '연합 연합 찾기', '연합 대결', '연합 대결 이력']:
                try:
                    if not run_case(browser, sys.argv[1], width, height, name):
                        failures.append((width, height, name))
                except Exception as exc:
                    print(f'ERROR {width}x{height} {name}: {exc}', flush=True)
                    failures.append((width, height, name))
        page = browser.new_page(viewport={'width': 667, 'height': 375}, has_touch=True, is_mobile=True, reduced_motion='reduce')
        page.route('**/api/v1/**', fixture)
        page.goto(sys.argv[1], wait_until='networkidle')
        before = page.evaluate(MEASURE)
        page.evaluate(SCROLL_END)
        after = page.evaluate(MEASURE)
        ok = before['doc'] > 375 and before['bottom'] > 375 and after['bottom'] <= 375 and after['bottom'] < before['bottom']
        print(f'{"PASS" if ok else "FAIL"} landscape before={before} after={after}', flush=True)
        if not ok:
            failures.append(('landscape',))
        page.close()
        browser.close()
    print(f'FAILURES: {failures}', flush=True)
    if failures:
        sys.exit(1)


if __name__ == '__main__':
    main()
