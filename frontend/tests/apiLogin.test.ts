import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import { assertAbsent, assertSameNode } from './helpers/domAssert';
import { readJava } from './helpers/javaSource';

// Login screen, logout and the session restore in API mode (SCRUM-152) against a fake backend. jsdom checks the flow;
// the cookie round trip across a reload is the browser check against the real backend.
const assetHooks = registerHooks({
  load(url, context, nextLoad) {
    if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) {
      const match = new URL(url).pathname.match(/\/src\/assets\/.+$/);
      return { format: 'module', source: `export default ${JSON.stringify(match ? match[0] : '/asset')};`, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({
  window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const { render, screen, fireEvent, cleanup, act, within } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createApiFaults } = await import('../src/api/faults');
const { createQueryClient } = await import('../src/api/queryClient');
const { MockRequestProvider } = await import('../src/hooks/useMockRequest');
const { ApiLoginPhone, ApiSessionWatcher, ApiAccountNavLabel } = await import('../src/components/onboarding/ApiLoginPhone');
const { ApiEntry } = await import('../src/components/ApiEntry');

const queryClients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) {
    // MutationCache.clear() leaves each mutation's gc timer running (see apiSignup.test.ts).
    for (const mutation of client.getMutationCache().getAll()) mutation.destroy();
    client.clear();
  }
});
after(() => {
  dom.window.close();
  assetHooks.deregister();
});

const EMAIL = 'student@hanyang.ac.kr';
const PASSWORD = 'abcd123!';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { code: 'SUCCESS', message: '요청이 성공했습니다.', data });
const fail = (status: number, code: string, message: string) => json(status, { code, message, data: null });
const REPLACED_MESSAGE = '다른 기기에서 로그인해 로그아웃되었습니다. 다시 로그인해주세요.';
const PUBLIC_TOP = 'GET /api/v1/rankings/universities?page=0&size=10';
const publicPage = (items: unknown[]) => ok({ items, page: 0, size: 10, totalCount: items.length, hasNext: items.length > 10, myUniversity: null });
const PROFILE = {
  id: 3, nickname: '새내기', email: EMAIL, role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 8, name: '한양대학교', logoUrl: null }, department: { id: 7, name: '컴퓨터소프트웨어학부' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: null }, totalContribScore: 0, totalAttackScore: 0,
};

type Handler = (body: Record<string, unknown>) => Response | Promise<Response>;

/** Renders the account screen, the root watcher and the nav label in StrictMode, the way the app mounts them. */
function mount({ restore = true, overrides = {}, entry = false }: { restore?: boolean; overrides?: Record<string, Handler>; entry?: boolean } = {}) {
  let token = 0;
  const routes: Record<string, Handler> = {
    'POST /api/v1/auth/reissue': () => (restore
      ? ok({ accessToken: `restored-${++token}`, expiresInSeconds: 3600 })
      : fail(401, 'AUTH_INVALID_REFRESH_TOKEN', '로그인이 만료되었습니다. 다시 로그인해주세요.')),
    'POST /api/v1/auth/login': (body) => (body.password === PASSWORD
      ? ok({ accessToken: 'login-token', expiresInSeconds: 3600, user: { id: 3, nickname: '새내기', universityId: 8, role: 'USER' } })
      : fail(401, 'AUTH_INVALID_CREDENTIALS', '이메일 또는 비밀번호가 올바르지 않습니다.')),
    'POST /api/v1/auth/logout': () => new Response(null, { status: 204 }),
    [PUBLIC_TOP]: () => publicPage([]),
    // The account screen shows the nickname from the profile (SCRUM-153); apiMyInfo.test.ts covers the profile itself.
    'GET /api/v1/users/me': () => ok(PROFILE),
    ...overrides,
  };
  const calls: Array<{ route: string; authorization: string | null }> = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const route = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`;
    calls.push({ route, authorization: new Headers(init?.headers).get('Authorization') });
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    const handler = routes[route];
    return handler ? handler(body) : fail(404, 'COMMON_NOT_FOUND', '없음');
  }) as typeof globalThis.fetch;
  const client = createApiClient({ fetch, faults: createApiFaults({ delayMs: 0, failDelayMs: 0 }) });
  const queryClient = createQueryClient();
  queryClients.push(queryClient);
  const events = { ended: 0, signup: 0, campus: 0 };
  render(React.createElement(React.StrictMode, null, React.createElement(ApiProvider, {
    client,
    queryClient,
    // Source tests have no Vite mode, so the guest support view resolves its mock sender.
    children: entry ? React.createElement(MockRequestProvider, {
      children: React.createElement(ApiEntry, { children: React.createElement('h1', null, '내 캠퍼스') }),
    }) : [
      React.createElement(ApiSessionWatcher, { key: 'watcher', onEnded: () => { events.ended += 1; } }),
      React.createElement('nav', { key: 'nav' }, React.createElement(ApiAccountNavLabel)),
      React.createElement(ApiLoginPhone, {
        key: 'login',
        onGoToSignup: () => { events.signup += 1; },
        onGoToCampus: () => { events.campus += 1; },
      }),
    ],
  })));
  return { client, calls, routes: () => calls.map((call) => call.route), events };
}

const navLabel = () => screen.getByRole('navigation').textContent;

async function logIn(password = PASSWORD) {
  await screen.findByRole('button', { name: '로그인하기' });
  const panel = screen.queryByRole('tabpanel', { name: '로그인' });
  const form = panel ? within(panel) : screen;
  fireEvent.change(form.getByLabelText('학교 이메일 주소'), { target: { value: ` ${EMAIL} ` } });
  fireEvent.change(form.getByLabelText('비밀번호'), { target: { value: password } });
  fireEvent.click(form.getByRole('button', { name: '로그인하기' }));
}

test('앱을 열면 refresh 쿠키로 세션을 복구한다. 컴포넌트가 여럿이고 StrictMode여도 reissue는 한 번이다', async () => {
  const { routes, events } = mount();
  assert.ok(screen.queryByText('로그인 상태를 확인하는 중…') !== null, '확인하는 동안 로그인 폼을 보이지 않는다');
  await screen.findByTestId('signed-in');
  await screen.findByRole('heading', { level: 2, name: '새내기님, 로그인되어 있어요' });
  assert.deepEqual(routes(), ['POST /api/v1/auth/reissue', 'GET /api/v1/users/me']);
  assert.equal(navLabel(), '🔑 내 계정 (로그인됨)');
  assert.equal(events.ended, 0);

  fireEvent.click(screen.getByRole('button', { name: '캠퍼스로 이동' }));
  assert.equal(events.campus, 1);
});

test('복구할 세션이 없으면 안내 없이 로그인 폼을 보이고, 틀린 비밀번호는 서버 문구로 알린다', async () => {
  const { calls, routes, events } = mount({ restore: false });
  await screen.findByRole('heading', { name: '로그인' });
  assertAbsent(screen.queryByRole('status'), '첫 방문에는 로그아웃 안내가 없다');
  assert.equal(navLabel(), '🔑 로그인');
  fireEvent.click(screen.getByRole('button', { name: /학교 이메일로 가입하기/ }));
  assert.equal(events.signup, 1);

  fireEvent.click(screen.getByRole('button', { name: '로그인하기' }));
  assert.equal((await screen.findByRole('alert')).textContent, '이메일과 비밀번호를 입력해 주세요.');
  assert.equal(routes().length, 1, '빈 입력은 보내지 않는다');

  await logIn('wrong-pass1!');
  assert.equal((await screen.findByRole('alert')).textContent, '이메일 또는 비밀번호가 올바르지 않습니다.');

  await logIn();
  assert.equal((await screen.findByTestId('signed-in')).querySelector('h2')?.textContent, '새내기님, 로그인되어 있어요');
  assert.deepEqual(calls.slice(1).map((call) => [call.route, call.authorization]), [
    ['POST /api/v1/auth/login', null],
    ['POST /api/v1/auth/login', null],
    ['GET /api/v1/users/me', 'Bearer login-token'],
  ]);
  assert.equal(navLabel(), '🔑 내 계정 (로그인됨)');
  assert.equal(events.ended, 0);
  assertAbsent(screen.queryByRole('button', { name: /학교 이메일로 가입하기/ }), '로그인된 뒤에는 가입 링크가 없다');
});

test('정지된 회원의 로그인: 기간 정지는 끝나는 시각을 한국 시간으로, 영구 정지는 영구라고 알린다', async () => {
  let data: unknown;
  mount({ restore: false, overrides: {
    'POST /api/v1/auth/login': () => json(403, { code: 'USER_SUSPENDED', message: '이용이 제한된 계정입니다.', data }),
  } });
  await screen.findByRole('heading', { name: '로그인' });
  const cases: Array<[unknown, string]> = [
    // Rounded up to the minute: 14:59:30 is still suspended at 14:59.
    [{ status: 'SUSPENDED', suspendedUntil: '2027-01-02T05:59:30Z' }, '2027년 1월 2일 15:00까지 이용이 정지된 계정이에요.'],
    [{ status: 'SUSPENDED', suspendedUntil: '2027-01-02T00:00:00+09:00' }, '2027년 1월 2일 00:00까지 이용이 정지된 계정이에요.'],
    [{ status: 'BANNED', suspendedUntil: null }, '영구 정지된 계정이에요.'],
    [{ status: 'SUSPENDED', suspendedUntil: 'x' }, '이용이 제한된 계정입니다.'],
    [null, '이용이 제한된 계정입니다.'],
  ];
  for (const [answer, message] of cases) {
    data = answer;
    await logIn();
    assert.equal((await screen.findByRole('alert')).textContent, message);
  }
});

test('계약 센서: 로그인 403 USER_SUSPENDED의 data가 바뀌면 loginErrorMessage를 다시 확인한다', () => {
  const info = readJava(new URL('../../src/main/java/com/back/nbe1214finalsour/domain/auth/dto/SuspensionInfo.java', import.meta.url));
  assert.match(info, /record SuspensionInfo\(\s*UserStatus status,\s*OffsetDateTime suspendedUntil\)/);
});

test('로그아웃: 토큰을 붙여 보내고 로그인 폼으로 돌아간다. 실패하면 로그인 상태를 남기고 알린다', async () => {
  let logoutCalls = 0;
  const { calls, events } = mount({
    overrides: {
      'POST /api/v1/auth/logout': () => (++logoutCalls === 1
        ? fail(500, 'COMMON_INTERNAL_ERROR', '서버 오류가 발생했습니다.')
        : new Response(null, { status: 204 })),
    },
  });
  await screen.findByTestId('signed-in');

  fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
  assert.match((await screen.findByRole('alert')).textContent ?? '', /로그아웃하지 못했습니다/);
  assert.ok(screen.queryByTestId('signed-in') !== null);

  fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
  await screen.findByRole('heading', { name: '로그인' });
  assertAbsent(screen.queryByRole('status'), '스스로 로그아웃하면 안내 문구가 없다');
  assert.deepEqual(calls.filter((call) => call.route.endsWith('/logout')).map((call) => call.authorization),
    ['Bearer restored-1', 'Bearer restored-1']);
  assert.equal(events.ended, 0, '스스로 로그아웃하면 강제 종료로 보지 않는다');
});

test('다른 기기 로그인으로 세션이 끝나면 앱에 알리고 로그인 화면에 이유를 보인다', async () => {
  const { client, events } = mount({
    // Any signed-in request may be the one that finds the session replaced; this path stands for it.
    overrides: { 'GET /api/v1/replaced-probe': () => fail(401, 'AUTH_SESSION_REPLACED', REPLACED_MESSAGE) },
  });
  await screen.findByTestId('signed-in');

  await act(async () => {
    await client.get('/replaced-probe').catch(() => undefined);
  });
  assert.equal((await screen.findByRole('status')).textContent, REPLACED_MESSAGE);
  assert.equal(events.ended, 1);

  // Typing re-renders everything; the app is told once, so it does not pull the user back to this screen.
  fireEvent.change(screen.getByLabelText('학교 이메일 주소'), { target: { value: EMAIL } });
  assert.equal(events.ended, 1);

  await logIn();
  await screen.findByTestId('signed-in');
  assert.equal(events.ended, 1);
});

test('세션을 확인하지 못하면(연결 실패) 이유를 보이고 로그인 폼은 그대로 쓸 수 있다', async () => {
  const { routes } = mount({ overrides: { 'POST /api/v1/auth/reissue': () => { throw new TypeError('Failed to fetch'); } } });
  assert.equal((await screen.findByText(/로그인 상태를 확인하지 못했습니다/)).textContent,
    '로그인 상태를 확인하지 못했습니다. 서버에 연결하지 못했습니다. 네트워크를 확인하고 다시 시도해 주세요.');
  assert.deepEqual(routes(), ['POST /api/v1/auth/reissue'], '응답이 사라졌을 수 있으니 다시 보내지 않는다 (refresh 토큰은 한 번만 쓴다)');
  await logIn();
  await screen.findByTestId('signed-in');
});

test('로그아웃 요청이 세션 교체로 실패하면 로그인 화면에 교체 이유만 보인다', async () => {
  const { events } = mount({ overrides: { 'POST /api/v1/auth/logout': () => fail(401, 'AUTH_SESSION_REPLACED', REPLACED_MESSAGE) } });
  await screen.findByTestId('signed-in');
  fireEvent.click(screen.getByRole('button', { name: '로그아웃' }));
  assert.equal((await screen.findByRole('status')).textContent, REPLACED_MESSAGE);
  assertAbsent(screen.queryByRole('alert'), '로그아웃 실패 문구를 함께 띄우지 않는다');
  assert.equal(events.ended, 1);
});

test('SCRUM-210: 복원 도중에는 게스트 진입점도 캠퍼스도 표시하지 않는다', async () => {
  const { routes } = mount({ entry: true });
  assert.equal(screen.getByRole('status').textContent, '로그인 상태를 확인하는 중…');
  assertAbsent(screen.queryByRole('tab', { name: '로그인' }));
  assertAbsent(screen.queryByRole('heading', { name: '내 캠퍼스' }));
  await screen.findByRole('heading', { name: '내 캠퍼스' });
  assertAbsent(screen.queryByRole('heading', { name: '대대대' }));
  assert.deepEqual(routes(), ['POST /api/v1/auth/reissue']);
});

test('SCRUM-341: 첫 화면은 숨긴 제목에 초점을 두고 캠퍼스 그림, 인증 탭, 별도 문의를 보여 준다', async () => {
  mount({ entry: true, restore: false });
  const heading = await screen.findByRole('heading', { level: 1, name: '대대대' });
  assert.match(heading.className, /\bsr-only\b/);
  assertSameNode(document.activeElement, heading);
  assertAbsent(screen.queryByText('대학교 대 대학교 캠퍼스 대항전'));
  assertAbsent(document.querySelector('img[src$="/lv07.webp"]'));
  const art = screen.getByTestId('title-art');
  assert.match(art.className, /\baspect-square\b/);
  assert.ok(within(art).getByTestId('title-scene'));
  const logo = within(art).getByRole('img', { name: '대대대' });
  assert.match(logo.getAttribute('src') ?? '', /\/assets\/brand\/daedaedae-logo-final\.png$/);
  assert.deepEqual([logo.getAttribute('width'), logo.getAttribute('height')], ['1200', '672']);
  assert.ok(logo.closest('.animate-logo-float')?.textContent?.includes('전국 대학 대항전 픽셀 클리커'));
  const belt = screen.getByTestId('school-belt');
  assert.equal(belt.querySelector('.school-belt-track')?.getAttribute('data-belt'), 'running');
  const copy = screen.getByText('학교 이메일로 인증하고 클릭으로 우리 학교 순위를 끌어올리는 실시간 캠퍼스 대항전. 전국 대학과 겨루며 캠퍼스를 키워 보세요.');
  assert.ok(art.compareDocumentPosition(belt) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(belt.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING);
  const tabs = screen.getByRole('tablist', { name: '로그인 또는 회원가입' });
  assert.ok(copy.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING);
  for (const tab of within(tabs).getAllByRole('tab')) {
    assert.ok(tab.querySelector('svg[aria-hidden="true"]') !== null, '탭 심볼은 장식이다');
  }
  const support = screen.getByRole('button', { name: '비회원 문의' });
  assert.ok(support.querySelector('svg[aria-hidden="true"]') !== null, '문의 심볼은 장식이다');
  assert.ok(tabs.compareDocumentPosition(support) & Node.DOCUMENT_POSITION_FOLLOWING);
  assertAbsent(screen.queryByRole('button', { name: '첫 화면으로' }));
  assert.match(support.className, /\bpixel-plaque\b.*\bplaque-parchment\b/);
  fireEvent.click(support);
  await screen.findByRole('heading', { level: 1, name: '비회원 문의' });
  const supportScreen = screen.getByRole('main', { name: '비로그인 서비스' });
  assertSameNode(document.activeElement, supportScreen);
  assertAbsent(screen.queryByRole('tablist'));
  fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
  assertSameNode(document.activeElement, screen.getByRole('heading', { level: 1, name: '대대대' }));
});

test('SCRUM-210: 첫 화면에서 로그인 후 내 캠퍼스로, 세션 종료 후 안내와 함께 첫 화면으로 돌아간다', async () => {
  const { client, routes } = mount({ entry: true, restore: false });
  await screen.findByRole('heading', { level: 1, name: '대대대' });
  assertAbsent(screen.queryByRole('heading', { name: '내 캠퍼스' }));
  // Merely opening signup must not prevent an ordinary login from entering the private workspace.
  fireEvent.click(screen.getByRole('tab', { name: '회원가입' }));
  fireEvent.click(screen.getByRole('tab', { name: '로그인' }));
  await logIn('wrong-pass1!');
  assert.equal((await screen.findByRole('alert')).textContent, '이메일 또는 비밀번호가 올바르지 않습니다.');
  await logIn();
  await screen.findByRole('heading', { name: '내 캠퍼스' });
  assert.deepEqual(routes(), ['POST /api/v1/auth/reissue', PUBLIC_TOP, 'POST /api/v1/auth/login', 'POST /api/v1/auth/login']);

  await act(async () => {
    client.faults.setClickRefusal(true);
    client.session.close('password-changed');
  });
  assert.equal(client.faults.getClickRefusal(), false);
  assertAbsent(screen.queryByRole('heading', { name: '내 캠퍼스' }));
  const notice = screen.getByText(/새 비밀번호로 다시 로그인/);
  assert.equal(notice.getAttribute('role'), 'status');
  assert.ok(notice.compareDocumentPosition(screen.getByRole('tablist')) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(screen.getByRole('tab', { name: '로그인' }).getAttribute('aria-selected'), 'true');
});

test('SCRUM-342: 인증 탭은 roving tabindex와 방향키를 사용하고, 폼 링크는 첫 입력으로 초점을 보낸다', async () => {
  mount({ entry: true, restore: false });
  const list = await screen.findByRole('tablist', { name: '로그인 또는 회원가입' });
  const login = within(list).getByRole('tab', { name: '로그인' });
  const signup = within(list).getByRole('tab', { name: '회원가입' });
  assert.equal(login.getAttribute('data-auth-tab'), 'login');
  assert.equal(signup.getAttribute('data-auth-tab'), 'signup');
  assert.equal(within(list).getAllByRole('tab').length, 2);
  const loginPanel = screen.getByRole('tabpanel', { name: '로그인' });
  assertAbsent(within(loginPanel).queryByRole('heading', { name: '로그인' }), '탭 제목을 폼 안에서 중복하지 않는다');
  assert.ok(within(loginPanel).getByLabelText('학교 이메일 주소') !== null);
  assert.ok(within(loginPanel).getByLabelText('비밀번호') !== null);
  assert.ok(within(loginPanel).getByRole('button', { name: '로그인하기' }) !== null);
  const signupPanel = document.getElementById(signup.getAttribute('aria-controls') ?? '');
  assert.ok(signupPanel !== null);
  assert.equal(loginPanel.id, login.getAttribute('aria-controls'));
  assert.equal(loginPanel.getAttribute('aria-labelledby'), login.id);
  assert.equal(signupPanel.getAttribute('aria-labelledby'), signup.id);

  const expectTab = (selected: HTMLElement, visible: HTMLElement, other: HTMLElement, hidden: HTMLElement) => {
    assert.deepEqual([selected.getAttribute('aria-selected'), selected.tabIndex, visible.hidden], ['true', 0, false]);
    assert.deepEqual([other.getAttribute('aria-selected'), other.tabIndex, hidden.hidden], ['false', -1, true]);
    assertSameNode(screen.getByRole('tabpanel'), visible);
  };
  expectTab(login, loginPanel, signup, signupPanel);
  assertAbsent(document.querySelector('.phone-shell-full'));
  assert.equal(screen.getAllByTestId('title-art').length, 1);
  assert.equal(screen.getAllByTestId('school-belt').length, 1);
  assert.equal(document.querySelectorAll('img[alt="대대대"]').length, 1);
  const loginEmail = within(loginPanel).getByLabelText<HTMLInputElement>('학교 이메일 주소');
  fireEvent.change(loginEmail, { target: { value: EMAIL } });
  login.focus();
  for (const [from, key, to] of [[login, 'ArrowRight', signup], [signup, 'ArrowRight', login],
    [login, 'ArrowLeft', signup], [signup, 'Home', login], [login, 'End', signup]] as const) {
    fireEvent.keyDown(from, { key });
    assertSameNode(document.activeElement, to);
    if (to === login) expectTab(login, loginPanel, signup, signupPanel);
    else expectTab(signup, signupPanel, login, loginPanel);
  }

  fireEvent.click(within(signupPanel).getByRole('button', { name: '이미 가입했어요 · 로그인' }));
  expectTab(login, loginPanel, signup, signupPanel);
  assertSameNode(document.activeElement, loginEmail);
  assert.equal(loginEmail.value, EMAIL);
  fireEvent.click(within(loginPanel).getByRole('button', { name: /학교 이메일로 가입하기/ }));
  expectTab(signup, signupPanel, login, loginPanel);
  assertSameNode(document.activeElement, within(signupPanel).getByLabelText('학교 이메일 주소'));
});

test('SCRUM-211: 무인증 첫 페이지만 요청하고 공동 순위·서버 순서대로 최대 10개를 표시한다', async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({ universityId: 200 - index, rank: index < 2 ? 1 : index + 1,
    name: index === 0 ? '하늘대학교' : index === 1 ? '가람대학교' : `검증대 ${index + 1}`, logoUrl: null, totalScore: 12345, rankChange: null }));
  const { calls } = mount({ entry: true, restore: false, overrides: { [PUBLIC_TOP]: () => publicPage(rows) } });
  const table = await screen.findByRole('table', { name: '전국 대학 TOP 10' });
  assert.equal(within(table).getAllByRole('row').length, 11);
  const headers = within(table).getAllByRole('rowheader');
  for (const [index, { name }] of rows.slice(0, 10).entries()) {
    assertSameNode(headers[index], within(table).getByRole('rowheader', { name }), '학교명과 서버 제공 순서가 유지된다');
  }
  assert.deepEqual(within(table).getAllByRole('cell').slice(0, 4).map((node) => node.textContent), ['1위', '12,345점', '1위', '12,345점']);
  assertAbsent(within(table).queryByRole('button'));
  assertAbsent(within(table).queryByRole('link'));
  fireEvent.click(screen.getByRole('tab', { name: '회원가입' }));
  assertSameNode(screen.getByRole('table', { name: '전국 대학 TOP 10' }), table);
  fireEvent.click(screen.getByRole('tab', { name: '로그인' }));
  assertSameNode(screen.getByRole('table', { name: '전국 대학 TOP 10' }), table);
  assert.deepEqual(calls, [{ route: 'POST /api/v1/auth/reissue', authorization: null }, { route: PUBLIC_TOP, authorization: null }]);
});

test('SCRUM-341: 공개 TOP 10 학교 로고가 없거나 실패하면 행 제목을 유지한 채 첫 글자 배지를 표시한다', async () => {
  const name = '아주긴대학교이름으로공개순위의대학열에서학교명을그대로확인합니다';
  const logoUrl = 'https://example.test/school.png';
  const rows = [
    { rank: 1, universityId: 200, name, logoUrl, totalScore: 12345, rankChange: null },
    { rank: 2, universityId: 201, name: '가람대학교', logoUrl: null, totalScore: 0, rankChange: null },
  ];
  mount({ entry: true, restore: false, overrides: { [PUBLIC_TOP]: () => publicPage(rows) } });
  const table = await screen.findByRole('table', { name: '전국 대학 TOP 10' });
  const logoRow = within(table).getByRole('rowheader', { name });
  const missing = within(table).getByRole('rowheader', { name: '가람대학교' });
  assertAbsent(missing.querySelector('img'));
  assert.equal(missing.querySelector('[aria-hidden="true"]')?.textContent, '가');
  const image = logoRow.querySelector('img');
  assert.ok(image !== null, '서버 로고를 그린다');
  assert.deepEqual(['src', 'alt', 'width', 'height'].map((attr) => image.getAttribute(attr)), [logoUrl, '', '24', '24']);
  assertAbsent(within(table).queryByRole('img'));
  fireEvent.error(image);
  assertAbsent(logoRow.querySelector('img'));
  assert.equal(logoRow.querySelector('[aria-hidden="true"]')?.textContent, '아');
  assertSameNode(within(table).getByRole('rowheader', { name }), logoRow);
});

test('SCRUM-211: 순위 조회 중과 실패에도 가입할 수 있고, 명시적 재시도 후 빈 상태를 표시한다', async () => {
  let answer: (value: Response) => void = () => { throw new Error('순위 요청이 시작되지 않았습니다'); };
  const pending = new Promise<Response>((resolve) => { answer = resolve; });
  let attempts = 0;
  const { routes } = mount({ entry: true, restore: false, overrides: { [PUBLIC_TOP]: () => ++attempts === 1 ? pending : publicPage([]) } });
  await screen.findByText('대학 순위를 불러오는 중이에요.');
  assertAbsent(screen.queryByRole('table'));
  fireEvent.click(screen.getByRole('tab', { name: '회원가입' }));
  assert.ok(within(screen.getByRole('tabpanel', { name: '회원가입' })).getByRole('button', { name: '인증 코드 받기' }) !== null);
  await act(async () => { answer(fail(503, 'COMMON_SERVICE_UNAVAILABLE', '일시적으로 순위를 조회할 수 없습니다.')); });
  await screen.findByText('대학 순위를 불러오지 못했어요.');
  assertAbsent(screen.queryByRole('table'));
  assert.equal(screen.getByRole('tab', { name: '로그인' }).getAttribute('aria-selected'), 'false');
  assert.equal(screen.getByRole('tab', { name: '회원가입' }).getAttribute('aria-selected'), 'true');
  assert.equal(attempts, 1);
  fireEvent.click(screen.getByRole('button', { name: '순위 다시 불러오기' }));
  await screen.findByText('아직 공개된 대학 순위가 없어요.');
  assertAbsent(screen.queryByRole('table'));
  assert.deepEqual(routes(), ['POST /api/v1/auth/reissue', PUBLIC_TOP, PUBLIC_TOP]);
});
