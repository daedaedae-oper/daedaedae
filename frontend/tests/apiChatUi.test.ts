import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { ChatRoom } from '../src/api/chat';
import type { ChatCallbacks, ChatConnectionFactory } from '../src/api/chatConnection';
import type { MyInfo } from '../src/api/users';
import type { AllianceEntry } from '../src/components/ApiAllianceScreenPhone';
import { flush, message, page, success } from './helpers/chat';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
installDialogStub(dom.window);
const { render, screen, fireEvent, cleanup, waitFor, act, within } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { ApiError } = await import('../src/api/errors');
const { ApiChatBottomSheet } = await import('../src/components/ApiChatBottomSheet');
const { ApiCampusChatPreview } = await import('../src/components/ApiCampusChatPreview');
const clients: ReturnType<typeof createQueryClient>[] = [];
afterEach(async () => { cleanup(); await flush(); for (const client of clients.splice(0)) client.clear(); });
after(() => dom.window.close());
const CREATE = '연합 만들기', SEARCH = '가입할 연합 찾기';
function assertNoAllianceActions() {
  for (const name of [CREATE, SEARCH]) assertAbsent(screen.queryByRole('button', { name }));
}
const ME: MyInfo = { id: 5, nickname: '우리학생', email: 'student@example.ac.kr', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '한양대학교', logoUrl: null }, department: { id: 1, name: '공학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 0, totalAttackScore: 0 };

async function mount(options: { signedOut?: boolean; history?: (url: URL) => Response | Promise<Response>; words?: () => Response;
  alliance?: () => Response; embedded?: boolean; profile?: MyInfo } = {}) {
  const calls: string[] = [], sends: string[] = [], sentTo: string[] = [], callbacks: ChatCallbacks[] = [], rooms: ChatRoom[] = [];
  const destinations: AllianceEntry[] = [];
  let stopped = 0, login = 0;
  const api = createApiClient({ fetch: async (url) => {
    const parsed = new URL(String(url), 'http://localhost');
    calls.push(parsed.pathname + parsed.search);
    if (parsed.pathname === '/api/v1/users/me') return success(options.profile ?? ME);
    if (parsed.pathname === '/api/v1/forbidden-words') return options.words?.() ?? success({ words: ['바보', 'badword'] });
    if (parsed.pathname === '/api/v1/alliances/me') return options.alliance?.() ?? success(null);
    const profileOf = /^\/api\/v1\/users\/(\d+)\/profile$/.exec(parsed.pathname)?.[1];
    if (profileOf) return success({ id: Number(profileOf), nickname: '다른 학생', profileImageUrl: null, university: { id: 1, name: '한양대학교', logoUrl: null },
      department: { id: 8, name: '컴퓨터학과' }, clicker: { level: 2, clickPower: 20 }, totalContribScore: 1234, totalAttackScore: 567 });
    return options.history?.(parsed) ?? success(page([]));
  } });
  if (!options.signedOut) api.session.signIn('token');
  const query = createQueryClient();
  query.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } });
  clients.push(query);
  const factory: ChatConnectionFactory = (_api, room, events) => {
    callbacks.push(events);
    rooms.push(room);
    return { send: (value) => { sends.push(value); sentTo.push(`${room.kind}#${room.id}`); return true; }, stop: () => { stopped++; } };
  };
  const ui = render(React.createElement(ApiProvider, { client: api, queryClient: query,
    children: React.createElement(ApiChatBottomSheet, { connectionFactory: factory, onGoToLogin: () => login++, embedded: options.embedded,
      onOpenAlliance: (entry) => destinations.push(entry) }) }));
  if (!options.signedOut) {
    await waitFor(() => assert.equal(callbacks.length, 1));
    act(() => { callbacks[0].onStatus('connected'); callbacks[0].onReady(); });
    await waitFor(() => assert.equal((screen.getByLabelText('채팅 메시지') as HTMLTextAreaElement).disabled, false));
  }
  return { api, calls, sends, sentTo, callbacks, rooms, destinations, ui, counts: () => ({ stopped, login }) };
}

test('미리보기와 시트가 교내방을 공유하고 화면·문서 수명에 맞춰 해제한다', async () => {
  const callbacks: ChatCallbacks[] = []; let stops = 0;
  const api = createApiClient({ fetch: async (url) => String(url).includes('/users/me') ? success(ME) : success(page([1])) });
  api.session.signIn('token');
  const query = createQueryClient(); query.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } }); clients.push(query);
  const factory: ChatConnectionFactory = (_api, _room, events) => {
    callbacks.push(events); return { send: () => true, stop: () => { stops++; } };
  };
  const HarnessElement = () => {
    const [open, setOpen] = React.useState(false);
    const [active, setActive] = React.useState(true);
    return React.createElement(React.Fragment, null,
      React.createElement(ApiCampusChatPreview, { active, onClick: () => setOpen(true), connectionFactory: factory }),
      React.createElement('button', { onClick: () => setActive(!active) }, '캠퍼스 전환'),
      open && React.createElement(ApiChatBottomSheet, { onOpenAlliance: () => {}, onClose: () => setOpen(false), connectionFactory: factory }));
  };
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  try {
    const ui = render(React.createElement(ApiProvider, { client: api, queryClient: query, children: React.createElement(HarnessElement) }));
    await waitFor(() => assert.equal(callbacks.length, 1));
    const bar = () => screen.getByTitle('채팅창 열기');
    assert.match(bar().textContent ?? '', /교내 채팅:\s*열어서 대화하기/);
    assert.equal(bar().getAttribute('aria-live'), null);
    act(() => { callbacks[0].onStatus('connected'); callbacks[0].onReady(); });
    await waitFor(() => assert.match(bar().textContent ?? '', /학생:\s*메시지 1/));
    act(() => callbacks[0].onMessage(message(2, { nickname: '다른 학생', content: '첫 줄\n둘째 줄' })));
    assert.match(bar().textContent ?? '', /다른 학생:\s*첫 줄 둘째 줄/);
    fireEvent.click(bar());
    await within(await screen.findByRole('log', { name: '교내 메시지' })).findByText('첫 줄 둘째 줄');
    assert.equal(callbacks.length, 1);
    fireEvent.click(screen.getByRole('button', { name: '채팅창 닫기' }));
    assert.equal(stops, 0);
    fireEvent.click(screen.getByRole('button', { name: '캠퍼스 전환' }));
    assert.equal(stops, 1);
    assert.match(bar().textContent ?? '', /교내 채팅:\s*열어서 대화하기/);
    fireEvent.click(screen.getByRole('button', { name: '캠퍼스 전환' }));
    await waitFor(() => assert.equal(callbacks.length, 2));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => document.dispatchEvent(new dom.window.Event('visibilitychange')));
    assert.equal(stops, 2);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => document.dispatchEvent(new dom.window.Event('visibilitychange')));
    await waitFor(() => assert.equal(callbacks.length, 3));
    act(() => { api.session.signOut(); api.session.signIn('new token'); });
    assert.equal(stops, 3);
    await waitFor(() => assert.equal(callbacks.length, 4));
    assert.match(bar().textContent ?? '', /교내 채팅:\s*열어서 대화하기/);
    act(() => api.session.signOut());
    assert.equal(stops, 4);
    ui.unmount();
  } finally { Reflect.deleteProperty(document, 'visibilityState'); api.session.signOut(); }
});

test('미리보기는 빈 이력과 이력 오류에 기본 문구를 유지한다', async () => {
  const callbacks: ChatCallbacks[] = [];
  let failHistory = false;
  const api = createApiClient({ fetch: async (url) => {
    if (String(url).includes('/users/me')) return success(ME);
    return failHistory ? new Response(JSON.stringify({ code: 'ERROR', message: '이력 실패' }), { status: 500 }) : success(page([]));
  } });
  api.session.signIn('token');
  const query = createQueryClient(); query.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } }); clients.push(query);
  const factory: ChatConnectionFactory = (_api, _room, events) => {
    callbacks.push(events); return { send: () => true, stop: () => {} };
  };
  const ui = render(React.createElement(ApiProvider, { client: api, queryClient: query,
    children: React.createElement(ApiCampusChatPreview, { active: true, onClick: () => {}, connectionFactory: factory }) }));
  await waitFor(() => assert.equal(callbacks.length, 1));
  act(() => { callbacks[0].onStatus('connected'); callbacks[0].onReady(); });
  await flush();
  assert.match(screen.getByTitle('채팅창 열기').textContent ?? '', /교내 채팅:\s*열어서 대화하기/);
  failHistory = true;
  act(() => { callbacks[0].onStatus('reconnecting'); callbacks[0].onStatus('connected'); callbacks[0].onReady(); });
  await flush();
  assert.match(screen.getByTitle('채팅창 열기').textContent ?? '', /교내 채팅:\s*열어서 대화하기/);
  ui.unmount(); api.session.signOut();
});

test('로그인 전에는 REST/소켓을 열지 않고 로그인으로 안내한다', async () => {
  const f = await mount({ signedOut: true });
  screen.getByRole('heading', { name: '교내 채팅' });
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  screen.getByRole('heading', { name: '연합 채팅' });
  assertNoAllianceActions();
  assertAbsent(screen.queryByRole('button', { name: '금칙어' }));
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));
  assert.equal(f.counts().login, 1);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.callbacks, []);
});

test('내 정보 로딩 중에는 이름 없는 교내 제목을 표시한다', async () => {
  let finish!: (response: Response) => void;
  const api = createApiClient({ fetch: async () => new Promise<Response>((resolve) => { finish = resolve; }) });
  api.session.signIn('token');
  const query = createQueryClient(); query.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } }); clients.push(query);
  const ui = render(React.createElement(ApiProvider, { client: api, queryClient: query,
    children: React.createElement(ApiChatBottomSheet, { onOpenAlliance: () => {} }) }));
  screen.getByRole('heading', { name: '교내 채팅' });
  screen.getByText('내 학교 정보를 확인하는 중이에요.');
  await waitFor(() => assert.equal(typeof finish, 'function'));
  ui.unmount();
  await act(async () => { finish(success(ME)); await flush(); });
});

test('긴 학교 이름만 말줄임하고 채널명은 축소하지 않는다', async () => {
  const name = '아주 긴 이름을 가진 한양대학교 캠퍼스';
  await mount({ profile: { ...ME, university: { ...ME.university, name } } });
  const heading = screen.getByRole('heading', { name: `${name} · 교내 채팅` });
  const nameSpan = within(heading).getByText(name);
  assert.ok(nameSpan.classList.contains('min-w-0'));
  assert.ok(nameSpan.classList.contains('truncate'));
  const suffix = nameSpan.nextElementSibling;
  assert.ok(suffix);
  assert.ok(suffix.classList.contains('shrink-0'));
  assert.ok(suffix.classList.contains('whitespace-pre'));
  assert.equal(suffix.textContent, ' · 교내 채팅');
});

test('빈 학교 대화·서버 메시지만 표시하며 HTML과 금칙어 원문을 낙관적으로 렌더하지 않는다', async () => {
  const f = await mount();
  screen.getByText('아직 메시지가 없어요. 첫 대화를 시작해 보세요.');
  const input = screen.getByLabelText('채팅 메시지');
  fireEvent.change(input, { target: { value: 'badword' } });
  fireEvent.click(screen.getByRole('button', { name: '전송' }));
  assert.deepEqual(f.sends, ['badword']);
  assert.equal(screen.queryAllByTestId('chat-message').length, 0);
  act(() => f.callbacks[0].onMessage(message(1, { content: '** <script>문자열</script>' })));
  const bubble = screen.getByTestId('chat-message');
  assert.doesNotMatch(bubble.textContent ?? '', /KST|한양대학교/);
  assert.equal(screen.getByTestId('chat-connection').textContent, '');
  assert.equal(screen.getByTestId('chat-connection').getAttribute('role'), 'status');
  assertAbsent(screen.queryByText(/끊긴 연결은 최대 30초/));
  assert.match(bubble.textContent ?? '', /\*\* <script>문자열<\/script>/);
  assertAbsent(bubble.querySelector('script'));
  assert.equal(screen.queryAllByText('badword').length, 0);
  f.ui.unmount();
  assert.equal(f.counts().stopped, 1);
});

test('한글 IME와 Safari229·Shift+Enter는 보내지 않고 일반 Enter와 버튼은 한 번씩만 보낸다', async () => {
  const f = await mount();
  const input = screen.getByLabelText('채팅 메시지') as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: '안녕하세요' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
  assert.deepEqual(f.sends, []);
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
  assert.deepEqual(f.sends, ['안녕하세요']);
  assert.equal(input.value, '');
  fireEvent.change(input, { target: { value: '😀'.repeat(200) } });
  assert.equal(input.getAttribute('maxlength'), null);
  fireEvent.click(screen.getByRole('button', { name: '전송' }));
  assert.deepEqual(f.sends, ['안녕하세요', '😀'.repeat(200)]);
  fireEvent.change(input, { target: { value: '😀'.repeat(201) } });
  assert.equal(input.getAttribute('aria-invalid'), 'true');
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
  assert.equal(f.sends.length, 2);
  assert.equal(input.value, '😀'.repeat(201));
});

test('오류 큐는 메시지를 알리고 연결 중단은 전송을 막는다', async () => {
  const f = await mount();
  act(() => f.callbacks[0].onError(new ApiError({ kind: 'http', status: 429, code: 'CHAT_TOO_FREQUENT', serverMessage: '천천히 보내세요' })));
  assert.match(screen.getByRole('alert').textContent ?? '', /천천히 보내세요/);
  act(() => f.callbacks[0].onStatus('reconnecting'));
  assert.match(screen.getByTestId('chat-connection').textContent ?? '', /다시 연결하는 중/);
  screen.getByRole('button', { name: '다시 연결' });
  act(() => f.callbacks[0].onStatus('blocked'));
  assert.match(screen.getByTestId('chat-connection').textContent ?? '', /자동 연결을 멈췄어요/);
  screen.getByRole('button', { name: '다시 연결' });
  assert.equal((screen.getByLabelText('채팅 메시지') as HTMLTextAreaElement).disabled, true);
  assert.deepEqual(f.sends, []);
});

test('① PC 패널에서 연합 이력과 실시간 메시지를 볼 수 있다', async () => {
  const f = await mount({ embedded: true, alliance: () => success({ id: 9, name: '서울', totalScore: 0, status: 'ACTIVE', durationHours: 24, expiredAt: '2026-11-20T13:00:00+09:00' }) });
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await waitFor(() => assert.equal(f.callbacks.length, 2));
  act(() => { f.callbacks[1].onStatus('connected'); f.callbacks[1].onReady(); });
  await waitFor(() => assert.ok(f.calls.includes('/api/v1/chat/alliances/9/messages?size=20')));
  act(() => f.callbacks[1].onMessage(message(2, { roomId: 'ALLIANCE#9', content: '연합 실시간 인사' })));
  await screen.findByText('연합 실시간 인사');
  assertNoAllianceActions();
});

test('② PC 패널의 미가입 안내는 기존 생성과 검색 목적지로 이동만 한다', async () => {
  const f = await mount({ embedded: true });
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await screen.findByText('우리 학교가 속한 연합이 없어요. 연합을 만들거나 가입이 승인되면 연합 채팅을 이용할 수 있어요.');
  assert.ok(screen.getByRole('button', { name: CREATE }).classList.contains('plaque-forest'));
  assert.ok(screen.getByRole('button', { name: SEARCH }).classList.contains('plaque-parchment'));
  const reads = [...f.calls];
  for (const name of [CREATE, SEARCH]) fireEvent.click(screen.getByRole('button', { name }));
  assert.deepEqual(f.destinations, ['create', 'search']);
  assert.deepEqual(f.calls, reads);
  assert.deepEqual(f.sends, []);
  assert.equal(f.rooms.length, 1);
});

test('③ PC 패널에는 닫기 버튼이 없다', async () => {
  await mount({ embedded: true });
  assertAbsent(screen.queryByRole('button', { name: '채팅창 닫기' }));
});

test('④ PC 패널에는 우리 학교 채팅 문구가 없다', async () => {
  await mount({ embedded: true });
  assertAbsent(screen.queryByText('우리 학교 채팅'));
});

test('연합 탭은 처음 열 때 내 연합을 조회하고, 소속 연합이 없으면 안내만 보이며 소켓을 열지 않는다', async () => {
  let failure = true;
  const f = await mount({ alliance: () => failure ? new Response(JSON.stringify({ code: 'COMMON_INTERNAL_ERROR', message: '연합 조회 실패' }), { status: 500 }) : success(null) });
  assert.ok(!f.calls.includes('/api/v1/alliances/me'), '교내 채팅만 쓰면 연합을 조회하지 않는다');
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await waitFor(() => assert.match(screen.getByRole('alert').textContent ?? '', /연합 조회 실패/));
  screen.getByRole('heading', { name: '연합 채팅' });
  assertNoAllianceActions();
  failure = false;
  fireEvent.click(screen.getByRole('button', { name: '연합 다시 확인' }));
  await screen.findByText('우리 학교가 속한 연합이 없어요. 연합을 만들거나 가입이 승인되면 연합 채팅을 이용할 수 있어요.');
  screen.getByRole('heading', { name: '연합 채팅' });
  assertAbsent(screen.queryByRole('textbox'));
  assert.equal(f.callbacks.length, 1, '연합이 없으면 연합 소켓을 만들지 않는다');
});

test('남의 메시지에만 아바타를 띄운다: 교내 채팅은 개인 프로필 이미지, 없으면 학교 로고, 연합 채팅은 늘 보낸 학교 로고', async () => {
  const HY = 'https://cdn.example/hanyang.png';
  const f = await mount({ profile: { ...ME, university: { ...ME.university, logoUrl: HY } },
    alliance: () => success({ id: 9, name: '서울', totalScore: 0, status: 'ACTIVE', durationHours: 24, expiredAt: '2026-11-20T13:00:00+09:00' }) });
  act(() => {
    f.callbacks[0].onMessage(message(1, { userId: 7, content: '프로필 있음', profileImageUrl: 'https://cdn.example/me.png', universityLogoUrl: HY }));
    f.callbacks[0].onMessage(message(2, { userId: 7, content: '프로필 없음', profileImageUrl: null, universityLogoUrl: HY }));
    // 이전 서버는 이미지 필드를 보내지 않는다: 교내방이라 내 학교 로고로 대신한다
    f.callbacks[0].onMessage(message(3, { userId: 7, content: '필드 없음' }));
    f.callbacks[0].onMessage(message(6, { content: '내 메시지', profileImageUrl: 'https://cdn.example/me.png', universityLogoUrl: HY }));
  });
  const schoolLog = screen.getByRole('log', { name: '교내 메시지' });
  const avatarOf = (log: HTMLElement, text: string) => {
    const row = within(log).getByText(text).closest('li')!;
    const avatar = within(row).getByTestId('chat-avatar');
    return { kind: avatar.dataset.avatar, src: avatar.querySelector('img')?.getAttribute('src') ?? null };
  };
  assert.deepEqual(avatarOf(schoolLog, '프로필 있음'), { kind: 'profile', src: 'https://cdn.example/me.png' });
  assert.deepEqual(avatarOf(schoolLog, '프로필 없음'), { kind: 'school', src: HY });
  assert.deepEqual(avatarOf(schoolLog, '필드 없음'), { kind: 'school', src: HY });
  assertAbsent(within(within(schoolLog).getByText('내 메시지').closest('li')!).queryByTestId('chat-avatar'));
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await waitFor(() => assert.equal(f.callbacks.length, 2));
  act(() => { f.callbacks[1].onStatus('connected'); f.callbacks[1].onReady(); });
  const allianceLog = await screen.findByRole('log', { name: '연합 메시지' });
  act(() => {
    f.callbacks[1].onMessage(message(4, { userId: 7, roomId: 'ALLIANCE#9', universityName: '연세대학교', content: '연합 프로필',
      profileImageUrl: 'https://cdn.example/yonsei-student.png', universityLogoUrl: 'https://cdn.example/yonsei.png' }));
    f.callbacks[1].onMessage(message(5, { userId: 7, roomId: 'ALLIANCE#9', universityName: '연세대학교', content: '연합 로고 없음' }));
  });
  assert.deepEqual(avatarOf(allianceLog, '연합 프로필'), { kind: 'school', src: 'https://cdn.example/yonsei.png' }, '연합방은 개인 프로필 대신 학교 로고');
  assert.deepEqual(avatarOf(allianceLog, '연합 로고 없음'), { kind: 'none', src: null }, '다른 학교 로고를 내 학교 것으로 대신하지 않는다');
  assert.equal(within(within(allianceLog).getByText('연합 로고 없음').closest('li')!).getByRole('img', { hidden: true }).textContent, '연');
});

test('채팅 닉네임을 누르면 학생 정보 모달이 열리고, 닫으면 닉네임으로 초점이 돌아간다', async () => {
  const f = await mount();
  act(() => f.callbacks[0].onMessage(message(1, { userId: 7, nickname: '다른 학생', content: '안녕' })));
  const trigger = screen.getByRole('button', { name: '다른 학생 학생 정보 보기' });
  trigger.focus(); fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: '학생 정보' });
  const card = await within(dialog).findByRole('region', { name: '다른 학생 학생 정보' });
  for (const text of ['컴퓨터학과', 'Lv.2', '1,234점']) within(card).getByText(text);
  assert.ok(f.calls.includes('/api/v1/users/7/profile'));
  fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
  assertAbsent(screen.queryByRole('dialog', { name: '학생 정보' })); assertSameNode(document.activeElement, trigger);
  screen.getByText('안녕');
});

test('연합 탭은 연합 방 소켓·이력을 따로 열고, 탭을 오가도 두 방의 메시지와 전송 대상이 섞이지 않는다', async () => {
  const f = await mount({ alliance: () => success({ id: 9, name: '서울', totalScore: 0, status: 'ACTIVE', durationHours: 24, expiredAt: '2026-11-20T13:00:00+09:00' }) });
  screen.getByRole('heading', { name: '한양대학교 · 교내 채팅' });
  const schoolNotice = screen.getByText('욕설·비방은 서버가 가려요.');
  assert.doesNotMatch(schoolNotice.textContent ?? '', /한양대학교|KST/);
  const toUnion = screen.getByRole('button', { name: '연합 채널로 전환' });
  assert.equal(toUnion.textContent, '연합 채널');
  assert.ok(toUnion.classList.contains('plaque-yellow'));
  assert.ok(toUnion.querySelector('svg[aria-hidden="true"]'));
  assertAbsent(screen.queryByRole('button', { name: '금칙어' }));
  act(() => f.callbacks[0].onMessage(message(1, { content: '교내 인사' })));
  fireEvent.change(screen.getByRole('textbox', { name: '채팅 메시지' }), { target: { value: '교내에게' } });
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await waitFor(() => assert.equal(f.callbacks.length, 2));
  await screen.findByRole('heading', { name: '서울 · 연합 채팅' });
  const toSchool = screen.getByRole('button', { name: '교내 채널로 전환' });
  assert.equal(toSchool.textContent, '교내 채널');
  assert.ok(toSchool.classList.contains('plaque-yellow'));
  assert.deepEqual(f.rooms, [{ kind: 'university', id: 1 }, { kind: 'alliance', id: 9 }]);
  act(() => { f.callbacks[1].onStatus('connected'); f.callbacks[1].onReady(); });
  await waitFor(() => assert.ok(f.calls.includes('/api/v1/chat/alliances/9/messages?size=20')));
  const unionNotice = screen.getByText(/까지 · 욕설·비방은 서버가 가려요\.$/);
  assert.doesNotMatch(unionNotice.textContent ?? '', /서울|KST/);
  const allianceLog = screen.getByRole('log', { name: '연합 메시지' });
  act(() => f.callbacks[1].onMessage(message(2, { roomId: 'ALLIANCE#9', universityName: '연세대학교', content: '연합 인사' })));
  within(allianceLog).getByText('연합 인사');
  const allianceMessage = within(allianceLog).getByTestId('chat-message');
  assert.match(allianceMessage.textContent ?? '', /\(연세대학교\)/);
  assert.doesNotMatch(allianceMessage.textContent ?? '', /KST/);
  assert.equal(within(allianceLog).queryAllByText('교내 인사').length, 0);
  // getByRole skips the hidden school panel; both panels stay mounted so their sockets survive tab switches.
  const input = screen.getByRole('textbox', { name: '채팅 메시지' }) as HTMLTextAreaElement;
  await waitFor(() => assert.equal(input.disabled, false));
  fireEvent.change(input, { target: { value: '연합에게' } });
  assert.equal(input.value, '연합에게');
  fireEvent.click(screen.getByRole('button', { name: '전송' }));
  fireEvent.click(screen.getByRole('button', { name: /교내 채널로 전환/ }));
  screen.getByRole('heading', { name: '한양대학교 · 교내 채팅' });
  assert.equal((screen.getByRole('textbox', { name: '채팅 메시지' }) as HTMLTextAreaElement).value, '교내에게');
  fireEvent.click(screen.getByRole('button', { name: '전송' }));
  assert.deepEqual(f.sentTo, ['alliance#9', 'university#1']);
  assert.deepEqual(f.sends, ['연합에게', '교내에게']);
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  assert.equal(f.callbacks.length, 2, '탭을 다시 열어도 연합 소켓을 새로 만들지 않는다');
  f.ui.unmount();
  assert.equal(f.counts().stopped, 2, '시트를 닫으면 두 방의 소켓을 모두 닫는다');
});

test('숨긴 연합 채팅은 폴링하지 않고, 다시 열면 바뀐 소속으로 방을 교체한다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let allianceId = 9;
  const expiry = new Date(Date.now() + 3_600_000).toISOString();
  const f = await mount({ alliance: () => success({ id: allianceId, name: `연합 ${allianceId}`, totalScore: 0,
    status: 'ACTIVE', durationHours: 24, expiredAt: expiry }) });
  const reads = () => f.calls.filter((path) => path === '/api/v1/alliances/me').length;
  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await waitFor(() => assert.equal(f.rooms.at(-1)?.id, 9));
  await screen.findByRole('heading', { name: '연합 9 · 연합 채팅' });
  fireEvent.click(screen.getByRole('button', { name: /교내 채널로 전환/ }));
  allianceId = 10;
  await act(async () => { t.mock.timers.tick(30_000); });
  assert.equal(reads(), 1);
  assert.equal(f.counts().stopped, 0);

  fireEvent.click(screen.getByRole('button', { name: /연합 채널로 전환/ }));
  await waitFor(() => assert.deepEqual(f.rooms, [{ kind: 'university', id: 1 }, { kind: 'alliance', id: 9 }, { kind: 'alliance', id: 10 }]));
  await screen.findByRole('heading', { name: '연합 10 · 연합 채팅' });
  assert.equal(reads(), 2);
  assert.equal(f.counts().stopped, 1, '기존 연합 소켓만 닫는다');
});

test('과거 prepend와 동시 live append가 있어도 보고 있던 메시지의 위치를 지킨다', async (t) => {
  let finish!: (value: Response) => void;
  const f = await mount({ history: (url) => url.searchParams.has('cursor') ? new Promise((resolve) => { finish = resolve; })
    : success(page(Array.from({ length: 20 }, (_, i) => 40 - i), true)) });
  const viewport = screen.getByTestId('chat-history');
  Object.defineProperty(viewport, 'scrollHeight', { get: () => screen.getAllByTestId('chat-message').length * 100 });
  Object.defineProperty(viewport, 'clientHeight', { value: 200 });
  const rect = (top: number, height = 100) => ({ x: 0, y: top, width: 300, height, top, bottom: top + height, left: 0, right: 300, toJSON() {} });
  t.mock.method(dom.window.HTMLElement.prototype, 'getBoundingClientRect', function (this: HTMLElement) {
    if (this === viewport) return rect(0, 200);
    const nodes = [...viewport.querySelectorAll('[data-message-id]')];
    return rect(nodes.indexOf(this) * 100 - viewport.scrollTop);
  });
  viewport.scrollTop = 150;
  fireEvent.scroll(viewport);
  fireEvent.click(within(viewport).getByRole('button', { name: '이전 메시지 20개 불러오기' }));
  await act(async () => { await flush(); });
  act(() => f.callbacks[0].onMessage(message(41)));
  assert.equal(viewport.scrollTop, 150, '새 메시지가 와도 과거 읽기를 끌어내리지 않는다');
  await act(async () => { finish(success(page(Array.from({ length: 20 }, (_, i) => 20 - i)))); await flush(); });
  assert.equal(viewport.scrollTop, 2150, '기존 메시지22의 화면 내 위치를 보존한다');
  assert.equal(screen.getAllByTestId('chat-message').length, 41);
  assertAbsent(screen.queryByRole('button', { name: '이전 메시지 20개 불러오기' }));
  fireEvent.click(screen.getByRole('button', { name: '최신 메시지로' }));
  assert.equal(viewport.scrollTop, 4100);
});
