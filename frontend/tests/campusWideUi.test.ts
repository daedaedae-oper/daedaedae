import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import React from 'react';
import { JSDOM } from 'jsdom';
import { assertAbsent, assertSameNode } from './helpers/domAssert';
import { installDialogStub } from './helpers/dialogStub';

const assets = registerHooks({ load(url, context, nextLoad) {
  if (/\.(jpg|png|webp|svg)(\?.*)?$/.test(url)) return { format: 'module', source: 'export default "/asset";', shortCircuit: true };
  return nextLoad(url, context);
} });
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  localStorage: dom.window.localStorage, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
dom.window.HTMLElement.prototype.scrollIntoView = function () {};
installDialogStub(dom.window);
const { render, renderHook, screen, fireEvent, cleanup, within, act } = await import('@testing-library/react');
const { useCampusWideControls } = await import('../src/hooks/useCampusWideControls');
const { default: App } = await import('../src/App');
const { MockGameProvider, useMockGame } = await import('../src/hooks/useMockGame');
const { CompactCampusHud } = await import('../src/components/CompactCampusHud');
const { TopHUD } = await import('../src/components/TopHUD');
const { SharedImageProvider } = await import('../src/hooks/useSharedImages');
const { SCHOOL_ID } = await import('../src/data/schoolIds');
const { GAME_WIDE_QUERY } = await import('../src/utils/deviceMode');
let game: ReturnType<typeof useMockGame>;
function Probe() { game = useMockGame(); return null; }
function mount() { return render(React.createElement(MockGameProvider, null, React.createElement(React.Fragment, null, React.createElement(App), React.createElement(Probe)))); }
afterEach(() => { cleanup(); dom.window.localStorage.clear(); });
after(() => { assets.deregister(); dom.window.close(); });

test('버튼으로만 전환을 켜고 시간 경과 또는 화면 이동과 언마운트에 정리한다', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const initial = renderHook(() => useCampusWideControls(true, false));
  assert.equal(initial.result.current.animating, false);
  initial.unmount();
  dom.window.localStorage.setItem('campus-wide-view', 'true');
  const view = renderHook(({ enabled }) => useCampusWideControls(enabled, false), { initialProps: { enabled: true } });
  assert.equal(view.result.current.animating, false);
  act(() => view.result.current.changeWide(false));
  assert.equal(view.result.current.animating, true);
  act(() => t.mock.timers.tick(300));
  assert.equal(view.result.current.animating, false);
  act(() => view.result.current.changeWide(true));
  view.rerender({ enabled: false });
  assert.equal(view.result.current.animating, false);
  view.rerender({ enabled: true });
  assert.equal(view.result.current.animating, false);
  act(() => view.result.current.changeWide(false));
  const clear = t.mock.method(globalThis, 'clearTimeout');
  view.unmount();
  assert.ok(clear.mock.callCount() > 0);
});

test('접힘 래퍼의 전환은 버튼 조작에서만 활성화된다', () => {
  const view = mount();
  const check = (expected: boolean) => {
    const wrappers = [...document.querySelectorAll('.campus-collapse')];
    assert.equal(wrappers.length, 3);
    assertAbsent(document.getElementById('campus-chat')?.closest('.campus-collapse') ?? null);
    for (const wrapper of wrappers) {
      const ancestor = wrapper.closest('[data-campus-animate="true"]');
      if (expected) assert.ok(ancestor); else assertAbsent(ancestor);
    }
  };
  check(false);
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  check(true);
  view.unmount();
  mount();
  check(false);
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '순위' }));
  assertAbsent(document.getElementById('campus-profile')?.closest('[data-campus-animate="true"]') ?? null);
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '캠퍼스' }));
  check(false);
});

test('넓게 보기와 원래대로는 캠퍼스 프레임 안의 같은 노란 버튼 자리다', () => {
  mount();
  const expand = screen.getByRole('button', { name: '넓게 보기' });
  assert.ok(expand.closest('[data-campus-stage]'));
  assert.equal(expand.textContent, '');
  assert.equal(expand.getAttribute('title'), '넓게 보기');
  assert.ok(expand.classList.contains('plaque-yellow'));
  assert.equal(expand.getAttribute('aria-expanded'), 'true');
  assert.ok(expand.getAttribute('aria-controls')?.includes('campus-profile'));
  fireEvent.click(expand);
  const restore = screen.getByRole('button', { name: '원래대로' });
  assert.ok(restore.closest('[data-campus-stage]'));
  assert.equal(restore.textContent, '');
  assert.equal(restore.getAttribute('title'), '원래대로');
  assert.ok(restore.classList.contains('plaque-yellow'));
  assert.equal(restore.getAttribute('aria-expanded'), 'false');
  assert.ok(restore.getAttribute('aria-controls')?.includes('campus-profile'));
  assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
});

test('접기·복원은 포커스와 접근성 상태를 바꾸고 캠퍼스 점수를 올리지 않는다', () => {
  mount();
  const before = game.state.schoolScore;
  const expand = screen.getByRole('button', { name: '넓게 보기' });
  assert.equal(expand.getAttribute('aria-expanded'), 'true');
  assert.ok(!expand.getAttribute('aria-controls')?.includes('campus-chat'));
  fireEvent.click(expand);
  assert.equal(game.state.schoolScore, before);
  const restore = screen.getByRole('button', { name: '원래대로' });
  assertSameNode(document.activeElement, restore);
  assert.equal(restore.getAttribute('aria-expanded'), 'false');
  for (const id of ['campus-profile', 'campus-hud', 'campus-bubble']) {
    const area = document.getElementById(id);
    assert.ok(area, id);
    assert.equal(area.dataset.hidden, 'true');
    assert.ok(area.firstElementChild?.hasAttribute('inert'));
  }
  const chat = document.getElementById('campus-chat');
  assert.ok(chat);
  assert.equal(chat.dataset.hidden, undefined);
  assertAbsent(chat.closest('[inert]'));
  assertAbsent(chat.querySelector('[inert]'));
  assert.ok(screen.getByRole('button', { name: /^상세 스탯 열기/ }));
  assert.ok(screen.getByRole('navigation', { name: '주요 메뉴' }));
  fireEvent.click(restore);
  assertSameNode(document.activeElement, screen.getByRole('button', { name: '넓게 보기' }));
  assert.equal(document.getElementById('campus-hud')?.dataset.hidden, 'false');
  assert.equal(game.state.schoolScore, before);
});

test('선택은 재마운트 후 복원하고 다른 탭에서는 접힘을 적용하지 않는다', () => {
  const view = mount();
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  view.unmount();
  mount();
  assert.ok(screen.getByRole('button', { name: '원래대로' }));
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '순위' }));
  assert.equal(document.getElementById('campus-profile')?.dataset.hidden, 'false');
  assertAbsent(screen.queryByRole('button', { name: '원래대로' }));
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '캠퍼스' }));
  assert.ok(screen.getByRole('button', { name: '원래대로' }));
});

test('프레임의 여지가 없으면 접기 버튼이 없지만 저장된 복원 버튼은 남는다', () => {
  const original = globalThis.ResizeObserver;
  class Observer {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (target.hasAttribute('data-my-campus')) {
        Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => ({ width: 366, height: 390 }) });
        this.callback([], this as unknown as ResizeObserver);
      }
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  try {
    const view = mount();
    assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
    view.unmount();
    dom.window.localStorage.setItem('campus-wide-view', 'true');
    mount();
    assert.ok(screen.getByRole('button', { name: '원래대로' }));
  } finally { globalThis.ResizeObserver = original; }
});

test('넓은 화면에서는 저장된 접힘을 적용하지 않는다', () => {
  dom.window.localStorage.setItem('campus-wide-view', 'true');
  const original = dom.window.matchMedia;
  dom.window.matchMedia = (query) => ({ matches: query === GAME_WIDE_QUERY, media: query, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true });
  try {
    mount();
    assert.equal(document.getElementById('campus-profile')?.dataset.hidden, 'false');
    assertAbsent(screen.queryByRole('button', { name: '원래대로' }));
    assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
  } finally { dom.window.matchMedia = original; }
});

test('저장소 쓰기 실패에도 접고 펼치며 포커스가 이동한다', (t) => {
  t.mock.method(dom.window.Storage.prototype, 'setItem', () => { throw new Error('blocked'); });
  mount();
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  const restore = screen.getByRole('button', { name: '원래대로' });
  assertSameNode(document.activeElement, restore);
  fireEvent.click(restore);
  assertSameNode(document.activeElement, screen.getByRole('button', { name: '넓게 보기' }));
});

test('펼침 전환 중 측정이 작동해도 포커스가 유지되고 종료 후 재측정한다', async () => {
  const original = globalThis.ResizeObserver;
  let notify: (() => void) | undefined;
  let height = 300;
  class Observer {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (!target.hasAttribute('data-my-campus')) return;
      Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => ({ width: 366, height }) });
      notify = () => this.callback([], this as unknown as ResizeObserver);
      notify();
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  try {
    mount();
    fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
    height = 390;
    fireEvent.click(screen.getByRole('button', { name: '원래대로' }));
    const expand = screen.getByRole('button', { name: '넓게 보기' });
    act(() => notify?.());
    assertSameNode(document.activeElement, expand);
    height = 300;
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
    assertSameNode(document.activeElement, screen.getByRole('button', { name: '넓게 보기' }));
    height = 390;
    act(() => notify?.());
    assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
    assertSameNode(document.activeElement, screen.getByRole('button', { name: '캠퍼스 클릭 영역' }));
  } finally { globalThis.ResizeObserver = original; }
});

test('말풍선 줄 높이는 버튼 유무에 관계없이 같다', () => {
  const original = globalThis.ResizeObserver;
  let notify: (() => void) | undefined;
  let height = 300;
  class Observer {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (!target.hasAttribute('data-my-campus')) return;
      Object.defineProperty(target, 'getBoundingClientRect', { configurable: true, value: () => ({ width: 366, height }) });
      notify = () => this.callback([], this as unknown as ResizeObserver);
      notify();
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  try {
    mount();
    const row = document.getElementById('campus-bubble')?.firstElementChild?.firstElementChild;
    assert.ok(row);
    assert.ok(row.classList.contains('min-h-7'));
    assert.ok(!row.classList.contains('pr-24'));
    height = 390;
    act(() => notify?.());
    assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
    assert.ok(row.classList.contains('min-h-7'));
  } finally { globalThis.ResizeObserver = original; }
});

test('내 캠퍼스에서 접은 선택은 방문에서도 적용되고 방문 복원이 내 캠퍼스에도 반영된다', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '지도' }));
  fireEvent.click(screen.getByRole('button', { name: '부산대학교 방문' }));
  assert.equal(document.getElementById('campus-profile')?.dataset.hidden, 'true');
  const restore = screen.getByRole('button', { name: '원래대로' });
  assert.ok(restore.closest('[data-visit-frame]'));
  assert.ok(restore.classList.contains('plaque-yellow'));
  assert.equal(restore.getAttribute('aria-expanded'), 'false');
  assert.ok(restore.getAttribute('aria-controls')?.includes('campus-bubble'));
  assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
  for (const id of ['campus-profile', 'campus-hud', 'campus-bubble']) {
    const area = document.getElementById(id);
    assert.equal(area?.dataset.hidden, 'true');
    assert.ok(area?.firstElementChild?.hasAttribute('inert'));
  }
  assert.ok(screen.getByText('방문 중', { selector: '.campus-compact-hud span' }));
  assert.ok(!screen.getByTestId('spectator-bar').closest('[inert]'));
  assert.ok(!screen.getByRole('navigation', { name: '주요 메뉴' }).closest('[inert]'));
  assert.ok(screen.getByRole('button', { name: /캠퍼스 \(관전 모드\)/ }));
  for (const id of ['visit-tag', 'visit-score', 'visit-rank']) {
    const nodes = screen.getAllByTestId(id);
    assert.equal(nodes.length, 1);
    assert.ok(nodes[0].closest('[inert]'));
  }
  fireEvent.click(screen.getByRole('button', { name: '원래대로' }));
  assert.equal(document.getElementById('campus-hud')?.dataset.hidden, 'false');
  const expand = screen.getByRole('button', { name: '넓게 보기' });
  assert.ok(expand.closest('[data-visit-frame]'));
  assert.ok(expand.classList.contains('plaque-yellow'));
  assert.equal(expand.getAttribute('aria-expanded'), 'true');
  assert.ok(expand.getAttribute('aria-controls')?.includes('campus-bubble'));
  assertAbsent(screen.queryByRole('button', { name: '원래대로' }));
  fireEvent.click(expand);
  fireEvent.click(screen.getByRole('button', { name: '내 학교로 돌아가기' }));
  assert.ok(screen.getByRole('button', { name: '원래대로' }));
  fireEvent.click(screen.getByRole('button', { name: '원래대로' }));
  assert.ok(screen.getByRole('button', { name: '넓게 보기' }));
});

test('방문 접힘 중 다른 탭으로 이동하면 상단 바를 다시 표시한다', () => {
  mount();
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '지도' }));
  fireEvent.click(screen.getByRole('button', { name: '부산대학교 방문' }));
  for (const wrapper of document.querySelectorAll('.campus-collapse')) assertAbsent(wrapper.closest('[data-campus-animate="true"]'));
  fireEvent.click(screen.getByRole('button', { name: '넓게 보기' }));
  for (const wrapper of document.querySelectorAll('.campus-collapse')) assert.ok(wrapper.closest('[data-campus-animate="true"]'));
  fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '순위' }));
  assertAbsent(document.getElementById('campus-profile')?.closest('[data-campus-animate="true"]') ?? null);
  assert.equal(document.getElementById('campus-profile')?.dataset.hidden, 'false');
  assertAbsent(screen.queryByRole('button', { name: '원래대로' }));
});

test('방문에서 여유가 사라지면 포커스가 관전 프레임으로 이동한다', () => {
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
    mount();
    fireEvent.click(within(screen.getByRole('navigation', { name: '주요 메뉴' })).getByRole('button', { name: '지도' }));
    fireEvent.click(screen.getByRole('button', { name: '부산대학교 방문' }));
    screen.getByRole('button', { name: '넓게 보기' }).focus();
    height = 390;
    act(() => notify?.());
    assertAbsent(screen.queryByRole('button', { name: '넓게 보기' }));
    assertSameNode(document.activeElement, screen.getByRole('button', { name: /캠퍼스 \(관전 모드\)/ }));
  } finally { globalThis.ResizeObserver = original; }
});

test('한 줄 HUD는 점수 포맷과 순위 없음을 표시한다', () => {
  let navigations = 0;
  const props = { schoolName: '한양대학교', schoolInitial: '한', schoolId: SCHOOL_ID.hanyang, badgeColor: '#fff', score: 1234567, rank: 5, rankDelta: '▲2', onOpenRankings() { navigations++; } };
  const tree = (rank: number | null) => React.createElement(SharedImageProvider, null, React.createElement(CompactCampusHud, { ...props, rank }));
  const view = render(tree(5));
  const score = view.container.querySelector('.game-campus-score');
  assert.ok(score);
  assert.equal(score.textContent, '1,234,567점');
  assert.ok(score.classList.contains('font-press-start'));
  const rankButton = screen.getByRole('button', { name: /전국 5위/ });
  assert.ok(rankButton.classList.contains('plaque-yellow'));
  assert.ok(screen.getByTestId('rank-change'));
  assertAbsent(screen.queryByRole('button', { name: '원래대로' }));
  fireEvent.click(rankButton);
  assert.equal(navigations, 1);
  view.rerender(tree(null));
  assert.ok(screen.getByText('순위 없음'));
});

test('서버 학교 로고가 있으면 HUD 학교 배지에 글자 대신 그 로고를 보여 준다', () => {
  // given: 기본 로고가 없는 학교가 로고를 샀다
  const logoUrl = 'https://example.org/school-logo.png';
  const props = { schoolName: '새학교', schoolInitial: '새', schoolId: 999999 as never, schoolLogoUrl: logoUrl, rank: 1, rankDelta: null };
  const view = render(React.createElement(SharedImageProvider, null,
    React.createElement(TopHUD, { ...props, schoolBadgeColor: '#000', schoolRegion: '서울', schoolScore: 100, campusLevel: 1 }),
    React.createElement(CompactCampusHud, { ...props, badgeColor: '#000', score: 100, onOpenRankings() {} })));

  // then: 큰 HUD와 한 줄 HUD 모두 서버 로고를 쓴다
  const logos = within(view.container).getAllByRole('img', { name: '새학교 이미지' });
  assert.deepEqual(logos.map((image) => image.getAttribute('src')), [logoUrl, logoUrl]);
});
