import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, afterEach, test } from 'node:test';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { ItemShopView } from '../src/hooks/useItemShop';
import { installDialogStub } from './helpers/dialogStub';
import { stubMatchMedia } from './helpers/matchMedia';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\/api\/mode\.ts$/.test(url)) return { format: 'module', source: 'export const API_MODE = "api"; export function selectByMode(impl) { return impl.api; }', shortCircuit: true };
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true }))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
installDialogStub(dom.window);
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
const { render, cleanup, fireEvent, screen, within, waitFor, act } = await import('@testing-library/react');
const { GAME_WIDE_QUERY } = await import('../src/utils/deviceMode');
const { default: App } = await import('../src/App');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { soundManager } = await import('../src/utils/sound');
const { ShopScreenPhone } = await import('../src/components/ShopScreenPhone');
const { ItemShopProvider } = await import('../src/hooks/useItemShop');
soundManager.enabled = false;
const profile = { id: 30, nickname: '학생', email: 'test@example.test', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 8, name: '한양대학교', logoUrl: null }, department: { id: 1, name: '공학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 1000, totalAttackScore: 0 };
const item = { id: 711, name: '아메리카노', content: '효과', type: 'MULTIPLIER', payType: 'CONTRIBUTION', price: 250, durationSeconds: 60 };
// 로고 변경권 (V24 시드와 같은 이름, V28의 가격)
const schoolLogo = { id: 712, name: '학교 로고 변경권', content: '우리 학교 로고 변경', type: 'LOGO_UNIVERSITY', payType: 'CONTRIBUTION', price: 1000000, durationSeconds: null };
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) client.clear(); });
after(() => { assets.deregister(); dom.window.close(); });
function mount(wideQuery?: EventTarget & { matches: boolean }, buy?: () => Promise<Response>) {
  if (wideQuery) Object.defineProperty(dom.window, 'matchMedia', { configurable: true, value: (query: string) => query === GAME_WIDE_QUERY ? wideQuery : Object.assign(new dom.window.EventTarget(), { matches: false }) });
  else stubMatchMedia(dom.window as unknown as Window, []);
  const client = createApiClient({ fetch: (async (input) => {
    const url = new URL(String(input), 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/u, '');
    if (path.endsWith('/purchase') && buy) return buy();
    const responses: Record<string, unknown> = { '/users/me': profile,
      '/map/universities': [{ rank: 1, universityId: 5, name: '서울대학교', logoUrl: null, totalScore: 100, libraries: [] }],
      '/universities/5': { id: 5, name: '서울대학교', logoUrl: null, totalScore: 100, rank: 1, rankChange: 0,
        memberCount: 1, topDepartments: [], topContributors: [], isMyUniversity: false, isMyAlly: false },
      '/clickers': [], '/items/me/active': null, '/items': [item, schoolLogo], '/alliances/me': null, '/rankings/universities': { items: [], myUniversity: null, hasNext: false, page: 0, size: 20, totalCount: 0 } };
    return path in responses ? Response.json({ code: 'SUCCESS', message: '', data: responses[path] })
      : Response.json({ code: 'NOT_FOUND', message: 'No fixture' }, { status: 404 });
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  const defaults = queryClient.getDefaultOptions();
  queryClient.setDefaultOptions({ ...defaults, queries: { ...defaults.queries, gcTime: Infinity } });
  client.session.signIn('test'); queryClient.setQueryData(userKeys.me, profile);
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(App) }));
  return client;
}

test('API 상점은 캠퍼스 위 대화상자로 열리고 닫으면 버튼으로 돌아간다', async () => {
  mount();
  const campus = screen.getByRole('button', { name: '캠퍼스 클릭 영역' });
  const opener = screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!;
  opener.focus(); fireEvent.click(opener);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  assert.equal(campus.isConnected, true);
  assert.equal(screen.getByRole('navigation', { name: '주요 메뉴', hidden: true }).querySelector('[aria-current="page"]')?.textContent?.trim(), '캠퍼스');
  await waitFor(() => assert.ok(within(shop).getByRole('button', { name: '아메리카노 구매 선택' })));
  fireEvent(shop, new dom.window.Event('cancel', { bubbles: false, cancelable: true }));
  assert.equal(document.querySelector('dialog[aria-label="캠퍼스 잡화점"]') === null, true);
  assert.equal(document.activeElement === opener, true);
});

test('상점 헤더는 잔액과 작업을 각각 오른쪽 정렬된 별도 줄로 묶는다', async () => {
  mount();
  fireEvent.click(screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  const heading = within(shop).getByRole('heading', { name: '캠퍼스 잡화점' });
  const header = heading.parentElement;
  assert.ok(header);
  assert.equal(header.tagName, 'HEADER');
  assert.equal(header.children.length, 2);
  const group = header.children[1];
  for (const name of ['ml-auto', 'max-w-full', 'flex-col', 'items-end']) assert.ok(group.classList.contains(name));
  assert.equal(group.children.length, 2);
  const [balanceRow, actionRow] = Array.from(group.children);
  for (const row of [balanceRow, actionRow]) {
    assert.ok(row.classList.contains('flex-wrap'));
    assert.ok(row.classList.contains('justify-end'));
  }
  assert.deepEqual(Array.from(balanceRow.children, (node) => node.tagName), ['P']);
  assert.deepEqual(Array.from(balanceRow.children, (node) => node.textContent), ['보유 기여도 1,000점']);
  assert.equal(balanceRow.querySelectorAll('button').length, 0);
  assert.deepEqual(Array.from(actionRow.children, (node) => node.tagName), ['BUTTON']);
  assert.deepEqual(Array.from(actionRow.children, (node) => node.textContent), ['구매 내역']);
  assert.equal(actionRow.querySelectorAll('p').length, 0);
});

test('상점 헤더는 작업 콜백이 없으면 빈 작업 줄을 만들지 않는다', () => {
  const shop: ItemShopView = {
    items: [], catalogNotice: null, reloadCatalog: () => {}, effect: undefined, effectNotice: null, effectChecking: false,
    reloadEffect: () => {}, registerEffectPanel: () => () => {}, pauseEffectRefresh: () => () => {}, effectRefreshPaused: false, effectFetching: false, effectNextRefreshAt: null,
    balance: 100, pending: false, error: null, status: null, receipt: null, disabledReason: () => null,
    purchase: () => {}, reconcile: null,
  };
  render(React.createElement(ItemShopProvider, { value: shop, children: React.createElement(ShopScreenPhone, { embedded: true, onNavigateTab: () => {} }) }));
  const header = screen.getByRole('heading', { name: '캠퍼스 잡화점' }).parentElement;
  assert.ok(header);
  const group = header.children[1];
  assert.equal(group.children.length, 1);
  assert.equal(group.querySelectorAll('button').length, 0);
  assert.equal(group.querySelectorAll('p').length, 1);
});

test('구매 확인과 진열대는 wide 전환에도 유지되고 제거된 진입점 대신 새 상점 버튼에 초점이 돌아간다', async () => {
  const wide = Object.assign(new dom.window.EventTarget(), { matches: false });
  mount(wide);
  const opener = screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!;
  opener.focus(); fireEvent.click(opener);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  const card = await within(shop).findByRole('button', { name: '아메리카노 구매 선택' });
  fireEvent.click(card);
  const confirm = screen.getByRole('dialog', { name: '구매 확인 · 아메리카노' });
  assert.ok(confirm.hasAttribute('open'));
  act(() => { wide.matches = true; wide.dispatchEvent(new dom.window.Event('change')); });
  assert.equal(screen.getByRole('dialog', { name: '캠퍼스 잡화점', hidden: true }) === shop, true);
  assert.equal(screen.getByRole('dialog', { name: '구매 확인 · 아메리카노' }) === confirm, true);
  assert.equal(within(shop).getByRole('button', { name: '아메리카노 구매 선택', hidden: true }) === card, true);
  assert.match(shop.className, /bottom-sheet-dialog--center/);
  fireEvent(confirm, new dom.window.Event('cancel', { bubbles: true, cancelable: true }));
  assert.equal(shop.isConnected, true, '중첩 구매 확인 cancel은 상점을 닫지 않는다');
  fireEvent(confirm, new dom.window.Event('close'));
  assert.equal(screen.queryByRole('dialog', { name: '구매 확인 · 아메리카노' }) === null, true);
  assert.equal(shop.isConnected, true);
  fireEvent(shop, new dom.window.Event('cancel', { bubbles: false, cancelable: true }));
  assert.equal(shop.isConnected, false);
  assert.equal(document.activeElement?.textContent?.trim() === '상점', true);
});

test('구매 확인 중에만 방문을 막으며 방문 화면 위에서 상점을 닫아도 방문이 유지된다', async () => {
  const wide = Object.assign(new dom.window.EventTarget(), { matches: true });
  mount(wide);
  fireEvent.click(await screen.findByRole('button', { name: /^학교 목록 펼치기/ }));
  const list = await screen.findByRole('region', { name: '학교 목록' });
  fireEvent.click(await within(list).findByRole('button', { name: '서울대학교' }));
  const menuBtn = screen.getByRole('button', { name: '선택한 학교 서울대학교 메뉴' });
  assert.equal(menuBtn.hasAttribute('aria-describedby'), false);
  const nav = screen.getByRole('navigation', { name: '캠퍼스 메뉴' });
  const shopButton = within(nav).getByRole('button', { name: '상점' });
  fireEvent.click(shopButton);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  assert.equal(shopButton.getAttribute('aria-current'), 'page');
  fireEvent.click(await within(shop).findByRole('button', { name: '아메리카노 구매 선택' }));
  const reason = '아이템 구매 확인을 닫은 뒤 방문할 수 있습니다.';
  await waitFor(() => assert.equal(menuBtn.hasAttribute('aria-describedby'), true));
  assert.equal(document.body.textContent?.includes(reason), true);
  const confirm = screen.getByRole('dialog', { name: '구매 확인 · 아메리카노' });
  fireEvent(confirm, new dom.window.Event('cancel', { bubbles: true, cancelable: true }));
  fireEvent(confirm, new dom.window.Event('close'));
  await waitFor(() => assert.equal(menuBtn.hasAttribute('aria-describedby'), false));
  assert.equal(document.body.textContent?.includes(reason), false);
  fireEvent(shop, new dom.window.Event('cancel', { cancelable: true }));
  assert.equal(shopButton.hasAttribute('aria-current'), false);
  fireEvent.click(menuBtn);
  fireEvent.click(within(screen.getByRole('region', { name: '서울대학교 학교 메뉴' })).getByRole('button', { name: '캠퍼스 방문' }));
  const tag = await screen.findByTestId('visit-tag');
  const visitShop = screen.getByRole('navigation', { name: '캠퍼스 메뉴' });
  fireEvent.click(within(visitShop).getByRole('button', { name: '상점' }));
  const dialog = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  fireEvent(dialog, new dom.window.Event('cancel', { cancelable: true }));
  assert.equal(tag.isConnected, true);
});

test('구매 요청 중 상점을 닫아도 응답을 처리하고 다시 연 상점에 결과를 표시한다', async () => {
  let resolve!: (value: Response) => void;
  let started = false;
  mount(undefined, () => { started = true; return new Promise((done) => { resolve = done; }); });
  const opener = screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!;
  fireEvent.click(opener);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  fireEvent.click(await within(shop).findByRole('button', { name: '아메리카노 구매 선택' }));
  const confirm = screen.getByRole('dialog', { name: '구매 확인 · 아메리카노' });
  const submit = await within(confirm).findByRole('button', { name: '250점 구매 및 사용' });
  await waitFor(() => assert.equal(submit.hasAttribute('disabled'), false));
  fireEvent.submit(submit.closest('form')!);
  await waitFor(() => assert.equal(started, true));
  fireEvent(confirm, new dom.window.Event('close'));
  fireEvent(shop, new dom.window.Event('cancel', { cancelable: true }));
  assert.equal(shop.isConnected, false);
  await act(async () => { resolve(Response.json({ code: 'SUCCESS', message: '', data: {
    userItemId: 1, item: { id: 711, name: '아메리카노', payType: 'CONTRIBUTION' }, price: 250,
    expiredAt: '2030-01-01T00:00:00Z', myContribScore: 750,
  } }, { status: 201 })); });
  fireEvent.click(opener);
  const reopened = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  await within(reopened).findByText('보유 기여도 750점');
  assertAbsent(within(reopened).queryByText(/아메리카노 구매 완료/));
});

test('상점 기여도 심볼과 구매 내역 왕복, 닫은 뒤 초점 복귀', async () => {
  mount();
  const opener = screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!;
  opener.focus(); fireEvent.click(opener);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  const balance = within(shop).getByText('보유 기여도 1,000점');
  assert.equal(balance.querySelectorAll('svg[aria-hidden="true"]').length, 1);
  assert.equal(balance.firstElementChild?.tagName.toLowerCase(), 'svg');
  fireEvent.click(within(shop).getByRole('button', { name: '구매 내역' }));
  assert.equal(shop.isConnected, false);
  await screen.findByRole('heading', { name: '아이템 구매 내역', level: 1 });
  fireEvent.click(screen.getByRole('button', { name: '상점으로 돌아가기' }));
  const reopened = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  assertSameNode(document.activeElement, within(reopened).getByRole('button', { name: /닫기/ }));
  fireEvent(reopened, new dom.window.Event('cancel', { cancelable: true }));
  assert.equal(document.activeElement === document.body, false);
  assert.equal(document.activeElement?.textContent?.trim(), '상점');
  assert.ok(screen.getByRole('button', { name: '캠퍼스 클릭 영역' }));
});

test('방문 중 상점에서 구매 내역을 보면 돌아올 때 내 캠퍼스를 연다', async () => {
  const wide = Object.assign(new dom.window.EventTarget(), { matches: true });
  mount(wide);
  fireEvent.click(await screen.findByRole('button', { name: /^학교 목록 펼치기/ }));
  const list = await screen.findByRole('region', { name: '학교 목록' });
  fireEvent.click(await within(list).findByRole('button', { name: '서울대학교' }));
  fireEvent.click(screen.getByRole('button', { name: '선택한 학교 서울대학교 메뉴' }));
  fireEvent.click(within(screen.getByRole('region', { name: '서울대학교 학교 메뉴' })).getByRole('button', { name: '캠퍼스 방문' }));
  await screen.findByTestId('visit-tag');
  fireEvent.click(within(screen.getByRole('navigation', { name: '캠퍼스 메뉴' })).getByRole('button', { name: '상점' }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: '캠퍼스 잡화점' })).getByRole('button', { name: '구매 내역' }));
  fireEvent.click(await screen.findByRole('button', { name: '상점으로 돌아가기' }));
  await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  assertAbsent(screen.queryByTestId('visit-tag'));
  assert.ok(document.querySelector('[data-game-layout="my-campus"]'));
});

test('세션 종료는 상점 대화상자를 닫는다', async () => {
  const client = mount();
  fireEvent.click(screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  act(() => client.session.signOut());
  assert.equal(shop.isConnected, false);
});

test('기여도가 모자란 로고 변경권은 구매 창에 부족하다고 알리고 구매 버튼을 막는다', async () => {
  // given: 보유 기여도 1,000인 회원이 학교 로고 변경권(1,000,000)을 고른다
  mount();
  fireEvent.click(screen.getByRole('navigation', { name: '주요 메뉴' }).querySelector('button')!);
  const shop = await screen.findByRole('dialog', { name: '캠퍼스 잡화점' });
  fireEvent.click(await within(shop).findByRole('button', { name: '학교 로고 변경권 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 학교 로고 변경권' });

  // when
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [new File([new Uint8Array([1])], 'school.png', { type: 'image/png' })] } });

  // then
  assert.ok(within(dialog).getByText('아이템 구매에 필요한 기여도가 부족합니다.'));
  assert.equal(within(dialog).getByRole('button', { name: '1,000,000점으로 구매' }).hasAttribute('disabled'), true);
});
