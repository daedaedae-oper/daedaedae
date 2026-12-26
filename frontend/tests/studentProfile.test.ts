import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import React from 'react';
import { JSDOM } from 'jsdom';
import { installDialogStub } from './helpers/dialogStub';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
installDialogStub(dom.window);
const { render, screen, fireEvent, waitFor, cleanup, act, within } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const { ApiGuestbookBottomSheet } = await import('../src/components/ApiGuestbookBottomSheet');
const me = { id: 30, nickname: '나', email: 'private@example.test', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '우리학교', logoUrl: null }, department: { id: 7, name: '학과' },
  clicker: { level: 1, clickPower: 10, nextLevelRequiredScore: 100 }, totalContribScore: 100, totalAttackScore: 7 };
const profile = { id: 42, nickname: '학생', profileImageUrl: null, university: { id: 2, name: '방문학교', logoUrl: null },
  department: { id: 8, name: '컴퓨터학과' }, clicker: { level: 2, clickPower: 20 }, totalContribScore: 1234, totalAttackScore: 567 };
const rows = [42, null].map((userId, i) => ({ id: i + 1, content: `응원${i}`, likeCount: 0, likedByMe: false,
  author: { userId, nickname: userId ? '학생' : '탈퇴학생', universityName: '방문학교' }, createdAt: '2030-01-01T00:00:00Z' }));
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '', data }), { status: 200 });
const fail = (status: number) => new Response(JSON.stringify({ code: status === 404 ? 'USER_NOT_FOUND' : 'COMMON_INTERNAL_ERROR', message: '오류 발생', data: null }), { status });
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) client.clear(); });
after(() => dom.window.close());
function mount(options: { signedIn?: boolean; login?: boolean; response?: () => Promise<Response> } = {}) {
  const paths: string[] = []; let navigated = 0;
  const client = createApiClient({ fetch: (async (input) => {
    const path = new URL(String(input), 'http://localhost').pathname;
    if (path.endsWith('/guestbooks')) return ok({ items: rows, nextCursor: null, hasNext: false });
    if (path.endsWith('/users/me')) return ok(me);
    paths.push(path); return options.response ? options.response() : ok(profile);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  queryClient.setDefaultOptions({ queries: { retry: false, staleTime: 10_000 }, mutations: { retry: false } });
  if (options.signedIn !== false) { client.session.signIn('token'); queryClient.setQueryData(userKeys.me, me); }
  render(React.createElement(ApiProvider, { client, queryClient, children: React.createElement(ApiGuestbookBottomSheet,
    { universityId: 2, schoolName: '방문학교', onGoToLogin: options.login === false ? undefined : () => { navigated++; } }) }));
  return { paths, navigated: () => navigated };
}

test('프로필은 누를 때만 요청하고 로딩 후 비공개 필드 없는 카드와 초점 복귀', async () => {
  let finish!: (response: Response) => void;
  const f = mount({ response: () => new Promise((resolve) => { finish = resolve; }) });
  await screen.findByText('응원0'); assert.deepEqual(f.paths, []);
  const trigger = screen.getByRole('button', { name: '학생 학생 정보 보기' });
  assertAbsent(screen.queryByRole('button', { name: /탈퇴학생 학생 정보 보기/ }));
  trigger.focus(); fireEvent.click(trigger);
  const dialog = await screen.findByRole('dialog', { name: '학생 정보' });
  within(dialog).getByRole('status'); assert.deepEqual(f.paths, ['/api/v1/users/42/profile']);
  await act(async () => finish(ok(profile)));
  const card = await screen.findByRole('region', { name: '학생 학생 정보' });
  for (const text of ['학생', '방문학교', '컴퓨터학과', 'Lv.2', '1,234점', '567점']) within(card).getByText(text);
  assert.doesNotMatch(card.textContent ?? '', /클릭당/);
  assert.doesNotMatch(card.textContent ?? '', /학교 이메일|private@example/);
  assertAbsent(within(card).queryByTestId('my-info-id'));
  assert.doesNotMatch(card.textContent ?? '', /회원 ID/);
  // 닫기는 모달 오른쪽 위 모서리의 갈색 배경·테두리 X 버튼 하나뿐이다
  const close = within(dialog).getByRole('button', { name: '닫기' });
  assertSameNode(close.parentElement, dialog);
  assert.ok(close.classList.contains('absolute') && close.classList.contains('right-2') && close.classList.contains('top-1'));
  const box = within(close).getByTestId('close-box');
  assert.ok(box.classList.contains('bg-[#8b5327]') && box.classList.contains('border-2'), '갈색 배경과 테두리');
  assert.equal(close.textContent, ''); assert.ok(close.querySelector('svg[aria-hidden="true"]'));
  fireEvent.click(close);
  assertAbsent(screen.queryByRole('dialog', { name: '학생 정보' })); assertSameNode(document.activeElement, trigger);
});

test('404 안내는 재시도 없고 500은 다시 시도해 복구한다', async () => {
  let attempt = 0; const f = mount({ response: async () => ++attempt === 1 ? fail(404) : attempt === 2 ? fail(500) : ok(profile) });
  await screen.findByText('응원0'); const trigger = screen.getByRole('button', { name: '학생 학생 정보 보기' });
  fireEvent.click(trigger); await screen.findByText('탈퇴했거나 찾을 수 없는 학생이에요.');
  assertAbsent(screen.queryByRole('button', { name: '다시 시도' })); assert.equal(f.paths.length, 1);
  fireEvent.click(screen.getByRole('button', { name: '닫기' })); fireEvent.click(trigger);
  await screen.findByRole('button', { name: '다시 시도' }); fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
  await screen.findByRole('region', { name: '학생 학생 정보' }); assert.equal(f.paths.length, 3);
});

test('cancel로 닫으면 초점을 복원한다', async () => {
  mount(); await screen.findByText('응원0'); const trigger = screen.getByRole('button', { name: '학생 학생 정보 보기' });
  trigger.focus(); fireEvent.click(trigger); const dialog = await screen.findByRole('dialog', { name: '학생 정보' });
  fireEvent(dialog, new dom.window.Event('cancel', { bubbles: true, cancelable: true }));
  await waitFor(() => assertAbsent(screen.queryByRole('dialog', { name: '학생 정보' })));
  assertSameNode(document.activeElement, trigger);
});

test('모달 바깥(배경)을 누르면 닫히고, 모달 안의 빈 곳을 누르면 그대로다', async () => {
  mount(); await screen.findByText('응원0'); const trigger = screen.getByRole('button', { name: '학생 학생 정보 보기' });
  trigger.focus(); fireEvent.click(trigger); const dialog = await screen.findByRole('dialog', { name: '학생 정보' });
  dialog.getBoundingClientRect = () => ({ x: 100, y: 100, left: 100, top: 100, right: 400, bottom: 400, width: 300, height: 300, toJSON() {} });
  // 모달의 여백(패딩)을 누르면 대상은 dialog지만 상자 안이라 닫히지 않는다
  fireEvent.click(dialog, { clientX: 105, clientY: 105 });
  assertSameNode(screen.getByRole('dialog', { name: '학생 정보' }), dialog);
  // 상자 안 내용을 눌러도 닫히지 않는다
  fireEvent.click(within(dialog).getByRole('heading', { name: '학생 정보' }), { clientX: 10, clientY: 10 });
  assertSameNode(screen.getByRole('dialog', { name: '학생 정보' }), dialog);
  // 배경(::backdrop)을 누르면 대상은 dialog이고 상자 밖 좌표다
  fireEvent.click(dialog, { clientX: 20, clientY: 20 });
  await waitFor(() => assertAbsent(screen.queryByRole('dialog', { name: '학생 정보' })));
  assertSameNode(document.activeElement, trigger);
  screen.getByText('응원0');
});

test('비로그인 안내는 요청 없이 로그인 이동하며 로그인 콜백이 없으면 버튼도 없다', async () => {
  const f = mount({ signedIn: false }); await screen.findByText('응원0'); fireEvent.click(screen.getByRole('button', { name: '학생 학생 정보 보기' }));
  const dialog = await screen.findByRole('dialog', { name: '학생 정보' }); within(dialog).getByText('로그인하면 학생 정보를 볼 수 있어요.');
  assert.deepEqual(f.paths, []); fireEvent.click(within(dialog).getByRole('button', { name: '로그인' })); assert.equal(f.navigated(), 1);
  cleanup(); mount({ signedIn: false, login: false }); await screen.findByText('응원0'); fireEvent.click(screen.getByRole('button', { name: '학생 학생 정보 보기' }));
  const other = await screen.findByRole('dialog', { name: '학생 정보' }); assertAbsent(within(other).queryByRole('button', { name: '로그인' }));
});
