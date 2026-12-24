"""Count fixed-response campus requests in a local Vite browser (no backend).

Example: .venv/bin/python frontend/tests/e2e/campus-request-count.py \
  http://127.0.0.1:4321/ --variant after --chromium /usr/bin/chromium --out /tmp/campus-after.json
"""
import argparse
import json
import re
import time
from collections import Counter
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

PROFILE = {'id': 501, 'nickname': '검증 학생', 'email': 'student@example.test', 'role': 'USER', 'status': 'ACTIVE',
           'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
           'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
           'totalContribScore': 1000, 'totalAttackScore': 0}
DETAIL = {'id': 8, 'name': '한양대학교', 'logoUrl': None, 'totalScore': 1000, 'rank': 1, 'memberCount': 1,
          'topDepartments': [{'rank': 1, 'id': 1, 'name': '공학과', 'totalScore': 1000}],
          'topContributors': [], 'isMyUniversity': True, 'isMyAlly': False, 'rankChange': None}
FIXTURES = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': PROFILE,
            '/universities/8': DETAIL, '/items/me/active': None, '/items': [], '/clickers': [],
            '/alliances/me': None, '/map/universities': [],
            '/rankings/universities': {'items': [], 'myUniversity': None, 'hasNext': False, 'page': 0, 'size': 20, 'totalCount': 0}}


def norm(path):
    return re.sub(r'(?<=/)\d+(?=/|$)', '{id}', path)


def summary(events, phase):
    counts = Counter((e['method'], e['path'], e['include']) for e in events if e['phase'] == phase)
    return [{'method': method, 'path': path, 'include': include, 'count': count}
            for (method, path, include), count in sorted(counts.items())]


def run(args):
    target = urlsplit(args.url)
    if target.scheme != 'http' or target.hostname not in ('127.0.0.1', 'localhost') or not target.port:
        raise ValueError('Only an explicit loopback HTTP Vite URL is allowed')
    origin = (target.hostname, target.port)
    events, missing, blocked = [], [], []
    phase = 'startup'
    start = time.monotonic()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium, args=[
            '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'])
        context = browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce', service_workers='block')
        page = context.new_page()
        page.route_web_socket('**/*', lambda socket: socket.close())

        def route_request(route):
            request = route.request
            url = urlsplit(request.url)
            if url.path.startswith('/api/v1/'):
                path = url.path.removeprefix('/api/v1')
                include = ','.join(parse_qs(url.query).get('include', []))
                events.append({'time_s': round(time.monotonic() - start, 6), 'phase': phase,
                               'method': request.method, 'path': norm(path), 'include': include})
                activity = {'second': int(time.time()) - 1, 'clicks': 0, 'attacks': 0, 'assists': 0}
                if path == '/campus/me':
                    parts = include.split(',')
                    assert parts and all(part in ('activity', 'detail', 'effect') for part in parts), include
                    data = {'activity': activity if 'activity' in parts else None,
                            'detail': DETAIL if 'detail' in parts else None, 'effect': None, 'failed': []}
                elif path == '/universities/8/activity':
                    data = activity
                elif path in FIXTURES:
                    data = FIXTURES[path]
                else:
                    missing.append(path)
                    route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'Missing fixture', 'data': None})
                    return
                route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': data})
            elif url.scheme == 'http' and (url.hostname, url.port) == origin and not url.path.startswith(('/api/', '/ws')):
                route.continue_()
            else:
                blocked.append(request.url)
                route.abort()

        page.route('**/*', route_request)
        try:
            page.goto(args.url, wait_until='domcontentloaded')
            expect(page.locator('[data-my-campus]')).to_be_visible(timeout=30_000)
            required = '/campus/me' if args.variant == 'after' else '/universities/{id}'
            deadline = time.monotonic() + 30
            while not any(e['path'] == required for e in events):
                if time.monotonic() > deadline:
                    raise AssertionError(f'Initial request missing: {required}; calls={events}')
                page.wait_for_timeout(50)
            page.wait_for_timeout(300)  # finish the first response bundle before the steady interval
            phase = 'campus'
            page.wait_for_timeout(args.seconds * 1000)
            phase = 'transition'
            page.locator('.game-profile summary').click()
            page.locator('.game-profile-actions').get_by_role('button', name='내 정보').click()
            expect(page.locator('[data-my-campus]')).to_have_count(0)
            page.wait_for_timeout(300)
            phase = 'other'
            page.wait_for_timeout(args.seconds * 1000)
        finally:
            page.close()
            context.close()
            browser.close()

    result = {'variant': args.variant, 'seconds': args.seconds, 'viewport': [1440, 900], 'events': events,
              'counts': {name: summary(events, name) for name in ('startup', 'campus', 'transition', 'other')},
              'missing_fixtures': missing, 'blocked_requests': blocked}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: value for key, value in result.items() if key != 'events'}, ensure_ascii=False), flush=True)
    assert not missing, f'응답이 없는 API: {missing}'
    # Fonts can be declared as remote resources; every such request is aborted above without contacting its host.
    if args.variant == 'after':
        active = [e for e in events if e['phase'] == 'campus']
        assert not any(e['path'] == '/universities/{id}' for e in active), '상세 단독 조회 발생'
        assert not any(e['path'] == '/campus/me' and e['include'] == 'detail' for e in active), '유휴 캠퍼스에 상세 단독 통합 요청 발생'
        details = [e['time_s'] for e in events if e['phase'] in ('startup', 'campus')
                   and e['path'] == '/campus/me' and 'detail' in e['include'].split(',')]
        gaps = [b - a for a, b in zip(details, details[1:], strict=False)]
        # Detail rides the next activity request after 5s; a fresh-activity fallback permits one extra tick.
        assert len(details) >= max(2, int(args.seconds / 7)), (details, gaps)
        assert all(4.8 <= gap <= 6.6 for gap in gaps), f'상세 요청 tick 간격은 약 5~6초여야 합니다: {gaps}'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--variant', choices=('before', 'after'), required=True)
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--seconds', type=int, default=60)
    args = parser.parse_args()
    if args.seconds < 7:
        parser.error('--seconds must be at least 7')
    run(args)
