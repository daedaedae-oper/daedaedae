import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\/api\/mode\.ts$/.test(url)) return { format: 'module', source: 'export const API_MODE = "api"; export function selectByMode(impl) { return impl.api; }', shortCircuit: true };
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
installDialogStub(dom.window);
const { render, screen, fireEvent, cleanup, waitFor, within, act } = await import('@testing-library/react');
const { default: App } = await import('../src/App');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { allianceKeys } = await import('../src/api/alliances');
const user = { id: 501, nickname: '검증 학생', email: 'test@example.test', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 8, name: '한양대학교', logoUrl: null }, department: { id: 1, name: '공학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 200 }, totalContribScore: 1000, totalAttackScore: 0 };
const mine = { id: 25, name: '우리연합', status: 'IN_MATCH', durationHours: 24, expiredAt: '2099-01-01T00:00:00Z', totalScore: 0 };
const match = { id: 31, allianceAId: 25, allianceBId: 26, winnerAllianceId: null, status: 'IN_PROGRESS', durationHours: 3,
  requestExpiredAt: '2099-01-01T00:00:00Z', scheduledStartAt: null, startedAt: '2026-01-01T00:00:00Z', endedAt: '2099-01-02T00:00:00Z', aScore: 40, bScore: 25 };
const row = { ...match, opponent: { id: 26, name: '상대연합' }, direction: 'OUTGOING', myScore: null, opponentScore: null, result: null };
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '', data }), { status: 200 });
const queryClient = createQueryClient();
queryClient.setDefaultOptions({ queries: { retry: false } });
afterEach(async () => { cleanup(); await queryClient.cancelQueries(); queryClient.clear(); dom.window.localStorage.clear(); });
after(() => { assets.deregister(); dom.window.close(); });

test('접힌 방문 화면에서 버튼은 공격하지 않고 키 누름은 뗄 때 한 번만 공격한다', async () => {
  const calls: number[] = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path.endsWith('/attacks')) {
      const body = JSON.parse(String(init?.body));
      calls.push(body.clickCount);
      if (calls.length === 3) return new Response(JSON.stringify({ code: 'TOO_MANY_REQUESTS', message: '제한' }), { status: 429 });
      return ok({ acceptedClicks: body.clickCount, damage: 1, multiplier: 1, isRival: false,
        targetUniversity: { id: 5, name: '서울대학교', totalScore: 999, rank: 1 }, myAttackScore: 1, criticalIndex: [], damageRateIndex: [] });
    }
    if (path.endsWith('/users/me')) return ok(user);
    if (path.endsWith('/map/universities')) return ok([{ rank: 1, universityId: 5, name: '서울대학교', logoUrl: null, totalScore: 1000, latitude: null, longitude: null }]);
    if (path.endsWith('/universities/5')) return ok({ id: 5, name: '서울대학교', logoUrl: null, totalScore: 1000, rank: 1, memberCount: 0,
      topDepartments: [], topContributors: [], isMyUniversity: false, isMyAlly: false, rankChange: null });
    if (path.endsWith('/alliances/me')) return ok(null);
    return ok(null);
  }) as typeof fetch });
  client.session.signIn('test');
  queryClient.setQueryData(userKeys.me, user);
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '지도' }));
  const search = await screen.findByRole('textbox', { name: '학교 검색' });
  fireEvent.change(search, { target: { value: '서울대학교' } });
  fireEvent.click(await within(screen.getByRole('list', { name: '학교 목록' })).findByText('서울대학교'));
  const menu = await screen.findByRole('region', { name: '서울대학교 학교 메뉴' });
  fireEvent.click(within(menu).getByRole('button', { name: '캠퍼스 방문' }));
  const attack = await screen.findByRole('button', { name: '서울대학교 캠퍼스 공격' });
  const nav = screen.getByTestId('visit-nav-buttons');
  assert.equal(within(nav).getByRole('button', { name: '지도로 돌아가기' }).textContent, '지도로');
  assert.equal(within(nav).getByRole('button', { name: '내 학교로 돌아가기' }).textContent, '내 학교로');
  const expand = screen.getByRole('button', { name: '넓게 보기' });
  assert.ok(expand.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.click(expand);
  assert.ok(screen.getByRole('button', { name: '원래대로' }).compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.ok(!screen.getByTestId('visit-attack-bar').closest('[inert]'));
  assert.ok(!screen.getByTestId('visit-nav-buttons').closest('[inert]'));
  assert.ok(!screen.getByRole('navigation', { name: '주요 메뉴' }).closest('[inert]'));
  assert.equal(calls.length, 0);
  fireEvent.keyDown(attack, { key: 'Enter' });
  for (let i = 0; i < 5; i++) fireEvent.keyDown(attack, { key: 'Enter', repeat: true });
  await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
  assert.equal(calls.length, 0);
  fireEvent.keyUp(attack, { key: 'Enter' });
  await waitFor(() => assert.deepEqual(calls, [1]), { timeout: 3000 });
  await waitFor(() => assert.match(screen.getByTestId('attack-result').textContent ?? '', /피해/));
  fireEvent.click(attack);
  fireEvent.click(attack);
  await waitFor(() => assert.deepEqual(calls, [1, 2]), { timeout: 3000 });
  await waitFor(() => assert.match(screen.getByTestId('attack-result').textContent ?? '', /2회/));
  fireEvent.click(attack);
  await waitFor(() => assert.equal((attack as HTMLButtonElement).disabled, true), { timeout: 3000 });
  fireEvent.click(attack);
  assert.deepEqual(calls, [1, 2, 1]);
  fireEvent.click(screen.getByRole('button', { name: '원래대로' }));
  assert.deepEqual(calls, [1, 2, 1]);
});

test('방문 지원 화면의 넓게 보기와 원래대로는 지원 요청을 만들지 않는다', async () => {
  const actions: string[] = [];
  const client = createApiClient({ fetch: (async (input) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path.endsWith('/attacks') || path.endsWith('/assists')) actions.push(path);
    if (path.endsWith('/users/me')) return ok(user);
    if (path.endsWith('/map/universities')) return ok([{ rank: 1, universityId: 5, name: '서울대학교', logoUrl: null, totalScore: 1000, latitude: null, longitude: null }]);
    if (path.endsWith('/universities/5')) return ok({ id: 5, name: '서울대학교', logoUrl: null, totalScore: 1000, rank: 1, memberCount: 0,
      topDepartments: [], topContributors: [], isMyUniversity: false, isMyAlly: true, rankChange: null });
    if (path.endsWith('/alliances/me')) return ok(null);
    return ok(null);
  }) as typeof fetch });
  client.session.signIn('test');
  queryClient.setQueryData(userKeys.me, user);
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '지도' }));
  const search = await screen.findByRole('textbox', { name: '학교 검색' });
  fireEvent.change(search, { target: { value: '서울대학교' } });
  fireEvent.click(await within(screen.getByRole('list', { name: '학교 목록' })).findByText('서울대학교'));
  const menu = await screen.findByRole('region', { name: '서울대학교 학교 메뉴' });
  fireEvent.click(within(menu).getByRole('button', { name: '캠퍼스 방문' }));
  await screen.findByRole('button', { name: '서울대학교 캠퍼스 지원' });
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  fireEvent.click(screen.getByRole('button', { name: '원래대로' }));
  assert.deepEqual(actions, []);
});

test('방문 공격 버튼에 포커스를 대체한다', async () => {
  const original = globalThis.ResizeObserver;
  let notify: (() => void) | undefined;
  let height = 300;
  class Observer {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (!target.hasAttribute('data-visit-frame')) return;
      Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => ({ width: 366, height }) });
      notify = () => this.callback([], this as unknown as ResizeObserver);
      notify();
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  try {
    const client = createApiClient({ fetch: (async (input) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path.endsWith('/users/me')) return ok(user);
      if (path.endsWith('/map/universities')) return ok([{ rank: 1, universityId: 5, name: '서울대학교', logoUrl: null, totalScore: 1000, latitude: null, longitude: null }]);
      if (path.endsWith('/universities/5')) return ok({ id: 5, name: '서울대학교', logoUrl: null, totalScore: 1000, rank: 1, memberCount: 0, topDepartments: [], topContributors: [], isMyUniversity: false, isMyAlly: false, rankChange: null });
      return ok(null);
    }) as typeof fetch });
    client.session.signIn('test');
    queryClient.setQueryData(userKeys.me, user);
    render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
    fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '지도' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '학교 검색' }), { target: { value: '서울대학교' } });
    fireEvent.click(await within(screen.getByRole('list', { name: '학교 목록' })).findByText('서울대학교'));
    const menu = await screen.findByRole('region', { name: '서울대학교 학교 메뉴' });
    fireEvent.click(within(menu).getByRole('button', { name: '캠퍼스 방문' }));
    const attack = await screen.findByRole('button', { name: '서울대학교 캠퍼스 공격' });
    screen.getByRole('button', { name: '넓게 보기' }).focus();
    height = 390;
    act(() => notify?.());
    assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
    assertSameNode(document.activeElement, attack);
  } finally { globalThis.ResizeObserver = original; }
});

test('접은 캠퍼스에서 대결 점수 띠와 클릭 오류 알림이 접근 가능하다', async () => {
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path.endsWith('/clicks') && init?.method === 'POST') return new Response(JSON.stringify({ code: 'BAD_REQUEST', message: '클릭 오류' }), { status: 400 });
    if (path.endsWith('/users/me')) return ok(user);
    if (path.endsWith('/alliances/me')) return ok(mine);
    if (path.endsWith('/alliances/25/matches')) return ok({ items: [row], nextCursor: null });
    if (path.endsWith('/alliances/matches/31')) return ok(match);
    if (path.endsWith('/alliances/25/universities')) return ok([]);
    return ok(null);
  }) as typeof fetch });
  client.session.signIn('test');
  queryClient.setQueryData(userKeys.me, user);
  queryClient.setQueryData(allianceKeys.mine(501), mine);
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
  const band = await screen.findByTestId('match-score-band');
  await screen.findByRole('button', { name: '넓게 보기' });
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  assert.ok(!band.closest('[inert]'));
  await waitFor(() => assert.ok(!screen.queryByRole('alert')), { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: '캠퍼스 클릭 영역' }));
  const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
  assert.ok(!alert.closest('[inert]'));
  assert.match(alert.textContent ?? '', /클릭 오류/);
});

test('학교 로고를 산 뒤 내 정보가 갱신되면 메인 화면의 학교 배지도 새 로고로 바뀐다', async () => {
  // given: 아직 로고를 사지 않은 학교의 회원이 메인 화면을 보고 있다
  const logoUrl = 'https://example.org/school-logo.png';
  let current: unknown = user;
  const client = createApiClient({ fetch: (async (input) =>
    ok(new URL(String(input), 'http://localhost').pathname.endsWith('/users/me') ? current : null)) as typeof fetch });
  client.session.signIn('test');
  queryClient.setQueryData(userKeys.me, user);
  const view = render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
  const badgeLogo = () => view.container.querySelector('.game-campus-hud')?.querySelector(`img[src="${logoUrl}"]`) ?? null;
  assertAbsent(badgeLogo());

  // when: 구매 성공 뒤 다시 불러온 내 정보에 새 학교 로고가 있다
  current = { ...user, university: { ...user.university, logoUrl } };
  await act(() => queryClient.invalidateQueries({ queryKey: userKeys.me }));

  // then
  await waitFor(() => assert.ok(badgeLogo()));
});
