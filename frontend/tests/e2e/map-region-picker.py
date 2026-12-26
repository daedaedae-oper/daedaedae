"""Exercise the service map picker and its directional motion using fixed API responses."""

import argparse
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

LAYERS = json.loads((Path(__file__).resolve().parents[2] / 'src/assets/images/map/layers.json').read_text())

PROFILE = {'id': 501, 'nickname': '검증 학생', 'email': 'student@example.test', 'role': 'USER', 'status': 'ACTIVE',
           'profileImageUrl': None, 'university': {'id': 8, 'name': '한양대학교', 'logoUrl': None},
           'department': {'id': 1, 'name': '공학과'}, 'clicker': {'level': 1, 'clickPower': 1, 'nextLevelRequiredScore': 200},
           'totalContribScore': 1000, 'totalAttackScore': 0}


def fixture(route):
    path = urlsplit(route.request.url).path.removeprefix('/api/v1')
    details = {'name': '서울대학교', 'logoUrl': None, 'totalScore': 0, 'rank': 1, 'memberCount': 0,
               'topDepartments': [], 'topContributors': [], 'isMyUniversity': False, 'isMyAlly': False, 'rankChange': None}
    data = {'/auth/reissue': {'accessToken': 'test', 'expiresInSeconds': 3600}, '/users/me': PROFILE, '/clickers': [],
            '/items/me/active': None, '/alliances/me': None, '/map/universities': [],
            '/rankings/universities': {'items': [], 'myUniversity': None, 'hasNext': False, 'page': 0, 'size': 20, 'totalCount': 0}}
    if path.startswith('/universities/') and path.count('/') == 2:
        data[path] = {**details, 'id': int(path.split('/')[-1])}
    if path in data:
        route.fulfill(json={'code': 'SUCCESS', 'message': '', 'data': data[path]})
    else:
        route.fulfill(status=404, json={'code': 'NOT_FOUND', 'message': 'Missing fixture'})


def map_scope(page, touch):
    if not touch:
        return page.get_by_role('complementary', name='전국 경쟁 패널')
    page.get_by_role('navigation', name='주요 메뉴').get_by_role('button', name='지도', exact=True).tap()
    expect(page.get_by_test_id('map-area')).to_have_attribute('data-region', '전체')
    return page


def check_bubble_labels(area):
    labels = area.locator('.game-map-cluster-label')
    expect(labels).to_have_count(6)
    failures = labels.evaluate_all('''labels => labels.flatMap(label => {
        const box = label.getBoundingClientRect();
        const text = label.firstElementChild.getBoundingClientRect();
        const count = label.querySelector('small').getBoundingClientRect();
        const style = getComputedStyle(label);
        const fontSize = parseFloat(style.fontSize);
        const border = parseFloat(style.borderLeftWidth) * box.width / label.offsetWidth;
        const fits = fontSize >= 12 && style.whiteSpace === 'nowrap' && text.left >= box.left + border - 1 &&
            text.right <= box.right - border + 1 && text.top >= box.top && count.bottom <= box.bottom;
        return fits ? [] : [{text: label.textContent, fontSize, box: box.toJSON(), content: text.toJSON()}];
    })''')
    assert not failures, failures
    geometry = area.evaluate('''area => {
        const jeju = area.querySelector('[data-cluster-region="제주"]').getBoundingClientRect();
        const hint = area.querySelector('.game-map-national-hint, .game-map-pin-caption');
        if (!hint) return {fits: true}; // Panel maps no longer show the default caption.
        const rect = hint.getBoundingClientRect();
        return {fits: rect.left >= jeju.right || rect.bottom <= jeju.top || rect.top >= jeju.bottom,
                jeju: jeju.toJSON(), hint: rect.toJSON()};
    }''')
    assert geometry['fits'], geometry


def verify(page, url, touch, screenshot):
    page.route('**/api/v1/**', fixture)
    page.goto(url, wait_until='networkidle')
    scope = map_scope(page, touch)
    area = scope.get_by_test_id('map-area')
    toggle = scope.locator('.game-map-region-toggle')
    group = scope.get_by_role('group', name='권역 선택')
    search = scope.get_by_role('textbox', name='학교 검색')

    def activate(button):
        button.tap() if touch else button.press('Enter')

    def choose(region):
        if toggle.get_attribute('aria-expanded') == 'false':
            activate(toggle)
        parent = {'서울': '수도권', '경기': '수도권', '인천': '수도권', '대전': '충청', '충북': '충청', '충남': '충청',
                  '경북': '경상', '경남': '경상', '부산': '경상', '대구': '경상', '울산': '경상', '전북': '전라', '전남': '전라', '광주': '전라'}.get(region)
        chip = group.get_by_role('button', name=region, exact=True)
        if parent and chip.count() == 0:
            activate(group.get_by_role('button', name=parent, exact=True))
        activate(chip)
        expect(area).to_have_attribute('data-region', region)
        expect(toggle).to_have_attribute('aria-expanded', 'true' if region in ('수도권', '충청', '경상', '전라') else 'false')
        if not touch and region not in ('수도권', '충청', '경상', '전라'):
            expect(toggle).to_be_focused()

    expect(area).to_have_attribute('data-region', '전체')
    if touch:
        expect(scope.get_by_role('region', name='지도 조작 안내')).to_have_count(0)
        expect(area.get_by_text('지역을 눌러 대학을 확인하세요')).to_be_visible()
        if screenshot and page.viewport_size['width'] == 360:
            page.screenshot(path=screenshot.parent.parent / 'mobile-map.png', animations='disabled')
    expect(toggle).to_have_accessible_name('지역 선택하기')
    expect(toggle).to_have_accessible_description('현재 권역: 전체')
    expect(group).to_have_count(0)
    expect(scope.get_by_role('region', name='학교 목록')).to_have_count(0)
    list_toggle = scope.locator('.game-map-list-toggle')
    expect(list_toggle).to_have_attribute('aria-expanded', 'false')
    closed_box = area.bounding_box()
    assert closed_box and closed_box['height'] > 0
    closed_height = closed_box['height']
    bar_box = scope.locator('.game-map-service-list').bounding_box()
    assert bar_box and abs(closed_box['y'] + closed_box['height'] - bar_box['y']) <= 2, (closed_box, bar_box)
    jeju_bottom = area.evaluate('''(area, jeju) => {
        const img = area.querySelector('img[data-map-layer-art="islands"]');
        const r = img.getBoundingClientRect();
        return {bottom: r.top + (jeju.y1 + 1) * r.height / img.naturalHeight, areaBottom: area.getBoundingClientRect().bottom};
    }''', LAYERS['jeju'])
    assert jeju_bottom['bottom'] <= jeju_bottom['areaBottom'] + 0.5, jeju_bottom
    if touch:
        for selector in ('.game-map-region-toggle', '.game-map-list-toggle'):
            assert 'Maplestory' in scope.locator(selector).evaluate('el => getComputedStyle(el).fontFamily')
    activate(list_toggle)
    expect(scope.get_by_role('region', name='학교 목록')).to_be_visible()
    opened_box = area.bounding_box()
    assert opened_box and all(abs(opened_box[key] - closed_box[key]) <= 1 for key in ('x', 'y', 'width', 'height')), f'Opening the list changed the map bounds: {closed_box}, {opened_box}'
    list_page = scope.locator('.game-map-list-page')
    expect(list_page).to_be_visible()
    if touch:
        assert 'Maplestory' in list_page.locator('.game-map-list').evaluate('el => getComputedStyle(el).fontFamily')
    if screenshot and touch and page.viewport_size['width'] == 360:
        page.screenshot(path=screenshot.parent.parent / 'mobile-list-full.png', animations='disabled')
    expect(area.locator('[data-map-scene]')).to_have_count(0)
    page_box = list_page.bounding_box()
    viewport_box = scope.locator('.game-map-service-viewport').bounding_box()
    assert page_box and viewport_box and all(abs(page_box[key] - viewport_box[key]) <= 1 for key in ('x', 'y', 'width', 'height')), 'List should fill the viewport'
    assert page_box['x'] <= opened_box['x'] + 1 and page_box['y'] <= opened_box['y'] + 1
    assert page_box['x'] + page_box['width'] >= opened_box['x'] + opened_box['width'] - 1
    assert page_box['y'] + page_box['height'] >= opened_box['y'] + opened_box['height'] - 1
    if touch:
        list_bar_box = scope.locator('.game-map-service-list').bounding_box()
        assert list_bar_box and abs((page_box['y'] + page_box['height']) - list_bar_box['y']) <= 2, (page_box, list_bar_box)
    assert list_page.evaluate('el => getComputedStyle(el).backgroundColor') == 'rgb(253, 245, 223)'
    assert list_page.locator('.game-map-list').evaluate('el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY == "auto"')
    activate(list_toggle)
    expect(scope.get_by_role('region', name='학교 목록')).to_have_count(0)
    assert abs(area.bounding_box()['height'] - closed_height) <= 1
    page.evaluate('document.fonts.ready')
    check_bubble_labels(area)
    def check_region_hint(first_action, first_line, second_action, second_line):
        expect(area.get_by_text(first_line)).to_be_visible()
        expect(area.get_by_text(second_line)).to_be_visible()
        hint_check = area.locator('[data-map-overlay]').evaluate('''overlay => {
            const rows = [...overlay.querySelectorAll('div.flex-col > span')].map(el => el.getBoundingClientRect());
            const actions = [...overlay.querySelectorAll('div.flex-col > span > span')];
            return {
                texts: actions.map(el => el.textContent),
                colors: actions.map(el => getComputedStyle(el).color),
                twoLines: rows.length === 2 && rows[1].top >= rows[0].bottom - 1 && rows.every(r => r.height <= 22),
            };
        }''')
        assert hint_check == {
            'texts': [first_action, second_action],
            'colors': ['rgb(154, 52, 18)', 'rgb(154, 52, 18)'],
            'twoLines': True,
        }, hint_check

    activate(area.get_by_role('button', name='충청 대학 28개, 충청 확대'))
    expect(area).to_have_attribute('data-region', '충청')
    if touch:
        check_region_hint('지역 탭', '지역 탭: 확대', '빈 곳 더블탭', '빈 곳 더블탭: 전체 지도')
    activate(area.get_by_role('button', name='대전 대학 6개, 대전 확대'))
    expect(area).to_have_attribute('data-region', '대전')
    if touch:
        check_region_hint('학교 탭', '학교 탭: 메뉴', '빈 곳 더블탭', '빈 곳 더블탭: 상위 지도')
        assert 'Maplestory' in area.locator('.game-map-pin-name').first.evaluate('el => getComputedStyle(el).fontFamily')
    expect(toggle).to_have_attribute('aria-expanded', 'false')
    if not touch:
        expect(toggle).to_be_focused()
    activate(toggle)
    expect(toggle).to_have_accessible_name('지역 숨기기')
    controls = toggle.get_attribute('aria-controls')
    expect(group).to_have_attribute('id', controls)
    expect(group.get_by_role('button')).to_have_count(10)
    assert 'plaque-wood' in group.get_by_role('button', name='제주', exact=True).get_attribute('class')
    assert 'plaque-parchment' in group.get_by_role('button', name='충북', exact=True).get_attribute('class')
    if screenshot and not touch and page.viewport_size['width'] == 1440:
        page.screenshot(path=screenshot.parent.parent / 'pc-accordion.png', animations='disabled')
    geometry = group.evaluate('''group => {
        const row = group.parentElement.querySelector('[data-testid="map-search-box"]').parentElement.getBoundingClientRect();
        const box = group.getBoundingClientRect();
        const toggle = group.parentElement.querySelector('.game-map-region-toggle').getBoundingClientRect();
        return {gap: box.top - row.bottom, rowRight: row.right, viewport: innerWidth, toggleHeight: toggle.height,
            overflow: [...group.querySelectorAll('button')].map(b => ({name: b.textContent, right: b.getBoundingClientRect().right - box.right})).filter(b => b.right > 0)};
    }''')
    assert geometry['gap'] <= 6 and geometry['rowRight'] <= geometry['viewport'] and geometry['toggleHeight'] >= 44 and not geometry['overflow'], geometry
    choose('전체')
    check_bubble_labels(area)
    if screenshot:
        page.screenshot(path=screenshot, animations='disabled')
    map_top = area.bounding_box()['y']
    search.fill('서울대학교')
    if not touch:
        expect(scope.get_by_test_id('map-search-status')).to_have_text('2개교')
        assert abs(area.bounding_box()['y'] - map_top) <= 1, 'Search feedback moved the map'
    choose('대전')
    expect(search).to_have_value('서울대학교')
    expect(toggle).to_have_accessible_description('현재 권역: 대전')
    choose('전체')
    expect(group).to_have_count(0)
    schools = scope.get_by_role('region', name='학교 목록')
    activate(schools.get_by_role('button', name='서울대학교', exact=True))
    expect(schools).to_have_count(0)
    expect(list_toggle).to_have_attribute('aria-expanded', 'false')
    expect(search).to_have_value('서울대학교')
    expect(area).to_have_attribute('data-region', '서울')
    expect(area.get_by_role('button', name='서울대학교 전국', exact=False)).to_have_attribute('aria-pressed', 'true')
    expect(page.get_by_test_id('visit-tag')).to_have_count(0)
    menu = page.get_by_role('region', name='서울대학교 학교 메뉴')
    expect(menu).to_be_visible()
    if screenshot and touch and page.viewport_size['width'] == 360:
        page.screenshot(path=screenshot.parent.parent / 'list-to-dropdown-mobile.png', animations='disabled')
    activate(menu.get_by_role('button', name='캠퍼스 방문'))
    expect(page.get_by_test_id('visit-tag')).to_be_visible()


def verify_motion(page, url, touch):
    # Record and pause only the transition under test, so assertions do not race its 300ms duration.
    page.add_init_script('''(() => {
        window.regionMotions = [];
        const animate = Element.prototype.animate;
        Element.prototype.animate = function(frames, options) {
            const animation = animate.call(this, frames, options);
            if (options?.id === 'map-region-motion') {
                animation.pause();
                animation.currentTime = 0;
                window.regionMotions.push(animation);
            }
            return animation;
        };
    })()''')
    page.route('**/api/v1/**', fixture)
    page.goto(url, wait_until='networkidle')
    scope = map_scope(page, touch)
    area = scope.get_by_test_id('map-area')
    toggle = scope.locator('.game-map-region-toggle')
    group = scope.get_by_role('group', name='권역 선택')
    search = scope.get_by_role('textbox', name='학교 검색')
    activate = (lambda button: button.tap()) if touch else (lambda button: button.press('Enter'))
    active_motions = '''scene => scene.getAnimations().filter(a => a.id === 'map-region-motion')'''
    scene = area.locator('[data-map-scene]')

    def choose(region):
        if toggle.get_attribute('aria-expanded') == 'false':
            activate(toggle)
        parent = {'대전': '충청', '경북': '경상'}.get(region)
        chip = group.get_by_role('button', name=region, exact=True)
        if parent and chip.count() == 0:
            activate(group.get_by_role('button', name=parent, exact=True))
        activate(chip)
        expect(area).to_have_attribute('data-region', region)

    def check_motion(horizontal, vertical, zoom):
        start = scene.evaluate(f'''el => ({active_motions})(el).map(a => {{
            const start = a.effect.getKeyframes()[0];
            const [x, y] = start.translate.split(' ').map(parseFloat);
            return {{x: Math.sign(x), y: Math.sign(y), zoom: Math.sign(Number(start.scale) - 1)}};
        }})''')
        assert len(start) == 1 and start[0]['zoom'] == zoom, start
        if horizontal is not None:
            assert start[0]['x'] == horizontal and start[0]['y'] == vertical, start
        assert page.evaluate("window.regionMotions.slice(0, -1).every(a => a.playState === 'idle')")
        assert search.evaluate("el => el.getAnimations().length === 0 && getComputedStyle(el).translate === 'none'")
        assert area.evaluate('el => el.querySelectorAll("[data-map-art]").length === 1'), 'Old scene must not remain interactive'
        assert page.evaluate("window.regionMotions.at(-1).effect.target.matches('[data-map-scene]')")

    assert scene.evaluate(f'el => ({active_motions})(el).length') == 0
    activate(area.get_by_role('button', name='충청 대학 28개, 충청 확대'))
    expect(area).to_have_attribute('data-region', '충청')
    check_motion(None, None, -1)
    activate(area.get_by_role('button', name='대전 대학 6개, 대전 확대'))
    expect(area).to_have_attribute('data-region', '대전')
    check_motion(None, None, -1)
    expect(area.get_by_role('button', name='KAIST 전국', exact=False)).to_have_count(1)
    expect(area.get_by_role('button', name='대전 대학 6개, 대전 확대')).to_have_count(0)
    if not touch:
        expect(toggle).to_be_focused()
        pin = area.get_by_role('button', name='KAIST 전국', exact=False)
        page.evaluate('document.fonts.ready')
        page.wait_for_timeout(300)  # Let ResizeObserver settle the newly mounted pin layout.
        original_position = pin.evaluate('pin => pin.style.left + "/" + pin.style.top')
        activate(pin)
        expect(pin).to_have_attribute('aria-pressed', 'true')
        expect(scope.get_by_role('button', name='선택한 학교 KAIST 메뉴', exact=True)).to_be_visible()
        selected_position = pin.evaluate('pin => pin.style.left + "/" + pin.style.top')
        assert selected_position == original_position, (original_position, selected_position)
    search.fill('KAIST')
    # Search opens the list view. Close it before measuring map-only transitions.
    activate(scope.locator('.game-map-list-toggle'))
    activate(toggle)
    choose('강원')
    check_motion(1, -1, 0)
    choose('대전')
    check_motion(None, None, -1)
    choose('전체')
    check_motion(1, 1, 1)
    # Let one transition play to its real resting state; keyframes must not keep a transform applied.
    assert scene.evaluate('''async el => {
        const animation = window.regionMotions.at(-1);
        animation.play();
        await animation.finished;
        return el.getAnimations().every(a => a.id !== 'map-region-motion') && getComputedStyle(el).translate === 'none';
    }'''), 'Map scene retained a finished transform'
    choose('경북')
    check_motion(None, None, -1)
    choose('전체')
    check_motion(-1, 1, 1)
    choose('제주')
    check_motion(-1, 1, -1)
    started = page.evaluate('window.regionMotions.length')
    choose('제주')
    assert page.evaluate('window.regionMotions.length') == started
    expect(search).to_have_value('KAIST')
    expect(toggle).to_have_attribute('aria-expanded', 'false')

    # Changing the OS setting cancels an in-flight effect, and subsequent changes are immediate.
    page.emulate_media(reduced_motion='reduce')
    page.wait_for_function("window.regionMotions.at(-1).playState === 'idle'")
    choose('대전')
    assert page.evaluate('window.regionMotions.length') == started
    assert scene.evaluate(f'el => ({active_motions})(el).length') == 0
    expect(area.get_by_role('button', name='KAIST 전국', exact=False)).to_have_count(1)
    if not touch:
        expect(area.get_by_role('button', name='KAIST 전국', exact=False)).to_have_attribute('aria-pressed', 'false')
        expect(scope.get_by_role('button', name='선택한 학교 KAIST 메뉴', exact=True)).to_have_count(0)


def verify_mobile_chrome_motion(page, url):
    """A show button appearing under the tapping finger must not immediately undo the hide."""
    page.route('**/api/v1/**', fixture)
    page.goto(url, wait_until='networkidle')
    map_scope(page, True)
    page.wait_for_timeout(700)
    search = page.locator('.game-mobile-map-search')
    area = page.get_by_test_id('map-area')
    start = search.bounding_box()['height']
    point = area.evaluate('''area => {
        const r = area.getBoundingClientRect();
        const x = r.left + 15, y = r.top + 15;
        const target = document.elementFromPoint(x, y);
        if (!target?.closest('[data-testid="map-area"]') || target.closest('button, a, [role="button"]')) throw Error('point is not blank');
        return {x, y};
    }''')
    page.touchscreen.tap(point['x'], point['y'])
    page.wait_for_timeout(120)
    middle = search.bounding_box()['height']
    assert 0 < middle < start, (start, middle)
    page.wait_for_timeout(400)
    show = page.get_by_role('button', name='검색·목록 보기')
    expect(show).to_be_visible()
    assert 'Maplestory' in show.evaluate('el => getComputedStyle(el).fontFamily')
    assert search.bounding_box()['height'] == 0
    before = show.bounding_box()
    area.locator('[data-cluster-region="제주"]').tap()
    expect(area).to_have_attribute('data-region', '제주')
    page.wait_for_timeout(100)
    assert area.locator('[data-map-scene]').evaluate('e => e.getAnimations().some(a => a.id === "map-region-motion")')
    middle = show.bounding_box()
    page.wait_for_timeout(400)
    after = show.bounding_box()
    assert before and middle and after
    assert all(abs(box[axis] - before[axis]) <= 1 for box in (middle, after) for axis in ('x', 'y', 'width', 'height')), (before, middle, after)
    print(f'R1 overlay positions: before={before} middle={middle} after={after}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--chromium')
    parser.add_argument('--out', type=Path)
    parser.add_argument('--motion', action='store_true', help='Also verify directional motion and interruption')
    args = parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium)
        try:
            for width, height, touch in ((1440, 900, False), (1024, 720, False), (320, 740, True), (360, 800, True), (667, 375, True)):
                page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=touch, reduced_motion='reduce')
                try:
                    verify(page, args.url, touch, args.out / f'{width}x{height}.png' if args.out else None)
                    print(f'PASS {width}×{height}: bubble labels, disclosure, focus, search and visit')
                finally:
                    page.close()
            if args.motion:
                page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, reduced_motion='no-preference')
                try:
                    verify_mobile_chrome_motion(page, args.url)
                    print('PASS 390×844: blank tap stays hidden through chrome animation')
                finally:
                    page.close()
                for width, height, touch in ((1440, 900, False), (320, 740, True)):
                    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=touch, reduced_motion='no-preference')
                    try:
                        verify_motion(page, args.url, touch)
                        print(f'PASS {width}×{height}: opposite directions, Chungcheong, rapid input and reduced motion')
                    finally:
                        page.close()
        finally:
            browser.close()


if __name__ == '__main__':
    main()
