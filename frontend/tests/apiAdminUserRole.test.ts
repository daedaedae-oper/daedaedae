// Admin role management (plan .agents/01-PLAN/261226-1856-admin_role_management.md):
// grant/revoke ADMIN after a fresh public profile lookup and explicit confirmation.
import assert from 'node:assert/strict';
import { readJava } from './helpers/javaSource';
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
  HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  IS_REACT_ACT_ENVIRONMENT: true,
})) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const { render, screen, fireEvent, cleanup, waitFor, within, act } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { parseUserRoleTarget, parseUserStatusTarget } = await import('../src/api/admin');
const { userKeys } = await import('../src/api/users');
const { AdminScreenPhone } = await import('../src/components/AdminScreenPhone');
const { SCHOOL_ID } = await import('../src/data/schoolIds');
const { assertAbsent } = await import('./helpers/domAssert');
type MyInfo = import('../src/api/users').MyInfo;
type UserProfile = import('../src/api/users').UserProfile;

const queryClients: Array<ReturnType<typeof createQueryClient>> = [];
afterEach(() => {
  cleanup();
  for (const client of queryClients.splice(0)) {
    // MutationCache.clear() keeps each mutation's 5-minute gc timer alive, so node would not exit; destroy() cancels it.
    for (const mutation of client.getMutationCache().getAll()) mutation.destroy();
    client.clear();
  }
});
after(() => { assets.deregister(); dom.window.close(); });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { code: 'SUCCESS', message: '요청이 성공했습니다.', data });
const fail = (status: number, code: string, message = '실패') => json(status, { code, message, data: null });

const ADMIN: MyInfo = {
  id: 1, nickname: '운영자', email: 'admin@hanyang.ac.kr', role: 'ADMIN', status: 'ACTIVE', profileImageUrl: null,
  university: { id: SCHOOL_ID.hanyang, name: '한양대학교', logoUrl: null }, department: { id: 11, name: '컴퓨터소프트웨어학부' },
  clicker: { level: 1, clickPower: 1, nextLevelRequiredScore: 10 }, totalContribScore: 0, totalAttackScore: 0,
};

const profileOf = (id: number, overrides: Partial<UserProfile> = {}): UserProfile => ({
  id,
  nickname: '새내기',
  profileImageUrl: null,
  university: { id: SCHOOL_ID.hanyang, name: '한양대학교', logoUrl: null },
  department: { id: 12, name: '전자공학부' },
  clicker: { level: 2, clickPower: 5 },
  totalContribScore: 120,
  totalAttackScore: 15,
  ...overrides,
});

interface Call { route: string; body: unknown }
type Handler = (call: Call) => Response | Promise<Response> | undefined;

function mount({ handle, retryQueries = true, cachedProfile }: {
  handle?: Handler;
  retryQueries?: boolean;
  cachedProfile?: UserProfile;
} = {}) {
  const calls: Call[] = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const call = { route: `${init?.method ?? 'GET'} ${url.pathname}`, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const custom = handle?.(call);
    if (custom) return await custom;
    if (call.route === 'GET /api/v1/users/me') return ok(ADMIN);
    if (call.route === 'GET /api/v1/admin/supports') return ok({ items: [], page: 0, size: 1, totalCount: 0, hasNext: false });
    const getProfile = /^GET \/api\/v1\/users\/(\d+)\/profile$/.exec(call.route);
    if (getProfile) return ok(profileOf(Number(getProfile[1])));
    const patch = /^PATCH \/api\/v1\/admin\/users\/(\d+)\/role$/.exec(call.route);
    if (patch) return ok({ userId: Number(patch[1]), role: (call.body as { role: string }).role });
    throw new Error(`Unexpected ${call.route}`);
  }) as typeof fetch });
  client.session.signIn('access-1');
  const queryClient = createQueryClient();
  if (!retryQueries) {
    queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  }
  if (cachedProfile) queryClient.setQueryData(userKeys.profile(cachedProfile.id), cachedProfile);
  queryClients.push(queryClient);
  render(React.createElement(ApiProvider, { client, queryClient, children:
    React.createElement(AdminScreenPhone, { onBack: () => undefined, onGoToLogin: () => undefined, schoolName: { value: 'default', onChange: () => undefined } }) }));
  return { calls, queryClient };
}

const patches = (calls: Call[]) => calls.filter(({ route }) => route.startsWith('PATCH ')).map(({ route, body }) => [route, body]);
const profileGets = (calls: Call[], userId: number) => calls.filter(({ route }) => route === `GET /api/v1/users/${userId}/profile`);

async function openRoles() {
  await screen.findByTestId('admin-pending-count');
  fireEvent.click(screen.getByRole('button', { name: /^관리자 지정·해제/ }));
  await screen.findByRole('heading', { name: '관리자 지정·해제' });
}
const typeId = (value: string) => fireEvent.change(screen.getByLabelText('회원 ID'), { target: { value } });
const pick = (label: string) => fireEvent.click(screen.getByRole('radio', { name: label }));
const next = () => fireEvent.click(screen.getByRole('button', { name: '다음' }));

test('관리자 지정: 프로필 확인 뒤에만 PATCH {role: ADMIN}을 한 번 보내고 입력을 비운다', async () => {
  const f = mount();
  await openRoles();
  screen.getByText('회원 ID는 그 회원의 내 정보 화면에서 볼 수 있어요.');
  typeId(' 42 ');
  pick('관리자로 지정');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm).findByText('새내기');
  within(confirm).getByText('42');
  within(confirm).getByText('한양대학교');
  within(confirm).getByText('전자공학부');
  within(confirm).getByText('그 회원은 바로 로그아웃되고, 다시 로그인하면 관리자 기능을 쓸 수 있어요.');
  within(confirm).getByText('여러 사람이 함께 쓰는 계정은 지정하지 마세요.');
  assert.deepEqual(patches(f.calls), [], '확인 전에는 보내지 않는다');
  fireEvent.click(within(confirm).getByRole('button', { name: '지정하기' }));
  await waitFor(() => assert.equal(screen.getByTestId('admin-user-role-done').textContent, '회원 #42 (새내기): 관리자로 지정됨'));
  assert.equal(screen.getByTestId('admin-user-role-done').getAttribute('role'), 'status');
  assert.deepEqual(patches(f.calls), [['PATCH /api/v1/admin/users/42/role', { role: 'ADMIN' }]]);
  assertAbsent(screen.queryByRole('group', { name: '권한 변경 확인' }));
  assertAbsent(screen.queryByRole('region', { name: '이 화면에서 바꾼 기록' }));
  assert.equal((screen.getByLabelText('회원 ID') as HTMLInputElement).value, '');
  assert.equal((screen.getByRole('radio', { name: '관리자로 지정' }) as HTMLInputElement).checked, false);
  assert.equal((screen.getByRole('radio', { name: '관리자에서 해제' }) as HTMLInputElement).checked, false);
});

test('관리자 해제: 프로필 확인 뒤에만 PATCH {role: USER}를 한 번 보내고 공용 계정 주의 문구는 보이지 않는다', async () => {
  const f = mount();
  await openRoles();
  typeId('42');
  pick('관리자에서 해제');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm).findByText('새내기');
  within(confirm).getByText('한양대학교');
  within(confirm).getByText('전자공학부');
  within(confirm).getByText('그 회원은 바로 로그아웃되고, 관리자 기능을 쓸 수 없어요.');
  assertAbsent(within(confirm).queryByText('여러 사람이 함께 쓰는 계정은 지정하지 마세요.'));
  assert.deepEqual(patches(f.calls), []);
  fireEvent.click(within(confirm).getByRole('button', { name: '해제하기' }));
  await waitFor(() => assert.equal(screen.getByTestId('admin-user-role-done').textContent, '회원 #42 (새내기): 관리자에서 해제됨'));
  assert.deepEqual(patches(f.calls), [['PATCH /api/v1/admin/users/42/role', { role: 'USER' }]]);
});

test('프로필 조회 중에는 실행 버튼이 비활성이고 캐시에 예전 프로필이 있어도 새로 조회한다', async () => {
  let finish!: (response: Response) => void;
  const f = mount({
    cachedProfile: profileOf(42, { nickname: '예전닉네임' }),
    handle: ({ route }) => route === 'GET /api/v1/users/42/profile' ? new Promise((resolve) => { finish = resolve; }) : undefined,
  });
  await openRoles();
  typeId('42');
  pick('관리자로 지정');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  const execute = within(confirm).getByRole('button', { name: '지정하기' }) as HTMLButtonElement;
  assert.equal(execute.disabled, true);
  assertAbsent(within(confirm).queryByText(/예전닉네임/));
  within(confirm).getByRole('status');
  fireEvent.click(execute);
  assert.deepEqual(patches(f.calls), []);
  assert.equal(profileGets(f.calls, 42).length, 1);

  await act(async () => finish(ok(profileOf(42, { nickname: '바뀐닉네임' }))));
  await within(confirm).findByText('바뀐닉네임');
  assert.equal((within(confirm).getByRole('button', { name: '지정하기' }) as HTMLButtonElement).disabled, false);
});

test('프로필 조회 404면 안내하고 실행할 수 없으며, 500이면 다시 조회로 복구할 수 있다', async () => {
  let mode: '404' | '500' | '200' = '404';
  const f = mount({
    retryQueries: false,
    handle: ({ route }) => {
      if (route !== 'GET /api/v1/users/42/profile') return undefined;
      if (mode === '404') return fail(404, 'USER_NOT_FOUND', '회원을 찾을 수 없습니다.');
      if (mode === '500') return fail(500, 'COMMON_INTERNAL_ERROR', '서버 오류');
      return ok(profileOf(42, { nickname: '복구됨' }));
    },
  });
  await openRoles();
  typeId('42');
  pick('관리자로 지정');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm).findByText('회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.');
  assert.equal((within(confirm).getByRole('button', { name: '지정하기' }) as HTMLButtonElement).disabled, true);
  assertAbsent(within(confirm).queryByRole('button', { name: '다시 조회' }));
  fireEvent.click(within(confirm).getByRole('button', { name: '지정하기' }));
  assert.deepEqual(patches(f.calls), []);

  fireEvent.click(within(confirm).getByRole('button', { name: '취소' }));
  mode = '500';
  next();
  const confirmRetry = await screen.findByRole('group', { name: '권한 변경 확인' });
  const retryButton = await within(confirmRetry).findByRole('button', { name: '다시 조회' });
  assert.equal((within(confirmRetry).getByRole('button', { name: '지정하기' }) as HTMLButtonElement).disabled, true);
  assert.deepEqual(patches(f.calls), []);

  mode = '200';
  fireEvent.click(retryButton);
  await within(confirmRetry).findByText('복구됨');
  assert.equal((within(confirmRetry).getByRole('button', { name: '지정하기' }) as HTMLButtonElement).disabled, false);
});

test('취소하면 보내지 않고, 처리 중에는 실행·취소가 모두 비활성이고 PATCH는 한 번만 나간다', async () => {
  let finishPatch!: (response: Response) => void;
  const f = mount({
    handle: ({ route }) => route === 'PATCH /api/v1/admin/users/42/role' ? new Promise((resolve) => { finishPatch = resolve; }) : undefined,
  });
  await openRoles();
  typeId('42');
  pick('관리자로 지정');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm).findByText('새내기');
  fireEvent.click(within(confirm).getByRole('button', { name: '취소' }));
  assert.deepEqual(patches(f.calls), []);

  next();
  const confirm2 = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm2).findByText('새내기');
  const submit = within(confirm2).getByRole('button', { name: '지정하기' });
  fireEvent.click(submit);
  const pendingButton = await within(confirm2).findByRole('button', { name: '바꾸는 중…' }) as HTMLButtonElement;
  const cancelButton = within(confirm2).getByRole('button', { name: '취소' }) as HTMLButtonElement;
  assert.equal(pendingButton.disabled, true);
  assert.equal(cancelButton.disabled, true);
  fireEvent.click(pendingButton);
  assert.equal(patches(f.calls).length, 1);
  await act(async () => finishPatch(ok({ userId: 42, role: 'ADMIN' })));
  await screen.findByTestId('admin-user-role-done');
});

test('빈 ID·잘못된 ID·내 ID·권한 미선택은 보내지 않고 안내한다', async () => {
  const f = mount();
  await openRoles();
  pick('관리자로 지정');
  next();
  assert.equal((await screen.findByRole('alert')).textContent, '회원 ID를 입력해 주세요.');
  for (const value of ['0', '-3', '1.5', 'abc', '99999999999999999999']) {
    typeId(value);
    next();
    assert.equal((await screen.findByRole('alert')).textContent, '회원 ID는 1 이상의 정수로 입력해 주세요.', value);
    assert.equal(screen.getByLabelText('회원 ID').getAttribute('aria-invalid'), 'true');
  }
  typeId(String(ADMIN.id));
  next();
  assert.equal((await screen.findByRole('alert')).textContent, '내 계정의 권한은 바꿀 수 없어요.');
  assert.deepEqual(patches(f.calls), []);

  cleanup();
  const f2 = mount();
  await openRoles();
  typeId('5');
  next();
  assert.equal((await screen.findByRole('alert')).textContent, '바꿀 권한을 골라 주세요.');
  assert.equal(screen.getByLabelText('회원 ID').getAttribute('aria-invalid'), 'false');
  assert.deepEqual(patches(f2.calls), []);
});

test('PATCH 404와 400은 확인 단계에 남아 안내하고 다시 시도할 수 있다', async () => {
  let reply: () => Response = () => fail(404, 'USER_NOT_FOUND', '회원을 찾을 수 없습니다.');
  const f = mount({ handle: ({ route }) => route.startsWith('PATCH ') ? reply() : undefined });
  await openRoles();
  typeId('42');
  pick('관리자로 지정');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm).findByText('새내기');
  fireEvent.click(within(confirm).getByRole('button', { name: '지정하기' }));
  assert.equal((await within(confirm).findByRole('alert')).textContent, '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.');

  reply = () => fail(400, 'COMMON_INVALID_INPUT', '입력값이 올바르지 않습니다.');
  fireEvent.click(within(confirm).getByRole('button', { name: '지정하기' }));
  await waitFor(() => assert.match(within(confirm).getByRole('alert').textContent ?? '', /^권한을 바꾸지 못했어요\./));
  assertAbsent(screen.queryByTestId('admin-user-role-done'));
  assert.equal(patches(f.calls).length, 2);
});

test('PATCH 403이면 권한 안내를 보이고 내 정보를 다시 읽는다', async () => {
  const f = mount({ handle: ({ route }) => route.startsWith('PATCH ') ? fail(403, 'COMMON_FORBIDDEN', '권한이 없습니다.') : undefined });
  await openRoles();
  typeId('9');
  pick('관리자로 지정');
  next();
  const confirm = await screen.findByRole('group', { name: '권한 변경 확인' });
  await within(confirm).findByText('새내기');
  fireEvent.click(within(confirm).getByRole('button', { name: '지정하기' }));
  await screen.findByTestId('admin-forbidden');
  await waitFor(() => assert.equal(f.calls.filter(({ route }) => route === 'GET /api/v1/users/me').length, 2));
});

test('parseUserRoleTarget은 상태 대상 규칙을 재사용하되 본인 안내 문구만 다르다', () => {
  assert.deepEqual(parseUserRoleTarget(' 12 ', 1), { userId: 12 });
  assert.deepEqual(parseUserRoleTarget('1', 1), { problem: '내 계정의 권한은 바꿀 수 없어요.' });
  assert.deepEqual(parseUserStatusTarget('1', 1), { problem: '내 계정의 상태는 바꿀 수 없어요.' });
  for (const value of ['', ' ']) assert.deepEqual(parseUserRoleTarget(value, 1), { problem: '회원 ID를 입력해 주세요.' });
  for (const value of ['0', '+3', '1e3', '9007199254740993']) {
    assert.deepEqual(parseUserRoleTarget(value, 1), { problem: '회원 ID는 1 이상의 정수로 입력해 주세요.' }, value);
  }
});

test('계약 센서: 관리자 권한 변경 API·DTO·Role 값이 바뀌면 화면을 다시 확인한다', () => {
  const main = new URL('../../src/main/java/com/back/nbe1214finalsour/', import.meta.url);
  const read = (path: string) => readJava(new URL(path, main));
  const fix = 'admin.ts 타입과 AdminUserRolePanel 화면을 백엔드 계약에 맞춰 고친 뒤 이 센서를 갱신하세요.';
  const controller = read('domain/user/controller/AdminUserController.java');
  assert.match(controller, /@RequestMapping\("\/api\/v1\/admin\/users"\)/, fix);
  assert.match(controller, /@PatchMapping\("\/\{userId\}\/role"\)/, fix);
  assert.match(read('domain/user/dto/AdminUserRoleRequest.java'), /record AdminUserRoleRequest\(\s*@NotNull Role role\)/, fix);
  assert.match(read('domain/user/dto/AdminUserRoleResponse.java'), /record AdminUserRoleResponse\(\s*Long userId,\s*Role role\)/, fix);
  assert.match(read('global/security/Role.java'), /USER,[\s\S]*ADMIN\s*\}/, fix);
  assert.match(read('global/exception/ErrorCode.java'), /USER_NOT_FOUND\(HttpStatus\.NOT_FOUND, "USER_NOT_FOUND"/, fix);
});
