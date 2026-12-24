import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, test } from 'node:test';
import React from 'react';
import { JSDOM } from 'jsdom';
import type { MyInfo } from '../src/api/users';
import { assertAbsent, assertSameNode } from './helpers/domAssert';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true });
for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true }))
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
const { render, screen, cleanup, fireEvent, waitFor, act, within } = await import('@testing-library/react');
const { SchoolActionDropdown, SchoolActionItems, computeDropdownPosition } = await import('../src/components/SchoolActionMenu');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { userKeys } = await import('../src/api/users');
const clients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => { cleanup(); for (const client of clients.splice(0)) { for (const mutation of client.getMutationCache().getAll()) mutation.destroy(); client.clear(); } document.body.replaceChildren(); });
after(() => dom.window.close());

const ME: MyInfo = { id: 10, nickname: '학생', email: 'a@example.test', role: 'USER', status: 'ACTIVE', profileImageUrl: null,
  university: { id: 1, name: '내 학교', logoUrl: null }, department: { id: 7, name: '학과' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 30, totalAttackScore: 0 };
const school = { id: 4, name: '대상 학교', score: 1234, isMine: false };
const alliance = { id: 20, name: '테스트 연합', status: 'ACTIVE', joinable: true };
const ok = (data: unknown) => new Response(JSON.stringify({ code: 'SUCCESS', message: '성공', data }), { status: 200 });
const fail = (status: number, code = 'ERROR', message = '실패') => new Response(JSON.stringify({ code, message, data: null }), { status });
type Options = { own?: unknown; target?: unknown; signedIn?: boolean; enabled?: boolean; isMine?: boolean; source?: 'mock' | 'api';
  me?: MyInfo | null; failMe?: boolean; failAlliance?: boolean; write?: () => Promise<Response>; dropdown?: boolean; visitBlocked?: string };
function mount(options: Options = {}) {
  const calls: string[] = []; const visits: number[] = []; let closes = 0; let logins = 0; let failMe = options.failMe; let failAlliance = options.failAlliance;
  const anchor = document.createElement('button'); anchor.textContent = '앵커'; document.body.append(anchor);
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = new URL(String(input), 'http://localhost').pathname; calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (path.endsWith('/users/me')) { if (failMe) { failMe = false; return fail(400); } return ok(options.me ?? ME); }
    if (init?.method === 'POST') return options.write ? options.write() : ok({ id: 12, allianceId: 20, universityId: 4, status: 'PENDING' });
    if (path.endsWith('/universities/4/alliance') && failAlliance) { failAlliance = false; return fail(404); }
    if (path.endsWith('/alliance')) return ok(path.endsWith('/universities/1/alliance') ? options.own ?? null : options.target ?? null);
    throw new Error(`Unexpected ${path}`);
  }) as typeof fetch });
  const queryClient = createQueryClient(); clients.push(queryClient);
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false, gcTime: Infinity } });
  if (options.signedIn !== false) { client.session.signIn('member-a'); if (!options.failMe && options.me !== null) queryClient.setQueryData(userKeys.me, options.me ?? ME); }
  const navigation = { school: { ...school, isMine: options.isMine ?? false }, source: options.source ?? 'api' as const,
    allianceActionsEnabled: options.enabled ?? true, visitBlocked: options.visitBlocked, onVisitSchool: (id: number) => visits.push(id), onGoToLogin: () => { logins++; } };
  const view = options.dropdown ? React.createElement(SchoolActionDropdown, { ...navigation, anchorEl: anchor, open: true, onClose: () => { closes++; } })
    : React.createElement(SchoolActionItems, { ...navigation, variant: 'accordion' });
  render(React.createElement(ApiProvider, { client, queryClient, children: view }));
  return { anchor, calls, visits, get closes() { return closes; }, get logins() { return logins; } };
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const bothDisabled = () => { assert.equal(button('연합 가입 신청').disabled, true); assert.equal(button('연합 초대').disabled, true); };

test('위치 계산은 선호 방향, 반전과 좌우 화면 경계를 지킨다', () => {
  const viewport = { width: 375, height: 667 }; const panel = { width: 260, height: 220 };
  assert.equal(computeDropdownPosition({ left: 100, top: 100, bottom: 130, width: 40 }, panel, viewport).placement, 'bottom');
  assert.equal(computeDropdownPosition({ left: 100, top: 600, bottom: 630, width: 40 }, panel, viewport).placement, 'top');
  assert.equal(computeDropdownPosition({ left: 100, top: 400, bottom: 430, width: 40 }, panel, viewport, 'top').placement, 'top');
  assert.equal(computeDropdownPosition({ left: 100, top: 30, bottom: 60, width: 40 }, panel, viewport, 'top').placement, 'bottom');
  for (const left of [-30, 350]) {
    const position = computeDropdownPosition({ left, top: 200, bottom: 240, width: 40 }, panel, viewport);
    assert.ok(position.left >= 8 && position.left + position.maxWidth <= viewport.width - 8);
  }
});

test('포탈은 region과 일반 버튼을 쓰고 Escape 및 바깥 포인터로 닫힌다', () => {
  const f = mount({ source: 'mock', dropdown: true });
  const region = screen.getByRole('region', { name: '대상 학교 학교 메뉴' });
  assertSameNode(region.parentElement, document.body);
  assert.equal(region.classList.contains('pixel-plaque'), false);
  assertAbsent(within(region).queryByRole('menu')); assert.equal(within(region).queryAllByRole('menuitem').length, 0);
  assert.equal(within(region).getByText('1,234점').textContent, '1,234점');
  for (const name of ['캠퍼스 방문', '연합 가입 신청', '연합 초대']) assert.equal(within(region).getByRole('button', { name }).querySelector('svg')?.getAttribute('aria-hidden'), 'true');
  fireEvent.pointerDown(f.anchor); assert.equal(f.closes, 0);
  fireEvent.pointerDown(region); assert.equal(f.closes, 0);
  fireEvent.keyDown(document, { key: 'Escape' }); assert.equal(f.closes, 1); assertSameNode(document.activeElement, f.anchor);
  fireEvent.pointerDown(document.body); assert.equal(f.closes, 2);
});

test('목업, 내 학교, 비로그인과 기능 미배포는 각각 안내한다', () => {
  for (const [options, text] of [
    [{ source: 'mock' as const }, '목업에서는 연합 요청을 보낼 수 없어요.'],
    [{ isMine: true }, '내 학교에는 연합 요청을 보낼 수 없어요.'],
    [{ signedIn: false }, '연합 기능을 이용하려면 로그인해 주세요.'],
    [{ enabled: false }, '연합 기능을 사용할 수 없어요.'],
  ] as const) {
    const f = mount(options); screen.getByText(text); bothDisabled();
    if ('signedIn' in options) { fireEvent.click(button('로그인')); assert.equal(f.logins, 1); }
    fireEvent.click(button('캠퍼스 방문')); assert.deepEqual(f.visits, [4]); cleanup();
  }
});

test('방문 차단과 조회된 내 학교 및 비활성 회원 상태를 표시한다', async () => {
  mount({ visitBlocked: '방문할 수 없어요.' });
  assert.equal(button('캠퍼스 방문').disabled, true); screen.getByText('방문할 수 없어요.'); cleanup();
  mount({ me: { ...ME, university: { ...ME.university, id: 4 } } });
  screen.getByText('내 학교에는 연합 요청을 보낼 수 없어요.'); bothDisabled(); cleanup();
  mount({ me: { ...ME, status: 'SUSPENDED' } });
  screen.getByText('활동 중인 회원만 연합 기능을 이용할 수 있어요.'); bothDisabled();
});

test('내 학교 조회 오류와 연합 조회 오류는 재시도할 수 있다', async () => {
  mount({ me: null, failMe: true }); await screen.findByText('내 학교를 확인하지 못했어요.'); bothDisabled();
  fireEvent.click(button('다시 시도')); await screen.findByText('두 학교 모두 연합에 소속되어 있지 않아요.'); cleanup();
  mount({ target: { ...alliance, joinable: false }, failAlliance: true }); await screen.findByRole('alert'); bothDisabled();
  fireEvent.click(button('연합 정보 다시 시도')); await screen.findByText('연합 정원이 찼어요.'); bothDisabled();
});

for (const [own, target, text] of [
  [alliance, alliance, '두 학교가 이미 연합에 소속되어 있어요.'],
  [null, null, '두 학교 모두 연합에 소속되어 있지 않아요.'],
  [null, { ...alliance, status: 'IN_MATCH' }, '대결 중인 연합에는 지금 요청할 수 없어요.'],
  [null, { ...alliance, status: 'EXPIRED' }, '만료된 연합에는 요청할 수 없어요.'],
  [null, { ...alliance, joinable: false }, '연합 정원이 찼어요.'],
] as const) test(`연합 불가: ${text}`, async () => { mount({ own, target }); await screen.findByText(text); bothDisabled(); });

for (const kind of ['apply', 'invite'] as const) test(`${kind} 확인·취소·전송 중 잠금·성공`, async () => {
  let resolve!: (value: Response) => void;
  const pending = new Promise<Response>(r => { resolve = r; });
  const f = mount({ dropdown: true, own: kind === 'invite' ? alliance : null, target: kind === 'apply' ? alliance : null, write: () => pending });
  const name = kind === 'invite' ? '연합 초대' : '연합 가입 신청';
  const other = kind === 'invite' ? '연합 가입 신청' : '연합 초대';
  await waitFor(() => assert.equal(button(name).disabled, false)); assert.equal(button(other).disabled, true);
  const action = button(name); fireEvent.click(action); assertSameNode(document.activeElement, button('취소'));
  fireEvent.click(button('취소')); assertSameNode(document.activeElement, action);
  fireEvent.click(action); fireEvent.click(button(kind === 'invite' ? '초대 보내기' : '가입 신청 보내기'));
  await screen.findByText('연합 요청을 보내는 중이에요.');
  assert.equal(button('캠퍼스 방문').disabled, true); fireEvent.click(button('캠퍼스 방문'));
  fireEvent.keyDown(document, { key: 'Escape' }); fireEvent.pointerDown(document.body); assert.equal(f.closes, 0); assert.deepEqual(f.visits, []);
  await act(async () => { resolve(ok({ id: 12, allianceId: 20, universityId: 4, status: 'PENDING' })); });
  assert.equal((await screen.findByRole('status')).textContent, kind === 'invite' ? '연합 초대를 보냈어요.' : '연합 가입 신청을 보냈어요.');
  assert.equal(f.calls.filter(call => call.startsWith('POST ')).length, 1);
});

test('HTTP 오류는 alert이며 성공이 아니다', async () => {
  mount({ own: alliance, write: async () => fail(409, 'ALLY_APPLICATION_PENDING') });
  await waitFor(() => assert.equal(button('연합 초대').disabled, false));
  fireEvent.click(button('연합 초대')); fireEvent.click(button('초대 보내기'));
  assert.match((await screen.findByRole('alert')).textContent ?? '', /이미 대기 중인/); assertAbsent(screen.queryByRole('status'));
});

test('앵커가 제거된 뒤 resize는 드롭다운을 닫는다', () => {
  const f = mount({ source: 'mock', dropdown: true });
  f.anchor.remove(); fireEvent.resize(window); assert.equal(f.closes, 1);
});

test('색상과 버튼 크기 CSS 계약', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
  const disabled = css.match(/\.school-action-item:disabled\s*\{([^}]*)\}/)?.[1] ?? '';
  for (const color of ['#e0e0e0', '#444444', '#777777']) assert.ok(disabled.includes(color));
  assert.match(css, /\.school-action-item\s*\{[^}]*min-block-size:\s*44px/);
  assert.match(css, /\.school-action-panel\s*\{[^}]*background-color:\s*#fdf5df/);
});
