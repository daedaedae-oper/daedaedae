import { SCHOOL_MAP_PRESENTATION } from '../src/data/schoolMapPresentation';
// SCRUM-162: the school map shows the server's ranks and scores on the frontend's marker layout, and a marker opens
// that school's visit screen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readJava } from './helpers/javaSource';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import { SCHOOL_ID, type SchoolId } from '../src/data/schoolIds';
import type { MyInfo } from '../src/api/users';
import type { MapUniversity } from '../src/api/map';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\/api\/mode\.ts$/.test(url)) return {
    format: 'module', source: 'export const API_MODE = "api"; export function selectByMode(impl) { return impl.api; }', shortCircuit: true,
  };
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
installDialogStub(dom.window);
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
// JSDOM's shared animation timer can retain a fake timer from the polling test.
let nextFrame = 0;
const cancelledFrames = new Set<number>();
dom.window.requestAnimationFrame = callback => {
  const id = ++nextFrame;
  queueMicrotask(() => { if (!cancelledFrames.delete(id)) callback(performance.now()); });
  return id;
};
dom.window.cancelAnimationFrame = id => { cancelledFrames.add(id); };

const { render, screen, cleanup, waitFor, fireEvent, within, act } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { MAP_UNIVERSITY_LIMIT } = await import('../src/api/map');
const { MockGameProvider } = await import('../src/hooks/useMockGame');
const { useApiMapSchools, toMapSchoolViews } = await import('../src/hooks/useMapSchools');
const { MapScreenPhone, INITIAL_MAP_CONTEXT } = await import('../src/components/MapScreenPhone');
const { isDropdownDismissEvent } = await import('../src/components/SchoolActionMenu');
type MapContext = import('../src/components/MapScreenPhone').MapContext;
const { WorkspaceMapSchoolList } = await import('../src/components/WorkspaceMapContents');
const { LoadNotice } = await import('../src/components/LoadNotice');
const { REAL_UNIVERSITIES } = await import('../src/data/universitiesData');
const { ADMINISTRATIVE_REGIONS, schoolsInAdministrativeRegion, parentMapRegion, childMapRegions, BROAD_MAP_REGIONS } = await import('../src/data/schoolAdministrativeRegion');
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) { for (const mutation of client.getMutationCache().getAll()) mutation.destroy(); client.clear(); } });
after(() => { assets.deregister(); dom.window.close(); });

const ME: MyInfo = {
  id: 10, nickname: '지도학생', email: 'map@hanyang.ac.kr', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: SCHOOL_ID.hanyang, name: '한양대학교', logoUrl: null }, department: { id: 7, name: '컴퓨터소프트웨어학부' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 30, totalAttackScore: 0,
};
const entry = (rank: number, universityId: number, totalScore: number, logoUrl: string | null = null): MapUniversity => ({
  rank, universityId, name: REAL_UNIVERSITIES.find((u) => u.id === universityId)?.name ?? `서버학교${universityId}`,
  logoUrl, totalScore, libraries: [],
});
// Ties share rank 2; the server's 1st place is not the mock's; 9999 has no directory row.
const SERVER: MapUniversity[] = [
  entry(1, SCHOOL_ID.chonnam, 900, 'https://cdn.example/chonnam.png'),
  entry(2, SCHOOL_ID.hanyang, 500),
  entry(2, SCHOOL_ID.dgist, 500),
  entry(4, 9999, 100),
];
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '성공', data }), { status: 200 });
const fail = (status: number, code: string, message: string) => new Response(JSON.stringify({ code, message, data: null }), { status });

let map: ReturnType<typeof useApiMapSchools>;
let mapContext: unknown;
function Probe({ onSelect, embedded, visitBlocked, collapsibleChrome, allianceActionsEnabled, focus }: { onSelect: (id: SchoolId) => void; embedded?: boolean; visitBlocked?: string; collapsibleChrome?: boolean; allianceActionsEnabled?: boolean; focus?: SchoolId }) {
  // Like App: the map state lives outside, here with a focus request from another screen
  const [context, setContext] = React.useState<MapContext>({ ...INITIAL_MAP_CONTEXT, focusSchoolId: focus });
  mapContext = context;
  map = useApiMapSchools();
  if (map.status !== 'ready') {
    return React.createElement(LoadNotice, { status: map.status, name: '학교 지도', failureDetail: map.failureDetail, onRetry: map.retry });
  }
  return React.createElement(MapScreenPhone, { onSelectSchool: onSelect, panel: embedded ? { onVisit: onSelect, visitBlocked } : undefined, collapsibleChrome, allianceActionsEnabled,
    ...(focus === undefined ? {} : { context, onContextChange: setContext }) });
}
function mount({ signedIn = true, embedded, visitBlocked, collapsibleChrome, allianceActionsEnabled, respond, focus }: {
  signedIn?: boolean; embedded?: boolean; visitBlocked?: string; collapsibleChrome?: boolean; allianceActionsEnabled?: boolean; respond?: (url: URL, n: number) => Response | undefined; focus?: SchoolId;
} = {}) {
  const calls: Array<{ path: string; auth: string | null }> = [];
  const selected: SchoolId[] = [];
  let mapCalls = 0;
  const client = createApiClient({ fetch: (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    calls.push({ path: `${url.pathname}${url.search}`, auth: new Headers(init?.headers).get('Authorization') });
    if (url.pathname.endsWith('/map/universities')) mapCalls += 1;
    const custom = respond?.(url, mapCalls);
    if (custom) return custom;
    if (url.pathname.endsWith('/map/universities')) return ok(SERVER);
    if (url.pathname.endsWith('/users/me')) return ok(ME);
    throw new Error(`Unexpected path: ${url.pathname}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } });
  if (signedIn) { client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, ME); }
  render(React.createElement(MockGameProvider, null,
    React.createElement(ApiProvider, { client, queryClient, children: React.createElement(Probe, { embedded, visitBlocked, collapsibleChrome, allianceActionsEnabled, focus, onSelect: (id: SchoolId) => selected.push(id) }) })));
  return { calls, selected };
}
const mapArea = () => screen.getByTestId('map-area');
const openList = () => {
  const toggle = screen.getByRole('button', { name: /^학교 목록 (펼치기|접기)/ });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
};
const actionBar = () => screen.getByRole('region', { name: '지도 조작 안내' });
const pickRegion = (name: string) => {
  const toggle = screen.getByRole('button', { name: /^지역 (선택하기|숨기기)$/ });
  if (toggle.getAttribute('aria-expanded') === 'false') fireEvent.click(toggle);
  const group = () => screen.getByRole('group', { name: '권역 선택' });
  const parent = parentMapRegion(name);
  if (parent !== '전체' && !within(group()).queryByRole('button', { name })) fireEvent.click(within(group()).getByRole('button', { name: parent }));
  fireEvent.click(within(group()).getByRole('button', { name }));
};

test('서비스 지도 보기 버튼은 애니메이션 장면 밖에 있다', async () => {
  mount({ collapsibleChrome: true });
  await waitFor(() => assert.equal(map.status, 'ready'));
  const area = mapArea();
  // JSDOM does not implement PointerEvent or layout; provide stable coordinates outside its zero-sized overlays.
  const pointer = (type: string) => {
    const event = new dom.window.MouseEvent(type, { bubbles: true, clientX: 100, clientY: 100 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(area, event);
  };
  pointer('pointerdown'); pointer('pointerup');
  const show = screen.getByRole('button', { name: '검색·목록 보기' });
  assert.ok(area.querySelector('[data-map-scene]'));
  assert.equal(show.closest('[data-map-scene]') === null, true);
  assert.equal(show.parentElement === area, true);
});

test('모바일 빈 곳 터치는 열린 메뉴만 닫고 다음 터치에서 크롬을 숨긴다', async () => {
  mount({ collapsibleChrome: true });
  const card = await screen.findByRole('group', { name: '전국 TOP 3' });
  const top = within(card).getByRole('button', { name: '전남대학교 전국 1위' });
  fireEvent.click(top);
  assert.ok(screen.getByRole('region', { name: '전남대학교 학교 메뉴' }));
  const pointer = (type: string) => {
    const event = new dom.window.MouseEvent(type, { bubbles: true, clientX: 100, clientY: 100 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(mapArea(), event);
  };
  pointer('pointerdown'); pointer('pointerup');
  assertAbsent(screen.queryByRole('region', { name: '전남대학교 학교 메뉴' }));
  assertAbsent(screen.queryByRole('button', { name: '검색·목록 보기' }));
  pointer('pointerdown'); pointer('pointerup');
  assert.ok(screen.getByRole('button', { name: '검색·목록 보기' }));
});

test('지역 지도에서 열린 메뉴를 닫는 첫 빈 곳 터치는 지연 타이머 뒤에도 크롬을 숨기지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  mount({ collapsibleChrome: true });
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(10); });
  screen.getByRole('group', { name: '전국 TOP 3' });
  pickRegion('서울');
  const pin = within(mapArea()).getByRole('button', { name: /서울대학교/ });
  fireEvent.click(pin);
  assert.ok(screen.getByRole('region', { name: '서울대학교 학교 메뉴' }));
  const dispatch = (type: string) => {
    const event = new dom.window.MouseEvent(type, { bubbles: true, clientX: 100, clientY: 100 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(mapArea(), event);
    return event;
  };
  const firstDown = dispatch('pointerdown');
  dispatch('pointerup');
  assert.equal(isDropdownDismissEvent(firstDown), true);
  await act(async () => { t.mock.timers.tick(400); });
  assertAbsent(screen.queryByRole('region', { name: '서울대학교 학교 메뉴' }));
  assertAbsent(screen.queryByRole('button', { name: '검색·목록 보기' }));
  const secondDown = dispatch('pointerdown');
  dispatch('pointerup');
  assert.equal(isDropdownDismissEvent(secondDown), false);
  await act(async () => { t.mock.timers.tick(400); });
  assert.ok(screen.getByRole('button', { name: '검색·목록 보기' }));
});

test('지도는 5초마다 재조회하여 변경된 순위와 점수를 표시한다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = mount({ embedded: true, respond: (url, n) => url.pathname.endsWith('/map/universities') && n > 1
    ? ok([entry(1, SCHOOL_ID.hanyang, 9876), entry(2, SCHOOL_ID.chonnam, 900)]) : undefined });
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(10); });
  assert.equal(f.calls.filter((call) => call.path.includes('/map/universities')).length, 1);
  assert.equal(screen.getByTestId('my-school-tag').textContent, '내 학교 한양대 · 2위');
  await act(async () => { t.mock.timers.tick(5000); await new Promise<void>((resolve) => setImmediate(resolve)); });
  for (let i = 0; i < 12; i++) await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(10); });
  assert.equal(f.calls.filter((call) => call.path.includes('/map/universities')).length, 2);
  assert.equal(screen.getByTestId('my-school-tag').textContent, '내 학교 한양대 · 1위');
  // The TOP 3 card names schools and ranks only; selecting it reveals the polled score in the action bar.
  fireEvent.click(within(screen.getByRole('group', { name: '전국 TOP 3' })).getByRole('button', { name: '한양대학교 전국 1위' }));
  assert.ok(within(actionBar()).getByText('1위 · 9,876점'));
  pickRegion('서울');
  assert.equal(mapArea().getAttribute('data-region'), '서울');
  assert.equal(within(mapArea()).getByRole('button', { name: '한양대학교 전국 1위' }).getAttribute('aria-pressed'), 'true');
});

test('서버 순위·점수를 학교 디렉터리에 덮어쓰고, 응답에 없는 학교는 0점 공동 최하위로 둔다', () => {
  const views = toMapSchoolViews(SERVER, SCHOOL_ID.hanyang);
  assert.equal(views.length, REAL_UNIVERSITIES.length, '144개교 모두 학교 목록에 남는다');
  assert.ok(views.every(school => school.badgeColor === SCHOOL_MAP_PRESENTATION[school.id]?.color), '서비스 지도 배지에 게임용 색상을 적용한다');
  assert.ok(!views.some((school) => school.id === 9999), '배치 좌표가 없는 서버 학교는 빠진다');
  assert.deepEqual(views.slice(0, 3).map((s) => [s.id, s.rank, s.score, s.isTop3]), [
    [SCHOOL_ID.chonnam, 1, 900, true],
    [SCHOOL_ID.hanyang, 2, 500, true],
    [SCHOOL_ID.dgist, 2, 500, true],
  ]);
  assert.equal(views[0].logoUrl, 'https://cdn.example/chonnam.png');
  const unranked = views.find((school) => school.id === SCHOOL_ID.snu)!;
  assert.deepEqual([unranked.rank, unranked.score, unranked.isTop3, unranked.logoUrl], [SERVER.length + 1, 0, false, null]);
  assert.deepEqual(views.filter((school) => school.isMySchool).map((school) => school.id), [SCHOOL_ID.hanyang]);
  assert.ok(toMapSchoolViews(SERVER, null).every((school) => !school.isMySchool), '로그인 전에는 내 학교가 없다');
  assert.ok(toMapSchoolViews([], null).every((school) => !school.isTop3 && school.rank === 1 && school.score === 0), '점수가 하나도 없으면 TOP 3도 없다');
});

test('지도는 300개까지 익명 조회하고, 서버 순위로 TOP 3·내 학교를 그리며, 마커 선택이 그 학교를 연다', async () => {
  const f = mount();
  await waitFor(() => assert.equal(map.status, 'ready'));
  assert.deepEqual(f.calls, [{ path: `/api/v1/map/universities?limit=${MAP_UNIVERSITY_LIMIT}`, auth: null }]);
  assert.equal(screen.getByTestId('my-school-tag').textContent, '내 학교 한양대 · 2위');
  const ribbons = Array.from(mapArea().querySelectorAll('[data-top-rank]')).map((node) => node.getAttribute('data-top-rank'));
  assert.deepEqual(ribbons, ['1', '2', '2']);
  openList();
  const list = screen.getByRole('list', { name: '학교 목록' });
  assert.equal(within(list).getByText('전남대학교').closest('li')?.getAttribute('data-school-id'), String(SCHOOL_ID.chonnam));
  fireEvent.click(within(list).getByRole('button', { name: '전남대학교' }));
  assert.equal(mapArea().getAttribute('data-region'), '광주');
  assert.equal(within(mapArea()).getByRole('button', { name: '전남대학교 전국 1위' }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(f.selected, []);
  const menu = await screen.findByRole('region', { name: '전남대학교 학교 메뉴' });
  fireEvent.click(within(menu).getByRole('button', { name: '캠퍼스 방문' }));
  assert.deepEqual(f.selected, [SCHOOL_ID.chonnam]);
});

test('조작 바에는 햄버거 메뉴 버튼을 두고 목록 행 방문 버튼은 아이콘을 유지한다', async () => {
  mount({ embedded: true });
  const card = await screen.findByRole('group', { name: '전국 TOP 3' });
  fireEvent.click(within(card).getByRole('button', { name: '전남대학교 전국 1위' }));
  assertAbsent(within(actionBar()).queryByRole('button', { name: '선택한 학교 전남대학교 방문' }));
  const menuButton = within(actionBar()).getByRole('button', { name: '선택한 학교 전남대학교 메뉴' });
  assert.ok(menuButton.querySelector('svg') !== null);
  cleanup();

  const school = toMapSchoolViews(SERVER, SCHOOL_ID.hanyang).find(item => item.id === SCHOOL_ID.chonnam)!;
  render(React.createElement(WorkspaceMapSchoolList, {
    schools: [school], selectedSchoolId: school.id, query: '', onSelect: () => {}, onVisit: () => {},
    revealMarker: 0, serviceLayout: false,
  }));
  const rowButton = screen.getByRole('button', { name: '전남대학교 방문' });
  assert.ok(rowButton.querySelector('svg') !== null);
});

test('서비스 권역 선택은 대권역과 세부 지역으로 이동하고 최종 선택하면 접힌다', async () => {
  mount();
  const toggle = await screen.findByRole('button', { name: '지역 선택하기' });
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '학교 검색' });
  const group = () => screen.getByRole('group', { name: '권역 선택' });
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assertAbsent(screen.queryByRole('group', { name: '권역 선택' }));
  const bucket = within(mapArea()).getByRole('button', { name: '충청 대학 28개, 충청 확대' });
  fireEvent.click(bucket);
  assertSameNode(document.activeElement, toggle);
  assert.equal(mapArea().getAttribute('data-region'), '충청');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  fireEvent.click(within(mapArea()).getByRole('button', { name: '대전 대학 6개, 대전 확대' }));
  assert.equal(mapArea().getAttribute('data-region'), '대전');
  fireEvent.change(input, { target: { value: 'KAIST' } });
  fireEvent.click(toggle);
  assert.equal(toggle.getAttribute('aria-controls'), group().id);
  assert.equal(within(group()).getAllByRole('button').length, 10);
  assert.equal(within(group()).getByRole('button', { name: '제주' }).classList.contains('plaque-wood'), true);
  assert.equal(within(group()).getByRole('button', { name: '충북' }).classList.contains('plaque-parchment'), true);
  assert.equal(within(group()).getByRole('button', { name: '대전' }).classList.contains('plaque-yellow'), true);
  assertAbsent(within(group()).queryByRole('button', { name: '세종' }));
  fireEvent.click(within(group()).getByRole('button', { name: '전체' }));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  fireEvent.click(toggle);
  assert.equal(within(group()).getAllByRole('button').length, 7);
  fireEvent.click(within(group()).getByRole('button', { name: '수도권' }));
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(mapArea().getAttribute('data-region'), '수도권');
  fireEvent.click(within(group()).getByRole('button', { name: '서울' }));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(mapArea().getAttribute('data-region'), '서울');
  pickRegion('대전');
  assert.equal(input.value, 'KAIST');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  fireEvent.click(screen.getByRole('button', { name: /^학교 목록 접기/ }));
  const marker = within(mapArea()).getByRole('button', { name: /^KAIST 전국/ });
  fireEvent.click(marker);
  assert.equal(marker.getAttribute('aria-pressed'), 'true');
  assert.ok(screen.getByRole('region', { name: 'KAIST 학교 메뉴' }));
  assertAbsent(screen.queryByRole('region', { name: '지도 조작 안내' }));
});

test('PC 목록 선택은 상세 지역으로 이동하고 검색·선택 상태와 명시적 방문을 유지한다', async () => {
  const { selected } = mount({ embedded: true });
  const toggle = await screen.findByRole('button', { name: '지역 선택하기' });
  const name = '서울대학교';
  const list = () => screen.getByRole('region', { name: '학교 목록' });
  openList();
  fireEvent.click(within(list()).getByRole('button', { name }));
  assert.deepEqual(selected, []);
  assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
  assert.equal(mapArea().getAttribute('data-region'), '서울');
  assert.equal(within(mapArea()).getByRole('button', { name: /^서울대학교 전국/ }).getAttribute('aria-pressed'), 'true');
  assert.ok(within(actionBar()).getByText('5위 · 0점'));
  openList();
  assert.equal(within(list()).getByRole('button', { name }).getAttribute('aria-pressed'), 'true');
  assertAbsent(within(list()).queryByRole('button', { name: `${name} 방문` }));
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '학교 검색' });
  fireEvent.change(input, { target: { value: name } });
  fireEvent.click(toggle);
  const chip = (region: string) => within(screen.getByRole('group', { name: '권역 선택' })).getByRole('button', { name: region });
  fireEvent.click(chip('제주'));
  assert.equal(screen.getByTestId('map-search-status').textContent, '검색 결과 없음');
  assertAbsent(screen.queryByText('선택 학교가 검색 결과에 없습니다.'));
  assertAbsent(within(actionBar()).queryByRole('button', { name: `선택한 학교 ${name} 메뉴` }));
  pickRegion('전체');
  fireEvent.click(within(list()).getByRole('button', { name }));
  await screen.findByRole('region', { name: `${name} 학교 메뉴` });
  fireEvent.click(within(screen.getByRole('region', { name: `${name} 학교 메뉴` })).getByRole('button', { name: '캠퍼스 방문' }));
  assert.deepEqual(selected, [SCHOOL_ID.snu]);
  pickRegion('전체');
  fireEvent.change(input, { target: { value: 'KAIST' } });
  fireEvent.click(within(list()).getByRole('button', { name: 'KAIST' }));
  assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
  assert.equal(mapArea().getAttribute('data-region'), '대전');
  assert.equal(within(mapArea()).getByRole('button', { name: /^KAIST 전국/ }).getAttribute('aria-pressed'), 'true');
});

test('다른 화면에서 학교를 지정해 열면 목록에서 고른 것처럼 그 학교를 선택하고 그 지역으로 지도를 옮긴다', async () => {
  const { selected } = mount({ focus: SCHOOL_ID.snu, embedded: true });
  await waitFor(() => assert.equal(mapArea().getAttribute('data-region'), '서울'));
  assert.equal(within(mapArea()).getByRole('button', { name: /^서울대학교 전국/ }).getAttribute('aria-pressed'), 'true');
  assert.ok(within(actionBar()).getByRole('button', { name: '선택한 학교 서울대학교 메뉴' }));
  assert.deepEqual(selected, [], '선택만 하고 방문하지 않는다');
  assert.equal((mapContext as { focusSchoolId?: SchoolId }).focusSchoolId, undefined, '한 번 처리한 요청은 지운다');
});

// Plan §5-2: TOP 3 names sit in a fixed card; the map keeps only decorative medal dots that never take a click.
test('서비스 전국 지도는 TOP 3를 고정 카드와 메달 점으로 나누고, 카드 항목은 학교를 선택한다', async () => {
  const { selected } = mount();
  const card = await screen.findByRole('group', { name: '전국 TOP 3' });
  assert.deepEqual(within(card).getAllByRole('button').map(node => node.getAttribute('aria-label')),
    ['전남대학교 전국 1위', '한양대학교 전국 2위', 'DGIST 전국 2위']);
  const dots = screen.getByTestId('map-top3-dots');
  assert.equal(dots.getAttribute('aria-hidden'), 'true');
  assert.match(dots.className, /pointer-events-none/);
  assert.deepEqual([...dots.querySelectorAll<HTMLElement>('[data-top3-dot]')].map(node => node.dataset.top3Dot), ['1', '2', '2']);
  assert.deepEqual([...dots.querySelectorAll<HTMLElement>('[data-top3-dot]')].map(node => node.dataset.top3Region), ['호남', '수도권', '영남']);
  assert.equal(mapArea().querySelectorAll('[data-top-rank]').length, 3, '리본 없이 카드 항목만 TOP 3 표시를 가진다');
  const top = within(card).getByRole('button', { name: 'DGIST 전국 2위' });
  fireEvent.click(top);
  assert.deepEqual(selected, []);
  assert.equal(top.getAttribute('aria-expanded'), 'true');
  assert.ok(screen.getByRole('region', { name: 'DGIST 학교 메뉴' }));
  fireEvent.click(top);
  assertAbsent(screen.queryByRole('region', { name: 'DGIST 학교 메뉴' }));
  fireEvent.click(top);
  fireEvent.click(within(screen.getByRole('region', { name: 'DGIST 학교 메뉴' })).getByRole('button', { name: '캠퍼스 방문' }));
  assert.deepEqual(selected, [SCHOOL_ID.dgist]);
  pickRegion('광주');
  assertAbsent(screen.queryByRole('group', { name: '전국 TOP 3' }), '지역 지도에는 카드가 없다');
});

test('전국 지도 같은 대권역의 순위 메달은 지역 버블 위에 나란히 배치한다', async () => {
  mount({ respond: url => url.pathname.endsWith('/map/universities') ? ok([
    entry(1, SCHOOL_ID.snu, 300), entry(2, SCHOOL_ID.hanyang, 200), entry(3, SCHOOL_ID.korea, 100),
  ]) : undefined });
  await screen.findByRole('group', { name: '전국 TOP 3' });
  const medals = [...screen.getByTestId('map-top3-dots').querySelectorAll<HTMLElement>('[data-top3-dot]')];
  assert.deepEqual(medals.map(node => node.dataset.top3Region), ['수도권', '수도권', '수도권']);
  assert.equal(new Set(medals.map(node => node.style.translate)).size, 3);
  assert.equal(mapArea().querySelector('[data-cluster-region="수도권"]')?.getAttribute('data-has-top3'), 'true');
  assert.equal(new Set(medals.map(node => node.parentElement?.style.left)).size, 1);
  assert.equal(new Set(medals.map(node => node.parentElement?.style.top)).size, 1);
});

test('PC 전국 지도의 TOP 3 카드 항목은 방문하지 않고 하단에 학교를 선택한다', async () => {
  const { selected } = mount({ embedded: true });
  const card = await screen.findByRole('group', { name: '전국 TOP 3' });
  assertAbsent(mapArea().querySelector('.game-map-pin-rank'), '전국 지도에 순위 핀을 따로 그리지 않는다');
  fireEvent.click(within(card).getByRole('button', { name: '한양대학교 전국 2위' }));
  assert.deepEqual(selected, []);
  assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
  assert.ok(within(actionBar()).getByRole('button', { name: '선택한 학교 한양대학교 메뉴' }));
});

// Plan §5-3 and §5-5. performance.now is stubbed so the guard after a region change is deterministic.
function regionClock(t: { mock: { method: (object: object, name: string, impl: () => number) => unknown } }) {
  let now = 10_000;
  t.mock.method(performance, 'now', () => now);
  return { advance: (ms: number) => { now += ms; } };
}

test('PC 지역 지도에서 한 번 클릭하면 메뉴가 열리고, 방문 차단 시 메뉴의 방문이 비활성화된다', async (t) => {
  const clock = regionClock(t);
  const { selected } = mount({ embedded: true });
  await screen.findByRole('group', { name: '전국 TOP 3' });
  pickRegion('광주');
  clock.advance(1000);
  const marker = within(mapArea()).getByRole('button', { name: '전남대학교 전국 1위' });
  fireEvent.click(marker);
  assert.deepEqual(selected, [], '한 번 클릭은 방문하지 않는다');
  const menu = screen.getByRole('region', { name: '전남대학교 학교 메뉴' });
  assert.equal(marker.getAttribute('aria-expanded'), 'true');
  assert.equal(marker.getAttribute('aria-controls'), menu.id);
  fireEvent.click(marker);
  assertAbsent(screen.queryByRole('region', { name: '전남대학교 학교 메뉴' }));
  fireEvent.click(marker);
  const other = [...mapArea().querySelectorAll<HTMLButtonElement>('button[data-school-id]')].find(node => node !== marker);
  assert.ok(other);
  fireEvent.click(other);
  assertAbsent(screen.queryByRole('region', { name: '전남대학교 학교 메뉴' }));
  assert.equal(other.getAttribute('aria-pressed'), 'true');
  assert.equal(other.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(selected, []);
  assert.equal(mapArea().getAttribute('data-region'), '광주');
  cleanup();

  const blocked = mount({ embedded: true, visitBlocked: '아이템 구매 처리가 끝난 뒤 방문할 수 있습니다.' });
  await screen.findByRole('group', { name: '전국 TOP 3' });
  pickRegion('광주');
  clock.advance(1000);
  const again = within(mapArea()).getByRole('button', { name: '전남대학교 전국 1위' });
  fireEvent.click(again);
  const blockedMenu = screen.getByRole('region', { name: '전남대학교 학교 메뉴' });
  const blockedVisit = within(blockedMenu).getByRole<HTMLButtonElement>('button', { name: '캠퍼스 방문' });
  assert.equal(blockedVisit.disabled, true);
  fireEvent.click(blockedVisit);
  assert.deepEqual(blocked.selected, []);
  assert.ok(within(actionBar()).getByText('아이템 구매 처리가 끝난 뒤 방문할 수 있습니다.'));
});

test('지역 지도 빈 곳 더블 클릭은 전체 지도로 돌아가고, 전국 지도와 지역 전환 직후는 무시한다', async (t) => {
  const clock = regionClock(t);
  mount({ embedded: true });
  await screen.findByRole('group', { name: '전국 TOP 3' });
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '학교 검색' });
  fireEvent.change(input, { target: { value: '전남' } });
  fireEvent.click(screen.getByRole('button', { name: /^학교 목록 접기/ }));
  fireEvent.doubleClick(mapArea());
  assert.equal(mapArea().getAttribute('data-region'), '전체', '전국 지도에서는 아무 일도 없다');

  // A bubble double click: its first click zooms in, and the second lands on the zoomed map.
  fireEvent.click(within(mapArea()).getByRole('button', { name: /^호남 대학 .*호남 확대$/ }));
  clock.advance(500);
  fireEvent.click(within(mapArea()).getByRole('button', { name: /^광주 대학 .*광주 확대$/ }));
  clock.advance(200);
  fireEvent.doubleClick(mapArea());
  assert.equal(mapArea().getAttribute('data-region'), '광주', '지역 전환 직후의 더블 클릭은 무시한다');

  clock.advance(400);
  fireEvent.doubleClick(mapArea());
  assert.equal(mapArea().getAttribute('data-region'), '호남');
  clock.advance(500);
  fireEvent.doubleClick(mapArea());
  assert.equal(mapArea().getAttribute('data-region'), '전체');
  assert.equal(input.value, '전남', '전체를 고른 것처럼 검색어를 유지한다');
  assert.equal(screen.getByRole('button', { name: '지역 선택하기' }).getAttribute('aria-expanded'), 'false');

  pickRegion('대전');
  clock.advance(1000);
  fireEvent.doubleClick(mapArea().querySelector('[data-map-scene]') ?? mapArea());
  assert.equal(mapArea().getAttribute('data-region'), '충청', '대전 지도는 충청으로 돌아간다');
});

test('모바일 지역 지도는 빈 곳 두 번 탭으로 전체로 돌아가고, 떨어진 두 탭·느린 두 탭·학교 탭은 세지 않는다', async (t) => {
  const clock = regionClock(t);
  const { selected } = mount();
  await screen.findByRole('group', { name: '전국 TOP 3' });
  pickRegion('광주');
  clock.advance(1000);
  const tap = (target: Element, x: number, y: number) => {
    fireEvent.pointerDown(target, { pointerType: 'touch', clientX: x, clientY: y });
    fireEvent.pointerUp(target, { pointerType: 'touch', clientX: x, clientY: y });
  };
  tap(mapArea(), 100, 100);
  clock.advance(100);
  tap(mapArea(), 160, 100);
  // A browser may still send dblclick for touch; only the tap rule above decides.
  fireEvent.doubleClick(mapArea());
  assert.equal(mapArea().getAttribute('data-region'), '광주', '24px보다 떨어진 두 탭');
  clock.advance(400);
  tap(mapArea(), 160, 100);
  assert.equal(mapArea().getAttribute('data-region'), '광주', '300ms보다 느린 두 탭');
  clock.advance(100);
  tap(within(mapArea()).getByRole('button', { name: '전남대학교 전국 1위' }), 160, 100);
  assert.equal(mapArea().getAttribute('data-region'), '광주', '학교 탭은 두 번째 탭이 아니다');
  assert.equal(selected.length, 0, 'pointer 이벤트만으로는 학교를 열지 않는다');
  clock.advance(500);
  tap(mapArea(), 100, 100);
  clock.advance(150);
  tap(mapArea(), 110, 105);
  assert.equal(mapArea().getAttribute('data-region'), '호남');
  clock.advance(1000);
  tap(mapArea(), 100, 100);
  clock.advance(150);
  tap(mapArea(), 110, 105);
  assert.equal(mapArea().getAttribute('data-region'), '전체');
});

test('모바일 서비스 지역 지도의 조작 안내는 2줄로 고정되고 동작 문구에 딥 테라코타 강조색을 쓴다', async () => {
  mount();
  await screen.findByRole('group', { name: '전국 TOP 3' });

  const assertTwoLineHint = (firstLine: string, firstAction: string, secondLine: string, secondAction: string) => {
    const overlay = mapArea().querySelector('[data-map-overlay]');
    assert.ok(overlay, '모바일 지역 지도는 조작 안내 오버레이를 보여 준다');
    const rows = [...overlay.querySelectorAll('div.flex-col > span')];
    assert.deepEqual(rows.map((row) => row.textContent?.trim()), [firstLine, secondLine]);
    assert.equal(rows[0].querySelector('span.text-\\[\\#9a3412\\]')?.textContent, firstAction);
    assert.equal(rows[1].querySelector('span.text-\\[\\#9a3412\\]')?.textContent, secondAction);
  };

  pickRegion('충청');
  assertTwoLineHint('지역 탭: 확대', '지역 탭', '빈 곳 더블탭: 전체 지도', '빈 곳 더블탭');

  pickRegion('대전');
  assertTwoLineHint('학교 탭: 메뉴', '학교 탭', '빈 곳 더블탭: 상위 지도', '빈 곳 더블탭');
});

// 4xx is not retried by the query client (queryClient.ts), so the failure shows at once.
test('지도 조회가 실패하면 서버 문구와 다시 시도를 보이고, 다시 시도로 회복한다', async () => {
  mount({ signedIn: false, respond: (url, n) => (url.pathname.endsWith('/map/universities') && n === 1 ? fail(400, 'INVALID_INPUT', '지도 조회 조건이 올바르지 않습니다.') : undefined) });
  await waitFor(() => assert.equal(map.status, 'failed'));
  assert.match(document.body.textContent ?? '', /지도 조회 조건이 올바르지 않습니다/);
  fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }));
  await waitFor(() => assert.equal(map.status, 'ready'));
  assertAbsent(screen.queryByTestId('my-school-tag'), '로그인 전에는 내 학교 표시가 없다');
});

test('계약 센서: 지도 DTO 필드와 경로·상한이 백엔드와 같고, 지도 화면은 모드별 훅을 쓴다', () => {
  const root = new URL('../../src/main/java/com/back/nbe1214finalsour/domain/university/', import.meta.url);
  const dto = readJava(new URL('dto/UniversityMapResponse.java', root));
  const fields = [...dto.matchAll(/^\s+(?:long|String|List<LibraryCoordinate>)\s+(\w+)/gm)].map((match) => match[1]);
  assert.deepEqual(fields, ['rank', 'universityId', 'name', 'logoUrl', 'totalScore', 'libraries']);
  const coordinate = readJava(new URL('dto/LibraryCoordinate.java', root));
  assert.deepEqual([...coordinate.matchAll(/BigDecimal\s+(\w+)/g)].map((match) => match[1]), ['latitude', 'longitude']);
  const controller = readJava(new URL('controller/UniversityMapController.java', root));
  assert.match(controller, /@RequestMapping\("\/api\/v1\/map"\)/);
  assert.match(controller, /@GetMapping\("\/universities"\)/);
  assert.match(controller, /implements UniversityMapApiDocs/);
  assert.match(readJava(new URL('controller/docs/UniversityMapApiDocs.java', root)), new RegExp(`@Max\\(${MAP_UNIVERSITY_LIMIT}\\)`));
  const phone = readFileSync(new URL('../src/components/MapScreenPhone.tsx', import.meta.url), 'utf8');
  assert.match(phone, /useMapSchools\(\)/);
  assert.doesNotMatch(phone, /useSchoolViews\(/);
});


test('서비스 PC·모바일 지도는 16개 시·도의 모든 공개 대학 마커를 표시한다', async () => {
  for (const embedded of [false, true]) {
    const { selected } = mount({ embedded });
    await screen.findByRole('group', { name: '전국 TOP 3' });
    assert.deepEqual([...mapArea().querySelectorAll<HTMLElement>('[data-cluster-region]')].map(node => node.dataset.clusterRegion), BROAD_MAP_REGIONS);
    for (const broad of BROAD_MAP_REGIONS.filter(region => childMapRegions(region).length > 0)) {
      pickRegion(broad);
      assert.deepEqual([...mapArea().querySelectorAll<HTMLElement>('[data-cluster-region]')].map(node => node.dataset.clusterRegion).sort(), [...childMapRegions(broad)].sort());
      assert.equal(mapArea().querySelectorAll('button[data-school-id]').length, 0);
    }
    for (const region of ADMINISTRATIVE_REGIONS.filter(region => region !== '세종')) {
      pickRegion(region);
      const expected = schoolsInAdministrativeRegion(REAL_UNIVERSITIES, region).map(school => school.id).sort((a, b) => a - b);
      const markers = [...mapArea().querySelectorAll<HTMLElement>('button[data-school-id]')].map(node => Number(node.dataset.schoolId)).sort((a, b) => a - b);
      assert.deepEqual(markers, expected, `${embedded ? 'PC' : '모바일'} ${region}`);
    }
    pickRegion('강원');
    const marker = within(mapArea()).getByRole('button', { name: /^한국폴리텍대학 전국/ });
    fireEvent.click(marker);
    assert.deepEqual(selected, []);
    assert.ok(screen.getByRole('region', { name: '한국폴리텍대학 학교 메뉴' }));
    fireEvent.click(marker);
    assertAbsent(screen.queryByRole('region', { name: '한국폴리텍대학 학교 메뉴' }));
    assert.deepEqual(selected, []);
    cleanup();
  }
});


test('서비스 PC·모바일 목록은 지도와 교체되며 학교 선택 즉시 상세 지도와 방문 버튼을 복원한다', async () => {
  for (const embedded of [true, false]) {
    const { selected } = mount({ embedded });
    const card = await screen.findByRole('group', { name: '전국 TOP 3' });
    const toggle = () => screen.getByRole('button', { name: /^학교 목록 (펼치기|접기)/ });
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
    const area = mapArea();
    assert.ok(area.closest('.game-map-service-viewport'));
    const listShell = toggle().closest('.game-map-service-list');
    assert.ok(listShell);
    assert.equal(listShell.closest('[data-testid="map-scroll-body"]') === null, true);
    const viewport = area.closest('.game-map-service-viewport')!;
    const page = viewport.querySelector(':scope > .game-map-list-page');
    assert.ok(page);
    assert.equal(toggle().getAttribute('aria-controls'), page.id);
    assert.equal(page.hasAttribute('hidden'), true);
    fireEvent.click(within(card).getByRole('button', { name: '한양대학교 전국 2위' }));
    assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
    assert.deepEqual(selected, []);
    assert.ok(screen.getByRole('region', { name: '한양대학교 학교 메뉴' }));
    if (!embedded) assertAbsent(screen.queryByRole('region', { name: '지도 조작 안내' }));
    openList();
    assert.equal(page.hasAttribute('hidden'), false);
    assertAbsent(area.querySelector('[data-map-scene]'));
    assertAbsent(screen.queryByRole('group', { name: '전국 TOP 3' }));
    const alphabetical = within(page as HTMLElement).getByRole('list', { name: '학교 목록' });
    const ids = [...alphabetical.querySelectorAll<HTMLElement>('li[data-school-id]')].map(row => Number(row.dataset.schoolId));
    assert.deepEqual(ids, [...REAL_UNIVERSITIES].sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.id - b.id).map(school => school.id));
    fireEvent.click(toggle());
    assert.ok(area.querySelector('[data-map-scene]'));
    assertSameNode(mapArea(), area);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: '학교 검색' });
    fireEvent.change(input, { target: { value: 'KAIST' } });
    assert.equal(toggle().getAttribute('aria-expanded'), 'true');
    assert.equal(page.hasAttribute('hidden'), false);
    assertAbsent(area.querySelector('[data-map-scene]'));
    const result = within(screen.getByRole('region', { name: '학교 목록' })).getByRole('button', { name: 'KAIST' });
    fireEvent.click(result);
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    assert.equal(input.value, 'KAIST');
    assert.equal(mapArea().getAttribute('data-region'), '대전');
    assert.equal(within(area).getByRole('button', { name: /^KAIST 전국/ }).getAttribute('aria-pressed'), 'true');
    const menu = await screen.findByRole('region', { name: 'KAIST 학교 메뉴' });
    assertSameNode(document.activeElement, within(menu).getByRole('button', { name: '캠퍼스 방문' }));
    assert.deepEqual(selected, []);
    openList();
    fireEvent.click(toggle());
    assert.equal(input.value, 'KAIST');
    assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
    fireEvent.click(toggle());
    assert.ok(screen.getByRole('region', { name: '학교 목록' }));
    fireEvent.change(input, { target: { value: '' } });
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    if (embedded) {
      fireEvent.click(within(actionBar()).getByRole('button', { name: '학교 선택 해제' }));
      assertAbsent(screen.queryByRole('button', { name: '선택한 학교 KAIST 메뉴' }));
    }
    pickRegion('전체');
    openList();
    fireEvent.click(within(screen.getByRole('region', { name: '학교 목록' })).getByRole('button', { name: '서울대학교' }));
    assert.equal(toggle().getAttribute('aria-expanded'), 'false');
    assertAbsent(screen.queryByRole('region', { name: '학교 목록' }));
    assertSameNode(mapArea(), area);
    assert.equal(area.getAttribute('data-region'), '서울');
    assert.equal(within(area).getByRole('button', { name: /^서울대학교 전국/ }).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(selected, []);
    const finalMenu = await screen.findByRole('region', { name: '서울대학교 학교 메뉴' });
    fireEvent.click(within(finalMenu).getByRole('button', { name: '캠퍼스 방문' }));
    assert.deepEqual(selected, [SCHOOL_ID.snu]);
    cleanup();
  }
});

test('목록 선택 직후 지역 변경은 예약된 드롭다운을 취소한다', async () => {
  const frames: FrameRequestCallback[] = [];
  const original = dom.window.requestAnimationFrame;
  dom.window.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
  try {
    mount({ embedded: true });
    await screen.findByRole('group', { name: '전국 TOP 3' });
    openList();
    fireEvent.click(within(screen.getByRole('region', { name: '학교 목록' })).getByRole('button', { name: '서울대학교' }));
    await act(async () => { await Promise.resolve(); });
    assert.ok(frames.length > 0);
    pickRegion('제주');
    await act(async () => { for (const callback of frames.splice(0)) callback(performance.now()); });
    assertAbsent(screen.queryByRole('region', { name: '서울대학교 학교 메뉴' }));
    assert.equal(mapArea().getAttribute('data-region'), '제주');
  } finally {
    dom.window.requestAnimationFrame = original;
  }
});

test('지도 드롭다운은 연합 가능 여부와 확인·취소 동작을 표시한다', async () => {
  mount({ allianceActionsEnabled: true, respond: url => url.pathname.endsWith('/alliance')
    ? ok(url.pathname.endsWith(`/universities/${SCHOOL_ID.hanyang}/alliance`) ? { id: 25, name: '연합', status: 'ACTIVE', joinable: true } : null) : undefined });
  const card = await screen.findByRole('group', { name: '전국 TOP 3' });
  const top = within(card).getByRole('button', { name: '전남대학교 전국 1위' });
  fireEvent.click(top);
  const menu = screen.getByRole('region', { name: '전남대학교 학교 메뉴' });
  for (const name of ['캠퍼스 방문', '연합 가입 신청', '연합 초대'])
    assert.equal(within(menu).getByRole('button', { name }).querySelector('svg')?.getAttribute('aria-hidden'), 'true');
  await waitFor(() => assert.equal(within(menu).getByRole<HTMLButtonElement>('button', { name: '연합 초대' }).disabled, false));
  const invite = within(menu).getByRole<HTMLButtonElement>('button', { name: '연합 초대' });
  assert.equal(within(menu).getByRole<HTMLButtonElement>('button', { name: '연합 가입 신청' }).disabled, true);
  fireEvent.click(invite);
  assert.ok(within(menu).getByRole('button', { name: '초대 보내기' }));
  fireEvent.click(within(menu).getByRole('button', { name: '취소' }));
  assertSameNode(document.activeElement, invite);
});
