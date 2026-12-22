import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import { assertAbsent } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true }))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const { render, screen, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { MockGameProvider } = await import('../src/hooks/useMockGame');
const { AllianceProvider } = await import('../src/hooks/useMockAlliance');
const { DEFAULT_PLAYER } = await import('../src/data/gameRules');
const { CampusScoreBox } = await import('../src/components/CampusScoreRank');
const { OwnSchoolSummary, SchoolSummary } = await import('../src/components/GameSchoolPanel');
const { ApiCompetitionHeader, MockCompetitionHeader } = await import('../src/components/GameCompetitionPanel');
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });
after(() => { assets.deregister(); dom.window.close(); });
const profile = { id: 10, nickname: '학생', email: 'test@example.test', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '학교', logoUrl: null }, department: { id: 1, name: '학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 100 }, totalContribScore: 0, totalAttackScore: 0 };
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '', data }), { status: 200 });

function mountApi({ role = 'USER', signedIn = true, membership = 'none' }: { role?: string; signedIn?: boolean; membership?: 'none' | 'joined' | 'failed' | 'loading' } = {}) {
  const calls: string[] = [];
  const client = createApiClient({ fetch: (async input => {
    const path = new URL(String(input), 'http://localhost').pathname; calls.push(path);
    if (path.endsWith('/users/me')) return ok({ ...profile, role });
    if (path.endsWith('/alliances/me')) {
      if (membership === 'loading') return new Promise<Response>(() => {});
      if (membership === 'failed') return new Response(JSON.stringify({ code: 'FAILED', message: 'error' }), { status: 400 });
      return ok(membership === 'joined' ? { id: 7, name: '테스트 연합', status: 'ACTIVE', durationHours: 24, expiredAt: '2099-01-01T00:00:00Z', totalScore: 0 } : null);
    }
    throw new Error(`Unexpected request ${path}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  if (signedIn) { client.session.signIn('test'); queryClient.setQueryData(userKeys.me, { ...profile, role }); }
  let opened = 0;
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(ApiCompetitionHeader, { onOpenAlliance: () => { opened++; } }) }));
  return { calls, opened: () => opened };
}

test('학교 요약과 캠퍼스 점수는 라벨과 숫자·단위 폰트를 분리한다', () => {
  const view = render(React.createElement(SchoolSummary, { name: '학교', score: 12345, rank: 1, change: null }));
  for (const name of ['학교 점수', '전국 순위']) {
    const label = screen.getByText(name);
    assert.equal(label.classList.contains('text-[#8b5327]'), true);
    assert.equal(label.classList.contains('font-bold'), true);
  }
  const score = screen.getByTestId('school-summary-score');
  assert.equal(score.classList.contains('game-score-digits'), true);
  assert.equal(score.querySelector('.font-maple')?.textContent, '점');
  view.rerender(React.createElement(SchoolSummary, { name: '학교', score: null, rank: null, change: null }));
  assertAbsent(screen.queryByTestId('school-summary-score'));
  assert.ok(screen.getByText('—'));
  cleanup();
  render(React.createElement(OwnSchoolSummary, {
    name: '학교',
    ranking: { scoreStatus: 'ready', score: 12345, rank: 1, change: null, retry() {} },
  }));
  assertAbsent(screen.queryByText('순위 집계 기준'));
  assert.doesNotMatch(readFileSync(new URL('../src/components/GameSchoolPanel.tsx', import.meta.url), 'utf8'), /순위 집계 기준/);
  cleanup();
  for (const showProgress of [false, true]) {
    render(React.createElement(CampusScoreBox, { score: 12345, showProgress }));
    const box = document.querySelector('.game-campus-score')!;
    assert.equal(box.classList.contains('game-score-digits'), true);
    assert.equal(box.classList.contains('font-press-start'), true);
    assert.equal(box.querySelector('.font-maple')?.textContent, '점');
    cleanup();
  }
});

test('API 게스트와 관리자는 연합을 조회하지 않는다', async () => {
  const guest = mountApi({ signedIn: false });
  assert.equal(screen.getByTestId('competition-panel-header').getAttribute('data-header-state'), 'guest');
  assert.equal(screen.getByText('게스트 모드').classList.contains('game-competition-header-muted'), true);
  assert.deepEqual(guest.calls, []);
  cleanup();
  const admin = mountApi({ role: 'ADMIN' });
  assert.equal(screen.getByTestId('competition-panel-header').getAttribute('data-header-state'), 'admin');
  await waitFor(() => assert.equal(admin.calls.some(path => path.endsWith('/alliances/me')), false));
});

test('API 연합 조회 중, 미소속, 오류 및 소속과 클릭 동작', async () => {
  mountApi({ membership: 'loading' });
  assert.equal(screen.getByTestId('competition-panel-header').getAttribute('data-header-state'), 'loading');
  cleanup();
  for (const membership of ['none', 'failed', 'joined'] as const) {
    const f = mountApi({ membership });
    await waitFor(() => assert.equal(screen.getByTestId('competition-panel-header').getAttribute('data-header-state'), membership === 'joined' ? 'alliance' : 'none'));
    if (membership === 'joined') {
      const button = screen.getByRole('button', { name: '테스트 연합' });
      assert.ok(button.querySelector('svg[aria-hidden="true"]'));
      fireEvent.click(button); assert.equal(f.opened(), 1);
    } else assert.ok(screen.getByText('연합 무소속'));
    cleanup();
  }
});

test('목업 연합 소속 여부와 헤더 클릭', () => {
  for (const joined of [false, true]) {
    let opened = 0;
    const state = { alliances: joined ? [{ id: 'a', name: '목업 연합', schoolIds: [DEFAULT_PLAYER.schoolId], createdAt: 0, expiresAt: Date.now() + 3600_000, durationHours: 1 }] : [], requests: [], simulateRequestFailure: false, simulateLoadFailure: false };
    render(React.createElement(MockGameProvider, null, React.createElement(AllianceProvider, { initialState: state }, React.createElement(MockCompetitionHeader, { onOpenAlliance: () => { opened++; } }))));
    assert.equal(screen.getByTestId('competition-panel-header').getAttribute('data-header-state'), joined ? 'alliance' : 'none');
    if (joined) { fireEvent.click(screen.getByRole('button', { name: '목업 연합' })); assert.equal(opened, 1); }
    cleanup();
  }
});
