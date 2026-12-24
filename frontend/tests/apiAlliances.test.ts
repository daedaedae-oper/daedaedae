// The server identifies our current alliance. Lookup, sent application numbers, and match numbers are separate workflows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, test, type TestContext } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import { installDialogStub } from './helpers/dialogStub';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

installDialogStub(dom.window);

const { render, screen, fireEvent, cleanup, waitFor, within, act } = await import('@testing-library/react');
const { timeoutManager } = await import('@tanstack/react-query');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { createMatchMemory, getMyAlliance, parseAllianceId, parseApplicationId, parseMatchId,
  validateAllianceName } = await import('../src/api/alliances');
const { ApiAllianceScreenPhone, remainingTime, timeLeft } = await import('../src/components/ApiAllianceScreenPhone');
const { ApiSessionWatcher } = await import('../src/components/onboarding/ApiLoginPhone');
const { SCHOOL_ID } = await import('../src/data/schoolIds');
const { assertAbsent, assertSameNode } = await import('./helpers/domAssert');
type MyInfo = import('../src/api/users').MyInfo;
type Alliance = import('../src/api/alliances').Alliance;
type AllianceApplication = import('../src/api/alliances').AllianceApplication;
type AllianceMatch = import('../src/api/alliances').AllianceMatch;

const queryClients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(async () => {
  // A fetch still in flight schedules its query's 5-minute gc timer when it settles, even after clear(); let every fetch
  // settle (including its finally step, one macrotask later) before clearing.
  await act(async () => {
    for (const client of queryClients) {
      do await new Promise((resolve) => setTimeout(resolve, 0)); while (client.isFetching() > 0);
    }
  });
  cleanup();
  for (const client of queryClients.splice(0)) {
    // MutationCache.clear() keeps each mutation's 5-minute gc timer alive, so node would not exit; destroy() cancels it.
    for (const mutation of client.getMutationCache().getAll()) mutation.destroy();
    client.clear();
  }
});
after(() => { assets.deregister(); dom.window.close(); });

function mockQueryPolling(t: TestContext) {
  // Mock only query intervals: replacing global interval functions can strand JSDOM's native rendering timer.
  let nextId = 0;
  const intervals = new Map<number, { callback: () => void; delay: number; remaining: number }>();
  t.mock.method(timeoutManager, 'setInterval', (callback: () => void, delay: number) => {
    const id = ++nextId;
    intervals.set(id, { callback, delay, remaining: delay });
    return id;
  });
  t.mock.method(timeoutManager, 'clearInterval', (id: number | undefined) => {
    if (id !== undefined) intervals.delete(id);
  });
  return (elapsed: number) => {
    for (const [id, interval] of [...intervals]) {
      interval.remaining -= elapsed;
      while (interval.remaining <= 0 && intervals.has(id)) {
        interval.remaining += interval.delay;
        interval.callback();
      }
    }
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown, status = 200) => json(status, { code: 'SUCCESS', message: '요청이 성공했습니다.', data });
const fail = (status: number, code: string, message = '서버 연합 오류', data: unknown = null) => json(status, { code, message, data });

const ME: MyInfo = {
  id: 5, nickname: '연합장', email: 'leader@hanyang.ac.kr', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: SCHOOL_ID.hanyang, name: '한양대학교', logoUrl: null }, department: { id: 11, name: '컴퓨터소프트웨어학부' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 0, totalAttackScore: 0,
};
/** 2026-11-19 12:00 KST. */
const NOW = Date.parse('2026-11-19T03:00:00Z');
const alliance = (id: number, overrides: Partial<Alliance> = {}): Alliance => ({
  id, name: `연합 ${id}`, totalScore: 1234, status: 'ACTIVE', durationHours: 24, expiredAt: '2026-11-20T12:00:00+09:00', ...overrides,
});

const YONSEI = 2;
const application = (id: number, allianceId: number, status: AllianceApplication['status'], universityId = YONSEI): AllianceApplication =>
  ({ id, allianceId, universityId, status });

const matchOf = (id: number, overrides: Partial<AllianceMatch> = {}): AllianceMatch => ({
  id, allianceAId: 7, allianceBId: 8, winnerAllianceId: null, status: 'REQUESTED', durationHours: 3,
  requestExpiredAt: '2026-11-20T12:00:00+09:00', scheduledStartAt: null, startedAt: null, endedAt: null, aScore: 0, bScore: 0, contributions: [], ...overrides,
});

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    storage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } },
  };
}

interface Call { route: string; body: unknown }
function mount({ create, detail, mine, apply, decide, matchRequest, match, matchDecision, list, signedIn = true, store = fakeStorage(), now = () => NOW, profile = () => ME, watchSession = false, invitationsEnabled = false, decideInvitation, embedded }: {
  create?: (body: unknown) => Response; detail?: (id: number) => Response; signedIn?: boolean;
  mine?: () => Response | Promise<Response>; now?: () => number; profile?: () => MyInfo | Promise<MyInfo>; watchSession?: boolean;
  apply?: (allianceId: number) => Response | Promise<Response>; decide?: (applicationId: number, decision: string) => Response;
  matchRequest?: (allianceId: number, body: unknown) => Response; match?: (matchId: number) => Response;
  matchDecision?: (matchId: number, decision: string) => Response | Promise<Response>;
  list?: (url: URL) => Response | Promise<Response> | undefined;
  invitationsEnabled?: boolean; decideInvitation?: (id: number, decision: string) => Response | Promise<Response>;
  store?: ReturnType<typeof fakeStorage>; embedded?: boolean;
} = {}) {
  const calls: Call[] = [];
  const created = new Map<number, Alliance>();
  const matches = new Map<number, AllianceMatch>();
  const client = createApiClient({ fetch: (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const call = { route: `${init?.method ?? 'GET'} ${url.pathname}`, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    if (call.route === 'POST /api/v1/auth/reissue') return ok({ accessToken: 'access-1', expiresInSeconds: 3600 });
    if (call.route === 'GET /api/v1/users/me') return ok(await profile());
    if (call.route === 'GET /api/v1/alliances/me') return mine ? mine() : ok([...created.values()].at(-1) ?? null);
    if (call.route === 'POST /api/v1/alliances') {
      if (create) return create(call.body);
      const body = call.body as { name: string; durationHours: number };
      const made = alliance(7, { name: body.name, durationHours: body.durationHours, totalScore: 0 });
      created.set(made.id, made);
      return ok(made, 201);
    }
    const requested = /^POST \/api\/v1\/alliances\/(\d+)\/matches$/.exec(call.route);
    if (requested) {
      if (matchRequest) return matchRequest(Number(requested[1]), call.body);
      const body = call.body as { opponentAllianceId: number; durationHours: number; scheduledStartAt?: string };
      const made = matchOf(50, { allianceAId: Number(requested[1]), allianceBId: body.opponentAllianceId,
        durationHours: body.durationHours, scheduledStartAt: body.scheduledStartAt ?? null });
      matches.set(made.id, made);
      return ok(made, 201);
    }
    const matchRead = /^GET \/api\/v1\/alliances\/matches\/(\d+)$/.exec(call.route);
    if (matchRead) return match ? match(Number(matchRead[1])) : ok(matches.get(Number(matchRead[1])) ?? matchOf(Number(matchRead[1])));
    const matchDecided = /^PATCH \/api\/v1\/alliances\/matches\/(\d+)\/(accept|cancel)$/.exec(call.route);
    if (matchDecided) {
      if (matchDecision) return matchDecision(Number(matchDecided[1]), matchDecided[2]);
      const before = matches.get(Number(matchDecided[1])) ?? matchOf(Number(matchDecided[1]));
      const after = matchDecided[2] === 'accept'
        ? { ...before, status: 'IN_PROGRESS' as const, startedAt: '2026-11-19T12:00:00+09:00', endedAt: '2026-11-19T15:00:00+09:00' }
        : { ...before, status: 'CANCELED' as const };
      matches.set(after.id, after);
      return ok(after);
    }
    const applied = /^POST \/api\/v1\/alliances\/(\d+)\/applications$/.exec(call.route);
    if (applied) return apply ? apply(Number(applied[1])) : ok(application(31, Number(applied[1]), 'PENDING'), 201);
    const decided = /^PATCH \/api\/v1\/alliances\/applications\/(\d+)\/(approve|reject)$/.exec(call.route);
    if (decided) return decide ? decide(Number(decided[1]), decided[2])
      : ok(application(Number(decided[1]), 7, decided[2] === 'approve' ? 'ACCEPTED' : 'REJECTED'));
    const invitation = /^PATCH \/api\/v1\/alliances\/invitations\/(\d+)\/(approve|reject)$/.exec(call.route);
    if (invitation && decideInvitation) return decideInvitation(Number(invitation[1]), invitation[2]);
    const school = /^GET \/api\/v1\/universities\/(\d+)$/.exec(call.route);
    if (school) return Number(school[1]) === YONSEI ? ok({ id: YONSEI, name: '연세대학교' }) : fail(404, 'UNIVERSITY_NOT_FOUND', '학교 없음');
    if (/^GET \/api\/v1\/alliances(?:\/(?:(?:applications|invitations)\/me|\d+\/(?:applications|invitations|matches|universities)))?$/.test(call.route)) {
      const sent = /\/(\d+)\/matches$/.exec(url.pathname);
      // 보낸 대결 신청 목록은 이 테스트에서 보낸(POST) 신청을 돌려준다
      const outgoing = sent && url.searchParams.get('status') === 'REQUESTED' && url.searchParams.get('direction') === 'OUTGOING'
        ? [...matches.values()].filter((row) => row.allianceAId === Number(sent[1]) && row.status === 'REQUESTED')
          .map((row) => ({ ...row, opponent: { id: row.allianceBId, name: `연합 ${row.allianceBId}` }, direction: 'OUTGOING', myScore: null, opponentScore: null, result: null }))
        : [];
      // 연합 찾기 목록: 모집 중인 연합 9와 12
      const directory = url.pathname === '/api/v1/alliances' ? [9, 12].map((id) => ({ ...alliance(id), memberCount: 1 })) : outgoing;
      return list?.(url) ?? (url.pathname.endsWith('/universities') ? ok([]) : ok({ items: directory, nextCursor: null }));
    }
    const found = /^GET \/api\/v1\/alliances\/(\d+)$/.exec(call.route);
    if (found) return detail ? detail(Number(found[1])) : ok(created.get(Number(found[1])) ?? alliance(Number(found[1])));
    throw new Error(`Unexpected ${call.route}`);
  }) as typeof fetch });
  if (signedIn) client.session.signIn('access-1');
  const queryClient = createQueryClient();
  queryClients.push(queryClient);
  const navigation: string[] = [];
  const ui = render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(React.Fragment, null,
    watchSession && React.createElement(ApiSessionWatcher, { onEnded: () => {} }),
    React.createElement(ApiAllianceScreenPhone, {
      onBack: () => navigation.push('back'), onGoToLogin: () => navigation.push('login'), invitationsEnabled, embedded,
      onShowSchoolOnMap: (schoolId: number) => navigation.push(`map:${schoolId}`),
      matches: createMatchMemory(() => store.storage), now,
    }),
  ) }));
  const posts = () => calls.filter(({ route }) => route === 'POST /api/v1/alliances').map(({ body }) => body);
  const details = () => calls.filter(({ route }) => /^GET \/api\/v1\/alliances\/\d+$/.test(route)).map(({ route }) => route.slice('GET /api/v1/alliances/'.length));
  const routes = (prefix: string) => calls.filter(({ route }) => route.startsWith(prefix)).map(({ route }) => route);
  return { calls, posts, details, routes, store, navigation, ui, client, queryClient, membershipReads: () => routes('GET /api/v1/alliances/me').length };
}

const openAllianceTab = async (name: string) => {
  const tab = await within(await screen.findByRole('tablist', { name: '연합 메뉴' })).findByRole('tab', { name });
  if (tab.getAttribute('aria-selected') !== 'true') fireEvent.click(tab);
  return screen.getByRole('tabpanel', { name });
};
const openApplicationDecision = async () => within(await openAllianceTab('가입 신청')).findByRole('form', { name: '가입 신청 처리' });
/** 연합 #7이 받은 대기 중 가입 신청들 (id → 학교) */
const pendingApplications = (rows: Array<[number, number, string]>) => (url: URL) => url.pathname.endsWith('/7/applications')
  ? ok({ items: rows.map(([id, universityId, name]) => ({ id, alliance: { id: 7, name: '연합 7' }, university: { id: universityId, name, logoUrl: null },
    status: 'PENDING', createdAt: '2026-11-19T10:00:00+09:00' })), nextCursor: null })
  : undefined;
/** 대결 신청 상대 목록: 정원이 찬 연합 8 */
const opponents = (url: URL) => url.pathname === '/api/v1/alliances' ? ok({ items: [{ ...alliance(8), memberCount: 2 }], nextCursor: null }) : undefined;
const pickOpponent = async (form: HTMLElement, id: number) => fireEvent.click(await within(form).findByRole('button', { name: `연합 ${id} 선택` }));
const openMatchRequest = async () => within(await openAllianceTab('대결')).findByRole('form', { name: '대결 신청' });
test('번호로 찾기 버튼은 어디에도 없고, 목록마다 제목 바로 아래 검색칸으로 거른다', async () => {
  mount({ mine: () => ok(alliance(7)) });
  const search = await openAllianceTab('연합 찾기');
  assertAbsent(within(search).queryByRole('button', { name: '번호로 찾기' }));
  within(search).getByRole('searchbox', { name: '연합 검색' });
  // 가입 신청은 번호로 찾기 버튼 없이 받은 가입 신청 제목 바로 아래 검색칸으로 거른다
  const apps = await openAllianceTab('가입 신청');
  assertAbsent(within(apps).queryByRole('button', { name: '번호로 찾기' }));
  const appsHeading = await within(apps).findByRole('heading', { name: '받은 가입 신청' });
  assertSameNode(appsHeading.nextElementSibling?.nextElementSibling, within(apps).getByRole('searchbox', { name: '받은 가입 신청 검색' }));
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '새 신청' }));
  // 대결 신청은 번호로 찾기 버튼 없이 상대 연합 목록 제목 바로 아래에 입력칸이 늘 보인다
  const form = screen.getByRole('form', { name: '대결 신청' });
  assertAbsent(within(form).queryByRole('button', { name: '번호로 찾기' }));
  const heading = within(form).getByRole('heading', { name: '상대 연합 목록' });
  const field = within(form).getByRole('searchbox', { name: '상대 연합 검색' });
  assertSameNode(heading.nextElementSibling, field.parentElement);
});

test('상대 연합은 카드에서 고르고, 번호 입력은 카드를 거르기만 하며, 빈 신청은 입력칸으로 초점을 옮긴다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), list(url) {
    if (url.pathname === '/api/v1/alliances') return ok({ items: [8, 12, 25].map((id) => ({ ...alliance(id, { name: `상대${id}` }), memberCount: 2 })), nextCursor: null });
    if (url.pathname === '/api/v1/alliances/25/universities') return ok([{ id: 4, name: 'Pixel 대학교', logoUrl: null }]);
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '새 신청' }));
  const form = screen.getByRole('form', { name: '대결 신청' });
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  const input = within(form).getByRole('searchbox', { name: '상대 연합 검색' });
  assertSameNode(document.activeElement, input);
  assert.equal(within(form).getByRole('alert').textContent, '상대 연합 카드에서 선택을 눌러 주세요.');
  // 상대 연합 목록도 연합 찾기처럼 카드로 보이고, 고른 카드는 '선택됨'으로 표시된다
  const card = await within(form).findByRole('article', { name: '상대8' });
  assertAbsent(within(card).queryByText(/학교 \d\/\d/), '상대 연합 카드는 학교 수를 보이지 않는다');
  const pick = within(card).getByRole('button', { name: '상대8 선택' });
  assert.equal(pick.getAttribute('aria-pressed'), 'false');
  // 선택에 마우스를 올리면 연합 상세가 팝오버로 뜨고(초점은 그대로), 벗어나면 닫힌다
  fireEvent.mouseEnter(pick);
  const preview = await screen.findByRole('dialog', { name: '연합 #8 상세' });
  const previewCard = await within(preview).findByRole('article', { name: '연합 #8' });
  assert.ok(document.activeElement !== preview, '마우스를 올려도 초점은 옮기지 않는다');
  // 미리보기는 박스 없이 연합 이름부터 보이고, '연합 #8 상세' 제목과 모집 상태는 화면에 없다
  await within(previewCard).findByRole('heading', { name: '연합 8' });
  assert.doesNotMatch(previewCard.className, /rpg-box|border-2/);
  assert.ok(within(preview).getByRole('heading', { name: '연합 #8 상세' }).closest('.sr-only'), '제목은 스크린리더에만 남는다');
  assertAbsent(within(preview).queryByTestId('alliance-status'));
  fireEvent.mouseLeave(pick);
  await waitFor(() => assertAbsent(screen.queryByRole('dialog', { name: '연합 #8 상세' })));
  fireEvent.click(pick);
  assert.equal(pick.getAttribute('aria-pressed'), 'true');
  assert.equal(pick.textContent, '선택됨');
  // 선택됨을 한 번 더 누르면 선택이 풀린다
  fireEvent.click(pick);
  assert.equal(pick.getAttribute('aria-pressed'), 'false');
  assert.equal(pick.textContent, '선택');
  fireEvent.click(pick);
  // 검색칸은 연합 ID(앞자리)·연합 이름·학교 이름으로 거르고, 고른 상대는 그대로다
  const cards = () => within(form).queryAllByRole('article').map((item) => item.getAttribute('aria-label'));
  assert.deepEqual(cards(), ['상대8', '상대12', '상대25']);
  fireEvent.change(input, { target: { value: '1' } });
  assert.deepEqual(cards(), ['상대12']);
  fireEvent.change(input, { target: { value: '2' } });
  assert.deepEqual(cards(), ['상대12', '상대25'], '번호 앞자리(25)나 이름(상대12)에 맞으면 남는다');
  fireEvent.change(input, { target: { value: '상대1' } });
  assert.deepEqual(cards(), ['상대12'], '연합 이름에 들어 있으면');
  fireEvent.change(input, { target: { value: 'pixel' } });
  assert.deepEqual(cards(), ['상대25'], '소속 학교 이름(대소문자 무시)에 들어 있으면');
  fireEvent.change(input, { target: { value: '9' } });
  within(form).getByText('표시할 연합이 없어요.');
  fireEvent.change(input, { target: { value: '' } });
  assert.equal(within(form).getByRole('button', { name: '상대8 선택' }).getAttribute('aria-pressed'), 'true');
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  await waitFor(() => assert.deepEqual(f.calls.filter((call) => call.route === 'POST /api/v1/alliances/7/matches').map((call) => (call.body as { opponentAllianceId: number }).opponentAllianceId), [8]));
});

test('상대 연합 목록은 4개씩 보이고 더 보기로 4개씩 더 펼친다', async () => {
  const full = (id: number) => ({ ...alliance(id, { name: `상대${id}` }), memberCount: 2 });
  mount({ mine: () => ok(alliance(7)), list(url) {
    if (url.pathname !== '/api/v1/alliances') return undefined;
    // 자기 연합(7)은 빼고, 첫 페이지 6개 → 다음 페이지 3개
    return url.searchParams.get('cursor') ? ok({ items: [20, 21, 22].map(full), nextCursor: null })
      : ok({ items: [7, 10, 11, 12, 13, 14, 15].map(full), nextCursor: 15 });
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '새 신청' }));
  const form = screen.getByRole('form', { name: '대결 신청' });
  const cards = () => within(form).queryAllByRole('article').map((card) => card.getAttribute('aria-label'));
  await waitFor(() => assert.deepEqual(cards(), ['상대10', '상대11', '상대12', '상대13']));
  const more = within(form).getByRole('button', { name: '상대 연합 목록 더 보기' });
  assert.equal(more.textContent, '더 보기');
  assert.match(more.className, /self-center/);
  fireEvent.click(within(form).getByRole('button', { name: '상대 연합 목록 더 보기' }));
  await waitFor(() => assert.deepEqual(cards(), ['상대10', '상대11', '상대12', '상대13', '상대14', '상대15', '상대20', '상대21']));
  fireEvent.click(within(form).getByRole('button', { name: '상대 연합 목록 더 보기' }));
  await waitFor(() => assert.equal(cards().length, 9));
  assertAbsent(within(form).queryByRole('button', { name: '상대 연합 목록 더 보기' }), '다 보이면 더 보기가 사라진다');
});

test('연합 찾기는 번호로 찾기 버튼 없이 연합 목록 제목 바로 아래 검색칸으로 카드를 거른다', async () => {
  mount({ list: (url) => url.pathname === '/api/v1/alliances'
    ? ok({ items: [alliance(9, { name: '불꽃' }), alliance(12, { name: '바다' }), alliance(19, { name: '하늘' })].map((item) => ({ ...item, memberCount: 1 })), nextCursor: null })
    : url.pathname === '/api/v1/alliances/12/universities' ? ok([{ id: 3, name: '부산대학교', logoUrl: null }])
      : url.pathname.endsWith('/universities') ? ok([]) : undefined });
  const panel = await openAllianceTab('연합 찾기');
  assertAbsent(within(panel).queryByRole('button', { name: '번호로 찾기' }));
  const heading = await within(panel).findByRole('heading', { name: '연합 목록' });
  const search = within(panel).getByRole('searchbox', { name: '연합 검색' });
  assertSameNode(heading.nextElementSibling, search.parentElement, '목록 맨 밑이 아니라 제목 바로 다음');
  await within(panel).findByRole('button', { name: '하늘 상세 보기' });
  const cards = () => within(panel).queryAllByRole('button', { name: / 상세 보기$/ }).map((button) => button.getAttribute('aria-label'));
  const searchFor = async (value: string, expected: string[]) => {
    fireEvent.change(search, { target: { value } });
    await waitFor(() => assert.deepEqual(cards(), expected, value));
  };
  await searchFor('1', ['바다 상세 보기', '하늘 상세 보기']);
  await searchFor('불꽃', ['불꽃 상세 보기']);
  await searchFor('부산', ['바다 상세 보기']);
  await searchFor('', ['불꽃 상세 보기', '바다 상세 보기', '하늘 상세 보기']);
});
const createForm = () => screen.getByRole('form', { name: '연합 만들기' });
const fillName = (value: string) => fireEvent.change(within(createForm()).getByLabelText('연합 이름'), { target: { value } });
const openCreateConfirmation = () => fireEvent.click(within(createForm()).getByRole('button', { name: '연합 만들기' }));
const confirmation = (label: string) => within(screen.getByRole('dialog', { name: `${label} 확인` }));
const confirmAction = (label: string) => fireEvent.click(confirmation(label).getByRole('button', { name: label }));
const submitCreate = () => { openCreateConfirmation(); confirmAction('연합 만들기'); };
const field = (detail: HTMLElement, term: string) => {
  const terms = [...detail.querySelectorAll('dt')];
  return terms.find((dt) => dt.textContent === term)?.nextElementSibling?.textContent;
};

for (const mode of ['active', 'scheduled', 'incoming', 'empty', 'error'] as const) {
  test(`대결 현황 ${mode} 우선순위·기본 버튼·이동`, async () => {
    const status = mode === 'active' ? 'IN_PROGRESS' : mode === 'scheduled' ? 'SCHEDULED' : 'REQUESTED';
    const data = matchOf(50, { status, ...(mode === 'incoming' ? { allianceAId: 8, allianceBId: 7 } : {}), startedAt: '2026-11-19T11:00:00+09:00', endedAt: '2026-11-19T15:00:00+09:00', scheduledStartAt: '2026-11-19T13:00:00+09:00', aScore: 1234, bScore: 987 });
    const row = { ...data, opponent: { id: 8, name: '상대 연합' }, direction: 'INCOMING', myScore: null, opponentScore: null, result: null };
    mount({ mine: () => ok(alliance(7)), match: () => ok(data), list(url) {
      if (!url.pathname.endsWith('/7/matches')) return;
      if (mode === 'error') return fail(403, 'DENIED');
      const selected = mode !== 'empty' && url.searchParams.get('status') === status && (mode !== 'incoming' || url.searchParams.get('direction') === 'INCOMING');
      return ok({ items: selected ? [row] : [], nextCursor: mode === 'incoming' && selected ? 50 : null });
    } });
    await openAllianceTab('대결');
    const menu = screen.getByRole('tablist', { name: '대결 메뉴' });
    if (mode === 'empty') {
      // 대결이 없으면 위쪽 현황은 아예 없고 (아래 진행·예정이 알려 준다), 새 신청 탭이 열린다
      await waitFor(() => assert.equal(within(menu).getByRole('tab', { name: '새 신청' }).getAttribute('aria-selected'), 'true'));
      assertAbsent(screen.queryByRole('region', { name: '대결 현황' }));
      assertAbsent(screen.queryByText('진행 중인 대결이 없어요'));
      return;
    }
    const board = screen.getByRole('region', { name: '대결 현황' });
    if (mode === 'error') {
      await within(board).findByText('현황을 불러오지 못했어요.');
      assert.equal(within(menu).getByRole('tab', { name: '진행·예정' }).getAttribute('aria-selected'), 'true');
      within(board).getByRole('button', { name: '다시 시도' });
      return;
    }
    const expected = mode === 'incoming' ? '신청 현황' : '진행·예정';
    const label = mode === 'active' ? /우리 연합 7 1,234점 56%, 상대 상대 연합 987점 44%/ : mode === 'scheduled' ? /상대 연합 대결 시작까지 1시간 0분/ : /수락 대기 1건 이상/;
    const action = await within(board).findByRole('button', { name: label });
    await waitFor(() => assert.equal(within(menu).getByRole('tab', { name: expected }).getAttribute('aria-selected'), 'true'));
    fireEvent.click(action);
    assert.equal(within(menu).getByRole('tab', { name: expected }).getAttribute('aria-selected'), 'true');
    if (mode === 'active' || mode === 'scheduled') await screen.findByRole('article', { name: '대결 #50' });
    if (mode === 'incoming') { fireEvent.click(await screen.findByRole('button', { name: '상대 연합 대결 #50 상세 보기' })); await screen.findByRole('button', { name: '수락' }); }
  });
}

for (const mode of ['scores', 'zero', 'empty'] as const) {
  test(`대결 현황의 학교 기여 ${mode}`, async () => {
    const contributions = mode === 'empty' ? [] : [
      { allianceId: 7, universityId: 1, universityName: '와플대학교', score: mode === 'zero' ? 0 : 12340 },
      { allianceId: 7, universityId: 2, universityName: '크로플대학교', score: mode === 'zero' ? 0 : 7560 },
      { allianceId: 8, universityId: 3, universityName: '상대 학교', score: 99 },
    ];
    const data = matchOf(50, { status: 'IN_PROGRESS', endedAt: '2026-11-19T15:00:00+09:00', contributions });
    const row = { ...data, opponent: { id: 8, name: '상대 연합' }, direction: 'OUTGOING', myScore: null, opponentScore: null, result: null };
    mount({ mine: () => ok(alliance(7)), match: () => ok(data), list(url) {
      if (!url.pathname.endsWith('/7/matches')) return;
      return ok({ items: url.searchParams.get('status') === 'IN_PROGRESS' ? [row] : [], nextCursor: null });
    } });
    await openAllianceTab('대결');
    const board = screen.getByRole('region', { name: '대결 현황' });
    await within(board).findByTestId('score-status');
    if (mode === 'empty') assertAbsent(within(board).queryByTestId('match-contributions'));
    else {
      const line = within(board).getByTestId('match-contributions');
      assert.equal(line.textContent, mode === 'zero' ? '와플대학교 0점 · 크로플대학교 0점' : '와플대학교 12,340점 (62%) · 크로플대학교 7,560점 (38%)');
      assertAbsent(line.closest('button'));
    }
  });
}

test('진행·예정의 예정된 대결은 상세 보기 없이 대결 상세가 바로 보인다', async () => {
  const data = matchOf(60, { status: 'SCHEDULED', scheduledStartAt: '2026-11-19T13:30:00+09:00' });
  const row = { ...data, opponent: { id: 8, name: '상대 연합' }, direction: 'OUTGOING', myScore: null, opponentScore: null, result: null };
  mount({ mine: () => ok(alliance(7)), match: () => ok(data), list(url) {
    if (!url.pathname.endsWith('/7/matches')) return;
    return ok({ items: url.searchParams.get('status') === 'SCHEDULED' ? [row] : [], nextCursor: null });
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(await screen.findByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '진행·예정' }));
  const upcoming = await screen.findByRole('region', { name: '예정된 대결' });
  const card = await within(upcoming).findByRole('article', { name: '대결 #60' });
  await within(card).findByText('예약 시작');
  assert.doesNotMatch(field(card, '예약 시작') ?? '', /KST/, '예약 시작에는 (KST)를 붙이지 않는다');
  assertAbsent(within(upcoming).queryByRole('button', { name: /상세 보기/ }));
  assertAbsent(within(card).queryByRole('button', { name: '이 대결 잊기' }));
});

test('진행 중 대결은 예약과 신청보다 우선하고 종료 시각 이후 정산 대기다', async () => {
  const data = matchOf(50, { status: 'IN_PROGRESS', endedAt: '2026-11-19T02:00:00Z', aScore: 4, bScore: 9 });
  const row = { ...data, opponent: { id: 8, name: '상대 연합' }, direction: 'INCOMING', myScore: null, opponentScore: null, result: null };
  mount({ mine: () => ok(alliance(7)), match: () => ok(data), list(url) {
    if (!url.pathname.endsWith('/7/matches')) return;
    return ok({ items: [{ ...row, status: url.searchParams.get('status') }], nextCursor: null });
  } });
  await openAllianceTab('대결');
  const board = screen.getByRole('region', { name: '대결 현황' });
  await within(board).findByText('정산 대기 중');
  assertAbsent(within(board).queryByText(/수락 대기/));
  assertAbsent(within(board).queryByText(/대결 시작까지/));
  // 진행·예정의 진행 중 대결은 상세 보기 없이 대결 상세가 바로 보인다
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '진행·예정' }));
  const live = screen.getByRole('region', { name: '진행 중 대결' });
  await within(live).findByRole('article', { name: '대결 #50' });
  assertAbsent(within(live).queryByRole('button', { name: /상세 보기/ }));
  assert.equal(screen.getAllByTestId('match-card').length, 1, '같은 대결을 두 번 그리지 않는다');
});

test('신청 현황의 대결 신청은 상대 연합 카드로 보이고 상세 보기로 대결 카드를 연다', async () => {
  const data = matchOf(50, { status: 'REQUESTED' });
  const row = { ...data, opponent: { id: 8, name: '상대 연합' }, direction: 'INCOMING', myScore: null, opponentScore: null, result: null };
  mount({ mine: () => ok(alliance(7)), match: () => ok(data), list(url) {
    if (url.pathname === '/api/v1/alliances/8/universities') return ok([{ id: 3, name: '상대 대학', logoUrl: null }]);
    if (!url.pathname.endsWith('/7/matches')) return;
    const incoming = url.searchParams.get('status') === 'REQUESTED' && url.searchParams.get('direction') === 'INCOMING';
    return ok({ items: incoming ? [row] : [], nextCursor: null });
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '신청 현황' }));
  const list = await screen.findByRole('list', { name: '받은 대결 신청' });
  const card = await within(list).findByRole('article', { name: '상대 연합' });
  within(card).getByText(`대결 #50 · ${data.durationHours}시간`);
  await within(card).findByRole('list', { name: '상대 연합 소속 학교' });
  within(card).getByText('상대 대학');
  const open = within(card).getByRole('button', { name: '상대 연합 대결 #50 상세 보기' });
  assert.equal(open.textContent, '상세 보기');
  fireEvent.click(open);
  assert.equal(open.getAttribute('aria-expanded'), 'true');
  // 상세는 연합 찾기처럼 카드 위 팝오버로 뜨고, Escape로 닫힌다
  const popover = screen.getByRole('dialog', { name: '대결 #50 상세' });
  await within(popover).findByTestId('match-card');
  assertAbsent(within(popover).queryByRole('button', { name: /새로고침/ }));
  assertAbsent(within(popover).queryByRole('button', { name: '이 대결 잊기' }));
  assert.doesNotMatch(within(popover).getByTestId('match-card').className, /rpg-box|border-2/, '팝오버 안 대결 카드는 따로 박스를 두르지 않는다');
  assert.equal(within(popover).getByRole('heading', { name: '대결 #50 상세' }).tagName, 'H3');
  assert.match((await within(popover).findByRole('heading', { name: '대결 #50' })).className, /sr-only/, '팝오버 제목과 겹치는 대결 #50은 화면에서 숨긴다');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => assert.equal(open.getAttribute('aria-expanded'), 'false'));
  assertAbsent(screen.queryByTestId('match-card'));
});

test('받은·보낸·끝난 대결 신청은 4개씩 보이고 더 보기로 4개씩 더 펼친다', async () => {
  const rows = (direction: string, from: number) => [0, 1, 2, 3, 4, 5].map((i) => ({ ...matchOf(from + i, { status: 'REQUESTED' }),
    opponent: { id: from + i, name: `${direction}${from + i}` }, direction, myScore: null, opponentScore: null, result: null }));
  const reads = new Map<number, number>();
  const universityReads = (id: number) => reads.get(id) ?? 0;
  mount({ mine: () => ok(alliance(7)), list(url) {
    const school = url.pathname.match(/^\/api\/v1\/alliances\/(\d+)\/universities$/);
    if (school) {
      const id = Number(school[1]);
      reads.set(id, universityReads(id) + 1);
      return ok([105, 205, 305].includes(id) ? [{ id: 1, name: '숨은 대학', logoUrl: null }] : []);
    }
    if (!url.pathname.endsWith('/7/matches')) return;
    if (url.searchParams.get('status') === 'CANCELED') return ok({ items: rows('OUTGOING', 300).map((row) => ({ ...row, status: 'CANCELED' })), nextCursor: null });
    if (url.searchParams.get('status') !== 'REQUESTED') return;
    const direction = url.searchParams.get('direction')!;
    return ok({ items: rows(direction, direction === 'INCOMING' ? 100 : 200), nextCursor: null });
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '신청 현황' }));
  for (const name of ['받은 대결 신청', '보낸 대결 신청', '끝난 신청']) {
    if (name === '끝난 신청') fireEvent.click(screen.getByRole('button', { name: /끝난 신청\(취소·거절·만료\)/ }));
    const list = await screen.findByRole('list', { name });
    assert.equal(within(list).getAllByRole('article').length, 4);
    // 목록 제목 바로 아래 칸은 대결 번호(앞자리)·상대 연합 이름·상대 학교 이름으로 거른다
    const search = screen.getByRole('searchbox', { name: `${name} 검색` });
    const numbers = () => within(search.parentElement!).queryAllByRole('article').map((card) => Number(card.textContent?.match(/대결 #(\d+)/)?.[1]));
    const first = numbers()[0];
    fireEvent.change(search, { target: { value: String(first + 5) } });
    assert.deepEqual(numbers(), [first + 5]);
    fireEvent.change(search, { target: { value: `ing${first + 1}` } });
    assert.deepEqual(numbers(), [first + 1], '상대 연합 이름(대소문자 무시)');
    // 더 보기 뒤에 숨은 카드의 학교도 검색할 때 불러와 거른다
    assert.equal(universityReads(first + 5), 0, '그리지 않은 카드의 학교는 검색 전에 읽지 않는다');
    fireEvent.change(search, { target: { value: '숨은' } });
    await waitFor(() => assert.deepEqual(numbers(), [first + 5]));
    fireEvent.change(search, { target: { value: '없는 학교' } });
    within(search.parentElement!).getByText('표시할 대결이 없어요.');
    fireEvent.change(search, { target: { value: '' } });
    const more = screen.getByRole('button', { name: `${name} 더 보기` });
    assert.equal(more.textContent, '더 보기');
    fireEvent.click(more);
    await waitFor(() => assert.equal(within(screen.getByRole('list', { name })).getAllByRole('article').length, 6));
    assertAbsent(screen.queryByRole('button', { name: `${name} 더 보기` }));
  }
});

test('연합 소속 대결 메뉴의 이력에서 종료 대결 상세를 연다', async () => {
  const ended = matchOf(50, { status: 'FINISHED', aScore: 23, bScore: 12, winnerAllianceId: 7 });
  mount({ mine: () => ok(alliance(7)), match: () => ok(ended), list(url) {
    if (url.searchParams.get('scope') === 'MEMBERSHIP_HISTORY') return ok({ items: [{ ...alliance(7), memberCount: 2 }], nextCursor: null });
    if (url.pathname.endsWith('/7/matches') && url.searchParams.get('status') === 'FINISHED') return ok({ items: [{ ...ended, opponent: { id: 8, name: '상대 연합' }, direction: 'OUTGOING', myScore: 23, opponentScore: 12, result: 'WIN' }], nextCursor: null });
    return undefined;
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '이력' }));
  fireEvent.click(await screen.findByRole('button', { name: '연합 7 종료 대결 보기' }));
  fireEvent.click(await screen.findByRole('button', { name: '상대 연합 대결 #50 상세 보기' }));
  const card = await screen.findByRole('article', { name: '대결 #50' });
  await waitFor(() => assert.equal(field(card, '점수'), '23 : 12'));
});

test('끝난 신청은 펼치기 전 조회하지 않고 펼친 뒤 폴링하지 않는다', async (t) => {
  const advance = mockQueryPolling(t);
  let canceled = 0;
  mount({ mine: () => ok(alliance(7)), list(url) {
    if (url.pathname.endsWith('/7/matches') && url.searchParams.get('status') === 'CANCELED') canceled++;
    return undefined;
  } });
  await openAllianceTab('대결');
  fireEvent.click(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '신청 현황' }));
  await act(async () => { advance(15_000); });
  assert.equal(canceled, 0);
  const ended = screen.getByRole('button', { name: '끝난 신청(취소·거절·만료)' });
  assertAbsent(screen.queryByRole('button', { name: '번호로 찾기' }), '신청 현황은 목록마다 대결 번호로 거른다');
  assert.equal(ended.getAttribute('aria-expanded'), 'false');
  const endedPanel = document.getElementById(ended.getAttribute('aria-controls')!);
  assert.ok(endedPanel?.hidden);
  fireEvent.click(ended);
  assert.equal(ended.getAttribute('aria-expanded'), 'true');
  await waitFor(() => assert.equal(canceled, 1));
  fireEvent.click(ended);
  assert.ok(endedPanel.hidden);
  await act(async () => { advance(30_000); });
  assert.equal(canceled, 1);
  fireEvent.click(ended);
  assert.equal(ended.getAttribute('aria-expanded'), 'true');
  assert.equal(canceled, 1);
});

test('숨긴 신청 현황 패널의 보낸 신청 목록은 폴링하지 않는다', async (t) => {
  const advance = mockQueryPolling(t);
  let outgoing = 0;
  mount({ mine: () => ok(alliance(7)), list(url) {
    if (url.pathname.endsWith('/7/matches') && url.searchParams.get('direction') === 'OUTGOING') outgoing++;
    return undefined;
  } });
  await openAllianceTab('대결');
  const menu = screen.getByRole('tablist', { name: '대결 메뉴' });
  fireEvent.click(within(menu).getByRole('tab', { name: '신청 현황' }));
  await waitFor(() => assert.equal(outgoing, 1));
  await act(async () => { advance(15_000); });
  await waitFor(() => assert.equal(outgoing, 2));
  fireEvent.click(within(menu).getByRole('tab', { name: '이력' }));
  await act(async () => { advance(30_000); });
  assert.equal(outgoing, 2);
});

test('현황 조회가 늦어도 사용자가 먼저 선택한 패널은 바뀌지 않는다', async () => {
  let release: (value: Response) => void = () => {};
  const deferred = new Promise<Response>((resolve) => { release = resolve; });
  mount({ mine: () => ok(alliance(7)), list: (url) => url.pathname.endsWith('/7/matches') ? deferred.then((response) => response.clone()) : undefined });
  await openAllianceTab('대결');
  const menu = screen.getByRole('tablist', { name: '대결 메뉴' });
  assert.equal(within(menu).getByRole('tab', { name: '진행·예정' }).getAttribute('aria-selected'), 'true');
  fireEvent.click(within(menu).getByRole('tab', { name: '이력' }));
  await act(async () => release(ok({ items: [], nextCursor: null })));
  await waitFor(() => assertAbsent(screen.queryByRole('region', { name: '대결 현황' })));
  assert.equal(within(menu).getByRole('tab', { name: '이력' }).getAttribute('aria-selected'), 'true');
});

test('대결 메뉴는 네 패널 중 하나만 표시한다', async () => {
  mount({ mine: () => ok(alliance(7)) });
  await openAllianceTab('대결');
  const menu = await screen.findByRole('tablist', { name: '대결 메뉴' });
  assert.deepEqual(within(menu).getAllByRole('tab').map((tab) => tab.textContent), ['진행·예정', '신청 현황', '새 신청', '이력']);
  for (const [name, expected] of [['진행·예정', '진행 중이거나 예정된 대결이 없어요'], ['신청 현황', '받은 대결 신청'], ['새 신청', '대결 신청'], ['이력', '이전 연합 대결 이력']] as const) {
    fireEvent.click(within(menu).getByRole('tab', { name }));
    const panel = screen.getByRole('tabpanel', { name });
    assert.equal(screen.getAllByRole('tabpanel', { name: /진행·예정|신청 현황|새 신청|이력/ }).length, 1);
    await waitFor(() => assert.ok(within(panel).queryByText(expected) || within(panel).queryByRole('form', { name: expected })));
    if (name === '진행·예정') assertAbsent(within(panel).queryByText('표시할 대결이 없어요.'));
  }
});

test('깨끗한 저장소에서도 서버가 반환한 내 연합을 상세 추가 요청 없이 표시한다', async () => {
  const f = mount({ mine: () => ok(alliance(12, { status: 'IN_MATCH', totalScore: 98765 })) });
  const detail = await screen.findByRole('article', { name: '연합 #12' });
  assert.equal(field(detail, '총점'), '98,765점');
  assert.deepEqual(f.routes('GET /api/v1/alliances/me'), ['GET /api/v1/alliances/me']);
  assert.deepEqual(f.details(), []);
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  await openApplicationDecision();
});

test('우리 연합은 박스 없이 총점을 소속 학교 위에 두고, 학교마다 로고·이름·얻은 점수를 보인다', async () => {
  mount({ mine: () => ok(alliance(12, { totalScore: 1500 })), list(url) {
    if (url.pathname !== '/api/v1/alliances/12/universities') return undefined;
    return ok([{ id: YONSEI, name: '연세대학교', logoUrl: 'https://cdn.example/yonsei.png', score: 1200 },
      { id: 4, name: '전남대학교', logoUrl: null }]);
  } });
  const detail = await screen.findByRole('article', { name: '연합 #12' });
  assert.ok(!detail.classList.contains('rpg-box'), '우리 연합은 박스에 넣지 않는다');
  const members = await within(detail).findByRole('list', { name: '소속 학교' });
  assert.equal(field(detail, '총점'), '1,500점');
  const total = [...detail.querySelectorAll('dt')].find((dt) => dt.textContent === '총점')!;
  assert.ok(total.compareDocumentPosition(members) & Node.DOCUMENT_POSITION_FOLLOWING, '총점은 학교 목록 위');
  const rows = within(members).getAllByRole('listitem');
  assert.deepEqual(rows.map((row) => within(row).getByTestId('alliance-member-score').textContent), ['1,200점', '—']);
  assert.equal(within(rows[0]).getByRole('img', { name: '연세대학교 이미지', hidden: true }).getAttribute('src'), 'https://cdn.example/yonsei.png');
  assert.ok(within(rows[1]).getByRole('img', { name: '전남대학교 기본 배지', hidden: true }));
});

test('연합 상단 탭은 한 패널만 표시하고, 키보드로 탭에 포커스만 옮길 때 목록을 조회하지 않는다', async () => {
  const f = mount({ mine: () => ok(alliance(7)) });
  const menu = await screen.findByRole('tablist', { name: '연합 메뉴' });
  const tabs = within(menu).getAllByRole('tab');
  assert.deepEqual(tabs.map((tab) => tab.textContent), ['우리 연합', '가입 신청', '대결', '연합 찾기']);
  const icons = tabs.map((tab) => tab.querySelector('svg[aria-hidden="true"] path')?.getAttribute('d'));
  assert.ok(icons.every(Boolean) && new Set(icons).size === tabs.length, '각 탭에 이름과 분리된 고유 아이콘을 표시한다');
  const overview = within(menu).getByRole('tab', { name: '우리 연합', selected: true });
  const requests = within(menu).getByRole('tab', { name: '가입 신청' });
  await screen.findByRole('article', { name: '연합 #7' });
  act(() => overview.focus());
  fireEvent.keyDown(overview, { key: 'ArrowRight' });
  assertSameNode(document.activeElement, requests);
  screen.getByRole('tabpanel', { name: '우리 연합' });
  assert.equal(screen.getAllByRole('tabpanel').length, 1);
  assert.deepEqual(f.routes('GET /api/v1/alliances/').sort(), ['GET /api/v1/alliances/7/universities', 'GET /api/v1/alliances/me']);
  assert.deepEqual(f.routes('GET /api/v1/alliances').filter((route) => route.endsWith('/alliances')), []);

  const form = await openApplicationDecision();
  assertAbsent(screen.queryByRole('article', { name: '연합 #7' }));
  assert.equal(screen.getAllByRole('tabpanel').length, 1);
  fireEvent.change(within(form).getByRole('searchbox', { name: '받은 가입 신청 검색' }), { target: { value: '31' } });
  await openAllianceTab('대결');
  assert.deepEqual(f.routes('POST /api/v1/alliances/'), [], '대결 탭을 여는 동작은 대결 신청을 보내지 않는다');
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  assert.equal((within(await openApplicationDecision()).getByRole('searchbox', { name: '받은 가입 신청 검색' }) as HTMLInputElement).value, '31');
});

test('가입 신청과 대결은 선택된 탭만 폴링하고, 다시 열면 상태를 유지한 채 즉시 조회한다', async (t) => {
  const advance = mockQueryPolling(t);
  let current = matchOf(50);
  const f = mount({ mine: () => ok(alliance(7)), match: () => ok(current), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }) });
  const reads = () => ['/7/applications', '/applications/me', '/7/matches', '/matches/50']
    .map((path) => f.routes(`GET /api/v1/alliances${path}`).length);
  const tick = () => act(async () => { advance(15_000); });

  const applications = await openAllianceTab('가입 신청');
  await within(applications).findAllByText('가입 신청이 없어요.');
  await waitFor(() => assert.deepEqual(reads(), [1, 1, 0, 0]));
  await tick();
  assert.deepEqual(reads(), [2, 2, 0, 0], '열린 가입 신청 탭은 받은 신청과 보낸 신청을 폴링한다');

  await openAllianceTab('대결');
  const card = await matchCard();
  const status = await within(card).findByTestId('match-status');
  assert.equal(status.textContent, '수락 대기');
  await openAllianceTab('우리 연합');
  current = { ...current, status: 'IN_PROGRESS' };
  await tick();
  const hiddenReads = reads();
  await tick();
  assert.deepEqual(reads(), hiddenReads, '숨겨진 탭에서는 신청 목록, 대결 목록, 대결 상세를 폴링하지 않는다');

  const reopened = await openAllianceTab('대결');
  assertSameNode(within(reopened).getByRole('article', { name: '대결 #50' }), card);
  await waitFor(() => assert.equal(status.textContent, '진행 중'));
  const reopenedReads = reads();
  assert.ok(reopenedReads[2] > hiddenReads[2] && reopenedReads[3] > hiddenReads[3], '대결 탭을 다시 열면 목록과 상세를 즉시 갱신한다');
  await tick();
  const polledReads = reads();
  assert.ok(polledReads[2] > reopenedReads[2] && polledReads[3] > reopenedReads[3], '대결 탭이 열려 있는 동안에는 목록과 상세 폴링을 재개한다');

  await openAllianceTab('가입 신청');
  await waitFor(() => { const currentReads = reads(); assert.ok(currentReads[0] > polledReads[0] && currentReads[1] > polledReads[1]); });
});

test('현재 소속이 없어도 이력 탭에서 과거 소속의 종료 대결만 카드로 조회하고 상세는 팝오버로 연다', async () => {
  const historyReads: string[] = [];
  const previous = alliance(7, { name: '이전 연합', status: 'EXPIRED' });
  const ended = matchOf(50, { status: 'FINISHED', endedAt: '2026-11-18T12:00:00+09:00', winnerAllianceId: 7, aScore: 10, bScore: 2 });
  mount({ match: () => ok(ended), list(url) {
    if (url.searchParams.get('scope') === 'MEMBERSHIP_HISTORY') {
      historyReads.push(url.pathname);
      return ok({ items: [{ ...previous, memberCount: 0 }], nextCursor: null });
    }
    if (url.pathname === '/api/v1/alliances/7/matches' && url.searchParams.get('status') === 'FINISHED') {
      historyReads.push(url.pathname);
      return ok({ items: [{ ...ended, opponent: { id: 8, name: '상대 연합' }, direction: 'OUTGOING', result: 'WIN', myScore: 10, opponentScore: 2 }], nextCursor: null });
    }
  } });
  await screen.findByRole('form', { name: '연합 만들기' });
  assert.deepEqual(historyReads, []);
  const panel = await openAllianceTab('대결');
  fireEvent.click(await within(panel).findByRole('button', { name: '이전 연합 종료 대결 보기' }));
  // 과거 연합과 종료 대결이 카드로 보이고, 고른 연합 카드는 '종료 대결 보기'가 눌린 상태다
  assert.equal(within(panel).getByRole('button', { name: '이전 연합 종료 대결 보기' }).getAttribute('aria-pressed'), 'true');
  const matchList = await within(panel).findByRole('list', { name: '이전 연합 종료 대결' });
  const matchCardItem = await within(matchList).findByRole('article', { name: '상대 연합' });
  within(matchCardItem).getByText('승리 · 10 : 2');
  // 상세는 카드 위 팝오버로 뜨고, 상태는 제목 줄 오른쪽에 있다
  const open = within(matchCardItem).getByRole('button', { name: '상대 연합 대결 #50 상세 보기' });
  fireEvent.click(open);
  const popover = await screen.findByRole('dialog', { name: '대결 #50 상세' });
  const card = await within(popover).findByRole('article', { name: '대결 #50' });
  await waitFor(() => assert.equal(field(card, '점수'), '10 : 2'));
  assert.equal((await within(popover).findByTestId('match-status')).textContent, '종료');
  assertAbsent(within(popover).queryByRole('button', { name: '상세 닫기' }), '팝오버는 바깥 클릭·Esc로 닫는다');
  assert.deepEqual(historyReads, ['/api/v1/alliances', '/api/v1/alliances/7/matches']);
  // 다른 탭을 눌러도(바깥 클릭이라 팝오버는 닫힘) 돌아오면 고른 연합의 종료 대결 목록은 그대로다
  const tab = within(screen.getByRole('tablist', { name: '연합 메뉴' })).getByRole('tab', { name: '우리 연합' });
  fireEvent.pointerDown(tab);
  fireEvent.click(tab);
  await waitFor(() => assertAbsent(screen.queryByRole('dialog', { name: '대결 #50 상세' })));
  const back = await openAllianceTab('대결');
  await within(back).findByRole('list', { name: '이전 연합 종료 대결' });
  assert.equal(open.getAttribute('aria-expanded'), 'false');
});

test('연합을 만들면 다듬은 이름과 기간을 보내고 서버 소속을 다시 조회한다', async () => {
  const f = mount();
  await screen.findByRole('form', { name: '연합 만들기' });
  screen.getByText(/한양대학교이\(가\) 창립 학교가 되는 연합/);
  fillName('  한양 연합  ');
  screen.getByText('5/50자 · 앞뒤 공백은 빼고 저장돼요');
  fireEvent.click(within(screen.getByRole('group', { name: '연합 유지 기간' })).getByRole('button', { name: '48h' }));
  screen.getByText('만들면 48시간 (2일) 뒤에 만료돼요.');
  openCreateConfirmation();
  confirmation('연합 만들기').getByText('연합 이름: 한양 연합');
  confirmation('연합 만들기').getByText('유지 기간: 48시간 (2일)');
  fireEvent.click(confirmation('연합 만들기').getByRole('button', { name: '취소' }));
  assert.deepEqual(f.posts(), [], '취소한 생성은 보내지 않는다');
  assert.equal((within(createForm()).getByLabelText('연합 이름') as HTMLInputElement).value, '  한양 연합  ');
  submitCreate();

  const detail = await screen.findByTestId('alliance-detail');
  assert.deepEqual(f.posts(), [{ name: '한양 연합', durationHours: 48 }]);
  await waitFor(() => assert.equal(within(detail).getByRole('heading', { level: 3 }).textContent, '한양 연합'));
  assert.equal(screen.getByTestId('alliance-status').textContent, '활동 중');
  assert.equal(field(detail, '연합 ID'), '#7');
  assert.equal(field(detail, '유지 기간'), '48시간 (2일)');
  assert.match(field(detail, '만료 시각') ?? '', /2026.*11.*20.*\d$/);
  assert.equal(field(detail, '남은 시간'), '만료까지 24시간 0분');
  screen.getByText('연합을 만들었어요.');
  assert.equal(f.membershipReads(), 2);
  assert.equal(f.store.data.has('sour.alliance.created.v1:5'), false);
  assertAbsent(screen.queryByRole('form', { name: '연합 만들기' }), '소속된 뒤에는 만들기 폼을 숨긴다');
  await openAllianceTab('연합 찾기');
  screen.getByRole('heading', { name: '연합 목록' });
  await openApplicationDecision();
  screen.getByRole('region', { name: '받은 가입 신청' });
});

test('낡은 로컬 값은 서버 소속과 무관하며 로딩·오류를 미가입으로 표시하지 않는다', async (t) => {
  const advance = mockQueryPolling(t);
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  let reply: () => Response | Promise<Response> = () => pending;
  const f = mount({ store: fakeStorage({ 'sour.alliance.created.v1:5': '12' }), mine: () => reply() });
  try {
    await screen.findByText('우리 연합을 확인하는 중이에요.');
    assertAbsent(screen.queryByRole('form', { name: '연합 만들기' }));
    assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  } finally {
    finish(fail(400, 'COMMON_INVALID_INPUT', '소속 조회 실패'));
  }
  await screen.findByText(/우리 연합을 확인하지 못했어요/);
  assertAbsent(screen.queryByRole('form', { name: '연합 만들기' }));
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  // 다시 확인 버튼 없이, 오류 상태에서도 15초 주기로 다시 읽는다
  assertAbsent(screen.queryByRole('button', { name: '우리 연합 다시 확인' }));
  screen.getByText('잠시 뒤 자동으로 다시 확인해요.');
  reply = () => ok(alliance(12));
  await act(async () => { advance(15_000); });
  const article = await screen.findByRole('article', { name: '연합 #12' });
  assertAbsent(within(article).queryByRole('button', { name: '우리 연합 다시 확인' }));
  reply = () => fail(400, 'COMMON_INVALID_INPUT', '재조회 실패');
  await act(async () => { advance(15_000); });
  await screen.findByText(/우리 연합을 확인하지 못했어요\. 재조회 실패/);
  assertAbsent(screen.queryByRole('form', { name: '연합 만들기' }), '재조회 오류를 미가입으로 숨기지 않는다');
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  reply = () => ok(null);
  await act(async () => { advance(15_000); });
  await screen.findByRole('form', { name: '연합 만들기' });
  assertAbsent(screen.queryByRole('button', { name: '우리 연합 다시 확인' }), '미소속 안내 아래에도 버튼이 없다');
  assert.deepEqual(f.details(), [], '낡은 번호로 상세 요청을 보내지 않는다');
  const detail = await lookup(12);
  assertAbsent(within(detail).queryByRole('button', { name: '우리 연합으로 기억' }));
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  assertAbsent(screen.queryByRole('form', { name: '대결 신청' }));
});

test('우리 학교가 이미 연합에 소속돼 있으면(409) 번호 없이 서버 소속을 다시 확인할 수 있다', async () => {
  const f = mount({ create: () => fail(409, 'ALLY_UNIVERSITY_ALREADY_JOINED', '이미 연합에 소속된 학교입니다.') });
  await screen.findByRole('form', { name: '연합 만들기' });
  fillName('두 번째 연합');
  submitCreate();
  const error = await screen.findByTestId('alliance-create-error');
  assert.equal(error.getAttribute('role'), 'alert');
  assert.match(error.textContent ?? '', /^우리 학교는 이미 연합에 소속돼 있어요\.한 학교는 연합 하나에만 소속될 수 있어요/);
  assert.equal(f.store.data.size, 0, '실패한 생성은 기억하지 않는다');
  fireEvent.click(within(error).getByRole('button', { name: '우리 연합 다시 확인' }));
  await waitFor(() => assert.equal(f.membershipReads(), 2));
  assert.equal((within(createForm()).getByLabelText('연합 이름') as HTMLInputElement).value, '두 번째 연합', '입력은 그대로 둔다');
});

test('활동 중이 아닌 회원(403), 입력 오류(400)는 각각 알리고, 다시 누르면 다시 보낸다', async () => {
  let reply = () => fail(403, 'ALLY_USER_NOT_ACTIVE', '활성 회원만 연합을 생성할 수 있습니다.');
  const f = mount({ create: () => reply() });
  await screen.findByRole('form', { name: '연합 만들기' });
  fillName('연합');
  submitCreate();
  await waitFor(() => assert.match(screen.getByTestId('alliance-create-error').textContent ?? '', /^활동 중인 회원만 연합을 만들 수 있어요\./));
  reply = () => fail(400, 'COMMON_INVALID_INPUT', '입력값이 올바르지 않습니다.', [{ field: 'name', reason: '서버 이름 규칙' }]);
  submitCreate();
  await waitFor(() => assert.equal(screen.getByTestId('alliance-create-error').textContent, '연합을 만들지 못했어요. 서버 이름 규칙'));
  assert.equal(within(createForm()).getByLabelText('연합 이름').getAttribute('aria-invalid'), 'true');
  reply = () => { throw new TypeError('network down'); };
  submitCreate();
  await waitFor(() => assert.match(screen.getByTestId('alliance-create-error').textContent ?? '', /응답을 받지 못했다면 같은 학교 연합이 이미 생겼을 수 있어요/));
  assert.equal(f.posts().length, 3, '자동 재시도 없이 누를 때마다 한 번');
});

test('이름이 비었거나 50자를 넘으면 보내지 않는다. 앞뒤 공백을 뺀 50자는 보낸다', async () => {
  const f = mount();
  await screen.findByRole('form', { name: '연합 만들기' });
  const input = within(createForm()).getByLabelText('연합 이름');
  for (const [value, message] of [['   ', '연합 이름을 입력해 주세요.'], ['가'.repeat(51), '연합 이름은 50자 이하로 입력해 주세요.']]) {
    fillName(value);
    openCreateConfirmation();
    assert.equal(screen.getByRole('alert').textContent, message);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
  }
  assert.deepEqual(f.posts(), []);
  fillName(`  ${'가'.repeat(50)}  `);
  assert.equal(input.getAttribute('aria-invalid'), 'false', '고치면 오류 표시를 지운다');
  submitCreate();
  await screen.findByTestId('alliance-detail');
  assert.deepEqual(f.posts(), [{ name: '가'.repeat(50), durationHours: 24 }]);
});

test('만료 시각에 15초 주기를 기다리지 않고 서버 소속을 다시 읽는다', async () => {
  const expires = NOW + 300;
  let clock = NOW;
  const f = mount({ now: () => clock, mine: () => ok(clock < expires ? alliance(4, { expiredAt: new Date(expires).toISOString() }) : null) });
  await screen.findByRole('article', { name: '연합 #4' });
  clock = expires;
  await screen.findByRole('form', { name: '연합 만들기' });
  assert.equal(f.membershipReads(), 2);
  assert.deepEqual(f.details(), []);
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
});

test('브라우저 저장소를 쓸 수 없어도 만든 연합을 보인다', async () => {
  const store = fakeStorage();
  store.storage.getItem = () => { throw new Error('blocked'); };
  store.storage.setItem = () => { throw new Error('blocked'); };
  store.storage.removeItem = () => { throw new Error('blocked'); };
  mount({ store });
  await screen.findByRole('form', { name: '연합 만들기' });
  fillName('저장소 없는 연합');
  submitCreate();
  const detail = await screen.findByTestId('alliance-detail');
  await waitFor(() => assert.equal(field(detail, '연합 ID'), '#7'));
  assertAbsent(screen.queryByRole('form', { name: '연합 만들기' }));
});

test('배포 플래그가 꺼져 있으면 초대 탭을 노출하거나 조회하지 않는다', async () => {
  const f = mount();
  await screen.findByRole('form', { name: '연합 만들기' });
  assert.deepEqual(screen.getAllByRole('tab').map((tab) => tab.textContent), ['우리 연합', '가입 신청', '대결', '연합 찾기']);
  assertAbsent(screen.queryByRole('tab', { name: '초대' }));
  assertAbsent(screen.queryByRole('heading', { name: '연합 초대' }));
  assert.deepEqual(f.calls.filter(({ route }) => route.includes('/invitations')), []);
});

test('초대 내역을 구분하고, 받은 초대를 확인한 뒤 한 번만 처리해 목록과 소속을 갱신한다', async () => {
  const incoming = { id: 61, alliance: { id: 7, name: '보낸 연합' }, university: ME.university,
    status: 'PENDING', createdAt: new Date(NOW).toISOString(), approvalBlockReason: null };
  let membership: Alliance | null = null;
  let state = 'PENDING';
  const f = mount({ invitationsEnabled: true, mine: () => ok(membership), list: (url) => {
    if (url.pathname.endsWith('/invitations/me')) return ok({ items: [{ ...incoming, status: state }], nextCursor: null });
    if (url.pathname.endsWith('/7/invitations')) return ok({ items: [{ ...incoming, id: 62, university: { id: YONSEI, name: '연세대학교' },
      approvalBlockReason: 'UNIVERSITY_ALREADY_JOINED' }], nextCursor: null });
  }, decideInvitation: (id) => {
    membership = alliance(7);
    state = 'ACCEPTED';
    return ok(application(id, 7, 'ACCEPTED', ME.university.id));
  } });
  assert.deepEqual(f.routes('GET /api/v1/alliances/invitations'), []);
  await screen.findByRole('tab', { name: '우리 연합' });
  const tabs = screen.getAllByRole('tab');
  assert.deepEqual(tabs.map((tab) => tab.textContent), ['우리 연합', '가입 신청', '대결', '연합 찾기', '초대']);
  const icons = tabs.map(tab => tab.querySelector('svg[aria-hidden="true"] path')?.getAttribute('d'));
  assert.equal(new Set(icons).size, 5);
  assert.equal(icons.every(Boolean), true);
  const overview = within(await openAllianceTab('우리 연합'));
  assertAbsent(overview.queryByRole('heading', { name: '연합 초대' }));
  assertAbsent(overview.queryByRole('region', { name: '받은 연합 초대' }));
  const inviteTab = screen.getByRole('tab', { name: '초대' });
  await screen.findByTestId('tab-badge-invitations');
  assert.equal(inviteTab.getAttribute('data-has-badge'), 'true');
  const panel = within(await openAllianceTab('초대'));
  panel.getByRole('heading', { name: '연합 초대', level: 2 });
  const received = within(panel.getByRole('region', { name: '받은 연합 초대' }));
  assertAbsent(panel.queryByRole('region', { name: '보낸 연합 초대' }));
  const approve = await received.findByRole('button', { name: '보낸 연합 초대 승인' });
  fireEvent.click(approve);
  confirmation('초대 승인').getByText('보낸 연합에서 보낸 연합 초대');
  fireEvent.click(confirmation('초대 승인').getByRole('button', { name: '취소' }));
  assert.deepEqual(f.routes('PATCH'), []);
  fireEvent.click(approve);
  const execute = confirmation('초대 승인').getByRole('button', { name: '초대 승인' });
  fireEvent.click(execute);
  fireEvent.click(execute);
  await panel.findByText('연합에 가입했어요.');
  await waitFor(() => assert.equal(document.activeElement?.textContent, '연합 초대'));
  await waitFor(() => assertAbsent(screen.queryByTestId('tab-badge-invitations')));
  assert.equal(inviteTab.hasAttribute('data-has-badge'), false);
  await received.findByText('보낸 연합 · 승인');
  const sent = within(await panel.findByRole('region', { name: '보낸 연합 초대' }));
  await sent.findByText('초대받은 학교가 이미 다른 연합에 속해 있어요.');
  assertAbsent(sent.queryByRole('button', { name: '연세대학교 초대 승인' }));
  const refreshedOverview = within(await openAllianceTab('우리 연합'));
  await waitFor(() => assert.equal(field(refreshedOverview.getByTestId('alliance-detail'), '연합 ID'), '#7'));
  assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/invitations/61/approve']);
});

test('승인 불가 사유를 표시하고 거절 응답이 끊기면 성공으로 표시하지 않는다', async () => {
  const f = mount({ invitationsEnabled: true, list: (url) => url.pathname.endsWith('/invitations/me') ? ok({
    items: [{ id: 62, alliance: { id: 7, name: '대상 연합' }, university: ME.university, status: 'PENDING',
      createdAt: new Date(NOW).toISOString(), approvalBlockReason: 'UNIVERSITY_ALREADY_JOINED' }], nextCursor: null,
  }) : undefined, decideInvitation: () => { throw new TypeError('network down'); } });
  const panel = within(await openAllianceTab('초대'));
  const approve = await panel.findByRole('button', { name: '대상 연합 초대 승인' });
  assert.equal((approve as HTMLButtonElement).disabled, true);
  fireEvent.click(panel.getByRole('button', { name: '대상 연합 초대 거절' }));
  confirmAction('초대 거절');
  await panel.findByText(/서버 응답을 확인하지 못했어요/);
  assertAbsent(panel.queryByText('연합 초대를 거절했어요.'));
  assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/invitations/62/reject']);
});

for (const status of ['ACCEPTED', 'EMPTY'] as const) {
  test(`${status} 받은 초대에는 레드닷을 표시하지 않는다`, async () => {
    const f = mount({ invitationsEnabled: true, list: (url) => url.pathname.endsWith('/invitations/me') ? ok({
      items: status === 'EMPTY' ? [] : [{ id: 61, alliance: { id: 7, name: '연합' }, university: ME.university,
        status, createdAt: new Date(NOW).toISOString(), approvalBlockReason: null }], nextCursor: null,
    }) : undefined });
    await waitFor(() => assert.ok(f.calls.some(({ route }) => route.includes('/invitations/me'))));
    await openAllianceTab('초대');
    await screen.findByRole('region', { name: '받은 연합 초대' });
    assertAbsent(screen.queryByTestId('tab-badge-invitations'));
    assert.equal(screen.getByRole('tab', { name: '초대' }).hasAttribute('data-has-badge'), false);
  });
}

test('로그인하지 않았으면 로그인 안내만 보이고 서버를 부르지 않는다', async () => {
  const f = mount({ signedIn: false });
  fireEvent.click(await screen.findByRole('button', { name: '로그인' }));
  assert.deepEqual(f.navigation, ['login']);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.navigation, ['login']);
});

for (const embedded of [false, true]) {
  test(`${embedded ? '데스크톱 연합 대결 패널' : '휴대폰 연합 화면'}에는 뒤로 버튼과 연합 제목이 없다`, async () => {
    mount({ signedIn: false, embedded });
    assert.ok(await screen.findByRole('button', { name: '로그인' }));
    assertAbsent(screen.queryByRole('button', { name: '뒤로가기' }));
    assertAbsent(screen.queryByRole('heading', { name: '연합' }));
  });
}

test('브라우저 탭이 숨겨지면 폴링하지 않고 복귀할 때 최신 소속을 조회한다', async (t) => {
  const advance = mockQueryPolling(t);
  t.mock.getter(document, 'visibilityState', () => visibility);
  let visibility: DocumentVisibilityState = 'visible';
  let current: Alliance | null = alliance(7);
  const f = mount({ mine: () => ok(current) });
  await screen.findByRole('article', { name: '연합 #7' });
  current = null;
  visibility = 'hidden';
  await act(async () => { fireEvent(document, new dom.window.Event('visibilitychange', { bubbles: true })); advance(30_000); });
  assert.equal(f.membershipReads(), 1);
  visibility = 'visible';
  await act(async () => { fireEvent(document, new dom.window.Event('visibilitychange', { bubbles: true })); });
  await screen.findByText('우리 학교가 속한 연합이 없어요.');
  assert.equal(f.membershipReads(), 2);
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
});

test('같은 프레임에서 계정을 바꿔도 이전 계정의 소속과 관리 화면을 남기지 않는다', async () => {
  let profile: MyInfo | Promise<MyInfo> = ME;
  let current: Alliance | null = alliance(7);
  const f = mount({ watchSession: true, profile: () => profile, mine: () => ok(current) });
  await screen.findByRole('article', { name: '연합 #7' });
  await openApplicationDecision();
  let finish!: (value: MyInfo) => void;
  profile = new Promise((resolve) => { finish = resolve; });
  current = alliance(11);
  await act(async () => { f.client.session.signOut(); f.client.session.signIn('access-2'); });
  try {
    assertAbsent(screen.queryByRole('article', { name: '연합 #7' }));
    assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  } finally {
    finish({ ...ME, id: 6 });
  }
  await screen.findByRole('article', { name: '연합 #11' });
  assert.equal(f.membershipReads(), 2);
  act(() => f.client.session.signOut());
  await screen.findByRole('button', { name: '로그인' });
  assertAbsent(screen.queryByRole('article', { name: '연합 #11' }));
});

/** 연합 찾기: 검색칸에 번호를 넣어 카드를 거른 뒤 상세 보기를 연다 */
const lookup = async (id: number) => {
  const panel = await openAllianceTab('연합 찾기');
  fireEvent.change(within(panel).getByRole('searchbox', { name: '연합 검색' }), { target: { value: String(id) } });
  fireEvent.click(await within(panel).findByRole('button', { name: `연합 ${id} 상세 보기` }));
  const detail = await screen.findByRole('article', { name: `연합 #${id}` });
  await within(detail).findByRole('heading', { level: 3 });
  return detail;
};

test('가입 신청은 우리 연합 탭에 카드로 남기지 않고, 외부 승인 뒤 서버 소속 갱신으로만 관리 화면을 연다', async (t) => {
  const advance = mockQueryPolling(t);
  let current: Alliance | null = null;
  const f = mount({ mine: () => ok(current) });
  await screen.findByRole('form', { name: '연합 만들기' });
  const found = await lookup(9);
  fireEvent.click(within(found).getByRole('button', { name: '이 연합에 가입 신청' }));
  await within(found).findByText('가입 신청 #31을(를) 보냈어요.');
  assert.deepEqual(f.routes('POST /api/v1/alliances/'), ['POST /api/v1/alliances/9/applications']);
  assert.equal(f.store.data.size, 0, '보낸 신청을 브라우저에 저장하지 않는다');
  // 신청한 연합은 '가입 신청' 탭 목록에서만 본다
  const overview = await openAllianceTab('우리 연합');
  within(overview).getByText('우리 학교가 속한 연합이 없어요.');
  assertAbsent(within(overview).queryByRole('heading', { name: '연합 9' }));
  assertAbsent(screen.queryByRole('form', { name: '가입 신청 처리' }));
  current = alliance(9);
  await act(async () => { advance(15_000); });
  await screen.findByRole('article', { name: '연합 #9' });
  assert.equal(f.membershipReads(), 2);
  await openApplicationDecision();
  await openAllianceTab('연합 찾기');
  within(found).getByText('우리 연합이에요.');
  assertAbsent(within(found).queryByRole('button', { name: '이 연합에 가입 신청' }), '우리 연합에는 신청 버튼이 없다');
});

test('가입 신청 응답을 받기 전에 탭을 바꿔도 상세 팝오버만 닫히고 신청은 한 번 보낸다', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  const f = mount({ apply: () => pending });
  const found = await lookup(9);
  try {
    fireEvent.click(within(found).getByRole('button', { name: '이 연합에 가입 신청' }));
    await within(found).findByRole('button', { name: '신청하는 중…' });
    // 탭을 누르면 팝오버 바깥을 누른 것이라 상세가 닫힌다
    const tab = within(screen.getByRole('tablist', { name: '연합 메뉴' })).getByRole('tab', { name: '우리 연합' });
    fireEvent.pointerDown(tab);
    fireEvent.click(tab);
    await waitFor(() => assertAbsent(screen.queryByRole('article', { name: '연합 #9' })));
  } finally {
    finish(ok(application(31, 9, 'PENDING'), 201));
  }
  await waitFor(() => assert.deepEqual(f.routes('POST /api/v1/alliances/'), ['POST /api/v1/alliances/9/applications']));
});

test('가입 신청 오류는 코드마다 알리고 기억하지 않는다', async () => {
  const cases: Array<[number, string, RegExp]> = [
    [409, 'ALLY_UNIVERSITY_ALREADY_JOINED', /^우리 학교는 이미 연합에 소속돼 있어요/],
    [409, 'ALLY_APPLICATION_PENDING', /이미 처리를 기다리고 있어요/],
    [409, 'ALLY_FULL', /학교 2곳이 모두 찼어요/],
    [409, 'ALLY_NOT_ACTIVE', /지금 가입 신청을 받을 수 없어요/],
    [403, 'ALLY_USER_NOT_ACTIVE', /활동 중인 회원만 가입 신청/],
  ];
  let index = 0;
  const f = mount({ apply: () => fail(cases[index][0], cases[index][1]) });
  const found = await lookup(9);
  for (; index < cases.length; index++) {
    fireEvent.click(within(found).getByRole('button', { name: '이 연합에 가입 신청' }));
    await waitFor(() => assert.match(within(found).getByTestId('alliance-apply-error').textContent ?? '', cases[index][2]));
  }
  assert.equal(f.routes('POST /api/v1/alliances/').length, cases.length, '누를 때마다 한 번, 자동 재시도 없음');
  assert.equal(f.store.data.size, 0);
});

test('우리 연합에서 받은 가입 신청을 승인하면 확인을 거쳐 보내고, 들어온 학교와 2/2를 보인다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), list: pendingApplications([[31, YONSEI, '연세대학교']]) });
  const form = await openApplicationDecision();
  const approve = await within(form).findByRole('button', { name: '연세대학교 가입 신청 승인' });
  fireEvent.click(approve);
  const confirm = confirmation('가입 승인');
  confirm.getByText('가입 신청 #31 · 연세대학교');
  confirm.getByText('처리하면 되돌릴 수 없어요.');
  assert.deepEqual(f.routes('PATCH'), [], '확인 전에는 보내지 않는다');
  fireEvent.click(confirm.getByRole('button', { name: '취소' }));
  assert.deepEqual(f.routes('PATCH'), []);
  fireEvent.click(approve);
  confirmAction('가입 승인');
  const result = await within(form).findByTestId('application-decision-result');
  await waitFor(() => assert.equal(result.textContent, '연세대학교이(가) 연합에 들어왔어요.연합 #7 학교 2/2 · 정원이 찼어요. 남은 대기 신청은 서버가 자동으로 거절해요.'));
  assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/applications/31/approve']);
  await waitFor(() => assert.equal(f.membershipReads(), 2, '승인 뒤 현재 소속을 다시 읽는다'));
  assert.deepEqual(f.details(), []);
});

test('받은 가입 신청은 제목 아래 검색칸에서 신청 번호(앞자리)·학교 이름으로 거른다', async () => {
  mount({ mine: () => ok(alliance(7)), list: pendingApplications([[31, 101, '연세대학교'], [42, 102, '고려대학교'], [315, 103, 'Pixel 대학교']]) });
  const form = await openApplicationDecision();
  const list = await within(form).findByRole('list', { name: '받은 가입 신청' });
  const names = () => within(form).queryAllByRole('listitem').map((item) => item.querySelector('button[title="지도에서 보기"], p.font-bold')?.textContent?.split(' · ')[0]);
  assert.equal(within(list).getAllByRole('listitem').length, 3);
  within(list).getByText(/^#31 · /);
  const search = within(form).getByRole('searchbox', { name: '받은 가입 신청 검색' });
  fireEvent.change(search, { target: { value: '31' } });
  assert.deepEqual(names(), ['연세대학교', 'Pixel 대학교'], '번호 앞자리');
  fireEvent.change(search, { target: { value: '고려' } });
  assert.deepEqual(names(), ['고려대학교'], '학교 이름');
  fireEvent.change(search, { target: { value: 'pixel' } });
  assert.deepEqual(names(), ['Pixel 대학교'], '대소문자 무시');
  fireEvent.change(search, { target: { value: '없음' } });
  within(form).getByText('가입 신청이 없어요.');
});

test('우리 학교가 보낸 가입 신청의 더 보기는 짧은 문구로 가운데 있고 다음 페이지를 읽는다', async () => {
  const row = (id: number) => ({ id, alliance: { id: id + 100, name: `연합 ${id + 100}` }, university: { id: YONSEI, name: '연세대학교', logoUrl: null },
    status: 'REJECTED', createdAt: '2026-11-19T10:00:00+09:00' });
  mount({ mine: () => ok(alliance(7)), list(url) {
    if (!url.pathname.endsWith('/applications/me')) return;
    return url.searchParams.get('cursor') ? ok({ items: [row(1)], nextCursor: null }) : ok({ items: [row(3), row(2)], nextCursor: 2 });
  } });
  await openAllianceTab('가입 신청');
  const list = await screen.findByRole('list', { name: '우리 학교가 보낸 가입 신청' });
  assert.equal(within(list).getAllByRole('listitem').length, 2);
  const more = screen.getByRole('button', { name: '우리 학교가 보낸 가입 신청 더 보기' });
  assert.equal(more.textContent, '더 보기');
  assert.match(more.className, /self-center/);
  fireEvent.click(more);
  await waitFor(() => assert.equal(within(screen.getByRole('list', { name: '우리 학교가 보낸 가입 신청' })).getAllByRole('listitem').length, 3));
  assertAbsent(screen.queryByRole('button', { name: '우리 학교가 보낸 가입 신청 더 보기' }));
});

test('거절은 확인 뒤 보내고, 학교 이름을 못 읽으면 번호로 보인다. 다른 연합의 신청이면 알린다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), decide: (id) => ok(application(id, 8, 'REJECTED', 99)), list: pendingApplications([[40, 99, '어느 대학']]) });
  const form = await openApplicationDecision();
  fireEvent.click(await within(form).findByRole('button', { name: '어느 대학 가입 신청 거절' }));
  confirmAction('가입 거절');
  const result = await within(form).findByTestId('application-decision-result');
  await waitFor(() => assert.match(result.textContent ?? '', /^신청 #40\(학교 #99\)을\(를\) 거절했어요\./));
  assert.match(result.textContent ?? '', /우리 연합 #7이 아니라 연합 #8에 온 신청이었어요/);
  assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/applications/40/reject']);
});

test('신청 처리 오류는 코드마다 알린다', async () => {
  const cases: Array<[number, string, RegExp]> = [
    [404, 'ALLY_APPLICATION_NOT_FOUND', /^신청 #31을\(를\) 찾을 수 없어요/],
    [409, 'ALLY_APPLICATION_NOT_PENDING', /^신청 #31은\(는\) 이미 처리됐어요/],
    [403, 'ALLY_NOT_MEMBER', /소속이 아니에요/],
    [409, 'ALLY_FULL', /학교 2곳이 이미 찼어요/],
    [409, 'ALLY_UNIVERSITY_ALREADY_JOINED', /다른 연합에 들어갔어요/],
    [409, 'ALLY_NOT_ACTIVE', /처리할 수 없어요/],
  ];
  let index = 0;
  mount({ mine: () => ok(alliance(7)), decide: () => fail(cases[index][0], cases[index][1]), list: pendingApplications([[31, YONSEI, '연세대학교']]) });
  const form = await openApplicationDecision();
  for (; index < cases.length; index++) {
    fireEvent.click(await within(form).findByRole('button', { name: '연세대학교 가입 신청 승인' }));
    confirmAction('가입 승인');
    await waitFor(() => assert.match(within(form).getByTestId('application-decision-error').textContent ?? '', cases[index][2]));
  }
});

/** 신청 직후: 신청 현황의 보낸 대결 신청 카드에서 상세 보기 팝오버를 열고, 그 안의 대결 카드를 돌려준다 */
const openSentRequest = async (id: number, opponent = 8) => {
  fireEvent.click(await screen.findByRole('button', { name: `연합 ${opponent} 대결 #${id} 상세 보기` }));
  return within(await screen.findByRole('dialog', { name: `대결 #${id} 상세` })).findByTestId('match-card');
};
const matchCard = async () => {
  await openAllianceTab('대결');
  const menu = await screen.findByRole('tablist', { name: '대결 메뉴' });
  // 현황은 다 읽으면 사라지거나(대결 없음) 내용으로 바뀐다
  await waitFor(() => assert.ok(!screen.queryByRole('region', { name: '대결 현황' })?.textContent?.includes('확인 중')));
  if (!screen.queryByTestId('match-card')) fireEvent.click(within(menu).getByRole('tab', { name: '진행·예정' }));
  return screen.findByTestId('match-card');
};
/** 받은 대결 신청 #id 하나 (opponent 7), for openRequest */
const incomingRequest = (id: number) => (url: URL) => url.pathname.endsWith('/8/matches') && url.searchParams.get('direction') === 'INCOMING'
  ? ok({ items: [{ ...matchOf(id), opponent: { id: 7, name: '연합 7' }, direction: 'INCOMING', myScore: null, opponentScore: null, result: null }], nextCursor: null })
  : undefined;
/** 신청 현황의 받은 대결 신청 카드에서 상세 보기 팝오버를 연다 */
const openRequest = async (id: number) => {
  await openAllianceTab('대결');
  fireEvent.click(within(await screen.findByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '신청 현황' }));
  fireEvent.click(await screen.findByRole('button', { name: `연합 7 대결 #${id} 상세 보기` }));
};
test('대결 처리 버튼은 확인 모달과 두 행 그리드를 제공한다', async () => {
  for (const [mine, label, text] of [[8, '수락', '대결 #50을(를) 수락하면 바로 시작돼요.'],
    [8, '거절', '대결 #50 신청을 거절해요.'], [7, '신청 취소', '대결 #50 신청을 취소해요.']] as const) {
    const f = mount({ mine: () => ok(alliance(mine)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }) });
    const card = await matchCard();
    const button = await within(card).findByRole('button', { name: label });
    assert.ok(button.parentElement?.classList.contains('grid'));
    assert.ok(within(card).getByRole('button', { name: '새로고침' }).parentElement?.classList.contains('grid'));
    if (mine === 7) assert.ok(button.parentElement?.classList.contains('grid-cols-1'));
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: `대결 ${label} 확인` });
    within(dialog).getByText(text);
    within(dialog).getByText('처리하면 되돌릴 수 없어요.');
    assertAbsent(within(card).queryByRole('group', { name: '대결 처리 확인' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    assert.deepEqual(f.routes('PATCH'), []);
    fireEvent.click(button);
    const reopened = screen.getByRole('dialog', { name: `대결 ${label} 확인` });
    fireEvent(reopened, new dom.window.Event('cancel', { cancelable: true }));
    reopened.removeAttribute('open');
    fireEvent(reopened, new dom.window.Event('close'));
    assert.deepEqual(f.routes('PATCH'), []);
    fireEvent.click(button);
    fireEvent.click(within(screen.getByRole('dialog', { name: `대결 ${label} 확인` })).getByRole('button', { name: `대결 ${label}` }));
    await waitFor(() => assert.deepEqual(f.routes('PATCH'), [`PATCH /api/v1/alliances/matches/50/${label === '수락' ? 'accept' : 'cancel'}`]));
    cleanup();
  }
});

test('예약 수락 모달은 예약 시각과 취소 불가 문구를 정확히 표시한다', async () => {
  mount({ mine: () => ok(alliance(8)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }),
    match: () => ok(matchOf(50, { scheduledStartAt: '2026-11-19T13:30:00+09:00' })) });
  const card = await matchCard();
  fireEvent.click(await within(card).findByRole('button', { name: '수락' }));
  const dialog = screen.getByRole('dialog', { name: '대결 수락 확인' });
  within(dialog).getByText('대결 #50을(를) 수락하면 2026. 11. 19. 오후 1:30에 시작하도록 예약돼요. 수락한 예약은 취소할 수 없어요.');
  within(dialog).getByText('처리하면 되돌릴 수 없어요.');
});

test('찾을 수 없는 대결의 보조 버튼은 전체 너비를 쓴다', async () => {
  mount({ mine: () => ok(alliance(8)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), match: () => fail(404, 'MATCH_NOT_FOUND', '대결을 찾을 수 없습니다.') });
  await openAllianceTab('대결');
  fireEvent.click(within(await screen.findByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '진행·예정' }));
  const card = await screen.findByTestId('match-card');
  await within(card).findByText('대결 #50을(를) 찾을 수 없어요.');
  const forget = within(card).getByRole('button', { name: '이 대결 잊기' });
  assert.ok(forget.parentElement?.classList.contains('grid'));
  assert.ok(forget.parentElement?.classList.contains('grid-cols-1'));
  assertAbsent(within(card).queryByRole('button', { name: '새로고침' }));
});

test('대결 처리 응답 대기 중 버튼은 비활성이고 중복 요청을 보내지 않는다', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  const f = mount({ mine: () => ok(alliance(8)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), matchDecision: () => pending });
  const card = await matchCard();
  fireEvent.click(await within(card).findByRole('button', { name: '수락' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: '대결 수락 확인' })).getByRole('button', { name: '대결 수락' }));
  try {
    const processing = await within(card).findByRole('button', { name: '처리하는 중…' }) as HTMLButtonElement;
    assert.equal(processing.disabled, true);
    assertSameNode(document.activeElement, within(card).getByRole('heading', { name: '대결 #50' }));
    assert.equal((within(card).getByRole('button', { name: '거절' }) as HTMLButtonElement).disabled, true);
    fireEvent.click(processing);
    assert.equal(f.routes('PATCH').length, 1);
  } finally {
    finish(ok(matchOf(50, { status: 'IN_PROGRESS' })));
  }
  await waitFor(() => assert.equal(f.queryClient.isMutating(), 0));
});

const confirmMatch = (card: HTMLElement, label: string) => {
  fireEvent.click(within(card).getByRole('button', { name: label }));
  fireEvent.click(within(screen.getByRole('dialog', { name: `대결 ${label} 확인` })).getByRole('button', { name: `대결 ${label}` }));
};

test('우리 연합에서 상대 연합에 대결을 신청하면 본문을 보내고, 대결 번호를 알리며 수락 대기 카드를 보인다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), list: opponents });
  const form = await openMatchRequest();
  await waitFor(() => assertAbsent(screen.queryByRole('region', { name: '대결 현황' })));
  const submit = () => fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  submit();
  assert.equal(within(form).getByRole('alert').textContent, '상대 연합 카드에서 선택을 눌러 주세요.');
  assert.deepEqual(f.routes('POST /api/v1/alliances/'), []);
  await pickOpponent(form, 8);
  fireEvent.click(within(within(form).getByRole('group', { name: '대결 시간' })).getByRole('button', { name: '3h' }));
  submit();

  // 보낸 신청은 신청 현황의 보낸 대결 신청 카드로만 보이고, 목록 아래에 상세를 따로 펼치지 않는다
  await screen.findByRole('button', { name: '연합 8 대결 #50 상세 보기' });
  assert.equal(within(screen.getByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '신청 현황' }).getAttribute('aria-selected'), 'true');
  assertAbsent(screen.queryByTestId('match-card'), '목록 아래 상세는 없다');
  assertAbsent(screen.queryByText(/대결 신청 #\d+을\(를\) 보냈어요/), '신청 현황 위에 보냈다는 알림을 띄우지 않는다');
  const card = await openSentRequest(50);
  assert.deepEqual(f.calls.filter(({ route }) => route === 'POST /api/v1/alliances/7/matches').map(({ body }) => body), [{ opponentAllianceId: 8, durationHours: 3 }]);
  assert.equal(f.store.data.has('sour.alliance.match.v1:5'), false, '신청 현황 선택은 기억하지 않는다');
  assertAbsent(screen.queryByRole('form', { name: '대결 신청' }));
  assert.equal((await within(screen.getByRole('dialog', { name: '대결 #50 상세' })).findByTestId('match-status')).textContent, '수락 대기');
  await waitFor(() => assert.equal(field(card, '신청한 연합'), '연합 7 #7'));
  await waitFor(() => assert.equal(field(card, '받은 연합'), '연합 8 #8'));
  // 중계 점수처럼 우리 연합은 파란색, 상대 연합은 빨간색
  const [ours, theirs] = within(card).getAllByTestId('match-alliance-name');
  assert.match(ours.className, /text-\[#0369a1\]/);
  assert.match(theirs.className, /text-\[#b91c1c\]/);
  assert.equal(field(card, '대결 시간'), '3시간');
  assert.match(field(card, '수락 마감') ?? '', /2026.*11.*20/);
  assert.doesNotMatch(field(card, '수락 마감') ?? '', /KST/, '수락 마감에는 (KST)를 붙이지 않는다');
  assert.equal(field(card, '남은 시간'), '24시간 0분');
  within(card).getByRole('button', { name: '신청 취소' });
  assertAbsent(within(card).queryByRole('button', { name: '수락' }), '신청한 쪽은 수락할 수 없다');
});

test('예약 모드만으로 전송하지 않고, KST 예약을 offset 포함 본문으로 보낸다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), list: opponents });
  const form = await openMatchRequest();
  await pickOpponent(form, 8);
  fireEvent.click(within(form).getByRole('radio', { name: '시작 시각 예약' }));
  assert.deepEqual(f.routes('POST'), []);
  const input = within(form).getByLabelText('예약 시작 시각');
  const help = document.getElementById(input.getAttribute('aria-describedby')!);
  assert.equal(help?.textContent, '예약 시작 전에 상대가 수락해야 하며, 수락한 예약은 취소할 수 없어요.');
  assert.doesNotMatch(form.textContent ?? '', /한국 시각\(KST\) 기준이에요|상대 연합의 만료 시각은 신청할 때 서버가 확인해요/);
  assert.equal(input.getAttribute('min'), '2026-11-19T12:01');
  assert.equal(input.getAttribute('max'), '2026-11-20T06:00');
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assertSameNode(document.activeElement, input);
  assert.deepEqual(f.routes('POST'), []);
  fireEvent.change(input, { target: { value: '2026-11-19T13:30' } });
  assert.equal(input.getAttribute('aria-invalid'), 'false');
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  const card = await openSentRequest(50);
  assert.deepEqual(f.calls.filter(({ route }) => route === 'POST /api/v1/alliances/7/matches').map(({ body }) => body),
    [{ opponentAllianceId: 8, durationHours: 6, scheduledStartAt: '2026-11-19T13:30:00+09:00' }]);
  assert.match(field(card, '예약 시작') ?? '', /2026.*11.*19.*1:30/);
});

test('예약 시각·우리 연합 만료를 검증하고 즉시 시작으로 바꾸면 예약 필드를 보내지 않는다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), list: opponents });
  const form = await openMatchRequest();
  await pickOpponent(form, 8);
  fireEvent.click(within(form).getByRole('radio', { name: '시작 시각 예약' }));
  const input = within(form).getByLabelText('예약 시작 시각');
  for (const [value, message] of [['2026-11-19T12:00', /현재보다 이후/], ['2026-11-20T06:01', /우리 연합 만료/]] as const) {
    fireEvent.change(input, { target: { value } });
    fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
    assert.match(within(form).getByRole('alert').textContent ?? '', message);
    assert.equal(input.getAttribute('aria-invalid'), 'true');
    assertSameNode(document.activeElement, input);
  }
  assert.deepEqual(f.routes('POST'), []);
  fireEvent.click(within(form).getByRole('radio', { name: '수락하면 즉시 시작' }));
  assertAbsent(within(form).queryByLabelText('예약 시작 시각'));
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  await openSentRequest(50);
  assert.deepEqual(f.calls.filter(({ route }) => route === 'POST /api/v1/alliances/7/matches').map(({ body }) => body),
    [{ opponentAllianceId: 8, durationHours: 6 }]);
});

test('예약 서버 오류에도 입력을 보존하고 자동 재전송 없이 수정·재시도할 수 있다', async () => {
  let response = () => fail(400, 'MATCH_INVALID_SCHEDULE');
  const f = mount({ mine: () => ok(alliance(7)), matchRequest: () => response(), list: opponents });
  const form = await openMatchRequest();
  await pickOpponent(form, 8);
  fireEvent.click(within(form).getByRole('radio', { name: '시작 시각 예약' }));
  const input = within(form).getByLabelText('예약 시작 시각') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '2026-11-19T13:30' } });
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  await within(form).findByTestId('match-request-error');
  assert.match(within(form).getByRole('alert').textContent ?? '', /예약 시작 시각이 지났거나/);
  assert.equal(input.value, '2026-11-19T13:30');
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  assertSameNode(document.activeElement, input);
  assert.equal(f.routes('POST').length, 1);
  response = () => fail(400, 'COMMON_INVALID_INPUT', '검증 실패', [{ field: 'scheduledStartAt', reason: '서버 예약 규칙' }]);
  fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
  await waitFor(() => assert.match(within(form).getByRole('alert').textContent ?? '', /서버 예약 규칙/));
  fireEvent.change(input, { target: { value: '2026-11-19T14:30' } });
  assert.equal(input.getAttribute('aria-invalid'), 'false');
  assertAbsent(within(form).queryByRole('alert'));
});

test('받은 연합은 받은 대결 신청의 상세 보기에서 확인 뒤 수락하고, 진행 중 현황과 연합 상태 갱신을 본다', async () => {
  const f = mount({ mine: () => ok(alliance(8)), list: incomingRequest(50) });
  await openRequest(50);
  const popover = await screen.findByRole('dialog', { name: '대결 #50 상세' });
  const card = await within(popover).findByTestId('match-card');
  // 상태는 팝오버 제목 줄 오른쪽에 있고, 카드 안에는 따로 없다
  const status = await within(popover).findByTestId('match-status');
  assertSameNode(status.parentElement, within(popover).getByRole('heading', { name: '대결 #50 상세' }).parentElement);
  assertAbsent(within(card).queryByTestId('match-status'));
  await waitFor(() => assert.equal(field(card, '받은 연합'), '연합 8 #8'));
  assert.equal(f.store.data.has('sour.alliance.match.v1:5'), false, '신청 현황에서 찾은 대결은 기억하지 않는다');
  within(card).getByRole('button', { name: '거절' });
  fireEvent.click(within(card).getByRole('button', { name: '수락' }));
  const dialog = screen.getByRole('dialog', { name: '대결 수락 확인' });
  within(dialog).getByText('대결 #50을(를) 수락하면 바로 시작돼요.');
  within(dialog).getByText('처리하면 되돌릴 수 없어요.');
  fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
  assert.deepEqual(f.routes('PATCH'), [], '확인 전에는 보내지 않는다');
  const before = f.details().length;
  confirmMatch(card, '수락');
  await waitFor(() => assert.equal(within(popover).getByTestId('match-status').textContent, '진행 중'));
  assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/matches/50/accept']);
  assert.match(field(card, '시작') ?? '', /^2026\. 11\. 19\./);
  assert.doesNotMatch(field(card, '시작') ?? '', /KST/, '시작·종료 예정에는 (KST)를 붙이지 않는다');
  assert.doesNotMatch(field(card, '종료 예정') ?? '', /KST/);
  assert.equal(field(card, '남은 시간'), '3시간 0분');
  assert.equal(field(card, '현재 점수'), '0 : 0');
  assert.equal(field(card, '점수'), undefined);
  assertAbsent(within(card).queryByText('진행 중 점수는 최대 1분 늦게 반영돼요.'));
  assertAbsent(within(card).queryByRole('button', { name: '수락' }));
  await waitFor(() => assert.ok(f.details().length > before, '수락 뒤 연합 상세(대결 중)를 다시 읽는다'));
});

test('예약 신청 수락은 즉시 시작한다고 안내하지 않고, 수락 뒤 예약 카드에는 행동 버튼이 없다', async () => {
  let current = matchOf(50, { scheduledStartAt: '2026-11-19T13:30:00+09:00' });
  const f = mount({ mine: () => ok(alliance(8)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), match: () => ok(current),
    matchDecision: () => { current = { ...current, status: 'SCHEDULED' }; return ok(current); } });
  const card = await matchCard();
  await within(card).findByRole('button', { name: '수락' });
  fireEvent.click(within(card).getByRole('button', { name: '수락' }));
  const confirmation = screen.getByRole('dialog', { name: '대결 수락 확인' });
  assert.match(confirmation.textContent ?? '', /오후 1:30에 시작하도록 예약돼요/);
  assert.doesNotMatch(confirmation.textContent ?? '', /KST/);
  assert.doesNotMatch(confirmation.textContent ?? '', /바로 시작/);
  fireEvent.click(within(confirmation).getByRole('button', { name: '대결 수락' }));
  await waitFor(() => assert.equal(within(card).getByTestId('match-status').textContent, '예약됨'));
  assert.equal(field(card, '시작까지'), '1시간 30분');
  assert.match(card.textContent ?? '', /수락한 예약은 취소할 수 없어요/);
  assert.doesNotMatch(card.textContent ?? '', /15초마다/, '서버 확인 주기 안내는 보이지 않는다');
  for (const label of ['수락', '거절', '신청 취소']) assertAbsent(within(card).queryByRole('button', { name: label }));
  assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/matches/50/accept']);
});

test('예약은 15초마다 서버를 읽어 진행 중으로 바뀌고 연합 상세도 갱신하며, 종료되면 폴링을 멈춘다', async (t) => {
  const advance = mockQueryPolling(t);
  let current = matchOf(50, { status: 'SCHEDULED', scheduledStartAt: '2026-11-19T13:30:00+09:00' });
  const f = mount({ mine: () => ok(alliance(7)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), match: () => ok(current) });
  const card = await matchCard();
  await waitFor(() => assert.equal(within(card).getByTestId('match-status').textContent, '예약됨'));
  const before = f.details().length;
  current = { ...current, status: 'IN_PROGRESS', aScore: 1234, bScore: 987, startedAt: '2026-11-19T13:30:05+09:00', endedAt: '2026-11-19T16:30:05+09:00' };
  await act(async () => { advance(15_000); });
  await waitFor(() => assert.equal(within(card).getByTestId('match-status').textContent, '진행 중'));
  assert.equal(field(card, '현재 점수'), '1,234 : 987');
  await waitFor(() => assert.ok(f.details().length > before, '서버 예약 시작 후 연합 상세도 다시 읽는다'));
  current = { ...current, status: 'FINISHED', aScore: 12, bScore: 10, winnerAllianceId: 7 };
  await act(async () => { advance(15_000); });
  await waitFor(() => assert.equal(within(card).getByTestId('match-status').textContent, '종료'));
  const count = f.routes('GET /api/v1/alliances/matches/').length;
  await act(async () => { advance(30_000); });
  assert.equal(f.routes('GET /api/v1/alliances/matches/').length, count);
});

test('예약 시각이 지나도 서버가 예약됨이면 시작 상태를 만들지 않고, 서버 취소도 표시한다', async () => {
  let current = matchOf(50, { status: 'SCHEDULED', scheduledStartAt: '2026-11-19T11:00:00+09:00' });
  mount({ mine: () => ok(alliance(7)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), match: () => ok(current) });
  const card = await matchCard();
  await waitFor(() => assert.equal(field(card, '시작까지'), '시작 시각이 지났어요. 서버 상태를 확인하는 중이에요.'));
  assert.equal(within(card).getByTestId('match-status').textContent, '예약됨');
  current = { ...current, status: 'CANCELED' };
  fireEvent.click(within(card).getByRole('button', { name: '새로고침' }));
  await waitFor(() => assert.equal(within(card).getByTestId('match-status').textContent, '취소됨'));
  assert.match(card.textContent ?? '', /예약 시작 조건 불충족/);
});

test('신청한 연합은 취소, 받은 연합은 거절할 수 있고 둘 다 취소됨으로 보인다', async () => {
  for (const [mine, label] of [[7, '신청 취소'], [8, '거절']] as const) {
    const f = mount({ mine: () => ok(alliance(mine)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }) });
    const card = await matchCard();
    await within(card).findByRole('button', { name: label });
    confirmMatch(card, label);
    await waitFor(() => assert.equal(within(card).getByTestId('match-status').textContent, '취소됨'));
    within(card).getByText('신청 취소, 거절, 수락 마감 경과 또는 예약 시작 조건 불충족으로 끝난 대결이에요.');
    assert.deepEqual(f.routes('PATCH'), ['PATCH /api/v1/alliances/matches/50/cancel']);
    cleanup();
  }
});

test('대결 신청 오류는 코드마다 알리고 기억하지 않는다', async () => {
  const cases: Array<[number, string, RegExp]> = [
    [409, 'MATCH_MEMBERS_INCOMPLETE', /두 연합 모두 학교 2곳이 가입해야/],
    [409, 'MATCH_ALREADY_REQUESTED', /수락을 기다리는 대결 신청이 이미 있어요/],
    [409, 'MATCH_INSUFFICIENT_TIME', /대결 시간을 줄여 보세요/],
    [409, 'ALLY_NOT_ACTIVE', /이미 대결 중이거나 만료된 연합/],
    [404, 'ALLY_NOT_FOUND', /상대 연합을 찾을 수 없어요/],
    [403, 'ALLY_NOT_MEMBER', /소속이 아니에요/],
    [400, 'COMMON_INVALID_INPUT', /^대결을 신청하지 못했어요\. 서버 연합 오류$/],
  ];
  let index = 0;
  const f = mount({ mine: () => ok(alliance(7)), matchRequest: () => fail(cases[index][0], cases[index][1]), list: opponents });
  const form = await openMatchRequest();
  await pickOpponent(form, 8);
  for (; index < cases.length; index++) {
    fireEvent.click(within(form).getByRole('button', { name: '대결 신청하기' }));
    await waitFor(() => assert.match(within(form).getByTestId('match-request-error').textContent ?? '', cases[index][2]));
  }
  assert.equal(f.routes('POST /api/v1/alliances/7/matches').length, cases.length, '누를 때마다 한 번');
  assert.equal(f.store.data.has('sour.alliance.match.v1:5'), false);
});

test('대결 처리 오류는 코드마다 알리고 카드는 그대로 둔다', async () => {
  const cases: Array<[number, string, RegExp]> = [
    [409, 'MATCH_NOT_PENDING', /^대결 #50은\(는\) 이미 수락·취소됐거나 마감됐어요/],
    [409, 'MATCH_REQUEST_EXPIRED', /수락 마감 시각이 지났어요/],
    [403, 'ALLY_NOT_MEMBER', /수락은 신청받은 연합의 회원만/],
    [409, 'MATCH_SCHEDULE_CONFLICT', /예약된 대결이 있어요/],
    [400, 'MATCH_INVALID_SCHEDULE', /시작 시각과 대결 시간을 다시 확인/],
  ];
  let index = 0;
  mount({ mine: () => ok(alliance(8)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), matchDecision: () => fail(cases[index][0], cases[index][1]) });
  const card = await matchCard();
  await within(card).findByRole('button', { name: '수락' });
  for (; index < cases.length; index++) {
    confirmMatch(card, '수락');
    await waitFor(() => assert.match(within(card).getByTestId('match-decision-error').textContent ?? '', cases[index][2]));
    assert.equal(within(card).getByTestId('match-status').textContent, '수락 대기');
  }
});

test('종료된 대결은 점수와 승패·무승부를, 남의 대결은 보기만, 없어진 대결은 기억을 지운다', async () => {
  const finished = (winner: number | null) => matchOf(50, { status: 'FINISHED', winnerAllianceId: winner, aScore: 1200, bScore: 980,
    startedAt: '2026-11-18T09:00:00+09:00', endedAt: '2026-11-18T12:00:00+09:00' });
  for (const [mine, winner, label] of [[7, 7, '우리 연합 승리'], [8, 7, '우리 연합 패배'], [7, null, '무승부']] as const) {
    mount({ mine: () => ok(alliance(mine)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }), match: () => ok(finished(winner)) });
    const card = await matchCard();
    await waitFor(() => assert.equal(within(card).getByTestId('match-result').textContent, label));
    assert.equal(field(card, '점수'), '1,200 : 980');
    assert.equal(field(card, '현재 점수'), undefined);
    assert.doesNotMatch(field(card, '종료') ?? '', /KST/);
    cleanup();
  }

  mount({ mine: () => ok(alliance(9)), store: fakeStorage({ 'sour.alliance.match.v1:5': '50' }) });
  const other = await matchCard();
  await within(other).findByText('우리 연합(#9)의 대결이 아니에요. 보기만 할 수 있어요.');
  assertAbsent(within(other).queryByRole('button', { name: '신청 취소' }));
  assertAbsent(within(other).queryByRole('button', { name: '수락' }));
  cleanup();

  const gone = mount({ mine: () => ok(alliance(7)), store: fakeStorage({ 'sour.alliance.match.v1:5': '51' }), match: () => fail(404, 'MATCH_NOT_FOUND', '대결을 찾을 수 없습니다.') });
  await openAllianceTab('대결');
  fireEvent.click(within(await screen.findByRole('tablist', { name: '대결 메뉴' })).getByRole('tab', { name: '진행·예정' }));
  await screen.findByText('기억해 둔 대결 #51을(를) 찾을 수 없어 지웠어요.');
  assert.equal(gone.store.data.has('sour.alliance.match.v1:5'), false);
  assertAbsent(screen.queryByTestId('match-card'));
});

test('우리 연합이 없으면 대결 영역을 보이지 않는다', async () => {
  mount();
  await screen.findByRole('form', { name: '연합 만들기' });
  const panel = await openAllianceTab('대결');
  assertAbsent(within(panel).queryByRole('form', { name: '대결 신청' }));
  fireEvent.click(within(panel).getByRole('button', { name: '연합 찾기로 이동' }));
  assertSameNode(document.activeElement, screen.getByRole('tab', { name: '연합 찾기', selected: true }));
  screen.getByRole('tabpanel', { name: '연합 찾기' });
});

test('입력 검사와 남은 시간 계산', () => {
  assert.deepEqual(validateAllianceName(' a '), { name: 'a' });
  assert.deepEqual(parseAllianceId(' 12 '), { allianceId: 12 });
  assert.deepEqual(parseApplicationId(' 31 '), { applicationId: 31 });
  assert.deepEqual(parseMatchId('50'), { matchId: 50 });
  assert.ok('problem' in parseMatchId('x'));
  assert.equal(timeLeft('2026-11-19T13:05:00+09:00', NOW), '1시간 5분');
  assert.equal(timeLeft('2026-11-19T11:00:00+09:00', NOW), null);
  assert.ok('problem' in parseApplicationId('0'));
  for (const value of ['', '-1', '1.5', '1e3', '9007199254740993']) assert.ok('problem' in parseAllianceId(value), value);
  assert.equal(remainingTime('2026-11-19T12:30:00+09:00', NOW), '만료까지 0시간 30분');
  assert.equal(remainingTime('2026-11-19T11:00:00+09:00', NOW), '만료 시각이 지났어요');
});

test('계약 센서: 연합 생성·상세 계약이 바뀌면 화면을 다시 확인한다', () => {
  const main = new URL('../../src/main/java/com/back/nbe1214finalsour/', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, main), 'utf8');
  const fix = 'src/api/alliances.ts와 ApiAllianceScreenPhone을 백엔드 계약에 맞춰 고친 뒤 이 센서를 갱신하세요.';
  const controller = read('domain/alliance/controller/AllianceController.java');
  assert.match(controller, /@RequestMapping\("\/api\/v1\/alliances"\)/, fix);
  assert.match(controller, /@GetMapping\("\/\{allianceId\}"\)/, fix);
  assert.match(controller, /@PostMapping\s*\n\s*@ResponseStatus\(HttpStatus\.CREATED\)\s*\n\s*public ApiResponse<AllianceResponse> createAlliance/, fix);
  assert.match(read('domain/alliance/dto/AllianceCreateRequest.java'),
    /@NotBlank @Size\(max = 50\) String name,\s*@NotNull @Min\(6\) @Max\(72\) Integer durationHours/, fix);
  assert.match(read('domain/alliance/dto/AllianceResponse.java'),
    /Long id,\s*String name,\s*Long totalScore,\s*AllianceStatus status,\s*Integer durationHours,\s*OffsetDateTime expiredAt/, fix);
  assert.match(read('domain/alliance/entity/AllianceStatus.java'), /ACTIVE,[\s\S]*IN_MATCH,[\s\S]*EXPIRED\s*\n\s*\}/, fix);
  assert.match(read('domain/alliance/entity/Alliance.java'), /name\.trim\(\)\.length\(\) > 50/, fix);
  assert.match(controller, /@PostMapping\("\/\{allianceId\}\/applications"\)\s*\n\s*@ResponseStatus\(HttpStatus\.CREATED\)/, fix);
  assert.match(controller, /@PatchMapping\("\/applications\/\{applicationId\}\/approve"\)/, fix);
  assert.match(controller, /@PatchMapping\("\/applications\/\{applicationId\}\/reject"\)/, fix);
  assert.match(read('domain/alliance/dto/AllianceApplicationResponse.java'),
    /Long id,\s*Long allianceId,\s*Long universityId,\s*AllianceUniversityStatus status/, fix);
  assert.match(read('domain/alliance/entity/Alliance.java'), /MAX_SCHOOLS = 2;/,
    '정원이 2가 아니면 승인 결과의 "학교 2/2"와 ALLIANCE_MAX_SCHOOLS를 고치세요.');
  const errors = read('global/exception/ErrorCode.java');
  assert.match(errors, /ALLY_UNIVERSITY_ALREADY_JOINED\(HttpStatus\.CONFLICT, "ALLY_UNIVERSITY_ALREADY_JOINED"/, fix);
  assert.match(errors, /ALLY_USER_NOT_ACTIVE\(HttpStatus\.FORBIDDEN, "ALLY_USER_NOT_ACTIVE"/, fix);
  assert.match(errors, /ALLY_NOT_FOUND\(HttpStatus\.NOT_FOUND, "ALLY_NOT_FOUND"/, fix);
  for (const [code, status] of [['ALLY_NOT_ACTIVE', 'CONFLICT'], ['ALLY_FULL', 'CONFLICT'], ['ALLY_APPLICATION_PENDING', 'CONFLICT'],
    ['ALLY_NOT_MEMBER', 'FORBIDDEN'], ['ALLY_APPLICATION_NOT_FOUND', 'NOT_FOUND'], ['ALLY_APPLICATION_NOT_PENDING', 'CONFLICT']]) {
    assert.match(errors, new RegExp(`${code}\\(HttpStatus\\.${status}, "${code}"`), fix);
  }
  assert.match(controller, /@GetMapping\("\/me"\)/, fix);
  const lists = read('domain/alliance/controller/AllianceListController.java');
  assert.match(lists, /@GetMapping\s*\n\s*public ApiResponse<Page<Summary>> directory/, fix);
  for (const path of ['/{allianceId}/universities', '/{allianceId}/applications', '/applications/me', '/{allianceId}/matches', '/matches/{matchId}']) {
    assert.ok(lists.includes(`@GetMapping("${path}")`), `${fix} Missing ${path}`);
  }

  const flow = readFileSync(new URL('../src/components/GameAllianceFlow.tsx', import.meta.url), 'utf8');
  assert.match(flow, /if \(API_MODE === 'api'\) return <ApiAllianceScreenPhone[^;]+;\s*switch \(screen\)/,
    'API 모드의 연합·대결 화면은 ApiAllianceScreenPhone이다. 목업 연합·대결 화면([시연] 버튼·가상 시계)은 목업 모드 전용이다.');
  for (const file of ['App.tsx', 'components/GameCompetitionPanel.tsx']) {
    const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.match(source, /<GameAllianceFlow\b/, '단일 화면과 3열 패널 모두 공통 연합 진입점을 사용해야 합니다.');
  }

  const matches = read('domain/alliance/controller/AllianceMatchController.java');
  assert.match(matches, /@RequestMapping\("\/api\/v1\/alliances"\)/, fix);
  assert.match(matches, /@PostMapping\("\/\{allianceId\}\/matches"\)\s*\n\s*@ResponseStatus\(HttpStatus\.CREATED\)/, fix);
  for (const path of ['accept', 'cancel']) assert.match(matches, new RegExp(`@PatchMapping\\("/matches/\\{matchId\\}/${path}"\\)`), fix);
  assert.doesNotMatch(matches, /@GetMapping/, '대결 조회는 목록과 같은 접근 정책을 적용하는 AllianceListController에 있어야 합니다.');
  assert.match(read('domain/alliance/dto/AllianceMatchCreateRequest.java'),
    /@NotNull Long opponentAllianceId,\s*@Min\(1\) @Max\(24\) int durationHours,\s*OffsetDateTime scheduledStartAt/, fix);
  assert.match(read('domain/alliance/dto/AllianceMatchResponse.java'), new RegExp([
    'Long id, Long allianceAId, Long allianceBId, Long winnerAllianceId,', 'AllianceMatchStatus status, Integer durationHours,',
    'OffsetDateTime requestExpiredAt, OffsetDateTime scheduledStartAt,', 'OffsetDateTime startedAt, OffsetDateTime endedAt,',
    'Long aScore, Long bScore'].join('\\s*')), fix);
  assert.match(read('domain/alliance/entity/AllianceMatchStatus.java'), /REQUESTED,\s*SCHEDULED,\s*IN_PROGRESS,\s*FINISHED,\s*CANCELED\s*\}/, fix);
  for (const [code, status] of [['MATCH_ALREADY_REQUESTED', 'CONFLICT'], ['MATCH_NOT_FOUND', 'NOT_FOUND'], ['MATCH_NOT_PENDING', 'CONFLICT'],
    ['MATCH_REQUEST_EXPIRED', 'CONFLICT'], ['MATCH_MEMBERS_INCOMPLETE', 'CONFLICT'], ['MATCH_SCHEDULE_CONFLICT', 'CONFLICT'],
    ['MATCH_INSUFFICIENT_TIME', 'CONFLICT']]) {
    assert.match(errors, new RegExp(`${code}\\(HttpStatus\\.${status}, "${code}"`), fix);
  }
});

test('연합 목록에서 추가 페이지를 불러오고 번호 입력 없이 가입 신청한다', async () => {
  const summary = (id: number, name: string) => ({ ...alliance(id, { name }), memberCount: 1 });
  const directoryQueries: string[] = [];
  const h = mount({ list(url) {
    if (url.pathname === '/api/v1/alliances/8/universities') return ok([
      { id: YONSEI, name: '연세대학교', logoUrl: 'https://cdn.example/yonsei.png' }, { id: 4, name: '전남대학교', logoUrl: null }]);
    if (url.pathname === '/api/v1/alliances/9/universities') return ok([{ id: YONSEI, name: '연세대학교', logoUrl: null }, { id: 4, name: '전남대학교', logoUrl: null }]);
    if (url.pathname === '/api/v1/alliances/7/universities') return ok([{ id: 4, name: '전남대학교', logoUrl: null }]);
    if (url.pathname !== '/api/v1/alliances') return undefined;
    directoryQueries.push(url.search);
    return url.searchParams.has('cursor') ? ok({ items: [summary(7, '다음 연합')], nextCursor: null })
      : ok({ items: [{ ...summary(9, '꽉 찬 연합'), memberCount: 2 }, summary(8, '첫 연합')], nextCursor: 8 });
  } });
  await openAllianceTab('연합 찾기');
  await screen.findByRole('button', { name: '첫 연합 상세 보기' });
  // 모집 중만이 아니라 ACTIVE 전체를 받아, 정원이 찬 연합은 '정원 마감'으로 함께 보인다
  assert.deepEqual(directoryQueries, ['?status=ACTIVE']);
  const statuses = () => screen.getAllByTestId('alliance-card-status').map((badge) => badge.textContent?.trim());
  assert.deepEqual(statuses(), ['정원 마감', '모집 중']);
  fireEvent.click(screen.getByRole('button', { name: '꽉 찬 연합 상세 보기' }));
  const fullDetail = await screen.findByRole('article', { name: '연합 #9' });
  await within(fullDetail).findByText('정원이 찬 연합이라 가입 신청할 수 없어요.');
  assertAbsent(within(fullDetail).queryByRole('button', { name: '이 연합에 가입 신청' }));
  assertAbsent(within(fullDetail).queryByRole('button', { name: /새로고침/ }), '연합 상세에는 새로고침 버튼이 없다');
  // 상세의 상태는 '활동 중' 대신 가입할 수 있는지로 보인다
  await waitFor(() => assert.equal(within(fullDetail).getByTestId('alliance-status').textContent?.trim(), '모집 마감'));
  // 상세는 카드의 버튼 아래에 붙는 팝오버로 열리고, Esc나 바깥을 누르면 닫혀 버튼으로 돌아간다
  const trigger = screen.getByRole('button', { name: '꽉 찬 연합 상세 보기' });
  const popover = screen.getByRole('dialog', { name: '연합 #9 상세' });
  assert.ok(popover.contains(fullDetail));
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assertSameNode(document.activeElement, popover);
  fireEvent.keyDown(popover, { key: 'Escape' });
  assertAbsent(screen.queryByRole('dialog', { name: '연합 #9 상세' }));
  assertSameNode(document.activeElement, trigger);
  fireEvent.click(trigger);
  await screen.findByRole('dialog', { name: '연합 #9 상세' });
  fireEvent.pointerDown(document.body);
  assertAbsent(screen.queryByRole('dialog', { name: '연합 #9 상세' }));
  // 목록을 스크롤하면 떠 있던 팝오버가 엉뚱한 곳에 남지 않도록 닫힌다
  fireEvent.click(trigger);
  await screen.findByRole('dialog', { name: '연합 #9 상세' });
  fireEvent.scroll(trigger.closest('article')!.parentElement!);
  assertAbsent(screen.queryByRole('dialog', { name: '연합 #9 상세' }));
  // 카드마다 소속 학교의 로고와 이름: 로고가 없으면 첫 글자 배지
  const card = screen.getByRole('article', { name: '첫 연합' });
  const schools = await within(card).findByRole('list', { name: '첫 연합 소속 학교' });
  assert.deepEqual(within(schools).getAllByRole('listitem').map((item) => item.lastElementChild?.textContent), ['연세대학교', '전남대학교']);
  assert.equal(within(schools).getByRole('img', { name: '연세대학교 이미지', hidden: true }).getAttribute('src'), 'https://cdn.example/yonsei.png');
  assert.ok(within(schools).getByRole('img', { name: '전남대학교 기본 배지', hidden: true }));
  fireEvent.click(screen.getByRole('button', { name: '연합 목록 더 보기' }));
  fireEvent.click(await screen.findByRole('button', { name: '다음 연합 상세 보기' }));
  assertSameNode(document.activeElement, screen.getByRole('dialog', { name: '연합 #7 상세' }));
  await waitFor(() => assert.equal(within(screen.getByRole('article', { name: '연합 #7' })).getByTestId('alliance-status').textContent?.trim(), '모집 중'));
  fireEvent.click(await screen.findByRole('button', { name: '이 연합에 가입 신청' }));
  await waitFor(() => assert.deepEqual(h.routes('POST /api/v1/alliances/7/applications'), ['POST /api/v1/alliances/7/applications']));
});

test('받은 신청 목록은 번호 없이 승인되고 권한 오류가 나면 이전 신청을 숨긴다', async () => {
  let approved = false;
  const f = mount({ mine: () => ok(alliance(7)), decide: () => {
    approved = true;
    return ok(application(31, 7, 'ACCEPTED'));
  }, list(url) {
    if (!url.pathname.endsWith('/7/applications')) return undefined;
    return approved ? fail(403, 'ALLY_NOT_MEMBER', '소속 변경') : ok({ items: [{ id: 31,
      alliance: { id: 7, name: '우리 연합' }, university: { id: YONSEI, name: '연세대학교', logoUrl: null },
      status: 'PENDING', createdAt: '2026-11-19T10:00:00+09:00' }], nextCursor: null });
  } });
  const panel = await openAllianceTab('가입 신청');
  const decisionForm = within(panel).getByRole('form', { name: '가입 신청 처리' });
  assertAbsent(within(decisionForm).queryByRole('button', { name: '번호로 찾기' }));
  // ✓/✕는 확인 모달을 열고, 취소하면 아무것도 보내지 않는다
  fireEvent.click(await screen.findByRole('button', { name: '연세대학교 가입 신청 거절' }));
  const dialog = screen.getByRole('dialog', { name: '가입 거절 확인' });
  assert.equal(dialog.tagName, 'DIALOG');
  assert.ok(dialog.classList.contains('text-center'), '확인 문구는 가운데 정렬');
  confirmation('가입 거절').getByText('가입 신청 #31 · 연세대학교');
  fireEvent.click(confirmation('가입 거절').getByRole('button', { name: '취소' }));
  assertAbsent(screen.queryByRole('dialog', { name: '가입 거절 확인' }));
  assert.deepEqual(f.routes('PATCH'), []);
  fireEvent.click(screen.getByRole('button', { name: '연세대학교 가입 신청 승인' }));
  confirmAction('가입 승인');
  assertAbsent(screen.queryByRole('dialog', { name: '가입 승인 확인' }));
  const inbox = screen.getByRole('region', { name: '받은 가입 신청' });
  await within(inbox).findByRole('alert');
  assertAbsent(within(inbox).queryByRole('button', { name: '연세대학교 가입 신청 승인' }));
});

test('받은 가입 신청은 학교 로고를 함께 보이고, 학교 이름을 누르면 그 학교를 지도에서 보여 준다', async () => {
  const f = mount({ mine: () => ok(alliance(7)), list(url) {
    if (!url.pathname.endsWith('/7/applications')) return undefined;
    return ok({ items: [{ id: 31, alliance: { id: 7, name: '우리 연합' }, university: { id: YONSEI, name: '연세대학교', logoUrl: 'https://cdn.example/yonsei.png' },
      status: 'PENDING', createdAt: '2026-11-19T10:00:00+09:00' }], nextCursor: null });
  } });
  await openAllianceTab('가입 신청');
  const inbox = screen.getByRole('region', { name: '받은 가입 신청' });
  const school = await within(inbox).findByRole('button', { name: '연세대학교 지도에서 보기' });
  // 학교 이름 옆에 로고
  assert.equal(within(inbox).getByRole('img', { name: '연세대학교 이미지', hidden: true }).getAttribute('src'), 'https://cdn.example/yonsei.png');
  assert.equal(school.getAttribute('type'), 'button', '처리 폼 안이라 눌러도 제출하지 않는다');
  fireEvent.click(school);
  assert.deepEqual(f.navigation, [`map:${YONSEI}`]);
  assert.deepEqual(f.routes('PATCH'), []);
});

test('내 학교의 현재 연합은 /alliances/me로 읽고, 없으면 null, 형식이 틀리면 거절한다', async () => {
  const calls: string[] = [];
  const reply = (data: unknown) => createApiClient({ fetch: async (url) => { calls.push(String(url)); return ok(data); } });
  assert.deepEqual(await getMyAlliance(reply(alliance(9))), alliance(9));
  assert.equal(calls[0], '/api/v1/alliances/me');
  assert.equal(await getMyAlliance(reply(null)), null);
  for (const data of [{}, alliance(0), { ...alliance(9), id: '9' }, alliance(9, { expiredAt: 'bad' }),
    alliance(9, { status: 'EXPIRED' }), alliance(9, { totalScore: undefined }), alliance(9, { durationHours: 0 }), 'alliance']) {
    await assert.rejects(getMyAlliance(reply(data)), /서버 응답을 읽지/);
  }
});
