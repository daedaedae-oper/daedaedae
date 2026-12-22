"""Fixed HTTP/STOMP regression for shared campus chat preview."""
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:3320/'
SHOTS = Path('.agents/agent-workflow/frontend-polish-261204/step4/pi-shots')
SHOTS.mkdir(parents=True, exist_ok=True)
PROFILE = {'id': 501, 'nickname': '검증 학생', 'email': 'student@example.test', 'role': 'USER', 'status': 'ACTIVE',
           'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
           'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
           'totalContribScore': 1000, 'totalAttackScore': 0}


def msg(number, text):
    return {'messageId': number, 'roomId': 'UNIV#8', 'userId': 9, 'nickname': '다른 학생',
            'universityName': '한양대학교', 'content': text, 'createdAt': '2026-11-28T10:00:00Z'}


def run(browser, width, height, empty=False):
    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=True, is_mobile=True, reduced_motion='reduce')
    sockets = []
    closed = set()
    subscriptions = {}
    history = [] if empty else [msg(1, '이전 인사')]

    def fixture(route):
        path = urlsplit(route.request.url).path.removeprefix('/api/v1')
        data = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': PROFILE,
                '/map/universities': [], '/clickers': [], '/items/me/active': None, '/alliances/me': None,
                '/rankings/universities': {'items': [], 'myUniversity': None, 'hasNext': False, 'page': 0, 'size': 20, 'totalCount': 0},
                '/chat/universities/8/messages': {'items': history, 'nextCursor': None, 'hasNext': False}}
        if path in data:
            route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': data[path]})
        else:
            route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'Missing fixture'})

    def socket(ws):
        index = len(sockets)
        sockets.append(ws)
        ws.on_close(lambda *_: closed.add(index))

        def receive(frame):
            if isinstance(frame, bytes):
                frame = frame.decode()
            headers = frame.partition('\n\n')[0].strip().splitlines()
            if not headers:
                return
            command, *fields = headers
            params = dict(field.split(':', 1) for field in fields if ':' in field)
            if command in {'CONNECT', 'STOMP'}:
                ws.send('CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\x00')
            if command == 'SUBSCRIBE' and params.get('destination', '').startswith('/topic/chat/'):
                subscriptions[index] = params['id']
        ws.on_message(receive)

    def wait_count(total, active):
        for _ in range(100):
            if len(sockets) == total and len(sockets) - len(closed) == active:
                return
            page.wait_for_timeout(50)
        raise AssertionError(f'connections total={len(sockets)} active={len(sockets)-len(closed)} expected={total},{active}')

    def send(number, text):
        payload = json.dumps(msg(number, text), ensure_ascii=False)
        sub = subscriptions[len(sockets) - 1]
        sockets[-1].send(f'MESSAGE\ndestination:/topic/chat/universities/8\nsubscription:{sub}\nmessage-id:{number}\ncontent-type:application/json\n\n{payload}\x00')

    try:
        page.route('**/api/v1/**', fixture)
        page.route_web_socket('**/ws', socket)
        page.goto(BASE, wait_until='networkidle')
        bar = page.get_by_title('채팅창 열기')
        expect(bar).to_be_visible()
        wait_count(1, 1)
        expect(bar).to_contain_text(re.compile(r'교내 채팅:\s*열어서 대화하기' if empty else r'다른 학생:\s*이전 인사'))
        assert bar.get_attribute('aria-live') is None
        measurements = {'viewport': [width, height], 'empty': empty, 'entry': [len(sockets), len(sockets)-len(closed)]}
        page.screenshot(path=str(SHOTS / f'{width}-{"empty" if empty else "history"}.png'))
        if empty:
            print(json.dumps(measurements, ensure_ascii=False), flush=True)
            return
        bar.tap()
        dialog = page.get_by_role('dialog', name='채팅', exact=True)
        expect(dialog.get_by_role('log', name='교내 메시지').get_by_text('이전 인사')).to_be_visible()
        wait_count(1, 1)
        measurements['sheetOpen'] = [len(sockets), len(sockets)-len(closed)]
        dialog.get_by_role('button', name='채팅창 닫기').tap()
        wait_count(1, 1)
        measurements['sheetClosed'] = [len(sockets), len(sockets)-len(closed)]
        send(2, '새 실시간 메시지')
        expect(bar).to_contain_text(re.compile(r'다른 학생:\s*새 실시간 메시지'))
        original_height = bar.bounding_box()['height']
        send(3, '긴 메시지 ' * 35)
        expect(bar).to_contain_text('긴 메시지')
        size = bar.evaluate('el => { const s = el.querySelector("span.truncate"); return {height:el.getBoundingClientRect().height, client:s.clientWidth, scroll:s.scrollWidth, overflow:getComputedStyle(s).textOverflow}; }')
        assert size['height'] == original_height and size['scroll'] > size['client'] and size['overflow'] == 'ellipsis', size
        measurements['long'] = size
        page.screenshot(path=str(SHOTS / f'{width}-live-long.png'))
        expand = page.get_by_role('button', name='넓게 보기')
        expect(expand).to_be_visible()
        expand.tap()
        page.get_by_role('button', name='원래대로').tap()
        wait_count(1, 1)
        measurements['wideToggle'] = [len(sockets), len(sockets)-len(closed)]
        page.get_by_role('navigation', name='주요 메뉴').get_by_role('button', name='순위', exact=True).tap()
        wait_count(1, 0)
        measurements['leave'] = [len(sockets), len(sockets)-len(closed)]
        page.get_by_role('navigation', name='주요 메뉴').get_by_role('button', name='캠퍼스', exact=True).tap()
        wait_count(2, 1)
        expect(bar).to_contain_text(re.compile(r'다른 학생:\s*이전 인사'))
        measurements['return'] = [len(sockets), len(sockets)-len(closed)]
        print(json.dumps(measurements, ensure_ascii=False), flush=True)
    finally:
        page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path='/usr/bin/chromium', headless=True, args=['--no-sandbox'])
    try:
        for w, h in [(393, 660), (320, 568)]:
            run(browser, w, h)
            run(browser, w, h, empty=True)
    finally:
        browser.close()
