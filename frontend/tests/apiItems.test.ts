import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { MyInfo } from '../src/api/users';
import type { ActiveItemEffect, EffectSnapshot, ShopItem } from '../src/api/items';
import type { ClickRequest } from '../src/api/clicks';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent } from './helpers/domAssert';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
installDialogStub(dom.window);
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const { render, screen, within, fireEvent, act, cleanup, waitFor } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { getItems, getActiveItemEffect, purchaseItem, itemKeys, effectSecondsLeft } = await import('../src/api/items');
const { userKeys } = await import('../src/api/users');
const { universityKeys } = await import('../src/api/universities');
const { mapKeys } = await import('../src/api/map');
const { rankingKeys } = await import('../src/api/rankings');
const { allianceKeys } = await import('../src/api/alliances');
const { guestbookKeys } = await import('../src/api/guestbooks');
const { MockGameProvider, useMockGame } = await import('../src/hooks/useMockGame');
const { useApiCampusClicks } = await import('../src/hooks/useCampusClicks');
const { useApiClickerController, ClickerProvider } = await import('../src/hooks/useClicker');
const { useApiItemShopController, ItemShopProvider } = await import('../src/hooks/useItemShop');
const { ApiPlayerSync } = await import('../src/components/ApiPlayerSync');
const { ApiSessionWatcher } = await import('../src/components/onboarding/ApiLoginPhone');
const { ApiItemShop } = await import('../src/components/ApiItemShop');
const { CampusStatsSheet } = await import('../src/components/CampusStatsSheet');
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) client.clear(); });
after(() => { assets.deregister(); dom.window.close(); });
const ME: MyInfo = {
  id: 10, nickname: '구매학생', email: 'test@hanyang.ac.kr', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '한양대학교', logoUrl: null }, department: { id: 7, name: '컴퓨터소프트웨어학부' },
  clicker: { level: 11, clickPower: 7, nextLevelRequiredScore: 50 }, totalContribScore: 80, totalAttackScore: 0,
};
const COFFEE: ShopItem = { id: 801, name: '서버 커피', content: '서버에서 정한 효과', type: 'MULTIPLIER', payType: 'CONTRIBUTION', price: 70, durationSeconds: 60 };
const LOGO: ShopItem = { id: 802, name: '서버 로고', content: '로고 상품', type: 'LOGO_PROFILE', payType: 'CONTRIBUTION', price: 400, durationSeconds: null };
const EFFECT: ActiveItemEffect = { itemId: 801, name: '서버 커피', multiplier: 1.5, expiredAt: '2030-01-01T12:00:00+09:00', remainingSeconds: 60 };
const ok = (data: unknown, status = 200) => new Response(JSON.stringify({ code: 'SUCCESS', message: '성공', data }), { status });
const fail = (status: number, code: string) => new Response(JSON.stringify({ code, message: code === 'ITEM_NOT_ENOUGH_SCORE' ? '아이템 구매에 필요한 기여도가 부족합니다.' : code, data: null }), { status });
let latest: ReturnType<typeof useApiItemShopController>;
let clicks: ReturnType<typeof useApiCampusClicks>;
let clicker: ReturnType<typeof useApiClickerController>;
const game = () => JSON.parse(screen.getByTestId('game').textContent ?? '{}') as { contribution: number; clickerId: number; schoolScore: number; departmentScore: number };
function Probe({ secondPanel = false }: { secondPanel?: boolean }) {
  clicks = useApiCampusClicks(); clicker = useApiClickerController(clicks); latest = useApiItemShopController(clicks);
  const mock = useMockGame();
  const [visible, setVisible] = React.useState(true);
  return React.createElement(React.Fragment, null,
    React.createElement(ApiPlayerSync, { getPendingScore: clicks.getPendingScore }),
    React.createElement('output', { 'data-testid': 'game' }, JSON.stringify(mock.state)),
    React.createElement('button', { type: 'button', onClick: () => clicks.tap(false) }, '클릭'),
    React.createElement('button', { type: 'button', onClick: () => setVisible((value) => !value) }, '화면 전환'),
    visible && React.createElement(ApiItemShop, { shop: latest }),
    visible && secondPanel && React.createElement(ClickerProvider, { value: clicker, children: React.createElement(ItemShopProvider, {
      value: latest, children: React.createElement(CampusStatsSheet, { onGoToShop: () => {}, desktop: true }),
    }) }),
  );
}
interface Call { path: string; method?: string; body?: BodyInit | null; auth: string | null; signal?: AbortSignal | null; idempotencyKey?: string | null }
function mount(options: { signedIn?: boolean; profile?: MyInfo; effect?: ActiveItemEffect | null; catalog?: () => Promise<Response>;
  buy?: () => Promise<Response>; activeRead?: () => Promise<Response>; readMe?: () => Promise<Response>; secondPanel?: boolean; strict?: boolean } = {}) {
  let profile = options.profile ?? ME;
  let effect = options.effect ?? null;
  const calls: Call[] = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = String(input); calls.push({ path, method: init?.method, body: init?.body, auth: new Headers(init?.headers).get('Authorization'), signal: init?.signal, idempotencyKey: new Headers(init?.headers).get('Idempotency-Key') });
    if (path.endsWith('/items')) return options.catalog ? options.catalog() : ok([COFFEE, LOGO]);
    if (path.endsWith('/items/me/active')) return options.activeRead ? options.activeRead() : ok(effect);
    if (path.endsWith('/purchase')) {
      if (options.buy) return options.buy();
      const item = COFFEE;
      profile = { ...profile, totalContribScore: profile.totalContribScore - item.price }; effect = EFFECT;
      return ok({ userItemId: 991, item: { id: item.id, name: item.name, payType: item.payType }, price: item.price,
        expiredAt: effect.expiredAt, myContribScore: profile.totalContribScore }, 201);
    }
    if (path.endsWith('/clickers')) return ok([{ level: 11, clickPower: 7, requiredScore: 0 }, { level: 12, clickPower: 19, requiredScore: 50 }]);
    if (path.endsWith('/upgrade')) {
      profile = { ...profile, totalContribScore: profile.totalContribScore - 50, clicker: { level: 12, clickPower: 19, nextLevelRequiredScore: null } };
      return ok({ ...profile.clicker, myContribScore: profile.totalContribScore });
    }
    if (path.endsWith('/users/me')) return options.readMe ? options.readMe() : ok(profile);
    if (path.endsWith('/clicks')) {
      const body = JSON.parse(String(init?.body)) as ClickRequest;
      const earnedScore = Math.floor(body.clickCount * profile.clicker.clickPower * (effect?.multiplier ?? 1));
      profile = { ...profile, totalContribScore: profile.totalContribScore + earnedScore };
      return ok({ acceptedClicks: body.clickCount, earnedScore, multiplier: effect?.multiplier ?? 1, myContribScore: profile.totalContribScore,
        university: { id: 1, totalScore: 100 + earnedScore, rank: 1, logoUrl: null }, department: { id: 7, totalScore: 20 + earnedScore }, schoolClicksLastSecond: body.clickCount });
    }
    if (path.endsWith('/auth/reissue')) return options.signedIn === false ? fail(401, 'AUTH_INVALID_REFRESH_TOKEN') : ok({ accessToken: 'member-a', expiresInSeconds: 3600 });
    throw new Error(`Unexpected path: ${path}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  if (options.signedIn !== false) { client.session.signIn('member-a'); queryClient.setQueryData(userKeys.me, profile); }
  render(React.createElement(options.strict === false ? React.Fragment : React.StrictMode, null, React.createElement(ApiProvider, { client, queryClient,
    children: React.createElement(MockGameProvider, { children: [React.createElement(ApiSessionWatcher, { key: 'session', onEnded: () => undefined }), React.createElement(Probe, { key: 'probe', secondPanel: options.secondPanel })] }),
  })));
  return { client, queryClient, calls, buys: () => calls.filter((call) => call.path.endsWith('/purchase')),
    setProfile: (value: MyInfo) => { profile = value; }, setEffect: (value: ActiveItemEffect | null) => { effect = value; } };
}
const ready = async () => waitFor(() => { assert.equal(latest.catalogNotice, null); assert.equal(latest.effectNotice, null); });
const buy = () => { void act(() => latest.purchase(COFFEE.id)); };
const confirm = () => { fireEvent.click(screen.getByRole('button', { name: '서버 커피 구매 선택' })); return screen.getByRole('dialog', { name: '구매 확인 · 서버 커피' }); };

test('캠퍼스 효과 초기값은 빈 현재 세대에만 저장하며 로그아웃 뒤에는 무시한다', async () => {
  let resolveRead!: (value: Response) => void;
  const f = mount({ activeRead: () => new Promise<Response>((resolve) => { resolveRead = resolve; }) });
  await waitFor(() => assert.ok(latest.seedEffect));
  const seed = latest.seedEffect!;
  await act(async () => seed(EFFECT, 123));
  assert.deepEqual(f.queryClient.getQueryData(itemKeys.active(ME.id, 0)), { effect: EFFECT, receivedAt: 123 });
  await act(async () => seed(null, 456));
  assert.deepEqual(f.queryClient.getQueryData(itemKeys.active(ME.id, 0)), { effect: EFFECT, receivedAt: 123 });
  await act(async () => {
    f.client.session.signOut();
    f.client.session.signIn('member-a');
    seed(EFFECT, 789);
  });
  assert.notDeepEqual(f.queryClient.getQueryData(itemKeys.active(ME.id, 0)), { effect: EFFECT, receivedAt: 789 });
  await act(async () => { resolveRead(ok(null)); await Promise.resolve(); });
});

test('구매 확인 중 자동 갱신을 멈추고 닫으면 다시 3초마다 조회한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  const f = mount({ strict: false });
  const reads = () => f.calls.filter((call) => call.path.endsWith('/items/me/active')).length;
  const advance = async (ms: number) => { await act(async () => {
    t.mock.timers.tick(ms);
    for (let i = 0; i < 8; i++) { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(1); }
  }); };
  try {
    await advance(1);
    assert.equal(reads(), 1);
    const dialog = confirm();
    const button = within(dialog).getByRole('button', { name: '70점 구매 및 사용' }) as HTMLButtonElement;
    const before = reads();
    for (let i = 0; i < 10; i++) {
      await advance(1000);
      assert.equal(reads(), before);
      assert.equal(button.disabled, false);
      assertAbsent(screen.queryByText('구매 확인 중 갱신 멈춤'));
    }
    fireEvent(dialog, new dom.window.Event('close'));
    await advance(1);
    assert.equal(reads(), before + 1);
    await advance(2900); assert.equal(reads(), before + 1);
    await advance(100); assert.equal(reads(), before + 2);
    await advance(3000); assert.equal(reads(), before + 3);
  } finally { cleanup(); f.queryClient.clear(); t.mock.timers.reset(); }
});

test('구매 확인 중 수동 새로 고침은 계속 조회한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  const f = mount({ strict: false });
  const reads = () => f.calls.filter((call) => call.path.endsWith('/items/me/active')).length;
  const advance = async (ms: number) => { await act(async () => {
    t.mock.timers.tick(ms);
    for (let i = 0; i < 8; i++) { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(1); }
  }); };
  try {
    await advance(1); confirm();
    assertAbsent(screen.queryByText('구매 확인 중 갱신 멈춤'));
    const before = reads();
    act(() => latest.reloadEffect());
    await advance(1);
    assert.equal(reads(), before + 1);
    await advance(5000);
    assert.equal(reads(), before + 1);
  } finally { cleanup(); f.queryClient.clear(); t.mock.timers.reset(); }
});

test('자동 갱신은 효과 줄을 유지하고 확인 문구를 표시하지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  let release!: (response: Response) => void;
  let hold = false;
  const f = mount({ effect: EFFECT, strict: false, activeRead: () => hold
    ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(ok(EFFECT)) });
  const advance = async (ms: number) => {
    await act(async () => {
      t.mock.timers.tick(ms);
      for (let i = 0; i < 8; i++) { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(1); }
    });
  };
  await advance(1);
  const row = screen.getByText(/서버 커피 · 서버 배율/).closest('p');
  assertAbsent(screen.queryByRole('button', { name: '새로 고침' }));
  assertAbsent(screen.queryByText(/3초마다 갱신|갱신 중…|구매 확인 중 갱신 멈춤|최종 배율과 점수는 클릭 전송 시점/));
  for (let i = 0; i < 3; i++) {
    hold = true;
    await advance(3000);
    assert.equal(f.calls.filter((call) => call.path.endsWith('/items/me/active')).length, i + 2);
    assertAbsent(screen.queryByText('적용 효과를 확인하는 중…'));
    assert.equal(screen.getByText(/서버 커피 · 서버 배율/).closest('p') === row, true);
    hold = false;
    await act(async () => release(ok(EFFECT)));
    await advance(1);
    assert.equal(screen.getByText(/서버 커피 · 서버 배율/).closest('p') === row, true);
  }
});

test('효과 없음 자동 갱신은 줄을 유지하며 자동 실패도 마지막 값을 보존한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  let release!: (response: Response) => void;
  let hold = false;
  mount({ strict: false, activeRead: () => hold ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(ok(null)) });
  const advance = async (ms: number) => { await act(async () => {
    t.mock.timers.tick(ms);
    for (let i = 0; i < 8; i++) { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(1); }
  }); };
  await advance(1);
  const row = screen.getByText('적용 중인 아이템이 없어요.');
  hold = true; await advance(3000);
  assertAbsent(screen.queryByText('적용 효과를 확인하는 중…'));
  assert.equal(screen.getByText('적용 중인 아이템이 없어요.') === row, true);
  await act(async () => release(fail(400, 'COMMON_INVALID_INPUT')));
  await advance(1);
  assert.ok(screen.getByText(/적용 효과를 확인하지 못했습니다/));
  assert.equal(screen.getByText('적용 중인 아이템이 없어요.') === row, true);
});

test('첫 조회와 수동 조회는 확인 문구와 마지막 효과를 독립적으로 표시한다', async () => {
  let release!: (response: Response) => void;
  let delayed = true;
  mount({ activeRead: () => delayed ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(ok(EFFECT)) });
  await waitFor(() => assert.ok(release));
  assert.ok(screen.getByText('적용 효과를 확인하는 중…'));
  assertAbsent(screen.queryByText('적용 중인 아이템이 없어요.'));
  assertAbsent(screen.queryByText(/서버 커피 · 서버 배율/));
  delayed = false;
  await act(async () => release(ok(EFFECT)));
  await waitFor(() => assert.ok(screen.getByText(/서버 커피 · 서버 배율/)));
  const row = screen.getByText(/서버 커피 · 서버 배율/).closest('p');
  delayed = true;
  act(() => latest.reloadEffect());
  await waitFor(() => assert.ok(screen.getByText('적용 효과를 확인하는 중…')));
  assert.equal(screen.getByText(/서버 커피 · 서버 배율/).closest('p') === row, true);
  await act(async () => release(ok(EFFECT)));
  await waitFor(() => assertAbsent(screen.queryByText('적용 효과를 확인하는 중…')));
  assert.equal(screen.getByText(/서버 커피 · 서버 배율/).closest('p') === row, true);
});

test('효과 교체와 없음은 줄을 바꾸고 일치하는 음료 그림만 표시한다', async () => {
  const coffee = { ...COFFEE, name: '아메리카노' };
  let effect: ActiveItemEffect | null = null;
  mount({ catalog: async () => ok([coffee]), activeRead: async () => ok(effect) });
  await waitFor(() => assert.ok(screen.getByText('적용 중인 아이템이 없어요.')));
  const empty = screen.getByText('적용 중인 아이템이 없어요.');
  effect = { ...EFFECT, name: coffee.name };
  act(() => latest.reloadEffect());
  await waitFor(() => assert.ok(screen.getByText(/아메리카노 · 서버 배율/)));
  const row = screen.getByText(/아메리카노 · 서버 배율/).closest('p')!;
  assert.equal(row === empty, false);
  const image = row.querySelector('img[alt=""]');
  assert.ok(image); assert.match(image.getAttribute('src') ?? '', /asset/);
  assert.equal(image.getAttribute('width'), '24'); assert.equal(image.getAttribute('height'), '24');
  effect = { ...EFFECT, itemId: 999, name: '알 수 없는 물약' };
  act(() => latest.reloadEffect());
  await waitFor(() => assert.ok(screen.getByText(/알 수 없는 물약 · 서버 배율/)));
  const other = screen.getByText(/알 수 없는 물약 · 서버 배율/).closest('p')!;
  assert.equal(other === row, false); assertAbsent(other.querySelector('img'));
  effect = null;
  act(() => latest.reloadEffect());
  await waitFor(() => assert.ok(screen.getByText('적용 중인 아이템이 없어요.')));
  assert.equal(screen.getByText('적용 중인 아이템이 없어요.') === other, false);
});

test('자동 조회 실패와 진행 중인 자동 조회에 합류한 수동 조회는 마지막 줄을 유지한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  let release!: (response: Response) => void;
  let hold = false;
  const f = mount({ strict: false, activeRead: () => hold ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(ok(EFFECT)) });
  const advance = async (ms: number) => { await act(async () => {
    t.mock.timers.tick(ms);
    for (let i = 0; i < 8; i++) { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(1); }
  }); };
  await advance(1);
  const row = screen.getByText(/서버 커피 · 서버 배율/).closest('p');
  hold = true; await advance(3000);
  const reads = f.calls.filter((call) => call.path.endsWith('/items/me/active')).length;
  act(() => latest.reloadEffect());
  await advance(1);
  assert.equal(f.calls.filter((call) => call.path.endsWith('/items/me/active')).length, reads);
  assert.ok(screen.getByText('적용 효과를 확인하는 중…'));
  assert.equal(screen.getByText(/서버 커피 · 서버 배율/).closest('p') === row, true);
  await act(async () => release(fail(400, 'COMMON_INVALID_INPUT')));
  await advance(1);
  assertAbsent(screen.queryByText('적용 효과를 확인하는 중…'));
  assert.ok(screen.getByText(/적용 효과를 확인하지 못했습니다/));
  assert.equal(screen.getByText(/서버 커피 · 서버 배율/).closest('p') === row, true);
});

test('공유 스케줄러는 보이는 패널 수와 무관하게 갱신하고 숨김·수동 조회·구매 보류를 지킨다', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1_000_000 });
  let hold = false;
  let release!: (response: Response) => void;
  const f = mount({ secondPanel: true, strict: false, buy: async () => fail(409, 'ITEM_DUPLICATE_PURCHASE'),
    activeRead: () => hold ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(ok(null)) });
  const reads = () => f.calls.filter((call) => call.path.endsWith('/items/me/active')).length;
  const advance = async (ms: number) => {
    await act(async () => {
      t.mock.timers.tick(ms);
      for (let i = 0; i < 8; i++) { await new Promise<void>((resolve) => setImmediate(resolve)); t.mock.timers.tick(1); }
    });
  };
  try {
    await advance(1);
    assert.equal(reads(), 1);
    assert.equal(screen.getAllByRole('region', { name: '적용 중인 아이템' }).length, 2);
    await advance(1000);
    assertAbsent(screen.queryByText(/3초마다 갱신/));
    await advance(1000);
    assertAbsent(screen.queryByText(/3초마다 갱신/));
    await advance(1000); assert.equal(reads(), 2);
    await advance(3000); assert.equal(reads(), 3);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    fireEvent(document, new dom.window.Event('visibilitychange', { bubbles: true }));
    await advance(9000); assert.equal(reads(), 3);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new dom.window.Event('visibilitychange', { bubbles: true }));
    await advance(1); assert.equal(reads(), 4);
    await advance(1000);
    hold = true;
    act(() => { latest.reloadEffect(); latest.reloadEffect(); });
    await advance(1); assert.equal(reads(), 5);
    assertAbsent(screen.queryByText('갱신 중…'));
    hold = false;
    await act(async () => { release(ok(null)); });
    await advance(1);
    assertAbsent(screen.queryByText(/3초마다 갱신/));
    await advance(2900); assert.equal(reads(), 5);
    await advance(100); assert.equal(reads(), 6);
    await act(async () => latest.purchase(COFFEE.id));
    await advance(1); assert.ok(latest.reconcile);
    const error = latest.error;
    await advance(3000); assert.equal(reads(), 7);
    assert.ok(latest.reconcile); assert.equal(latest.error, error);
    fireEvent.click(screen.getByRole('button', { name: '화면 전환' }));
    await advance(9000); assert.equal(reads(), 7);
  } finally {
    cleanup(); f.queryClient.clear();
    delete (document as { visibilityState?: string }).visibilityState;
    t.mock.timers.reset();
  }
});

test('공개 목록·인증 활성 효과·본문 없는 201 구매 DTO를 그대로 사용한다', async () => {
  const calls: Call[] = [];
  const receipt = { userItemId: 99, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 70, expiredAt: EFFECT.expiredAt, myContribScore: 10 };
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = String(input); calls.push({ path, method: init?.method, body: init?.body, auth: new Headers(init?.headers).get('Authorization') });
    if (path.endsWith('/purchase')) return ok(receipt, 201);
    return ok(path.endsWith('/active') ? null : [COFFEE, LOGO]);
  }) as typeof fetch }); client.session.signIn('member');
  assert.deepEqual(await getItems(client), [COFFEE, LOGO]); assert.equal(await getActiveItemEffect(client), null);
  assert.deepEqual(await purchaseItem(client, 801, 'purchase-key'), receipt);
  assert.deepEqual(calls, [
    { path: '/api/v1/items', method: 'GET', body: undefined, auth: null },
    { path: '/api/v1/items/me/active', method: 'GET', body: undefined, auth: 'Bearer member' },
    { path: '/api/v1/items/801/purchase', method: 'POST', body: undefined, auth: 'Bearer member' },
  ]);
});

test('로고 상품은 고른 이미지를 multipart의 logoImage 파트로 멱등 키와 함께 보내고 201 영수증을 그대로 돌려준다', async () => {
  // given: 개인 로고 변경권(400점)과 회원이 고른 PNG 이미지
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'my-logo.png', { type: 'image/png' });
  const receipt = { userItemId: 100, item: { id: 802, name: '서버 로고', payType: 'CONTRIBUTION' }, price: 400, expiredAt: null, myContribScore: 10 };
  const sent: Array<{ path: string; key: string | null; body: unknown }> = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    sent.push({ path: String(input), key: new Headers(init?.headers).get('Idempotency-Key'), body: init?.body });
    return ok(receipt, 201);
  }) as typeof fetch }); client.session.signIn('member');

  // when
  const result = await purchaseItem(client, 802, 'logo-key', undefined, logo);

  // then: 백엔드(ItemController)는 로고 아이템만 @RequestPart("logoImage")로 이미지를 받는다
  assert.deepEqual(result, receipt);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, '/api/v1/items/802/purchase');
  assert.equal(sent[0].key, 'logo-key');
  assert.ok(sent[0].body instanceof FormData, 'multipart 본문');
  const part = (sent[0].body as FormData).get('logoImage');
  assert.ok(part instanceof Blob && (part as File).name === 'my-logo.png' && part.type === 'image/png');
});

test('별도 구매 시도마다 UUID 멱등 키를 전송한다', async () => {
  const f = mount({ buy: async () => fail(400, 'ITEM_NOT_ENOUGH_SCORE') });
  await ready();
  buy(); await waitFor(() => assert.equal(f.buys().length, 1));
  await waitFor(() => assert.equal(latest.pending, false));
  buy(); await waitFor(() => assert.equal(f.buys().length, 2));
  const [first, second] = f.buys().map((call) => call.idempotencyKey);
  assert.match(first ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.match(second ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(first, second);
});

test('중복 구매 409는 성공으로 표시하지 않고 서버 조회로 확인한다', async () => {
  const f = mount({ buy: async () => fail(409, 'ITEM_DUPLICATE_PURCHASE') });
  await ready(); buy();
  await waitFor(() => assert.ok(latest.reconcile));
  assert.equal(latest.receipt, null);
  assert.doesNotMatch(latest.status ?? '', /구매 완료/);
  const before = f.calls.filter((call) => call.path.endsWith('/users/me')).length;
  await act(async () => latest.reconcile?.());
  await waitFor(() => assert.ok(f.calls.filter((call) => call.path.endsWith('/users/me')).length > before));
  assert.equal(f.buys().length, 1);
});

test('서버 가격·이름·기간만 표시하고 로고 상품도 기여도 가격으로 구매 창을 열며 null은 활성 효과 없음이다', async () => {
  const f = mount(); await ready();
  assert.ok(screen.getByText('지속 60초')); assert.ok(screen.getByText('적용 중인 아이템이 없어요.'));
  assert.equal(screen.getByRole('button', { name: '서버 로고 구매 선택' }).hasAttribute('disabled'), false);
  assert.ok(screen.getByText('400점'));
  assertAbsent(screen.getByRole('button', { name: '서버 커피 구매 선택' }).querySelector('h1,h2,h3,h4,h5,h6,p,div,section,article'), '상품 버튼 내부는 span 등 phrasing content로 구성하세요.');
  // 로고는 이미지를 보내야 사므로 이미지 없이는 구매 요청을 보내지 않는다
  await act(async () => latest.purchase(LOGO.id)); assert.equal(f.buys().length, 0);
  const dialog = confirm(); assert.match(dialog.textContent ?? '', /비용 70점.*구매 후 10점/);
  assert.doesNotMatch(dialog.textContent ?? '', /120점|2배/); assert.equal(f.buys().length, 0);
  fireEvent(dialog, new dom.window.Event('close')); assertAbsent(screen.queryByRole('dialog'));
  // 로고 상품도 같은 구매 창에서 가격과 보유 기여도(80점)를 보여 주고, 모자라면 살 수 없다. 효과가 아니라서 효과 교체 안내는 없다
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const logoDialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });
  assert.match(logoDialog.textContent ?? '', /비용 400점 · 보유 기여도 80점/);
  assert.match(logoDialog.textContent ?? '', /기여도가 부족합니다/);
  assert.doesNotMatch(logoDialog.textContent ?? '', /기존 효과는 교체/);
  assert.equal(f.buys().length, 0);
});

test('로고 변경권 선반 칸은 공용 상자 아이콘 대신 그 유형의 픽셀 그림을 보여 준다', async () => {
  // given
  const schoolLogo: ShopItem = { id: 805, name: '학교 로고 변경권', content: '우리 학교 로고 변경', type: 'LOGO_UNIVERSITY', payType: 'CONTRIBUTION', price: 10000, durationSeconds: null };
  mount({ catalog: async () => ok([COFFEE, schoolLogo]) }); await ready();

  // when
  const card = await screen.findByRole('button', { name: '학교 로고 변경권 구매 선택' });

  // then
  const image = card.querySelector('img[alt=""]');
  assert.ok(image); assert.match(image.getAttribute('src') ?? '', /logo-university\.svg$/);
  assert.equal(image.getAttribute('width'), '24'); assert.equal(image.getAttribute('height'), '24');
  assertAbsent(card.querySelector('svg'));
});

test('로고 상품은 이미지를 골라 구매하면 이미지를 보내고, 구매 완료를 알리고, 보유 기여도를 응답 값으로 바꾼다', async () => {
  // given: 보유 기여도 1,000인 회원이 개인 로고 변경권(400)을 산다. 서버는 차감 후 잔액 600을 준다
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'my-logo.png', { type: 'image/png' });
  const f: ReturnType<typeof mount> = mount({ profile: { ...ME, totalContribScore: 1000 },
    buy: async () => {
      f.setProfile({ ...ME, totalContribScore: 600 });
      return ok({ userItemId: 992, item: { id: LOGO.id, name: LOGO.name, payType: 'CONTRIBUTION' }, price: 400, expiredAt: null,
        myContribScore: 600 }, 201);
    } });
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [logo] } });

  // when
  fireEvent.click(within(dialog).getByRole('button', { name: '400점으로 구매' }));

  // then: 상점 헤더의 보유 기여도는 내 정보(/users/me)를 쓰므로 응답의 차감 후 잔액으로 바꾼다
  assert.ok(await screen.findByText('서버 로고 구매 완료. 로고를 바꿨습니다.'));
  assert.equal(f.buys().length, 1);
  assert.equal((f.buys()[0].body as FormData).get('logoImage'), logo);
  assertAbsent(screen.queryByRole('dialog'));
  assert.equal(f.queryClient.getQueryData<MyInfo>(userKeys.me)?.totalContribScore, 600);
});

/** 개인 로고 구매 창을 열고 이미지를 고른 뒤 구매를 누른다 */
const buyProfileLogo = () => {
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'my-logo.png', { type: 'image/png' })] } });
  fireEvent.click(within(dialog).getByRole('button', { name: '400점으로 구매' }));
  return dialog;
};

test('기여도가 모자라면 로고를 고르고 직접 호출해도 구매 요청을 보내지 않는다', async () => {
  // given: 보유 기여도 399, 가격 400
  const f = mount({ profile: { ...ME, totalContribScore: 399 } });
  await ready();

  // when
  await act(async () => latest.purchase(LOGO.id, new Blob(['logo'], { type: 'image/png' })));

  // then
  assert.equal(f.buys().length, 0);
  assert.equal(latest.error, '아이템 구매에 필요한 기여도가 부족합니다.');
});

test('로고를 사는 동안 클릭을 멈추고, 끝나면 차감된 기여도에서 다시 클릭할 수 있다', async () => {
  // given: 로고도 클릭과 같은 기여도를 쓴다. 이미지 업로드라 응답이 늦게 온다
  let finish!: (value: Response) => void;
  const f = mount({ profile: { ...ME, totalContribScore: 1000 }, buy: () => new Promise<Response>((resolve) => { finish = resolve; }) });
  await ready();
  buyProfileLogo();
  await waitFor(() => assert.equal(f.buys().length, 1));

  // when: 구매 중에 캠퍼스를 누른다
  fireEvent.click(screen.getByRole('button', { name: '클릭', hidden: true }));

  // then: 클릭이 쌓이지 않고, 구매가 끝나면 잠금이 풀린다
  assert.equal(clicks.getPendingScore(), 0);
  assert.equal(clicks.upgradeBlocked, true);
  f.setProfile({ ...ME, totalContribScore: 600 });
  await act(async () => finish(ok({ userItemId: 996, item: { id: LOGO.id, name: LOGO.name, payType: 'CONTRIBUTION' }, price: 400, expiredAt: null, myContribScore: 600 }, 201)));
  await waitFor(() => assert.equal(clicks.upgradeBlocked, false));
  assert.equal(latest.balance, 600);
  fireEvent.click(screen.getByRole('button', { name: '클릭' }));
  assert.ok(clicks.getPendingScore() > 0);
});

test('로고 구매가 처리됐는지 모르는 실패(5xx)면 확인 안내를 하고 기여도를 다시 불러온다', async () => {
  // given: 서버는 차감까지 했지만 502로 답한다
  const f: ReturnType<typeof mount> = mount({ profile: { ...ME, totalContribScore: 1000 },
    buy: async () => { f.setProfile({ ...ME, totalContribScore: 600 }); return fail(502, 'BAD_GATEWAY'); } });
  await ready();

  // when
  const dialog = buyProfileLogo();

  // then: 자동으로 다시 사지 않고, 잠금을 풀고, 서버의 기여도를 보여 준다
  const alert = await within(dialog).findByRole('alert');
  assert.match(alert.textContent ?? '', /로고와 기여도를 확인한 뒤 다시 시도/);
  await waitFor(() => assert.equal(latest.balance, 600));
  assert.equal(f.buys().length, 1);
  assert.equal(clicks.upgradeBlocked, false);
});

test('로고 이미지를 고르면 구매하기 전에 그 이미지를 미리 보여 준다', async () => {
  // given: 개인 로고 변경권 구매 창을 열었다
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'my-logo.png', { type: 'image/png' });
  const f = mount({ profile: { ...ME, totalContribScore: 1000 } });
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });

  // when
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [logo] } });

  // then: 서버에 보내지 않고 브라우저가 만든 임시 주소(blob:)로 보여 준다. 로고는 덮어쓰기라 잘못 고르면 다시 사야 한다
  const preview = within(dialog).getByRole('img', { name: '고른 로고 미리보기' });
  assert.match(preview.getAttribute('src') ?? '', /^blob:/);
  assert.equal(f.buys().length, 0);
});

test('로고 구매 창은 파일 찾기 버튼을 보여 주고, 고르면 파일 이름을 알려 준다', async () => {
  // given: 개인 로고 변경권 구매 창을 열었다
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'my-logo.png', { type: 'image/png' });
  mount({ profile: { ...ME, totalContribScore: 1000 } });
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });
  const input = within(dialog).getByLabelText('로고 이미지');
  // 버튼 모양 label이 파일 입력칸과 연결돼 있어야 눌렀을 때 파일 선택 창이 열린다
  assert.equal(within(dialog).getByText('파일 찾기').getAttribute('for'), input.id);

  // when
  fireEvent.change(input, { target: { files: [logo] } });

  // then
  assert.ok(within(dialog).getByText('my-logo.png'));
  assert.ok(within(dialog).getByText('다른 파일 찾기'));
});

test('로고 이미지가 서버 검사에 걸리면 구매 창에 서버 문구를 보여 주고 창을 닫지 않는다', async () => {
  // given: 5MB가 넘는 이미지를 골랐다. 서버(LogoImageValidator)는 400 ITEM_LOGO_IMAGE_TOO_LARGE로 거절한다
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'huge.png', { type: 'image/png' });
  mount({ profile: { ...ME, totalContribScore: 1000 },
    buy: async () => new Response(JSON.stringify({ code: 'ITEM_LOGO_IMAGE_TOO_LARGE', message: '로고 이미지는 5MB 이하만 올릴 수 있습니다.', data: null }), { status: 400 }) });
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [logo] } });

  // when
  fireEvent.click(within(dialog).getByRole('button', { name: '400점으로 구매' }));

  // then: 다른 이미지를 골라 다시 살 수 있도록 창을 닫지 않는다
  const alert = await within(dialog).findByRole('alert');
  assert.equal(alert.textContent, '로고 이미지는 5MB 이하만 올릴 수 있습니다.');
});

test('학교 로고를 사면 학교 로고가 보이는 데이터(내 정보·학교·지도·순위·연합)만 다시 불러온다', async () => {
  // given: 보유 기여도 12,000인 회원이 학교 로고 변경권(10,000)을 산다. 서버는 학교 로고를 바꾸고 차감 후 잔액 2,000을 준다
  const SCHOOL_LOGO: ShopItem = { id: 803, name: '학교 로고 변경권', content: '우리 학교 로고 변경', type: 'LOGO_UNIVERSITY', payType: 'CONTRIBUTION', price: 10000, durationSeconds: null };
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'school.png', { type: 'image/png' });
  const after = { ...ME, totalContribScore: 2000, university: { ...ME.university, logoUrl: 'https://cdn.example.test/custom-logo/10/school.png' } };
  const f: ReturnType<typeof mount> = mount({ profile: { ...ME, totalContribScore: 12000 }, catalog: async () => ok([COFFEE, SCHOOL_LOGO]),
    buy: async () => {
      f.setProfile(after);
      return ok({ userItemId: 993, item: { id: SCHOOL_LOGO.id, name: SCHOOL_LOGO.name, payType: 'CONTRIBUTION' }, price: 10000, expiredAt: null,
        myContribScore: 2000 }, 201);
    } });
  await ready();
  // 구매 전에 받아 둔 데이터 (모양은 각 API 응답과 같게, 로고는 아직 없음)
  const page = { items: [], hasNext: false, page: 0, size: 20, totalCount: 0 };
  const cached: Array<[readonly unknown[], unknown]> = [
    [universityKeys.detail(ME.university.id, ME.id), { id: ME.university.id, name: ME.university.name, logoUrl: null, totalScore: 100, rank: 1, rankChange: 0,
      memberCount: 1, topDepartments: [], topContributors: [], isMyUniversity: true, isMyAlly: false }],
    [mapKeys.universities, []],
    [rankingKeys.list('school', null, ME.id), { ...page, myUniversity: null }],
    [allianceKeys.lists(ME.id), { items: [] }],
  ];
  const shown = cached.map(([key]) => key);
  const unrelated = guestbookKeys.list(ME.university.id, ME.id);
  for (const [key, data] of cached) f.queryClient.setQueryData(key, data);
  f.queryClient.setQueryData(unrelated, page);
  fireEvent.click(screen.getByRole('button', { name: '학교 로고 변경권 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 학교 로고 변경권' });
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [logo] } });

  // when
  fireEvent.click(within(dialog).getByRole('button', { name: '10,000점으로 구매' }));

  // then: 학교 로고가 보이는 화면만 새 로고를 받고, 상관없는 방명록은 그대로 둔다
  await screen.findByText('학교 로고 변경권 구매 완료. 로고를 바꿨습니다.');
  for (const key of shown) assert.equal(f.queryClient.getQueryState(key)?.isInvalidated, true, JSON.stringify(key));
  assert.equal(f.queryClient.getQueryState(unrelated)?.isInvalidated, false);
  await waitFor(() => {
    const bought = f.calls.findIndex((call) => call.path.endsWith('/purchase'));
    assert.ok(f.calls.slice(bought + 1).some((call) => call.path.endsWith('/users/me')));
  });
});

test('학과 로고를 사면 학과 로고가 보이는 순위 데이터만 다시 불러온다', async () => {
  // given: 보유 기여도 6,000인 회원이 학과 로고 변경권(5,000)을 산다
  const DEPT_LOGO: ShopItem = { id: 804, name: '학과 로고 변경권', content: '우리 학과 로고 변경', type: 'LOGO_DEPARTMENT', payType: 'CONTRIBUTION', price: 5000, durationSeconds: null };
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'dept.png', { type: 'image/png' });
  const f = mount({ profile: { ...ME, totalContribScore: 6000 }, catalog: async () => ok([COFFEE, DEPT_LOGO]),
    buy: async () => ok({ userItemId: 994, item: { id: DEPT_LOGO.id, name: DEPT_LOGO.name, payType: 'CONTRIBUTION' }, price: 5000, expiredAt: null,
      myContribScore: 1000 }, 201) });
  await ready();
  const page = { items: [], hasNext: false, page: 0, size: 20, totalCount: 0 };
  const deptRanking = rankingKeys.list('dept', ME.university.id, ME.id);
  const schoolDetail = universityKeys.detail(ME.university.id, ME.id);
  f.queryClient.setQueryData(deptRanking, { ...page, myDepartment: null });
  f.queryClient.setQueryData(schoolDetail, { id: ME.university.id, name: ME.university.name, logoUrl: null, totalScore: 100, rank: 1, rankChange: 0,
    memberCount: 1, topDepartments: [], topContributors: [], isMyUniversity: true, isMyAlly: false });
  fireEvent.click(screen.getByRole('button', { name: '학과 로고 변경권 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 학과 로고 변경권' });
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [logo] } });

  // when
  fireEvent.click(within(dialog).getByRole('button', { name: '5,000점으로 구매' }));

  // then: 학과 로고는 학과 순위에만 보이므로 학교 데이터는 다시 불러오지 않는다
  await screen.findByText('학과 로고 변경권 구매 완료. 로고를 바꿨습니다.');
  assert.equal(f.queryClient.getQueryState(deptRanking)?.isInvalidated, true);
  assert.equal(f.queryClient.getQueryState(schoolDetail)?.isInvalidated, false);
});

test('개인 로고를 사면 내 정보와 개인 순위 데이터만 다시 불러온다', async () => {
  // given: 보유 기여도 1,000인 회원이 개인 로고 변경권(400)을 산다. 서버는 프로필 이미지를 바꾸고 차감 후 잔액 600을 준다
  const logo = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'me.png', { type: 'image/png' });
  const f: ReturnType<typeof mount> = mount({ profile: { ...ME, totalContribScore: 1000 },
    buy: async () => {
      f.setProfile({ ...ME, totalContribScore: 600, profileImageUrl: 'https://cdn.example.test/custom-logo/10/me.png' });
      return ok({ userItemId: 995, item: { id: LOGO.id, name: LOGO.name, payType: 'CONTRIBUTION' }, price: 400, expiredAt: null,
        myContribScore: 600 }, 201);
    } });
  await ready();
  const page = { items: [], hasNext: false, page: 0, size: 20, totalCount: 0 };
  const personalRanking = rankingKeys.list('personal', ME.university.id, ME.id);
  const schoolDetail = universityKeys.detail(ME.university.id, ME.id);
  f.queryClient.setQueryData(personalRanking, { ...page, me: null });
  f.queryClient.setQueryData(schoolDetail, { id: ME.university.id, name: ME.university.name, logoUrl: null, totalScore: 100, rank: 1, rankChange: 0,
    memberCount: 1, topDepartments: [], topContributors: [], isMyUniversity: true, isMyAlly: false });
  fireEvent.click(screen.getByRole('button', { name: '서버 로고 구매 선택' }));
  const dialog = screen.getByRole('dialog', { name: '구매 확인 · 서버 로고' });
  fireEvent.change(within(dialog).getByLabelText('로고 이미지'), { target: { files: [logo] } });

  // when
  fireEvent.click(within(dialog).getByRole('button', { name: '400점으로 구매' }));

  // then: 개인 로고는 내 정보(profileImageUrl)와 개인 순위에 보인다
  await screen.findByText('서버 로고 구매 완료. 로고를 바꿨습니다.');
  assert.equal(f.queryClient.getQueryState(personalRanking)?.isInvalidated, true);
  assert.equal(f.queryClient.getQueryState(schoolDetail)?.isInvalidated, false);
  await waitFor(() => assert.equal(f.queryClient.getQueryData<MyInfo>(userKeys.me)?.profileImageUrl, 'https://cdn.example.test/custom-logo/10/me.png'));
});

for (const state of ['empty', 'failure'] as const) {
  test(`목록 ${state}를 목업으로 대체하지 않고 실제 재조회를 제공한다`, async () => {
    let healthy = false;
    const f = mount({ catalog: async () => {
      if (healthy) return ok([COFFEE, LOGO]);
      return state === 'empty' ? ok([]) : fail(400, 'COMMON_INVALID_INPUT');
    } });
    await waitFor(() => assert.match(latest.catalogNotice ?? '', state === 'empty' ? /판매 중인 아이템이 없/ : /불러오지 못/));
    assertAbsent(screen.queryByRole('button', { name: '커피 한 잔 구매 선택' }));
    await act(async () => latest.purchase(COFFEE.id)); assert.equal(f.buys().length, 0);
    healthy = true; fireEvent.click(screen.getByRole('button', { name: '아이템 목록 다시 조회' })); await ready();
  });
}

test('비회원은 목록만 보고 구매·명시적 효과 조회로도 인증 요청을 보내지 않는다', async () => {
  const f = mount({ signedIn: false }); await screen.findByRole('button', { name: '서버 커피 구매 선택' });
  const dialog = confirm(); assert.match(dialog.textContent ?? '', /로그인/);
  await act(async () => { latest.purchase(COFFEE.id); latest.reloadEffect(); });
  assert.equal(f.buys().length, 0); assert.equal(f.calls.filter((call) => call.path.endsWith('/active')).length, 0);
  assert.equal(latest.balance, null);
});

test('잔액 부족과 지원하지 않는 상품은 직접 호출해도 차감·POST가 없다', async () => {
  const f = mount({ profile: { ...ME, totalContribScore: 69 } }); await ready();
  assert.match(latest.disabledReason(COFFEE) ?? '', /기여도가 부족/);
  assert.match(latest.disabledReason({ ...COFFEE, type: 'NEW_TYPE' as ShopItem['type'] }) ?? '', /지원하지 않는/);
  await act(async () => latest.purchase(COFFEE.id)); assert.equal(f.buys().length, 0); assert.equal(game().contribution, 69);
});

test('같은 프레임 중복 구매·클릭·강화를 막고 성공 전 차감하지 않으며 화면 이동 뒤에도 결과를 반영한다', async () => {
  let finish!: (response: Response) => void;
  const f = mount({ buy: () => new Promise((resolve) => { finish = resolve; }) }); await ready();
  const before = game();
  await act(async () => { latest.purchase(COFFEE.id); latest.purchase(COFFEE.id); clicks.tap(false); clicker.api!.upgrade(); });
  assert.equal(f.buys().length, 1); assert.equal(f.calls.filter((call) => call.path.endsWith('/upgrade')).length, 0);
  assert.equal(game().contribution, 80); assert.equal(latest.pending, true);
  fireEvent.click(screen.getByRole('button', { name: '화면 전환' }));
  await act(async () => { f.setEffect(EFFECT); finish(ok({ userItemId: 991, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 70, expiredAt: EFFECT.expiredAt, myContribScore: 10 }, 201)); });
  await waitFor(() => assert.equal(game().contribution, 10));
  assert.equal(game().schoolScore, before.schoolScore); assert.equal(game().departmentScore, before.departmentScore); assert.equal(game().clickerId, 11);
  fireEvent.click(screen.getByRole('button', { name: '화면 전환' }));
  await waitFor(() => assert.equal(latest.effect?.effect?.multiplier, 1.5));
  assertAbsent(screen.queryByText(/구매 완료/));
  assert.equal(latest.status, null);
  assert.ok(f.calls.filter((call) => call.path.endsWith('/active')).length >= 2);
});

test('미확정 클릭은 버리지 않으며 전송 확정까지 구매를 막는다', async () => {
  const f = mount(); await ready(); fireEvent.click(screen.getByRole('button', { name: '클릭' }));
  await act(async () => latest.purchase(COFFEE.id)); assert.equal(f.buys().length, 0); assert.equal(game().contribution, 87);
  await waitFor(() => assert.equal(latest.disabledReason(COFFEE), null), { timeout: 2500 });
  buy(); await waitFor(() => assert.equal(game().contribution, 17)); assert.equal(f.buys().length, 1);
});

test('강화가 먼저 잠금을 얻으면 구매가 뒤따르지 않는다', async () => {
  const f = mount(); await ready();
  await act(async () => { clicker.api!.upgrade(); latest.purchase(COFFEE.id); });
  await waitFor(() => assert.equal(game().contribution, 30)); assert.equal(f.buys().length, 0);
});

for (const code of ['ITEM_NOT_ENOUGH_SCORE', 'ITEM_NOT_FOUND']) {
  test(`${code}: 실패는 차감·효과 적용 없이 안내하고 POST는 자동 재시도하지 않는다`, async () => {
    const f = mount({ buy: async () => fail(code === 'ITEM_NOT_FOUND' ? 404 : 400, code) }); await ready(); buy();
    await waitFor(() => assert.ok(latest.error)); assert.equal(game().contribution, 80); assert.equal(latest.effect?.effect, null);
    assert.equal(latest.pending, false); assert.equal(latest.reconcile, null); assert.equal(f.buys().length, 1);
    buy(); await waitFor(() => assert.equal(f.buys().length, 2));
  });
}

test('구매 201 뒤 효과 조회 실패는 성공을 유지하고 GET만 재시도한다', async () => {
  let readFails = false;
  const f = mount({ activeRead: async () => readFails ? fail(400, 'COMMON_INVALID_INPUT') : ok(null), buy: async () => {
    readFails = true; return ok({ userItemId: 991, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 70, expiredAt: EFFECT.expiredAt, myContribScore: 10 }, 201);
  } }); await ready();
  const dialog = confirm(); fireEvent.submit(within(dialog).getByRole('button', { name: '70점 구매 및 사용' }).closest('form')!);
  await waitFor(() => assert.match(latest.effectNotice ?? '', /확인하지 못/));
  assert.equal(game().contribution, 10); assert.equal(latest.receipt?.userItemId, 991); assert.equal(latest.reconcile, null);
  assertAbsent(screen.queryByRole('dialog')); assert.equal(latest.pending, false);
  readFails = false; act(() => latest.reloadEffect()); await ready();
  assert.equal(f.buys().length, 1); assert.ok(screen.getByText('적용 중인 아이템이 없어요.'), '적용되지 않은 서버 효과를 구매 응답만으로 만들지 않는다');
});

for (const failure of ['network', '500', 'invalid-response'] as const) {
  test(`${failure}: 불명확한 구매는 이전 효과/null 조회만으로 해제하거나 재전송하지 않는다`, async () => {
    const f = mount({ effect: EFFECT, buy: async () => {
      if (failure === 'network') throw new TypeError('lost response');
      if (failure === 'invalid-response') return new Response('broken', { status: 201 });
      return fail(500, 'COMMON_INTERNAL_ERROR');
    } }); await ready(); buy(); await waitFor(() => assert.ok(latest.reconcile));
    await act(async () => latest.reconcile!());
    await waitFor(() => assert.match(latest.error ?? '', /새 적용 효과가 확인되지/));
    await act(async () => { latest.purchase(COFFEE.id); clicks.tap(false); clicker.api!.upgrade(); });
    assert.equal(f.buys().length, 1); assert.equal(game().contribution, 80);
    f.setProfile({ ...ME, totalContribScore: 10 }); f.setEffect({ ...EFFECT, expiredAt: '2030-01-01T12:01:00+09:00' });
    await act(async () => latest.reconcile!());
    await waitFor(() => assert.equal(latest.reconcile, null)); assert.equal(game().contribution, 10); assert.equal(f.buys().length, 1);
    // 확인된 새 효과(×1.5)가 적용 중이라 탭 하나가 floor(7 × 1.5) = 10점
    fireEvent.click(screen.getByRole('button', { name: '클릭' })); assert.equal(game().contribution, 20);
  });
}

test('효과 조회 실패 중에는 교체 기준이 없으므로 새 구매를 시작하지 않는다', async () => {
  const f = mount({ activeRead: async () => fail(400, 'COMMON_INVALID_INPUT') });
  await waitFor(() => assert.match(latest.effectNotice ?? '', /확인하지 못/));
  await act(async () => latest.purchase(COFFEE.id)); assert.equal(f.buys().length, 0);
});

test('구매 후 탭마다 서버 배율을 곱해 낙관 반영하고, 응답이 오면 배치 전체 floor 결과로 보정한다', async () => {
  const f = mount(); await ready(); buy(); await waitFor(() => assert.equal(latest.effect?.effect?.multiplier, 1.5));
  fireEvent.click(screen.getByRole('button', { name: '클릭' })); fireEvent.click(screen.getByRole('button', { name: '클릭' }));
  // 탭마다 floor(7 × 1.5) = 10점. 서버는 배치 합계를 내림하므로 floor(14 × 1.5) = 21점으로 1점 더 많다
  assert.equal(game().contribution, 30, '낙관 값은 기본 세기 7점에 배율 1.5를 곱해 탭마다 내림한다');
  await waitFor(() => assert.equal(game().contribution, 31), { timeout: 2500 });
  assert.equal(f.buys().length, 1); assert.equal(game().schoolScore, 121); assert.equal(game().departmentScore, 41);
});

test('같은 프레임 로그아웃·다른 계정 로그인 뒤 늦은 구매 성공과 이전 효과를 적용하지 않는다', async () => {
  let finish!: (response: Response) => void;
  const f = mount({ effect: EFFECT, buy: () => new Promise((resolve) => { finish = resolve; }) }); await ready(); buy();
  await waitFor(() => assert.equal(f.buys().length, 1));
  await act(async () => {
    f.client.session.signOut(); f.client.session.signIn('member-b'); f.setEffect(null);
    f.setProfile({ ...ME, id: 11, totalContribScore: 500 }); f.queryClient.setQueryData(userKeys.me, { ...ME, id: 11, totalContribScore: 500 });
  });
  assert.equal(f.buys()[0].signal?.aborted, true);
  await act(async () => finish(ok({ userItemId: 991, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 70, expiredAt: EFFECT.expiredAt, myContribScore: 10 }, 201)));
  await waitFor(() => assert.equal(latest.effect?.effect, null)); assert.equal(game().contribution, 500); assert.equal(latest.receipt, null);
  fireEvent.click(screen.getByRole('button', { name: '클릭' })); assert.equal(game().contribution, 507);
  assert.equal(f.queryClient.getQueryData(itemKeys.active(10, 0)), undefined);
});

test('구매 전에 시작한 오래된 내 정보 조회는 늦게 끝나도 구매 후 기여도를 덮지 않는다', async () => {
  let finishRead!: (response: Response) => void;
  const f = mount({ readMe: () => new Promise((resolve) => { finishRead = resolve; }) }); await ready();
  let pending!: Promise<void>;
  await act(async () => { pending = f.queryClient.refetchQueries({ queryKey: userKeys.me }); await Promise.resolve(); });
  buy(); await waitFor(() => assert.equal(game().contribution, 10));
  await act(async () => { finishRead(ok(ME)); await pending; }); assert.equal(game().contribution, 10);
});

test('남은 시간은 서버 초와 단조 시간 경과를 사용해 백그라운드 지연을 따라잡고 0 아래로 내려가지 않는다', () => {
  const snapshot: EffectSnapshot = { effect: EFFECT, receivedAt: 1000 };
  assert.equal(effectSecondsLeft(snapshot, 1000), 60); assert.equal(effectSecondsLeft(snapshot, 1999), 60);
  assert.equal(effectSecondsLeft(snapshot, 2000), 59); assert.equal(effectSecondsLeft(snapshot, 60_999), 1);
  assert.equal(effectSecondsLeft(snapshot, 61_000), 0); assert.equal(effectSecondsLeft(snapshot, 900_000), 0);
  assert.equal(effectSecondsLeft(snapshot, 0), 60); assert.equal(effectSecondsLeft({ effect: null, receivedAt: 0 }, 1000), 0);
  assert.equal(effectSecondsLeft(undefined, 1000), 0);
});

test('효과 교체·이름 없음·서버 만료 null은 목업과 중첩하지 않고 새 조회 값만 표시한다', async () => {
  let effect: ActiveItemEffect | null = { ...EFFECT, name: null };
  mount({ activeRead: async () => ok(effect) }); await ready();
  assert.ok(screen.getByText(/아이템 효과 · 서버 배율 ×1.5/));
  effect = { ...EFFECT, name: '새 물약', multiplier: 4, remainingSeconds: 120, expiredAt: '2030-01-02T12:00:00+09:00' };
  await act(async () => latest.reloadEffect()); await waitFor(() => assert.equal(latest.effect?.effect?.multiplier, 4));
  assert.ok(screen.getByText(/새 물약 · 서버 배율 ×4/)); assertAbsent(screen.queryByText(/서버 배율 ×1.5/));
  assert.equal(screen.getByRole('timer').getAttribute('aria-live'), 'off');
  effect = null; await act(async () => latest.reloadEffect()); await waitFor(() => assert.equal(latest.effect?.effect, null));
  assert.ok(screen.getByText('적용 중인 아이템이 없어요.')); assertAbsent(screen.queryByRole('timer'));
});

test('가격 0도 기여도 상품으로 정상 구매하며 클라이언트 가격을 전송하지 않는다', async () => {
  const f = mount({ profile: { ...ME, totalContribScore: 0 }, catalog: async () => ok([{ ...COFFEE, price: 0 }]),
    buy: async () => { f.setEffect(EFFECT); return ok({ userItemId: 991, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 0, expiredAt: EFFECT.expiredAt, myContribScore: 0 }, 201); } });
  await ready(); assert.equal(latest.disabledReason(latest.items[0]), null); buy();
  await waitFor(() => assert.equal(latest.receipt?.price, 0)); assert.equal(game().contribution, 0); assert.equal(f.buys()[0].body, undefined);
});

test('POST 진행 중 시작한 이전 효과 GET도 성공 뒤 취소되어 새 효과를 덮지 못한다', async () => {
  let finishBuy!: (response: Response) => void;
  let finishRead!: (response: Response) => void;
  let hold = false;
  let effect: ActiveItemEffect | null = null;
  const f = mount({ buy: () => new Promise((resolve) => { finishBuy = resolve; }),
    activeRead: () => hold ? new Promise((resolve) => { finishRead = resolve; }) : Promise.resolve(ok(effect)) });
  await ready(); buy(); await waitFor(() => assert.equal(f.buys().length, 1));
  hold = true; await act(async () => latest.reloadEffect());
  const oldRead = f.calls.filter((call) => call.path.endsWith('/active')).at(-1)!;
  hold = false; effect = EFFECT;
  await act(async () => finishBuy(ok({ userItemId: 991, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 70, expiredAt: EFFECT.expiredAt, myContribScore: 10 }, 201)));
  await waitFor(() => assert.equal(latest.effect?.effect?.multiplier, 1.5)); assert.equal(oldRead.signal?.aborted, true);
  await act(async () => finishRead(ok(null))); assert.equal(latest.effect?.effect?.multiplier, 1.5); assert.equal(game().contribution, 10);
});

test('결과 재조회 실패 뒤에도 잠금을 유지하고 명시적 GET 재시도만 허용한다', async () => {
  let healthy = false;
  const f = mount({ buy: async () => { throw new TypeError('lost response'); },
    readMe: async () => healthy ? ok({ ...ME, totalContribScore: 10 }) : fail(400, 'COMMON_INVALID_INPUT') });
  await ready(); buy(); await waitFor(() => assert.ok(latest.reconcile)); f.setEffect(EFFECT);
  await act(async () => latest.reconcile!()); await waitFor(() => assert.match(latest.error ?? '', /구매 결과를 확인하지 못/));
  await act(async () => { clicks.tap(false); latest.purchase(COFFEE.id); }); assert.equal(f.buys().length, 1); assert.equal(game().contribution, 80);
  healthy = true; await act(async () => latest.reconcile!()); await waitFor(() => assert.equal(latest.reconcile, null));
  assert.equal(game().contribution, 10); assert.equal(f.buys().length, 1);
});

test('같은 사용자라도 같은 프레임 재로그인한 세션에 이전 구매·효과 캐시를 재사용하지 않는다', async () => {
  let finish!: (response: Response) => void;
  const f = mount({ effect: EFFECT, buy: () => new Promise((resolve) => { finish = resolve; }) }); await ready(); buy();
  await waitFor(() => assert.equal(f.buys().length, 1));
  await act(async () => {
    f.client.session.signOut(); f.client.session.signIn('member-new'); f.setEffect(null);
    f.setProfile({ ...ME, totalContribScore: 500 }); f.queryClient.setQueryData(userKeys.me, { ...ME, totalContribScore: 500 });
  });
  await waitFor(() => assert.equal(latest.effect?.effect, null)); assert.equal(f.buys()[0].signal?.aborted, true);
  await act(async () => finish(ok({ userItemId: 991, item: { id: 801, name: '서버 커피', payType: 'CONTRIBUTION' }, price: 70, expiredAt: EFFECT.expiredAt, myContribScore: 10 }, 201)));
  assert.equal(game().contribution, 500); assert.equal(latest.receipt, null); assert.equal(f.queryClient.getQueryData(itemKeys.active(10, 0)), undefined);
  fireEvent.click(screen.getByRole('button', { name: '클릭' })); assert.equal(game().contribution, 507);
});

test('확인 창도 갱신된 서버 가격을 표시하며 목록에서 빠진 상품의 선택을 보존하지 않는다', async () => {
  const f = mount(); await ready(); confirm();
  await act(async () => f.queryClient.setQueryData(itemKeys.catalog, [{ ...COFFEE, price: 75 }, LOGO]));
  await within(screen.getByRole('dialog')).findByRole('button', { name: '75점 구매 및 사용' });
  await act(async () => f.queryClient.setQueryData(itemKeys.catalog, [LOGO])); await waitFor(() => assertAbsent(screen.queryByRole('dialog')));
  await act(async () => f.queryClient.setQueryData(itemKeys.catalog, [COFFEE, LOGO])); await waitFor(() => assert.ok(screen.getByRole('button', { name: '서버 커피 구매 선택' })));
  assertAbsent(screen.queryByRole('dialog'));
  assert.equal(f.buys().length, 0);
});

test('Java 계약 센서: 목록·구매·활성 효과 DTO와 enum·201·null 계약이 바뀌면 어댑터를 재검토한다', () => {
  const root = new URL('../../src/main/java/com/back/nbe1214finalsour/domain/item/', import.meta.url);
  const fields = (file: string) => readFileSync(new URL(`dto/${file}.java`, root), 'utf8').match(/record \w+\(([^)]*)\)/)?.[1]
    .replace(/\/\/[^\n]*/g, '').split(',').map((part) => part.trim().split(/\s+/).at(-1));
  const fix = 'api/items.ts 및 useItemShop의 구매·null·효과 시간 정책을 Java 계약과 맞추세요';
  assert.deepEqual(fields('ItemResponse'), Object.keys(COFFEE), fix);
  assert.deepEqual(fields('ActiveEffectResponse'), Object.keys(EFFECT), fix);
  assert.deepEqual(fields('ItemPurchaseResponse'), ['userItemId', 'item', 'price', 'expiredAt', 'myContribScore'], fix);
  const controller = readFileSync(new URL('controller/ItemController.java', root), 'utf8');
  assert.match(controller, /@ResponseStatus\(HttpStatus.CREATED\)/, fix); assert.match(controller, /@PostMapping\("\/\{itemId\}\/purchase"\)/, fix);
  assert.match(controller, /@GetMapping\("\/me\/active"\)/, fix); assert.match(controller, /\.orElse\(null\)/, fix);
  const payTypes = readFileSync(new URL('entity/PayType.java', root), 'utf8');
  assert.match(payTypes, /CONTRIBUTION/, fix); assert.doesNotMatch(payTypes, /CREDIT/, fix);
  assert.match(readFileSync(new URL('entity/ItemType.java', root), 'utf8'), /MULTIPLIER[\s\S]*LOGO_UNIVERSITY[\s\S]*LOGO_DEPARTMENT[\s\S]*LOGO_PROFILE/, fix);
});
