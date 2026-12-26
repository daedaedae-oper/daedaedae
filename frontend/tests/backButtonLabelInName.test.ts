import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const { render, screen, fireEvent, cleanup } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { MyInfoScreenPhone } = await import('../src/components/MyInfoScreenPhone');
const { PurchaseHistoryScreenPhone } = await import('../src/components/PurchaseHistoryScreenPhone');
const { AdminScreenPhone } = await import('../src/components/AdminScreenPhone');
const { ApiAllianceScreenPhone } = await import('../src/components/ApiAllianceScreenPhone');
const { SupportMemberScreenPhone } = await import('../src/components/SupportMemberScreenPhone');
const { SpectatorBar } = await import('../src/components/VisitingParts');

const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) client.clear(); });
after(() => { assets.deregister(); dom.window.close(); });
const noop = () => undefined;
const profile = { id: 1, nickname: '관리자', email: 'admin@example.test', role: 'ADMIN', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '대학', logoUrl: null }, department: { id: 1, name: '학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 0, totalAttackScore: 0 };
const item = { supportId: 7, title: '문의 일곱', content: '내용', recipientEmail: 'user@example.test', isMember: true,
  status: 'RECEIVED', createdAt: '2026-01-01T00:00:00Z', attachFileUrl: null, answer: null };
function mount(ui: React.ReactElement, signedIn = false) {
  const client = createApiClient({ fetch: (async (input) => {
    const url = new URL(String(input), 'http://localhost');
    let data: unknown = null;
    if (url.pathname.endsWith('/admin/supports')) data = { items: [item], page: 0, size: 20, totalCount: 1, hasNext: false };
    if (url.pathname.endsWith('/admin/supports/7')) data = item;
    if (url.pathname.endsWith('/admin/abuse-rankings')) data = { content: [{ rank: 1, userId: 55, nickname: '학생', abuseCount: 3 }], page: 0, size: 20, totalElements: 1, hasNext: false };
    return new Response(JSON.stringify({ code: 'SUCCESS', message: '', data }), { status: 200 });
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  if (signedIn) { client.session.signIn('test'); queryClient.setQueryData(userKeys.me, profile); }
  return render(React.createElement(ApiProvider, { client, queryClient, children: ui }));
}
function checkLabels(container: HTMLElement) {
  const normalize = (s: string) => s.replace(/\s+/gu, ' ').trim();
  for (const button of container.querySelectorAll('button[aria-label]')) {
    const text = normalize(button.textContent ?? '');
    const label = normalize(button.getAttribute('aria-label') ?? '');
    if (text) assert.ok(label.includes(text), `visible "${text}" missing from aria-label "${label}"`);
  }
}
const props = { onBack: noop, onGoToLogin: noop };
for (const [name, ui] of [
  ['계정', React.createElement(MyInfoScreenPhone, props)],
  ['구매 내역', React.createElement(PurchaseHistoryScreenPhone, props)],
  ['연합', React.createElement(ApiAllianceScreenPhone, props)],
  ['회원 문의', React.createElement(SupportMemberScreenPhone, props)],
  ['방문 관전', React.createElement(SpectatorBar, { mySchoolShortName: '대학', onBackToMySchool: noop })],
] as const) {
  test(`${name} 화면의 aria-label은 버튼의 보이는 문구를 포함한다`, () => {
    const { container } = mount(ui);
    if (name === '회원 문의') assert.ok(screen.getByRole('button', { name: '캠퍼스로 돌아가기' }));
    if (name === '방문 관전') assert.ok(screen.getByRole('button', { name: '내 학교로 돌아가기' }));
    checkLabels(container);
  });
}
test('관리자 홈·문의 목록·상세·어뷰징의 뒤로 버튼은 목적지를 표시한다', async () => {
  const { container } = mount(React.createElement(AdminScreenPhone, { ...props, schoolName: { value: 'default', onChange: noop } }), true);
  await screen.findByRole('navigation', { name: '관리자 메뉴' }); checkLabels(container);
  fireEvent.click(screen.getByRole('button', { name: /문의 처리/ }));
  await screen.findByRole('button', { name: '문의 일곱' }); checkLabels(container);
  fireEvent.click(screen.getByRole('button', { name: '문의 일곱' }));
  await screen.findByRole('heading', { name: '문의 상세' }); checkLabels(container);
  fireEvent.click(screen.getByRole('button', { name: '문의 목록으로 돌아가기' }));
  fireEvent.click(screen.getByRole('button', { name: '관리자 홈으로 돌아가기' }));
  fireEvent.click(screen.getByRole('button', { name: /관리자 지정·해제/ }));
  await screen.findByRole('heading', { name: '관리자 지정·해제' }); checkLabels(container);
  fireEvent.click(screen.getByRole('button', { name: '관리자 홈으로 돌아가기' }));
  fireEvent.click(screen.getByRole('button', { name: /어뷰징 순위/ }));
  await screen.findByRole('button', { name: '회원 #55 (학생) 상태 변경' }); checkLabels(container);
  fireEvent.click(screen.getByRole('button', { name: '회원 #55 (학생) 상태 변경' }));
  await screen.findByRole('heading', { name: '회원 정지·해제' }); checkLabels(container);
});
