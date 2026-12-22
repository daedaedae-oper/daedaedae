// SCRUM-161: ranking pages from the API, joined by scrolling, with the viewer's own row.
// SCRUM-184: the server's rankChange (against 00:00 KST) becomes the ▲▼ badge, and the main HUD reads myUniversity.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readJava } from './helpers/javaSource';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { MyInfo } from '../src/api/users';
import type { DepartmentRankingPage, UniversityRankingPage, UserRankingPage } from '../src/api/rankings';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
installDialogStub(dom.window);
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const { render, renderHook, screen, act, cleanup, waitFor, fireEvent, within } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { RANKING_PAGE_SIZE, formatRankChange, getRankingPage, usePublicUniversityTop } = await import('../src/api/rankings');
const { useApiMySchoolRank } = await import('../src/hooks/useMySchoolRank');
const { MockGameProvider } = await import('../src/hooks/useMockGame');
const { useApiRankingBoard, toApiRows, toApiMine } = await import('../src/hooks/useRankingBoard');
const { RANK_TREND_TONE, RankingStatusNotice, SIGNED_OUT_RANKING_NOTICE, rankTrend, rankingCaption } = await import('../src/components/RankingParts');
const { RankingScreenPhone } = await import('../src/components/RankingScreenPhone');
const { RankingHall } = await import('../src/components/RankingHall');
const { RankingsView } = await import('../src/components/RankingsView');
const { RankingSchoolTrigger, RankingSchoolAccordionPanel } = await import('../src/components/RankingSchoolMenu');
const { SchoolActionDropdown } = await import('../src/components/SchoolActionMenu');
const { RankingScreen1Phone } = await import('../src/components/RankingScreen1Phone');
const { RankingScreen2Phone } = await import('../src/components/RankingScreen2Phone');
const { INITIAL_GAME_STATE } = await import('../src/utils/gameModel');
const { DEFAULT_PLAYER } = await import('../src/data/gameRules');
const { getSchoolRankings } = await import('../src/data/mockRankings');
const { TopHUD } = await import('../src/components/TopHUD');
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) {
    for (const mutation of client.getMutationCache().getAll()) mutation.destroy();
    client.clear();
  }
});
after(() => { assets.deregister(); dom.window.close(); });

const ME: MyInfo = {
  id: 10, nickname: '순위학생', email: 'rank@hanyang.ac.kr', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '한양대학교', logoUrl: null }, department: { id: 7, name: '컴퓨터소프트웨어학부' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 30, totalAttackScore: 0,
};
const school = (rank: number, universityId: number, name: string, totalScore: number, rankChange: number | null = null) => ({ rank, universityId, name, logoUrl: null, totalScore, rankChange });
const SCHOOL_PAGES: UniversityRankingPage[] = [
  { items: [school(1, 4, '서버1등대', 900, 2), school(2, 9, '서버2등대', 800, -1), school(2, 12, '공동2등대', 800, 0)], page: 0, size: RANKING_PAGE_SIZE,
    totalCount: 5, hasNext: true, myUniversity: { rank: 5, universityId: 1, totalScore: 100, rankChange: -3 } },
  { items: [school(4, 30, '서버4등대', 300), school(5, 1, '한양대학교', 100, -3)], page: 1, size: RANKING_PAGE_SIZE,
    totalCount: 5, hasNext: false, myUniversity: { rank: 5, universityId: 1, totalScore: 100, rankChange: -3 } },
];
const DEPT_PAGE: DepartmentRankingPage = {
  items: [{ rank: 1, departmentId: 7, name: '컴퓨터소프트웨어학부', logoUrl: null, totalScore: 50, rankChange: 1 }, { rank: 2, departmentId: 8, name: '서버학과', logoUrl: null, totalScore: 20, rankChange: -1 }],
  page: 0, size: RANKING_PAGE_SIZE, totalCount: 2, hasNext: false, myDepartment: { rank: 1, departmentId: 7, totalScore: 50, rankChange: 1 },
};
const USER_PAGE: UserRankingPage = {
  items: [{ rank: 1, userId: 99, nickname: '다른학생', profileImageUrl: null, department: { id: 8, name: '서버학과' }, contribScore: 70, rankChange: null }],
  page: 0, size: RANKING_PAGE_SIZE, totalCount: 2, hasNext: true, me: { rank: 2, contribScore: 30, rankChange: 4 },
};
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '성공', data }), { status: 200 });
const fail = (status: number, code: string, message: string) => new Response(JSON.stringify({ code, message, data: null }), { status });

let board: ReturnType<typeof useApiRankingBoard>;
type Scope = { id: number; name: string; shortName: string } | null;
function Probe({ tab, includeHall, school = null }: { tab: 'school' | 'dept' | 'personal'; includeHall?: boolean; school?: Scope }) {
  board = useApiRankingBoard(tab, 0, { includeHall, school });
  return React.createElement(React.Fragment, null,
    React.createElement(RankingStatusNotice, { board }),
    React.createElement('ol', { 'aria-label': '순위' }, board.rows.map((row) => React.createElement('li', { key: row.key }, `${row.rank} ${row.name}${row.isMine ? ' (내 소속)' : ''}`))),
    board.mine && React.createElement('output', { 'aria-label': '내 순위' }, `${board.mine.rank} ${board.mine.name} ${board.mine.score}`),
  );
}
interface Call { path: string; auth: string | null }
function mount(tab: 'school' | 'dept' | 'personal', { signedIn = true, includeHall = false, school = null, respond }: {
  signedIn?: boolean; includeHall?: boolean; school?: Scope; respond?: (url: URL, signal: AbortSignal | null | undefined) => Response | Promise<Response> | undefined;
} = {}) {
  const calls: Call[] = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    calls.push({ path: `${url.pathname}${url.search}`, auth: new Headers(init?.headers).get('Authorization') });
    const custom = respond?.(url, init?.signal);
    if (custom) return custom;
    const page = Number(url.searchParams.get('page'));
    if (url.pathname.endsWith('/rankings/universities')) return ok(SCHOOL_PAGES[page]);
    if (url.pathname.endsWith('/rankings/universities/1/departments')) return ok(DEPT_PAGE);
    if (url.pathname.endsWith('/rankings/universities/1/users')) return ok(USER_PAGE);
    if (url.pathname.endsWith('/users/me')) return ok(ME);
    if (url.pathname.endsWith('/auth/reissue')) return fail(401, 'AUTH_INVALID_REFRESH_TOKEN', '다시 로그인해 주세요.');
    throw new Error(`Unexpected path: ${url.pathname}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  // Aborted requests can settle after cleanup; don't leave the cache's real GC timer running in this harness.
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } });
  if (signedIn) { client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, ME); }
  const tree = (current: typeof tab, scope: Scope = school) => React.createElement(ApiProvider, { client, queryClient, children: React.createElement(Probe, { tab: current, includeHall, school: scope }) });
  const view = render(tree(tab));
  return { calls, queryClient, changeTab: (current: typeof tab) => view.rerender(tree(current)),
    changeSchool: (scope: Scope) => view.rerender(tree(tab, scope)), rankingCalls: () => calls.filter((call) => call.path.includes('/rankings/')) };
}
const listed = () => screen.getAllByRole('listitem').map((item) => item.textContent);

function mountSchoolMenu({ own, target, signedIn = true, enabled = true, isMine = false, failFirst = false, writeFailure }: {
  own?: unknown; target?: unknown; signedIn?: boolean; enabled?: boolean; isMine?: boolean; failFirst?: boolean; writeFailure?: Response;
} = {}) {
  const writes: Array<{ path: string; body?: unknown }> = [];
  const reads: string[] = [];
  const visits: number[] = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path.endsWith('/users/me')) return ok(ME);
    if (path.endsWith('/auth/reissue')) return fail(401, 'AUTH_INVALID_REFRESH_TOKEN', '다시 로그인해 주세요.');
    if (init?.method === 'POST') {
      writes.push({ path, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return writeFailure ?? ok({ id: 12, allianceId: 20, universityId: 4, status: 'PENDING' });
    }
    reads.push(path);
    if (path === '/api/v1/universities/4/alliance' && failFirst) {
      failFirst = false;
      return fail(404, 'UNIV_NOT_FOUND', '학교를 확인할 수 없어요.');
    }
    return ok(path === '/api/v1/universities/1/alliance' ? own ?? null : target ?? null);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  if (signedIn) { client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, ME); }
  const anchor = document.createElement('button'); document.body.appendChild(anchor);
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(SchoolActionDropdown, {
    open: true, anchorEl: anchor, source: 'api', school: { id: isMine ? 1 : 4, name: '대상 학교', score: 1234, isMine }, allianceActionsEnabled: enabled,
    onVisitSchool: (id: number) => visits.push(id), onClose: () => {},
  }) }));
  return { reads, writes, visits };
}

test('공개 TOP 10 훅은 학교 로고 URL과 null을 모두 전달한다', async () => {
  const logoUrl = 'https://example.test/school.png';
  const page = SCHOOL_PAGES[0];
  const client = createApiClient({ fetch: (async () => ok({
    ...page, items: [{ ...page.items[0], logoUrl }, page.items[1]],
  })) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  const { result } = renderHook(usePublicUniversityTop, {
    wrapper: ({ children }: { children: React.ReactNode }) => React.createElement(ApiProvider, { client, queryClient, children }),
  });
  await waitFor(() => assert.deepEqual(result.current.data?.map((row) => row.logoUrl), [logoUrl, null]));
});

test('학교 순위 점수가 누락되거나 숫자가 아니면 0점으로 바꾸지 않고 응답 오류로 처리한다', async () => {
  let response: unknown = SCHOOL_PAGES[0];
  const client = createApiClient({ fetch: (async () => ok(response)) as typeof fetch });
  for (const value of [undefined, null, '0', {}]) {
    response = { ...SCHOOL_PAGES[0], items: [{ ...SCHOOL_PAGES[0].items[0], totalScore: value }] };
    await assert.rejects(getRankingPage(client, 'school', { page: 0 }), { code: 'CLIENT_INVALID_RESPONSE' });
    response = { ...SCHOOL_PAGES[0], myUniversity: { ...SCHOOL_PAGES[0].myUniversity, totalScore: value } };
    await assert.rejects(getRankingPage(client, 'school', { page: 0 }), { code: 'CLIENT_INVALID_RESPONSE' });
  }
  response = { ...SCHOOL_PAGES[0], items: [{ ...SCHOOL_PAGES[0].items[0], totalScore: 0 }], myUniversity: null };
  assert.equal((await getRankingPage(client, 'school', { page: 0 })).items[0].totalScore, 0);
});

test('점수 계약이 깨진 학교 순위는 오류와 재시도를 제공하고 정상 응답을 복구한다', async () => {
  let invalid = true;
  mount('school', { respond: url => url.pathname.endsWith('/rankings/universities')
    ? ok(invalid ? { ...SCHOOL_PAGES[0], items: [{ ...SCHOOL_PAGES[0].items[0], totalScore: null }] } : SCHOOL_PAGES[0]) : undefined });
  await screen.findByText(/서버 응답을 읽지 못했습니다/, {}, { timeout: 8000 });
  assert.equal(board.status, 'failed');
  invalid = false;
  fireEvent.click(screen.getByRole('button', { name: /다시/ }));
  await screen.findByText(/서버1등대/);
  assert.equal(board.status, 'ready');
});

const JOINABLE = { id: 20, name: '테스트 연합', status: 'ACTIVE', joinable: true };

for (const direction of ['invite', 'apply'] as const) {
  test(`학교 메뉴 ${direction}: 학교 조회 후 확인을 거쳐 한 번만 전송한다`, async () => {
    const invite = direction === 'invite';
    const f = mountSchoolMenu({ own: invite ? JOINABLE : null, target: invite ? null : JOINABLE });
    const menu = screen.getByRole('region', { name: '대상 학교 학교 메뉴' });
    const label = invite ? '연합 초대' : '연합 가입 신청';
    await waitFor(() => assert.equal(within(menu).getByRole<HTMLButtonElement>('button', { name: label }).disabled, false));
    const action = within(menu).getByRole<HTMLButtonElement>('button', { name: label });
    assert.equal(within(menu).getByText('1,234점').textContent, '1,234점');
    assert.equal(within(menu).getByRole<HTMLButtonElement>('button', { name: invite ? '연합 가입 신청' : '연합 초대' }).disabled, true);
    assert.deepEqual(f.reads.sort(), ['/api/v1/universities/1/alliance', '/api/v1/universities/4/alliance']);
    fireEvent.click(action);
    within(menu).getByText(invite ? '테스트 연합에서 대상 학교에 초대를 보내요.' : '우리 학교가 대상 학교 소속 연합 ‘테스트 연합’에 가입을 신청해요.');
    fireEvent.click(within(menu).getByRole('button', { name: '취소' }));
    assert.deepEqual(f.writes, []);
    fireEvent.click(within(menu).getByRole('button', { name: label }));
    const send = within(menu).getByRole('button', { name: invite ? '초대 보내기' : '가입 신청 보내기' });
    fireEvent.click(send);
    fireEvent.click(send);
    await within(menu).findByText(invite ? '연합 초대를 보냈어요.' : '연합 가입 신청을 보냈어요.');
    assert.deepEqual(f.writes, [{ path: `/api/v1/alliances/20/${invite ? 'invitations' : 'applications'}`, body: invite ? { universityId: 4 } : undefined }]);
  });
}

test('학교 조회 오류는 재시도할 수 있고 정원 마감이면 발송하지 않는다', async () => {
  const f = mountSchoolMenu({ target: { ...JOINABLE, joinable: false }, failFirst: true });
  await screen.findByRole('alert');
  assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 가입 신청' }).disabled, true);
  fireEvent.click(screen.getByRole('button', { name: '연합 정보 다시 시도' }));
  await screen.findByText('연합 정원이 찼어요.');
  const apply = screen.getByRole<HTMLButtonElement>('button', { name: '연합 가입 신청' });
  assert.equal(apply.disabled, true);
  fireEvent.click(apply);
  assert.deepEqual(f.writes, []);
});

for (const [own, target, reason] of [
  [null, null, null],
  [JOINABLE, JOINABLE, null],
  [JOINABLE, { ...JOINABLE, id: 21 }, null],
  [null, { ...JOINABLE, status: 'IN_MATCH', joinable: false }, '대결 중인 연합에는 지금 요청할 수 없어요.'],
  [null, { ...JOINABLE, status: 'EXPIRED', joinable: false }, '만료된 연합에는 요청할 수 없어요.'],
] as const) {
  test(`연합 자격: ${own?.id ?? '-'} → ${target?.id ?? '-'} (${target?.status ?? '-'})`, async () => {
    const f = mountSchoolMenu({ own, target });
    await waitFor(() => assertAbsent(screen.queryByText('연합 정보를 확인하는 중이에요.')));
    if (reason) {
      screen.getByText(reason);
      assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 가입 신청' }).disabled, true);
    } else {
      assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 초대' }).disabled, true);
      assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 가입 신청' }).disabled, true);
    }
    assert.deepEqual(f.writes, []);
  });
}

test('서버가 중복을 거절하거나 전송 결과를 확정할 수 없으면 성공으로 표시하지 않는다', async () => {
  for (const [status, code, message] of [
    [409, 'ALLY_APPLICATION_PENDING', /이미 대기 중인 초대나 가입 신청/],
    [502, 'BAD_GATEWAY', /다시 보내기 전에 연합 화면의 보낸 내역/],
  ] as const) {
    const f = mountSchoolMenu({ own: JOINABLE, writeFailure: fail(status, code, '') });
    await waitFor(() => assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 초대' }).disabled, false));
    fireEvent.click(screen.getByRole('button', { name: '연합 초대' }));
    fireEvent.click(screen.getByRole('button', { name: '초대 보내기' }));
    assert.match((await screen.findByRole('alert')).textContent ?? '', message);
    assertAbsent(screen.queryByText('연합 초대를 보냈어요.'));
    assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 초대' }).disabled, status >= 500);
    assert.equal(f.writes.length, 1);
    cleanup();
  }
});

for (const variant of ['signed-out', 'own-school', 'not-deployed'] as const) {
  test(`${variant}: 방문은 가능하지만 연합 자격을 조회하지 않는다`, () => {
    const isMine = variant === 'own-school';
    const f = mountSchoolMenu({ signedIn: variant !== 'signed-out', isMine, enabled: variant !== 'not-deployed' });
    if (variant === 'signed-out') screen.getByText('연합 기능을 이용하려면 로그인해 주세요.');
    assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 초대' }).disabled, true);
    assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: '연합 가입 신청' }).disabled, true);
    fireEvent.click(screen.getByRole('button', { name: '캠퍼스 방문' }));
    assert.deepEqual(f.visits, [isMine ? 1 : 4]);
    assert.deepEqual(f.reads, []);
    assert.deepEqual(f.writes, []);
  });
}

test('목업 PC·모바일 순위에서 시상대·일반 목록·내 학교만 학교 메뉴를 열 수 있다', () => {
  for (const variant of ['desktop', 'phone'] as const) {
    const visits: number[] = [];
    const props = { currentSchoolScore: 0, onVisitSchool: (id: number) => visits.push(id) };
    render(React.createElement(MockGameProvider, null,
      variant === 'desktop' ? React.createElement(RankingsView, { ...props, desktopPanel: true })
        : React.createElement(RankingScreenPhone, { ...props, onNavigateTab: () => {} })));
    const buttons = screen.getAllByRole('button', { name: /학교 메뉴$/ });
    assert.ok(buttons.length > 4);
    for (const index of [0, 1, 2, 3, buttons.length - 1]) {
      const title = buttons[index].getAttribute('aria-label')?.replace(/ 학교 메뉴$/, '');
      fireEvent.click(buttons[index]);
      const menu = screen.getByRole('region', { name: `${title} 학교 메뉴` });
      assert.equal(menu.hasAttribute(index === 3 ? 'data-school-action-accordion' : 'data-school-action-dropdown'), true);
      assert.equal(within(menu).getByRole<HTMLButtonElement>('button', { name: '연합 초대' }).disabled, true);
      fireEvent.click(within(menu).getByRole('button', { name: '캠퍼스 방문' }));
    }
    assert.equal(visits.length, 5);
    fireEvent.click(screen.getByRole('button', { name: '교내 학과' }));
    assertAbsent(screen.queryByRole('button', { name: /학교 메뉴$/ }));
    fireEvent.click(screen.getByRole('button', { name: '교내 개인' }));
    assertAbsent(screen.queryByRole('button', { name: /학교 메뉴$/ }));
    cleanup();
  }
});

test('PC·모바일 단일 아코디언, 드롭다운 상호 배타와 Escape 포커스', () => {
  for (const variant of ['desktop', 'phone'] as const) {
    const props = { currentSchoolScore: 0, onVisitSchool: () => {} };
    render(React.createElement(MockGameProvider, null,
      variant === 'desktop' ? React.createElement(RankingsView, { ...props, desktopPanel: true })
        : React.createElement(RankingScreenPhone, { ...props, onNavigateTab: () => {} })));
    const buttons = screen.getAllByRole('button', { name: /학교 메뉴$/ });
    const [podium, fourth, fifth] = [buttons[0], buttons[3], buttons[4]];
    fireEvent.click(fourth); assert.equal(fourth.getAttribute('aria-expanded'), 'true');
    assert.equal(document.querySelectorAll('[data-school-action-accordion]').length, 1);
    fireEvent.click(fifth); assert.equal(fourth.getAttribute('aria-expanded'), 'false'); assert.equal(fifth.getAttribute('aria-expanded'), 'true');
    fireEvent.click(fifth); assertAbsent(document.querySelector('[data-school-action-accordion]'));
    fireEvent.click(podium); assert.equal(document.querySelectorAll('[data-school-action-dropdown]').length, 1);
    fireEvent.click(fourth); assertAbsent(document.querySelector('[data-school-action-dropdown]'));
    assert.equal(document.querySelectorAll('[data-school-action-accordion]').length, 1);
    fireEvent.click(podium); assertAbsent(document.querySelector('[data-school-action-accordion]'));
    fireEvent.click(fourth);
    const panel = document.querySelector('[data-school-action-accordion]')!;
    fireEvent.keyDown(panel, { key: 'Escape' }); assertAbsent(document.querySelector('[data-school-action-accordion]'));
    assertSameNode(document.activeElement, fourth);
    cleanup();
  }
});

test('닫힌 순위 아코디언은 연합을 조회하지 않고 펼친 학교만 조회한다', async () => {
  const reads: string[] = [];
  const client = createApiClient({ fetch: (async input => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path.endsWith('/alliance')) { reads.push(path); return ok(null); }
    if (path.endsWith('/users/me')) return ok(ME);
    throw new Error(`Unexpected path: ${path}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, ME);
  function Probe() {
    const [open, setOpen] = React.useState(false);
    return React.createElement(React.Fragment, null,
      React.createElement('button', { onClick: () => setOpen(!open) }, '사등대 학교 메뉴'),
      open && React.createElement(RankingSchoolAccordionPanel, { id: 'panel', school: { id: 30, name: '사등대', score: 600, isMine: false },
        source: 'api', onVisitSchool: () => {}, allianceActionsEnabled: true, onClose: () => setOpen(false) }));
  }
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(Probe) }));
  const fourth = screen.getByRole('button', { name: '사등대 학교 메뉴' });
  assert.equal(reads.length, 0);
  fireEvent.click(fourth);
  await waitFor(() => assert.deepEqual([...reads].sort(), ['/api/v1/universities/1/alliance', '/api/v1/universities/30/alliance']));
  assert.equal(reads.some(path => path.includes('/31/')), false);
});

test('명예의 전당은 실제 순위로 그룹화하고 현재 명패의 ID를 갱신 후에도 유지한다', () => {
  const [first, second, third, fourth] = toApiRows('school', SCHOOL_PAGES, ME);
  const rows = [{ ...first, rank: 1 }, { ...second, rank: 1 }, { ...third, rank: 3 }, fourth];
  const opened: number[] = [];
  const hall = (items: typeof rows) => React.createElement(RankingHall, {
    hall: { scope: 'school', rows: items, loading: false, incomplete: false, retry: () => {} },
    tab: 'school', menuOpen: false, openSchool: ({ id }) => opened.push(id),
  });
  const view = render(hall(rows));
  assert.deepEqual(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent), ['공동 1위', '3위']);
  const previous = screen.getByRole('button', { name: '1위 이전' });
  const next = screen.getByRole('button', { name: '1위 다음' });
  const toggle = screen.getByRole('button', { name: /^1위 (일시정지|재생)$/ });
  for (const button of [previous, next, toggle]) {
    assert.equal(button.textContent?.trim(), '');
    assert.equal(button.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
    assert.equal(button.hasAttribute('title'), false);
    assert.equal(button.hasAttribute('aria-pressed'), false);
  }
  const initialName = toggle.getAttribute('aria-label');
  fireEvent.click(toggle);
  assert.notEqual(toggle.getAttribute('aria-label'), initialName);
  assert.equal(toggle.hasAttribute('title'), false);
  assert.equal(toggle.textContent?.trim(), '');
  assert.equal(toggle.querySelector('svg')?.getAttribute('aria-hidden'), 'true');
  assertAbsent(screen.queryByRole('button', { name: '3위 다음' }));
  fireEvent.click(screen.getByRole('button', { name: '1위 다음' }));
  assertAbsent(screen.queryByRole('button', { name: `${first.name} 학교 메뉴` }));
  fireEvent.click(screen.getByRole('button', { name: `${second.name} 학교 메뉴` }));
  assert.deepEqual(opened, [second.schoolId]);
  view.rerender(hall([rows[1], rows[0], rows[2]]));
  assert.ok(screen.getByRole('button', { name: `${second.name} 학교 메뉴` }));
  view.rerender(hall([rows[0], rows[2]]));
  assert.ok(screen.getByRole('button', { name: `${first.name} 학교 메뉴` }));
  assertAbsent(screen.queryByRole('button', { name: '1위 다음' }));
});

const HALL_PAGES = [
  { ...SCHOOL_PAGES[0], items: Array.from({ length: 20 }, (_, index) => school(index === 0 ? 1 : 2, 100 + index, `대학 ${index}`, index === 0 ? 900 : 800)), totalCount: 45 },
  { ...SCHOOL_PAGES[1], items: [school(2, 119, '중복', 800), school(2, 120, '경계 동점', 800)], hasNext: true, totalCount: 45 },
  { ...SCHOOL_PAGES[1], items: [school(4, 140, '경계 밖', 100)], page: 2, hasNext: true, totalCount: 65 },
];

test('명예의 전당은 첫 페이지와 목록 캐시를 재사용하고 실제 경계에서 멈춘다', async () => {
  const f = mount('school', { includeHall: true, respond: url => ok(HALL_PAGES[Number(url.searchParams.get('page'))]) });
  await waitFor(() => assert.equal(board.hall?.rows.at(-1)?.name, '경계 동점'));
  assert.ok(board.hall?.rows.every(row => row.rank <= 3));
  const calledPages = () => f.rankingCalls().map(call => Number(new URL(call.path, 'http://localhost').searchParams.get('page')));
  assert.deepEqual(calledPages(), [0, 1, 2]);
  assert.equal(board.rows.length, 20);
  assert.equal(board.hall?.rows.filter(row => row.rank === 2).length, 20);
  assert.equal(board.hasMore, true);
  await act(async () => { board.loadMore(); });
  await waitFor(() => assert.equal(board.rows.at(-1)?.name, '경계 동점'));
  assert.deepEqual(calledPages(), [0, 1, 2, 1]);
  assert.equal(board.rows.filter(row => row.key === 'school:119').length, 1);
});

test('추가 조회 실패는 받은 명패를 살리고 재시도에서 밀린 순위와 중복을 정리한다', async () => {
  let failTail = true;
  const f = mount('school', { includeHall: true, respond: url => {
    const page = Number(url.searchParams.get('page'));
    if (page === 2 && failTail) return fail(500, 'COMMON_INTERNAL_ERROR', '명예의 전당 경계 실패');
    if (page === 1 && !failTail) return ok({ ...HALL_PAGES[1], items: [school(2, 121, '갱신 동점', 800)] });
    return ok(HALL_PAGES[page]);
  } });
  await waitFor(() => assert.equal(board.hall?.incomplete, true));
  assert.equal(board.hall?.rows.at(-1)?.name, '경계 동점');
  assert.equal(board.status, 'ready');
  failTail = false;
  await act(async () => { board.hall?.retry(); });
  await waitFor(() => assert.equal(board.hall?.incomplete, false));
  assert.ok(board.hall?.rows.some(row => row.name === '갱신 동점'));
  assert.equal(board.hall?.rows.some(row => row.name === '경계 동점'), false);
  await act(async () => { await f.queryClient.invalidateQueries({ predicate: query => query.queryKey.includes('hall') && query.isActive() }); });
  assert.equal(f.rankingCalls().filter(call => call.path.includes('page=0')).length, 1);
  assert.equal(f.rankingCalls().filter(call => call.path.includes('page=2')).length, 3);
});

test('활성 탭을 바꾸면 진행 중인 명예의 전당 페이지 요청이 취소된다', async () => {
  let pending: AbortSignal | null | undefined;
  const f = mount('school', { includeHall: true, respond: (url, signal) => {
    if (!url.pathname.endsWith('/rankings/universities')) return undefined;
    if (url.searchParams.get('page') === '0') return ok(HALL_PAGES[0]);
    pending = signal;
    return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  await waitFor(() => assert.ok(pending));
  f.changeTab('dept');
  await waitFor(() => assert.equal(board.rows[0]?.key, 'dept:7'));
  assert.equal(pending?.aborted, true);
  assert.deepEqual(board.hall?.rows.map(row => row.key), ['dept:7', 'dept:8']);
  assert.equal(f.rankingCalls().filter(call => call.path.includes('/users')).length, 0);
});

test('학교나 사용자가 바뀌면 이전 조회 범위의 추가 페이지를 취소한다', async () => {
  const pending: AbortSignal[] = [];
  const f = mount('school', { includeHall: true, respond: (url, signal) => {
    if (url.searchParams.get('page') !== '1' || !signal) return ok(HALL_PAGES[0]);
    pending.push(signal);
    if (pending.length === 3) return ok({ ...HALL_PAGES[1], hasNext: false });
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  } });
  await waitFor(() => assert.equal(pending.length, 1));
  await act(async () => { f.queryClient.setQueryData(userKeys.me, { ...ME, university: { ...ME.university, id: 2 } }); });
  await waitFor(() => assert.equal(pending.length, 2));
  assert.equal(pending[0].aborted, true);
  await act(async () => { f.queryClient.setQueryData(userKeys.me, { ...ME, id: 11, university: { ...ME.university, id: 2 } }); });
  await waitFor(() => assert.equal(board.hall?.rows.at(-1)?.name, '경계 동점'));
  assert.equal(pending.length, 3);
  assert.equal(pending[1].aborted, true);
});

test('학교 메뉴의 점수는 연 시점에 고정되고 다시 열면 새 점수를 표시한다', () => {
  const row = toApiRows('school', SCHOOL_PAGES, ME)[0];
  function SnapshotProbe({ score }: { score: number }) {
    const [selected, setSelected] = React.useState<{ school: import('../src/components/RankingSchoolMenu').RankingSchool; anchor: HTMLElement } | null>(null);
    return React.createElement(React.Fragment, null,
      React.createElement(RankingSchoolTrigger, { row: { ...row, score }, open: (school, anchor) => setSelected({ school, anchor }), className: '', children: row.name }),
      selected && React.createElement(SchoolActionDropdown, { open: true, anchorEl: selected.anchor, school: selected.school, source: 'mock', onClose: () => setSelected(null) }));
  }
  const view = render(React.createElement(SnapshotProbe, { score: 0 }));
  fireEvent.click(screen.getByRole('button', { name: '서버1등대 학교 메뉴' }));
  screen.getByText('0점');
  view.rerender(React.createElement(SnapshotProbe, { score: 1234567 }));
  screen.getByText('0점');
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: '서버1등대 학교 메뉴' }));
  screen.getByText('1,234,567점');
});

test('학교 순위는 20개 페이지를 스크롤로 이어 붙이고, 내 학교는 그 페이지 전에도 고정 행으로 보인다', async () => {
  const f = mount('school');
  await waitFor(() => assert.equal(board.status, 'ready'));
  // Ties share the server's rank; my school's page is not loaded yet, so its row comes from myUniversity.
  assert.deepEqual(listed(), ['1 서버1등대', '2 서버2등대', '2 공동2등대']);
  assert.equal(screen.getByRole('status', { name: '내 순위' }).textContent, '5 한양대학교 100');
  assert.equal(board.hasMore, true);
  assert.deepEqual(f.rankingCalls(), [{ path: `/api/v1/rankings/universities?page=0&size=${RANKING_PAGE_SIZE}`, auth: 'Bearer member-a' }]);

  await act(async () => { board.loadMore(); board.loadMore(); });
  await waitFor(() => assert.equal(board.rows.length, 5));
  assert.deepEqual(listed().slice(3), ['4 서버4등대', '5 한양대학교 (내 소속)']);
  assert.equal(board.hasMore, false);
  // The second loadMore while the first was in flight sent nothing.
  assert.deepEqual(f.rankingCalls().map((call) => call.path), [
    `/api/v1/rankings/universities?page=0&size=${RANKING_PAGE_SIZE}`, `/api/v1/rankings/universities?page=1&size=${RANKING_PAGE_SIZE}`]);
  // ▲ up, ▼ down, - unchanged, null (nothing to compare) hides the badge. My pinned row uses myUniversity.rankChange.
  assert.deepEqual(board.rows.map((row) => row.change), ['▲2', '▼1', '-', null, '▼3']);
  assert.equal(board.mine?.change, '▼3');
});

test('학과·개인 순위는 내 학교 ID로 조회하고 내 학과·본인 순위를 표시한다', async () => {
  const dept = mount('dept');
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.deepEqual(listed(), ['1 컴퓨터소프트웨어학부 (내 소속)', '2 서버학과']);
  assert.equal(screen.getByRole('status', { name: '내 순위' }).textContent, '1 컴퓨터소프트웨어학부 50');
  assert.match(dept.rankingCalls()[0].path, /^\/api\/v1\/rankings\/universities\/1\/departments\?page=0/);
  assert.deepEqual([board.rows.map((row) => row.change), board.mine?.change], [['▲1', '▼1'], '▲1']);
  cleanup();

  const personal = mount('personal');
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.deepEqual(listed(), ['1 다른학생']);
  // Not on the loaded page: built from `me` and the profile.
  assert.equal(screen.getByRole('status', { name: '내 순위' }).textContent, '2 순위학생 30');
  assert.equal(board.mine?.subtitle, '한양대학교 · 컴퓨터소프트웨어학부');
  assert.deepEqual([board.rows[0].change, board.mine?.change], [null, '▲4']);
  assert.match(personal.rankingCalls()[0].path, /^\/api\/v1\/rankings\/universities\/1\/users\?page=0/);
});

const VISITED = { id: 4, name: '서버1등대학교', shortName: '서버1등대' };
const VISITED_DEPT_PAGE: DepartmentRankingPage = {
  items: [{ rank: 1, departmentId: 40, name: '방문학과', logoUrl: null, totalScore: 90, rankChange: null }],
  page: 0, size: RANKING_PAGE_SIZE, totalCount: 1, hasNext: false, myDepartment: null,
};
const VISITED_USER_PAGE: UserRankingPage = {
  items: [{ rank: 1, userId: 400, nickname: '방문학생', profileImageUrl: null, department: { id: 40, name: '방문학과' }, contribScore: 80, rankChange: null }],
  page: 0, size: RANKING_PAGE_SIZE, totalCount: 1, hasNext: false, me: null,
};
const visitedResponse = (url: URL) => url.pathname.endsWith('/rankings/universities/4/departments') ? ok(VISITED_DEPT_PAGE)
  : url.pathname.endsWith('/rankings/universities/4/users') ? ok(VISITED_USER_PAGE) : undefined;

test('방문 중이면 학과·개인 순위는 방문 학교 ID로 조회하고 내 행을 붙이지 않는다', async () => {
  const dept = mount('dept', { school: VISITED, respond: visitedResponse });
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.deepEqual(listed(), ['1 방문학과']);
  assert.match(dept.rankingCalls()[0].path, /^\/api\/v1\/rankings\/universities\/4\/departments\?page=0/);
  assert.equal(board.rows[0].subtitle, '서버1등대학교');
  assert.equal(board.mine, null);
  assertAbsent(screen.queryByRole('status', { name: '내 순위' }));

  // Back on my campus: the same board goes back to my school.
  dept.changeSchool(null);
  await waitFor(() => assert.deepEqual(listed(), ['1 컴퓨터소프트웨어학부 (내 소속)', '2 서버학과']));
  assert.match(dept.rankingCalls().at(-1)!.path, /^\/api\/v1\/rankings\/universities\/1\/departments\?page=0/);
  cleanup();

  const personal = mount('personal', { school: VISITED, respond: visitedResponse });
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.deepEqual(listed(), ['1 방문학생']);
  assert.equal(board.rows[0].subtitle, '서버1등대학교 · 방문학과');
  assert.equal(board.mine, null);
  assert.match(personal.rankingCalls()[0].path, /^\/api\/v1\/rankings\/universities\/4\/users\?page=0/);
});

test('로그인하지 않아도 방문 학교의 학과·개인 순위는 익명으로 보인다', async () => {
  const guest = mount('personal', { signedIn: false, school: VISITED, respond: visitedResponse });
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.deepEqual(listed(), ['1 방문학생']);
  assert.equal(guest.rankingCalls()[0].auth, null);
});

test('로그인 전에는 학교 순위만 익명으로 조회하고 학과·개인 탭은 안내만 보인다', async () => {
  const guest = mount('school', { signedIn: false });
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.equal(guest.rankingCalls()[0].auth, null);
  assertAbsent(screen.queryByRole('status', { name: '내 순위' }));
  assert.ok(board.rows.every((row) => !row.isMine));
  cleanup();

  const scoped = mount('personal', { signedIn: false, includeHall: true });
  assert.equal(board.status, 'signed-out');
  assert.ok(screen.getByText(SIGNED_OUT_RANKING_NOTICE));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(scoped.rankingCalls(), []);
  assert.deepEqual(board.hall?.rows, []);
});

test('순위가 비어 있고 다음 페이지가 없으면 명예의 전당 조회를 시작하지 않는다', async () => {
  const f = mount('dept', { includeHall: true, respond: url => url.pathname.endsWith('/departments')
    ? ok({ ...DEPT_PAGE, items: [], myDepartment: null, totalCount: 0 }) : undefined });
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.deepEqual(board.hall?.rows, []);
  assert.equal(board.hall?.loading, false);
  assert.equal(f.rankingCalls().length, 1);
});

test('조회 실패는 서버 문구로 안내하고 다시 시도하면 목록을 보인다', async () => {
  let broken = true;
  const f = mount('school', { respond: (url) => (broken && url.pathname.endsWith('/rankings/universities')
    ? fail(400, 'COMMON_INVALID_INPUT', '잘못된 순위 요청입니다.') : undefined) });
  await waitFor(() => assert.equal(board.status, 'failed'));
  assert.ok(screen.getByText('잘못된 순위 요청입니다.'));
  broken = false;
  fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }));
  await waitFor(() => assert.equal(board.status, 'ready'));
  assert.equal(listed()[0], '1 서버1등대');
  assert.equal(f.rankingCalls().length, 2);
});

test('다시 조회로 순위가 페이지 경계를 넘어가도 같은 행은 한 번만 보인다', () => {
  // A refetch moved 공동2등대 from page 0 to the top of page 1.
  const moved: UniversityRankingPage[] = [
    { ...SCHOOL_PAGES[0], items: SCHOOL_PAGES[0].items.slice(0, 2).concat(school(3, 30, '서버4등대', 850)) },
    { ...SCHOOL_PAGES[1], items: [school(3, 30, '서버4등대', 850), school(4, 12, '공동2등대', 800)] },
  ];
  const rows = toApiRows('school', moved, ME);
  assert.deepEqual(rows.map((row) => row.key), ['school:4', 'school:9', 'school:30', 'school:12']);
  assert.equal(toApiMine('school', moved, rows, undefined), null, '로그인 전에는 내 행이 없다');
  assert.equal(toApiMine('personal', [{ ...USER_PAGE, me: null }], [], ME), null, '비공개 회원은 서버가 me를 비운다');
});

test('목업 모드 순위 화면은 10개 단위 더보기를 유지한다', async () => {
  render(React.createElement(MockGameProvider, null, React.createElement(RankingScreenPhone, { currentSchoolScore: 0, onNavigateTab: () => undefined })));
  assertAbsent(screen.queryByText(/전국 학교 · 목업 샘플/));
  assertAbsent(screen.queryByText('15 / 144개교'));
  fireEvent.click(screen.getByRole('button', { name: /아래로 스크롤하여 10개교 더 보기/ }));
  assert.ok(screen.getByText(/순위 데이터를 더 불러오는 중… \(15 \/ 144\)/));
  await waitFor(() => assert.ok(screen.getByRole('button', { name: /25 \/ 144/ })), { timeout: 2000 });
  fireEvent.click(screen.getByRole('button', { name: '교내 학과' }));
  assertAbsent(screen.queryByRole('button', { name: /아래로 스크롤하여 더 보기/ }));
  assert.deepEqual(rankingCaption('dept', { isSample: false }, '한양대'), ['한양대 교내 학과', '점수 내림차순 · 동점은 같은 순위']);
});

test('PC와 모바일 순위는 숨긴 제목과 아이콘 탭, 이름과 점수 폰트를 통일한다', () => {
  for (const Component of [RankingsView, RankingScreenPhone]) {
    render(React.createElement(MockGameProvider, null, React.createElement(Component, { currentSchoolScore: 0, onNavigateTab: () => undefined })));
    assert.ok(screen.getByRole('heading', { name: '순위' }).classList.contains('sr-only'));
    for (const text of ['전국 대항전', '전국 랭킹 대항전', '마우스 드래그 및 터치 스와이프로 스크롤']) assertAbsent(screen.queryByText(text));
    for (const name of ['학교 순위', '교내 학과', '교내 개인']) assert.ok(screen.getByRole('button', { name }).querySelector('svg[aria-hidden="true"]'));
    const values = [...document.querySelectorAll('[data-ranking-score]')];
    assert.ok(values.length > 3);
    for (const value of values) {
      assert.ok(value.classList.contains('font-neodgm'));
      assert.ok(value.classList.contains('marquee-box'));
      assert.match(value.textContent ?? '', /점$/);
    }
    assert.equal(document.querySelectorAll('.game-score-digits, .font-press-start').length, 0);
    cleanup();
  }
});

test('API PC·모바일 명예의 전당, 목록, 내 순위는 이름과 점수 폰트 구조를 유지한다', async () => {
  // Load the actual screen with its real API board hook, independently of the source-test default mock mode.
  const hookUrl = new URL('../src/hooks/useRankingBoard.ts', import.meta.url).href;
  const hookModule = `data:text/javascript,${encodeURIComponent(`export { useApiRankingBoard as useRankingBoard } from '${hookUrl}';`)}`;
  const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
    if (context.parentURL?.includes('ranking-api-sensor') && specifier === '../hooks/useRankingBoard') return { url: hookModule, shortCircuit: true };
    return nextResolve(specifier, context);
  } });
  try {
    const desktopUrl = new URL('../src/components/RankingsView.tsx?ranking-api-sensor', import.meta.url).href;
    const phoneUrl = new URL('../src/components/RankingScreenPhone.tsx?ranking-api-sensor', import.meta.url).href;
    const desktop = await import(desktopUrl);
    const phone = await import(phoneUrl);
    const page = { ...SCHOOL_PAGES[0], items: [school(1, 4, '첫째학교', 1234), school(2, 9, '둘째학교', 2345), school(3, 12, '셋째학교', 3456), school(4, 30, '넷째학교', 4567)], hasNext: false };
    for (const Component of [desktop.RankingsView, phone.RankingScreenPhone]) {
      const client = createApiClient({ fetch: (async input => {
        const path = new URL(String(input), 'http://localhost').pathname;
        if (path.endsWith('/rankings/universities')) return ok(page);
        if (path.endsWith('/users/me')) return ok(ME);
        throw new Error(`Unexpected path: ${path}`);
      }) as typeof fetch });
      const queryClient = createQueryClient(); clients.push(queryClient);
      client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, ME);
      render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(Component, { currentSchoolScore: 0, onNavigateTab: () => undefined }) }));
      const hall = await screen.findByRole('region', { name: '명예의 전당' });
      const fourth = await screen.findByText('넷째학교');
      const mine = await screen.findByText('한양대학교');
      const hallEntry = hall.querySelector('[data-hall-current]')!;
      const listEntry = fourth.closest('.rpg-box')!;
      const mineEntry = mine.closest('.game-ranking-self') ?? mine.closest('[class*="border-t"]')!;
      for (const [area, name, score] of [[hallEntry, '첫째학교', '1,234'], [listEntry, '넷째학교', '4,567'], [mineEntry, '한양대학교', '100']] as const) {
        const label = within(area as HTMLElement).getByText(name);
        const nameBox = label.closest('.marquee-box');
        assert.equal(nameBox?.classList.contains('font-maple'), true, `${name} 폰트`);
        const scoreBox = area.querySelector('[data-ranking-score]');
        assert.equal(scoreBox?.textContent, `${score}점`, `${name} 점수`);
        assert.equal(scoreBox?.classList.contains('font-neodgm'), true);
        assert.equal(scoreBox?.classList.contains('marquee-box'), true);
      }
      assert.equal(document.querySelectorAll('.game-score-digits, .font-press-start').length, 0);
      cleanup();
    }
  } finally { hooks.deregister(); }
});

for (const desktopPanel of [true, false]) {
  test(`게임 순위 ${desktopPanel ? 'PC' : '모바일'}: 개인·학과 목록과 내 행의 로고 및 대체 글자`, async () => {
    const hookUrl = new URL('../src/hooks/useRankingBoard.ts', import.meta.url).href;
    const hookModule = `data:text/javascript,${encodeURIComponent(`export { useApiRankingBoard as useRankingBoard } from '${hookUrl}';`)}`;
    const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
      if (context.parentURL?.includes('ranking-crest-sensor') && specifier === '../hooks/useRankingBoard') return { url: hookModule, shortCircuit: true };
      return nextResolve(specifier, context);
    } });
    try {
      const componentUrl = new URL('../src/components/RankingsView.tsx?ranking-crest-sensor', import.meta.url).href;
      const { RankingsView: ApiRankingsView } = await import(componentUrl);
      const userLogo = 'https://example.test/user.png';
      const profileLogo = 'https://example.test/profile.png';
      const deptLogo = 'https://example.test/department.png';
      for (const loaded of [true, false]) {
        const other = { ...USER_PAGE.items[0], rank: 4, profileImageUrl: userLogo };
        const own = { ...other, rank: 5, userId: ME.id, nickname: ME.nickname, profileImageUrl: userLogo };
        const users = { ...USER_PAGE, items: loaded ? [other, own] : [other], hasNext: false };
        const departments = { ...DEPT_PAGE, items: [
          { ...DEPT_PAGE.items[0], rank: 4, logoUrl: deptLogo },
          { ...DEPT_PAGE.items[1], rank: 5 },
        ] };
        const client = createApiClient({ fetch: (async input => {
          const path = new URL(String(input), 'http://localhost').pathname;
          if (path.endsWith('/rankings/universities')) return ok({ ...SCHOOL_PAGES[0], hasNext: false });
          if (path.endsWith('/departments')) return ok(departments);
          if (path.endsWith('/users')) return ok(users);
          if (path.endsWith('/users/me')) return ok({ ...ME, profileImageUrl: profileLogo });
          throw new Error(`Unexpected path: ${path}`);
        }) as typeof fetch });
        const queryClient = createQueryClient(); clients.push(queryClient);
        client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, { ...ME, profileImageUrl: profileLogo });
        render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(ApiRankingsView, { currentSchoolScore: 0, desktopPanel }) }));
        fireEvent.click(screen.getByRole('button', { name: '교내 개인' }));
        const userName = await screen.findByText('다른학생');
        const userRow = userName.closest('.game-ranking-row')!;
        assert.equal(userRow.querySelector('img')?.getAttribute('src'), userLogo);
        const mine = document.querySelector('.game-ranking-self')!;
        assert.equal(mine.querySelector('img')?.getAttribute('src'), loaded ? userLogo : profileLogo);
        if (loaded) {
          const ownRow = screen.getAllByText(ME.nickname).map(node => node.closest('.game-ranking-row')).find(Boolean);
          assert.equal(ownRow?.querySelector('img')?.getAttribute('src'), userLogo);
        }
        fireEvent.click(screen.getByRole('button', { name: '교내 학과' }));
        const deptName = await screen.findByText('서버학과');
        const fallbackRow = deptName.closest('.game-ranking-row')!;
        assertAbsent(fallbackRow.querySelector('img'));
        assert.equal(fallbackRow.querySelector('[aria-hidden="true"] span')?.textContent, '서');
        const deptRow = screen.getAllByText('컴퓨터소프트웨어학부').map(node => node.closest('.game-ranking-row')).find(Boolean);
        assert.equal(deptRow?.querySelector('img')?.getAttribute('src'), deptLogo);
        assert.equal(document.querySelector('.game-ranking-self img')?.getAttribute('src'), deptLogo);
        cleanup();
      }
    } finally { hooks.deregister(); }
  });
}

test('Java 계약 센서: 순위 DTO 필드와 경로가 바뀌면 api/rankings.ts와 useRankingBoard를 재검토한다', () => {
  const root = new URL('../../src/main/java/com/back/nbe1214finalsour/domain/university/', import.meta.url);
  const records = (file: string) => Object.fromEntries([...readJava(new URL(`dto/${file}.java`, root))
    .matchAll(/record (\w+)\(([^)]*)\)/g)].map(([, name, body]) => [name, body.split(',').map((part) => part.trim().split(/\s+/).at(-1))]));
  const fix = 'api/rankings.ts의 DTO 타입과 useRankingBoard의 행 변환을 Java 계약과 맞추세요';
  const page = ['items', 'page', 'size', 'totalCount', 'hasNext'];
  const university = records('UniversityRankingResponse');
  assert.deepEqual(university.UniversityRankingResponse, Object.keys(SCHOOL_PAGES[0]), fix);
  assert.deepEqual(university.Item, Object.keys(SCHOOL_PAGES[0].items[0]), fix);
  assert.deepEqual(university.MyUniversity, Object.keys(SCHOOL_PAGES[0].myUniversity!), fix);
  const department = records('DepartmentRankingResponse');
  assert.deepEqual(department.DepartmentRankingResponse, [...page, 'myDepartment'], fix);
  assert.deepEqual(department.Item, Object.keys(DEPT_PAGE.items[0]), fix);
  assert.deepEqual(department.MyDepartment, Object.keys(DEPT_PAGE.myDepartment!), fix);
  const user = records('UserRankingResponse');
  assert.deepEqual(user.UserRankingResponse, [...page, 'me'], fix);
  assert.deepEqual(user.Item, Object.keys(USER_PAGE.items[0]), fix);
  assert.deepEqual(user.DepartmentInfo, ['id', 'name'], fix);
  assert.deepEqual(user.Me, Object.keys(USER_PAGE.me!), fix);
  const controller = readJava(new URL('controller/RankingController.java', root));
  assert.match(controller, /@RequestMapping\("\/api\/v1\/rankings"\)/, fix);
  for (const path of ['/universities', '/universities/{universityId}/departments', '/universities/{universityId}/users']) {
    assert.ok(controller.includes(`@GetMapping("${path}")`), `${fix}: ${path}`);
  }
  assert.match(controller, /defaultValue = "20"\)\s+int size/, fix);
  assert.match(controller, /implements RankingApiDocs/, fix);
  const docs = readJava(new URL('controller/docs/RankingApiDocs.java', root));
  assert.equal([...docs.matchAll(/@Min\(1\) @Max\(100\) int size/g)].length, 3, fix);
});

test('연결 센서: 두 순위 화면은 목업 순위를 직접 읽지 않고 useRankingBoard를 쓴다', () => {
  for (const file of ['RankingScreenPhone.tsx', 'RankingsView.tsx']) {
    const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
    assert.match(source, /useRankingBoard\(/, `${file}: 순위 데이터는 useRankingBoard에서 받으세요`);
    assert.doesNotMatch(source, /getMockRankings/, `${file}: 목업 순위는 useRankingBoard의 목업 구현만 읽습니다`);
  }
});

test('순위 변동 표기: 양수 ▲, 음수 ▼, 0은 -, 비교할 순위가 없으면 배지를 숨긴다', () => {
  assert.deepEqual([3, -2, 0, null, undefined].map(formatRankChange), ['▲3', '▼2', '-', null, null]);
});

let hud: ReturnType<typeof useApiMySchoolRank>;
function HudProbe() {
  hud = useApiMySchoolRank(123_456, 1);
  return React.createElement('output', { 'aria-label': '상단 순위' }, `${hud.rank ?? '순위 없음'} ${hud.change ?? ''}`.trim());
}
function mountHud(signedIn: boolean) {
  const calls: string[] = [];
  const client = createApiClient({ fetch: (async (input) => {
    const url = new URL(String(input), 'http://localhost');
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname.endsWith('/rankings/universities')) return ok({ ...SCHOOL_PAGES[0], items: SCHOOL_PAGES[0].items.slice(0, 1), size: 1 });
    if (url.pathname.endsWith('/users/me')) return ok(ME);
    throw new Error(`Unexpected path: ${url.pathname}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  if (signedIn) { client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, ME); }
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(HudProbe) }));
  return calls;
}

test('메인 상단 순위는 API 모드에서 게임 점수가 아니라 서버 myUniversity의 순위와 변동을 쓴다', async () => {
  const calls = mountHud(true);
  await waitFor(() => assert.equal(screen.getByRole('status', { name: '상단 순위' }).textContent, '5 ▼3'));
  // One row is enough: the server adds myUniversity to any page.
  assert.deepEqual(calls, ['/api/v1/rankings/universities?page=0&size=1']);
  cleanup();

  const guestCalls = mountHud(false);
  assert.equal(screen.getByRole('status', { name: '상단 순위' }).textContent, '순위 없음');
  assert.deepEqual([hud.rank, hud.change, guestCalls], [null, null, []]);
});

test('연결 센서: 메인 상단 순위는 useMySchoolRank에서 받고 App이 목업 순위를 직접 계산하지 않는다', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /useMySchoolRank\(/, 'App.tsx: 상단 순위·변동은 useMySchoolRank에서 받으세요 (API 모드는 서버 값)');
  assert.doesNotMatch(app, /getSchoolRankings/, 'App.tsx: 목업 순위 계산은 useMySchoolRank의 목업 구현에만 둡니다');
});

test('메인 상단 변동 배지는 하락을 상승과 다른 색으로 보인다 (서버 값은 ▼도 온다)', () => {
  const hudFor = (rankDelta: string | null) => {
    cleanup();
    render(React.createElement(MockGameProvider, null, React.createElement(TopHUD, { schoolName: '한양대학교', schoolId: 1, schoolBadgeColor: '#000',
      schoolRegion: '서울 · 수도권', schoolScore: 0, rank: 2, rankDelta, campusLevel: 1, soundEnabled: false, onToggleSound: () => undefined })));
    return screen.queryByTestId('rank-change');
  };
  const trends = ['▲2', '▼1', '-'].map((delta) => {
    const badge = hudFor(delta)!;
    return [badge.textContent, badge.dataset.trend, badge.className.match(/bg-\[#\w+\]/)?.[0]];
  });
  assert.deepEqual(trends, [['▲2', 'up', 'bg-[#22c55e]'], ['▼1', 'down', 'bg-[#fb7185]'], ['-', 'same', 'bg-[#faecc7]']]);
  assert.equal(hudFor(null), null);
});

test('색 센서: 순위 변동 배지는 고정 초록 대신 rankTrend 색을 쓴다 (▼가 상승처럼 보이지 않게)', () => {
  const MOCK_SCREENS = ['RankingScreen1Phone.tsx', 'RankingScreen2Phone.tsx'];
  for (const file of ['TopHUD.tsx', 'RankingsView.tsx', 'RankingScreenPhone.tsx', ...MOCK_SCREENS]) {
    const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
    // Every element that prints a change value must pick its tone from the trend.
    for (const [, block] of source.matchAll(/<span([^>]*)>\s*\{(?:rankDelta|myRow\.change|myItem\.change|mySchool\.change)\}/g)) {
      assert.doesNotMatch(block, /bg-\[#22c55e\]/, `${file}: 변동 배지에 RANK_TREND_TONE[rankTrend(...)]을 쓰세요`);
      assert.match(block, /RANK_TREND_TONE\[rankTrend\(/, `${file}: 변동 배지에 RANK_TREND_TONE[rankTrend(...)]을 쓰세요`);
    }
    // SCRUM-190: the comparison mocks once hard-coded a green own-row badge and a "▼1" pink cut-off row, and list rows
    // repeated the colors in ternaries. The trend colors live only in RANK_TREND_TONE.
    assert.doesNotMatch(source, /bg-\[#(?:22c55e|fb7185)\]/, `${file}: 변동 배지 색을 직접 쓰지 말고 RANK_TREND_TONE[rankTrend(...)]을 쓰세요`);
  }
});

test('목업 비교 순위 화면의 변동 배지는 실제 변동 방향 색을 쓴다 (SCRUM-190)', () => {
  const schoolId = DEFAULT_PLAYER.schoolId;
  const badgeOf = (element: HTMLElement) => element.lastElementChild!.lastElementChild as HTMLElement;
  const renderMock = (Screen: React.FC, schoolScore: number) =>
    render(React.createElement(MockGameProvider, { initialState: { ...INITIAL_GAME_STATE, schoolScore }, children: React.createElement(Screen) }));

  // Screen 2 pins the player's school: ▼ when its score falls, ▲ when it rises.
  for (const [score, trend] of [[0, 'down'], [Number.MAX_SAFE_INTEGER, 'up']] as const) {
    const change = getSchoolRankings(score, schoolId).find((row) => row.isMySchool)!.change;
    assert.equal(rankTrend(change), trend, `점수 ${score}에서 내 학교 변동이 ${trend}여야 한다`);
    renderMock(RankingScreen2Phone, score);
    assert.equal(screen.getByText(change).className.includes(RANK_TREND_TONE[trend]), true, `${change} 배지 색`);
    cleanup();
  }

  // Screen 1's cut-off 8th row follows its own change instead of a fixed "▼1".
  for (const score of [INITIAL_GAME_STATE.schoolScore, 0]) {
    const change = getSchoolRankings(score, schoolId)[7].change;
    renderMock(RankingScreen1Phone, score);
    const badge = badgeOf(screen.getByTitle('아래로 스크롤하여 더 많은 순위 보기'));
    assert.equal(badge.textContent, change.replace(/[▲▼]/g, '') || '-');
    assert.equal(badge.className.includes(RANK_TREND_TONE[rankTrend(change)]), true, `8위 ${change} 배지 색`);
    cleanup();
  }
});
