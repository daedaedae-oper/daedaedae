import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { MyInfo } from '../src/api/users';
import type { ActiveItemEffect } from '../src/api/items';
import type { UniversityDetail } from '../src/api/universities';
import type { UniversityActivitySource } from '../src/hooks/useUniversityActivity';

const assets = registerHooks({ load(url, _context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, _context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window) })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const { render, cleanup, waitFor, act } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { universityKeys, useUniversityDetail } = await import('../src/api/universities');
const { activityHubFor } = await import('../src/utils/universityActivity');
const { useCampusSnapshot } = await import('../src/hooks/useCampusSnapshot');
const { UniversityActivityContext } = await import('../src/hooks/useUniversityActivity');
const { MockGameProvider } = await import('../src/hooks/useMockGame');
const { CampusView } = await import('../src/components/CampusView');
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) client.clear(); });
after(() => { assets.deregister(); dom.window.close(); });
const me: MyInfo = { id: 10, nickname: '학생', email: 'a@example.com', role: 'USER', status: 'ACTIVE', profileImageUrl: null, university: { id: 7, name: '학교', logoUrl: null }, department: { id: 1, name: '학과' }, clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 1 }, totalContribScore: 0, totalAttackScore: 0 };
const detail: UniversityDetail = { id: 7, name: '학교', logoUrl: null, totalScore: 12, rank: 1, memberCount: 1, topDepartments: [], topContributors: [], isMyUniversity: true, isMyAlly: false, rankChange: null };
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '성공', data }));

function View() {
  return React.createElement(CampusView, { onTap: () => null, clickPower: 1, basePower: 1, activeStudents: 1 });
}
function Owner({ source, seed, views }: { source: UniversityActivitySource; seed: (effect: ActiveItemEffect | null, receivedAt: number) => void; views: number }) {
  const snapshot = useCampusSnapshot(source, seed);
  useUniversityDetail(7, { viewerId: 10, snapshotOwned: snapshot.active, snapshotPrimed: snapshot.detailPrimed, enabled: snapshot.ready });
  return React.createElement(UniversityActivityContext.Provider, { value: snapshot.source }, ...Array.from({ length: views }, (_, i) => React.createElement(View, { key: i })));
}
function setup(failed: string[] = [], cached = true, deferred = false) {
  const calls: string[] = [];
  let resolveSnapshot: (() => void) | undefined;
  const client = createApiClient({ fetch: (async (input) => {
    const path = String(input); calls.push(path);
    if (path.includes('/campus/me')) {
      const response = ok({ activity: { second: 100, clicks: 5, attacks: 0, assists: 0 }, detail, effect: null, failed });
      return deferred ? new Promise<Response>((resolve) => { resolveSnapshot = () => resolve(response); }) : response;
    }
    if (path.endsWith('/universities/7')) return ok(detail);
    if (path.endsWith('/users/me')) return ok(me);
    throw new Error(path);
  }) as typeof fetch });
  client.session.signIn('member');
  const queryClient = createQueryClient(); clients.push(queryClient);
  queryClient.setQueryData(userKeys.me, me);
  const old = { ...detail, totalScore: 3 };
  if (cached) queryClient.setQueryData(universityKeys.detail(7, 10), old, { updatedAt: 1 });
  const hub = activityHubFor(client);
  const activity: unknown[] = []; hub.feed(7).subscribe((value) => activity.push(value));
  const effects: unknown[] = [];
  const seed = (effect: ActiveItemEffect | null, receivedAt: number) => effects.push({ effect, receivedAt });
  const source: UniversityActivitySource = { hub, myUniversityId: 7, fetchActivity: async () => { throw new Error('별도 활동 요청 금지'); } };
  const element = (views: number) => React.createElement(ApiProvider, { client, queryClient, children: React.createElement(MockGameProvider, null, React.createElement(Owner, { source, seed, views })) });
  const rendered = render(element(2));
  return { calls, client, queryClient, old, activity, effects, resolveSnapshot: () => resolveSnapshot?.(), rerender: (views: number) => rendered.rerender(element(views)) };
}

test('두 뷰가 하나의 첫 요청을 공유하고 활동·상세·효과에 반영한다', async () => {
  const h = setup();
  await waitFor(() => assert.equal(h.effects.length, 1));
  assert.equal(h.calls.filter((path) => path.includes('/campus/me')).length, 1);
  assert.equal(h.calls.filter((path) => path.endsWith('/universities/7')).length, 0);
  assert.deepEqual(h.activity, [{ clicks: 5, attacks: 0, assists: 0, total: 5 }]);
  assert.equal(h.queryClient.getQueryData<UniversityDetail>(universityKeys.detail(7, 10))?.totalScore, 12);
  assert.equal(h.effects[0] && (h.effects[0] as { effect: null }).effect, null);
  await act(async () => h.rerender(0));
});

test('빈 캐시에서 별도 상세 요청 없이 시작하고 무효화는 그대로 재조회한다', async () => {
  const h = setup([], false);
  await waitFor(() => assert.equal(h.effects.length, 1));
  assert.equal(h.calls.filter((path) => path.endsWith('/universities/7')).length, 0);
  await act(async () => { await h.queryClient.invalidateQueries({ queryKey: universityKeys.detail(7, 10), exact: true }); });
  assert.equal(h.calls.filter((path) => path.endsWith('/universities/7')).length, 1);
});

test('마지막 뷰가 사라지면 상세의 5초 폴링이 돌아온다', async () => {
  const h = setup([], false);
  await waitFor(() => assert.equal(h.effects.length, 1));
  await waitFor(() => assert.ok(h.calls.some((path) => path.includes('detail') && !path.includes('effect'))), { timeout: 7000, interval: 100 });
  assert.equal(h.calls.filter((path) => path.endsWith('/universities/7')).length, 0);
  await act(async () => h.rerender(0));
  const before = h.calls.filter((path) => path.endsWith('/universities/7')).length;
  await waitFor(() => assert.ok(h.calls.filter((path) => path.endsWith('/universities/7')).length > before), { timeout: 7000, interval: 100 });
});

test('늦은 snapshot 상세는 그 사이 공격 응답이 바꾼 캐시를 덮지 않는다', async () => {
  const h = setup([], true, true);
  await waitFor(() => assert.equal(h.calls.filter((path) => path.includes('/campus/me')).length, 1));
  await act(async () => { h.queryClient.setQueryData(universityKeys.detail(7, 10), { ...detail, totalScore: 999 }); });
  await act(async () => h.resolveSnapshot());
  await waitFor(() => assert.equal(h.effects.length, 1));
  assert.equal(h.queryClient.getQueryData<UniversityDetail>(universityKeys.detail(7, 10))?.totalScore, 999);
});

test('첫 상세 부분 실패 뒤에도 명시적 무효화는 별도 조회한다', async () => {
  const h = setup(['detail']);
  await waitFor(() => assert.equal(h.effects.length, 1));
  assert.equal(h.calls.filter((path) => path.endsWith('/universities/7')).length, 0);
  await act(async () => { await h.queryClient.invalidateQueries({ queryKey: universityKeys.detail(7, 10), exact: true }); });
  await waitFor(() => assert.equal(h.calls.filter((path) => path.endsWith('/universities/7')).length, 1));
});

test('부분 실패는 각 항목의 기존 값을 보존한다', async () => {
  const h = setup(['activity', 'detail', 'effect']);
  await waitFor(() => assert.equal(h.calls.filter((path) => path.includes('/campus/me')).length, 1));
  await act(async () => { await Promise.resolve(); });
  assert.deepEqual(h.activity, []);
  assert.deepEqual(h.effects, []);
  assert.equal(h.queryClient.getQueryData<UniversityDetail>(universityKeys.detail(7, 10))?.totalScore, 3);
});
