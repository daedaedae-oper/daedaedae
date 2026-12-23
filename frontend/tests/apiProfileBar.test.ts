import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { MyInfo } from '../src/api/users';
import { stubMatchMedia } from './helpers/matchMedia';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\/api\/mode\.ts$/.test(url)) return {
    format: 'module', source: 'export const API_MODE = "api"; export function selectByMode(impl) { return impl.api; }', shortCircuit: true,
  };
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
installDialogStub(dom.window);
for (const [key, value] of Object.entries({
  window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const { default: App } = await import('../src/App');
const { render, cleanup, fireEvent, screen, within, waitFor, act } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { computeAccessibleName }: { computeAccessibleName: (element: Element) => string } = createRequire(import.meta.url)('dom-accessibility-api');
const { userKeys } = await import('../src/api/users');
const { soundManager } = await import('../src/utils/sound');
const { GameProfileBar, adminMenuVisible } = await import('../src/components/GameProfileBar');
const { GAME_WIDE_QUERY, MOBILE_DEVICE_QUERY } = await import('../src/utils/deviceMode');
soundManager.enabled = false;
after(() => { assets.deregister(); dom.window.close(); });

test('관리자 메뉴 노출은 도구 빌드 또는 관리자 역할을 따른다', () => {
  assert.equal(adminMenuVisible(true, false), true);
  assert.equal(adminMenuVisible(false, false), false);
  assert.equal(adminMenuVisible(false, true), true);
  assert.equal(adminMenuVisible(true, true), true);
});

test('프로필 메뉴의 모든 화면은 서비스 허용 목록에 있다', () => {
  const menu = readFileSync(new URL('../src/components/GameProfileBar.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const list = app.match(/const SERVICE_VIEW_MODES = new Set<string>\(\[([^\]]+)\]\)/)?.[1] ?? '';
  const actions = [...menu.matchAll(/navigate\('([^']+)'\)/g)].map((match) => match[1]);
  assert.deepEqual(actions, ['my_info', 'member_support', 'nickname', 'password', 'admin', 'withdrawal']);
  for (const action of actions) assert.ok(list.includes(`'${action}'`), action);
});

const ME: MyInfo = {
  id: 30, nickname: '캠퍼스 학생', email: 'test@example.test', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 8, name: '한양대학교', logoUrl: null }, department: { id: 1, name: '공학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 100, totalAttackScore: 0,
};

test('도구 빌드 ADMIN 프로필에서도 관리자 항목이 비밀번호와 구분선 사이에 있다', () => {
  const client = createApiClient(); client.session.signIn('test');
  const queryClient = createQueryClient(); queryClient.setQueryData(userKeys.me, { ...ME, role: 'ADMIN' });
  try {
    render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(GameProfileBar, {
      mode: 'api', serviceChrome: true, nickname: ME.nickname, onNavigate: () => undefined, onCampus: () => undefined,
    }) }));
    document.querySelector('summary')!.click();
    const menu = document.querySelector('.game-profile-actions')!;
    assert.deepEqual([...menu.querySelectorAll('button')].map((button) => button.textContent?.replace(/^[👤💬✏️🔑🛠️⚠️🚪\s]+/u, '').trim()),
      ['내 정보', '문의', '닉네임 변경', '비밀번호 변경', '관리자 메뉴', '회원 탈퇴', '로그아웃']);
    assert.equal(menu.querySelector('hr')?.previousElementSibling?.textContent?.includes('관리자 메뉴'), true);
  } finally { cleanup(); queryClient.clear(); client.session.signOut(); }
});

test('서비스 프로필은 내 로고를 보여 주고 유효하지 않거나 실패하면 사람 심볼로 되돌린다', async () => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { release = resolve; });
  const client = createApiClient({ fetch: (() => pending) as typeof fetch });
  client.session.signIn('test');
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, gcTime: Infinity } });
  const props = { mode: 'api' as const, serviceChrome: true, nickname: ME.nickname, onNavigate: () => undefined, onCampus: () => undefined };
  try {
    const view = render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(GameProfileBar, props) }));
    const trigger = screen.getByText('프로필 ·').closest('summary')!;
    const assertFallback = () => {
      assert.ok(trigger.querySelector('svg.lucide-user-round'));
      assertAbsent(trigger.querySelector('img'));
      assert.equal(computeAccessibleName(trigger), `프로필 · ${ME.nickname}`);
    };
    assertFallback(); // /users/me pending
    for (const profileImageUrl of [null, 'javascript:alert(1)', 'https://example.test/broken.png']) {
      act(() => queryClient.setQueryData(userKeys.me, { ...ME, profileImageUrl }));
      if (profileImageUrl?.startsWith('https:')) {
        await waitFor(() => assert.ok(trigger.querySelector('img')));
        const img = trigger.querySelector('img');
        assert.ok(img);
        assert.equal(img.getAttribute('src'), profileImageUrl);
        assert.equal(img.getAttribute('alt'), '');
        assertAbsent(trigger.querySelector('svg.lucide-user-round'));
        assert.equal(computeAccessibleName(trigger), `프로필 · ${ME.nickname}`);
        fireEvent.error(img);
      }
      await waitFor(assertFallback);
    }
    act(() => queryClient.setQueryData(userKeys.me, { ...ME, profileImageUrl: 'https://example.test/good.png' }));
    await waitFor(() => assert.equal(trigger.querySelector('img')?.getAttribute('src'), 'https://example.test/good.png'));
    view.rerender(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(GameProfileBar, { ...props, serviceChrome: false }) }));
    assertAbsent(trigger.querySelector('img'));
    assertAbsent(trigger.querySelector('svg.lucide-user-round'));
  } finally { release(Response.json({ code: 'SUCCESS', data: ME })); cleanup(); queryClient.clear(); client.session.signOut(); }
});

test('모바일 App에서 설정·화면 전환·가시성에 따라 위치 감시와 방문 칩을 제한한다', async () => {
  stubMatchMedia(dom.window as unknown as Window, [MOBILE_DEVICE_QUERY]);
  Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: true });
  let visibility: DocumentVisibilityState = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  const watches: PositionCallback[] = []; const cleared: number[] = [];
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
    watchPosition: (success: PositionCallback) => { watches.push(success); return watches.length; },
    clearWatch: (id: number) => { cleared.push(id); },
  } });
  const client = createApiClient({ fetch: (async (input) => {
    const path = new URL(String(input), 'http://localhost').pathname.replace(/^\/api\/v1/u, '');
    const responses: Record<string, unknown> = {
      '/users/me': ME, '/map/universities': [{ rank: 1, universityId: 8, name: '한양대학교', logoUrl: null, totalScore: 0, libraries: [{ latitude: 36, longitude: 128 }, { latitude: 37, longitude: 127 }] }],
      '/clickers': [], '/items/me/active': null,
      '/rankings/universities': { items: [], myUniversity: null, hasNext: false, page: 0, size: 20, totalCount: 0 },
      '/items/me/history': { items: [], hasNext: false, page: 0, size: 20, totalCount: 0 },
    };
    if (/^\/universities\/\d+$/u.test(path)) responses[path] = { id: Number(path.split('/').pop()), name: '부산대학교', logoUrl: null,
      totalScore: 0, rank: 2, rankChange: null, isMyUniversity: false, isMyAlly: false, memberCount: 0, topDepartments: [], topContributors: [] };
    return path in responses ? Response.json({ code: 'SUCCESS', message: '', data: responses[path] })
      : Response.json({ code: 'NOT_FOUND', message: 'No test fixture' }, { status: 404 });
  }) as typeof fetch });
  const queryClient = createQueryClient(); client.session.signIn('test'); queryClient.setQueryData(userKeys.me, ME);
  try {
    render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
    const campus = document.querySelector<HTMLElement>('[data-game-layout="my-campus"]')!;
    assertAbsent(within(campus).queryByRole('switch', { name: /도서관/ }));
    document.querySelector('summary')!.click(); fireEvent.click(screen.getByRole('button', { name: '내 정보' }));
    fireEvent.click(await screen.findByRole('switch', { name: /도서관/ }));
    assert.equal(watches.length, 0, '설정 화면에서는 감시하지 않는다');
    fireEvent.click(screen.getByRole('button', { name: '캠퍼스로 돌아가기' }));
    await waitFor(() => assert.equal(watches.length, 1));
    await act(async () => watches[0]({ coords: { latitude: 37, longitude: 127, accuracy: 10 }, timestamp: Date.now() } as GeolocationPosition));
    await screen.findByTestId('campus-library-bonus');
    fireEvent.click(screen.getByRole('button', { name: '순위' }));
    await waitFor(() => assert.ok(cleared.includes(1)));
    fireEvent.click(screen.getByRole('button', { name: '캠퍼스' }));
    await waitFor(() => assert.equal(watches.length, 2));
    visibility = 'hidden'; fireEvent(document, new dom.window.Event('visibilitychange'));
    await waitFor(() => assert.ok(cleared.includes(2)));
    visibility = 'visible'; fireEvent(document, new dom.window.Event('visibilitychange'));
    await waitFor(() => assert.equal(watches.length, 3));
    fireEvent.click(screen.getByRole('button', { name: '지도' }));
    await screen.findByTestId('map-area');
    fireEvent.click(screen.getByRole('button', { name: /^학교 목록 펼치기/ }));
    fireEvent.click(within(screen.getByRole('region', { name: '학교 목록' }))
        .getByRole('button', { name: '부산대학교' }));
    const menu = await screen.findByRole('region', { name: '부산대학교 학교 메뉴' });
    fireEvent.click(within(menu).getByRole('button', { name: '캠퍼스 방문' }));
    await screen.findByRole('heading', { name: '부산대학교', level: 1 });
    assertAbsent(screen.queryByTestId('campus-library-bonus'));
  } finally {
    cleanup(); queryClient.clear(); client.session.signOut();
    Reflect.deleteProperty(navigator, 'geolocation');
    Reflect.deleteProperty(document, 'visibilityState');
    Reflect.deleteProperty(globalThis, 'isSecureContext');
  }
});

test('서비스 상단 바의 브랜드·장식 심볼과 내 정보의 캠퍼스 직행을 유지한다', async () => {
  stubMatchMedia(dom.window as unknown as Window, []);
  const adminCalls: string[] = [];
  const client = createApiClient({ fetch: (async (input) => {
    const path = new URL(String(input), 'http://localhost').pathname.replace(/^\/api\/v1/u, '');
    if (path.startsWith('/admin/')) adminCalls.push(path);
    const responses: Record<string, unknown> = {
      '/users/me': ME, '/map/universities': [], '/clickers': [], '/items/me/active': null,
      '/rankings/universities': { items: [], myUniversity: null, hasNext: false, page: 0, size: 20, totalCount: 0 },
      '/items/me/history': { items: [], hasNext: false, page: 0, size: 20, totalCount: 0 },
    };
    return path in responses ? Response.json({ code: 'SUCCESS', message: '', data: responses[path] })
      : Response.json({ code: 'NOT_FOUND', message: 'No test fixture' }, { status: 404 });
  }) as typeof fetch });
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, gcTime: Infinity } });
  client.session.signIn('test');
  queryClient.setQueryData(userKeys.me, ME);
  try {
    render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
    const brand = screen.getByRole('button', { name: '대대대 내 캠퍼스' });
    assert.equal(brand.textContent, '대대대 / 대학교 대 대학교 - 캠퍼스 대항전');
    assert.equal(brand.getAttribute('title'), '대대대 / 대학교 대 대학교 - 캠퍼스 대항전');
    assert.equal(brand.querySelector('img[alt=""]')?.getAttribute('src'), '/favicon.svg');
    const profile = document.querySelector('summary')!;
    assert.equal(profile.getAttribute('aria-label'), null);
    assert.equal(profile.textContent?.trim().replace(/\s+/gu, ' '), `프로필 · ${ME.nickname}`);
    assert.ok(profile.querySelector('svg[aria-hidden="true"]'));
    const tools = screen.getByRole('button', { name: '테스트 도구' });
    assert.ok(tools.querySelector('svg[aria-hidden="true"]'));

    profile.click();
    const menu = document.querySelector('.game-profile-actions')!;
    assert.equal(menu.firstElementChild?.textContent, ME.nickname);
    assert.deepEqual([...menu.querySelectorAll('button')].map((button) => button.textContent?.replace(/^[👤💬✏️🔑🛠️⚠️🚪\s]+/u, '').trim()),
      ['내 정보', '문의', '닉네임 변경', '비밀번호 변경', '관리자 메뉴', '회원 탈퇴', '로그아웃']);
    assert.ok(menu.querySelector('hr'));
    assert.match(screen.getByRole('button', { name: '회원 탈퇴' }).className, /game-profile-withdrawal/);
    fireEvent.keyDown(profile, { key: 'Escape' });
    assert.equal(profile.parentElement?.hasAttribute('open'), false);
    assertSameNode(document.activeElement, profile);
    for (const [item, title] of [['내 정보', '내 정보'], ['문의', '내 문의'], ['닉네임 변경', '닉네임 변경'], ['비밀번호 변경', '비밀번호 변경'], ['회원 탈퇴', '회원 탈퇴']]) {
      profile.click();
      fireEvent.click(screen.getByRole('button', { name: item }));
      const heading = await screen.findByRole('heading', { name: title, level: 1 });
      assertSameNode(document.activeElement, heading);
      const nav = screen.getByRole('navigation', { name: '주요 메뉴' });
      const navButtons = within(nav).getAllByRole('button');
      assert.deepEqual(navButtons.map((button) => button.textContent?.trim()), ['상점', '순위', '캠퍼스', '연합·대결', '지도']);
      assert.equal(navButtons.filter((button) => button.getAttribute('aria-current') === 'page').length, 0);
      if (item === '내 정보') {
        assert.ok(screen.getByRole('region', { name: '내 프로필' }));
        const libraryHeading = screen.getByRole('heading', { name: '도서관 보너스' });
        assert.equal(libraryHeading.querySelector('[aria-hidden="true"]')?.textContent, '📚');
        assertAbsent(screen.queryByRole('form'));
        assertAbsent(screen.queryByRole('button', { name: '아이템 구매 내역' }));
        assertAbsent(screen.queryByRole('button', { name: '회원 문의 · 내 문의' }));
      }
      fireEvent.click(screen.getByRole('button', { name: '캠퍼스로 돌아가기' }));
      const campus = document.querySelector<HTMLElement>('[data-game-layout="my-campus"]')!;
      assert.ok(campus);
      assertSameNode(document.activeElement, within(campus).getByRole('main'));
      assertAbsent(screen.queryByText('로그인 · 서버 연동'));
    }
    profile.click();
    fireEvent.click(screen.getByRole('button', { name: '관리자 메뉴' }));
    await screen.findByRole('heading', { name: '관리자', level: 1 });
    assert.ok(await screen.findByTestId('admin-denied'));
    assert.deepEqual(adminCalls, []);
    const adminNav = screen.getByRole('navigation', { name: '주요 메뉴' });
    assert.equal(within(adminNav).getAllByRole('button').length, 5);
    assert.equal(within(adminNav).getAllByRole('button').filter((button) => button.getAttribute('aria-current') === 'page').length, 0);
    fireEvent.click(screen.getByRole('button', { name: '캠퍼스로 돌아가기' }));
    const campus = document.querySelector<HTMLElement>('[data-game-layout="my-campus"]')!;
    assertSameNode(document.activeElement, within(campus).getByRole('main'));

    // 모바일 프로필 화면 하단 내비게이션으로 다른 탭 이동 확인
    profile.click();
    fireEvent.click(screen.getByRole('button', { name: '내 정보' }));
    await screen.findByRole('heading', { name: '내 정보', level: 1 });
    fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '캠퍼스' }));
    const returnedCampus = document.querySelector<HTMLElement>('[data-game-layout="my-campus"]')!;
    assert.ok(returnedCampus);
  } finally {
    cleanup();
    queryClient.clear();
    client.session.signOut();
  }
});

test('PC 넓은 화면에서는 프로필 메뉴 항목과 관리자를 중앙 자동 높이 모달로 연다', async () => {
  stubMatchMedia(dom.window as unknown as Window, [GAME_WIDE_QUERY]);
  const client = createApiClient({ fetch: (async (input) => {
    const path = new URL(String(input), 'http://localhost').pathname.replace(/^\/api\/v1/u, '');
    const responses: Record<string, unknown> = {
      '/users/me': ME, '/map/universities': [], '/clickers': [], '/items/me/active': null, '/alliances/me': null,
      '/rankings/universities': { items: [], myUniversity: null, hasNext: false, page: 0, size: 20, totalCount: 0 },
      '/supports/me': { items: [], hasNext: false, page: 0, size: 20, totalCount: 0 },
    };
    return path in responses ? Response.json({ code: 'SUCCESS', message: '', data: responses[path] })
      : Response.json({ code: 'NOT_FOUND', message: 'No test fixture' }, { status: 404 });
  }) as typeof fetch });
  const queryClient = createQueryClient();
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, gcTime: Infinity } });
  client.session.signIn('test');
  queryClient.setQueryData(userKeys.me, ME);
  try {
    render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
    const profile = document.querySelector<HTMLElement>('.game-profile-trigger')!;
    const campus = document.querySelector<HTMLElement>('[data-game-layout="my-campus"]');
    assert.ok(campus);

    for (const [item, title, expectedClass] of [
      ['내 정보', '내 정보', 'bottom-sheet-dialog--auto'],
      ['문의', '내 문의', 'bottom-sheet-dialog--auto'],
      ['닉네임 변경', '닉네임 변경', 'bottom-sheet-dialog--auto'],
      ['비밀번호 변경', '비밀번호 변경', 'bottom-sheet-dialog--auto'],
      ['회원 탈퇴', '회원 탈퇴', 'bottom-sheet-dialog--auto'],
      ['관리자 메뉴', '관리자', 'bottom-sheet-dialog--wide'],
    ] as const) {
      profile.click();
      fireEvent.click(screen.getByRole('button', { name: item }));
      const dialog = await screen.findByRole('dialog', { name: title });
      assert.match(dialog.className, /bottom-sheet-dialog--center/);
      assert.match(dialog.className, new RegExp(expectedClass));
      assert.ok(document.querySelector('[data-game-layout="my-campus"]'));
      assertAbsent(within(dialog).queryByRole('button', { name: /캠퍼스로/ }));
      await within(dialog).findByRole('heading', { name: title, level: 1 });
      fireEvent.click(within(dialog).getByRole('button', { name: '✕ 닫기' }));
      assertAbsent(screen.queryByRole('dialog', { name: title }));
      assertSameNode(document.activeElement, profile);
    }
  } finally {
    cleanup();
    queryClient.clear();
    client.session.signOut();
  }
});
