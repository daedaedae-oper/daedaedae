// SCRUM-174: member status change (suspend, ban, lift) and the abuse ranking. The server revokes a suspended member's
// session; the frontend only has to send the right PATCH after an explicit confirmation.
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

const { render, screen, fireEvent, cleanup, waitFor, within } = await import('@testing-library/react');
const { ApiProvider } = await import('../src/api/ApiProvider');
const { createApiClient } = await import('../src/api/client');
const { createQueryClient } = await import('../src/api/queryClient');
const { parseUserStatusTarget } = await import('../src/api/admin');
const { AdminScreenPhone } = await import('../src/components/AdminScreenPhone');
const { SCHOOL_ID } = await import('../src/data/schoolIds');
const { assertAbsent } = await import('./helpers/domAssert');
type MyInfo = import('../src/api/users').MyInfo;
type AbuseRankingItem = import('../src/api/admin').AbuseRankingItem;
type AdminUserStatusResponse = import('../src/api/admin').AdminUserStatusResponse;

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

interface Call { route: string; search: URLSearchParams; body: unknown }
type Handler = (call: Call) => Response | undefined;

/** 2027-01-02 15:00 in Korea. */
const UNTIL = '2027-01-02T06:00:00Z';

/** `status`: members already suspended; anyone else is ACTIVE at version 0. The returned map is the server's state. */
function mount({ ranking = [], status = [], handle }: { ranking?: AbuseRankingItem[]; status?: AdminUserStatusResponse[]; handle?: Handler } = {}) {
  const calls: Call[] = [];
  const members = new Map(status.map((member) => [member.userId, member]));
  const client = createApiClient({ fetch: (async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const call = { route: `${init?.method ?? 'GET'} ${url.pathname}`, search: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const custom = handle?.(call);
    if (custom) return custom;
    if (call.route === 'GET /api/v1/users/me') return ok(ADMIN);
    if (call.route === 'GET /api/v1/admin/supports') return ok({ items: [], page: 0, size: 1, totalCount: 0, hasNext: false });
    if (call.route === 'GET /api/v1/admin/abuse-rankings') {
      const page = Number(url.searchParams.get('page'));
      const size = Number(url.searchParams.get('size'));
      return ok({ content: ranking.slice(page * size, page * size + size), page, size, totalElements: ranking.length, hasNext: (page + 1) * size < ranking.length });
    }
    const profile = /^GET \/api\/v1\/users\/(\d+)\/profile$/.exec(call.route);
    if (profile) return ok({ ...ADMIN, id: Number(profile[1]), nickname: '클릭왕' });
    const user = /^(GET|PATCH) \/api\/v1\/admin\/users\/(\d+)\/status$/.exec(call.route);
    if (user) {
      const userId = Number(user[2]);
      const now = members.get(userId) ?? { userId, status: 'ACTIVE', suspendedUntil: null, reason: null, version: 0 };
      if (user[1] === 'GET') return ok(now);
      const body = call.body as import('../src/api/admin').AdminUserStatusRequest;
      if (body.version !== now.version) return fail(409, 'USER_STATUS_CONFLICT', '회원 상태가 그 사이 바뀌었습니다.');
      const changed = { userId, status: body.status, suspendedUntil: body.status === 'SUSPENDED' ? UNTIL : null, reason: body.reason ?? null, version: now.version + 1 };
      members.set(userId, changed);
      return ok(changed);
    }
    throw new Error(`Unexpected ${call.route}`);
  }) as typeof fetch });
  client.session.signIn('access-1');
  const queryClient = createQueryClient();
  queryClients.push(queryClient);
  render(React.createElement(ApiProvider, { client, queryClient, children:
    React.createElement(AdminScreenPhone, { onBack: () => undefined, onGoToLogin: () => undefined, schoolName: { value: 'default', onChange: () => undefined } }) }));
  return { calls, members };
}
const patches = (calls: Call[]) => calls.filter(({ route }) => route.startsWith('PATCH ')).map(({ route, body }) => [route, body]);
const rank = (position: number, userId: number, nickname: string | null, abuseCount: number): AbuseRankingItem => ({ rank: position, userId, nickname, abuseCount });

async function open(menu: '회원 정지·해제' | '어뷰징 순위') {
  await screen.findByTestId('admin-pending-count');
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${menu}`) }));
  await screen.findByRole('heading', { name: menu });
}
const typeId = (value: string) => fireEvent.change(screen.getByLabelText('회원 ID'), { target: { value } });
const pick = (label: string) => fireEvent.click(screen.getByRole('radio', { name: label }));
const next = () => fireEvent.click(screen.getByRole('button', { name: '다음' }));
const lookUp = () => fireEvent.click(screen.getByRole('button', { name: '조회' }));
const writeReason = (value: string) => fireEvent.change(screen.getByLabelText(/^정지 사유/), { target: { value } });
const current = async () => (await screen.findByTestId('admin-user-current')).textContent ?? '';
async function openMember(userId: string) {
  await open('회원 정지·해제');
  typeId(userId);
  lookUp();
  await current();
}
async function confirmSuspension(reason = '욕설') {
  pick('기간 정지');
  writeReason(reason);
  next();
  return screen.findByRole('group', { name: '상태 변경 확인' });
}

test('기간 정지: 회원을 조회하고 확인을 거쳐서만 일수·사유·version을 보내고 결과를 보인다', async () => {
  const f = mount();
  await openMember(' 42 ');
  assert.match(await current(), /회원 #42 \(클릭왕\)소속한양대학교 컴퓨터소프트웨어학부현재 상태정상$/);
  assertAbsent(screen.queryByRole('radio', { name: '해제' }));
  pick('기간 정지');
  pick('3일');
  writeReason(' 욕설 ');
  next();
  const confirm = await screen.findByRole('group', { name: '상태 변경 확인' });
  within(confirm).getByText('회원 #42 (클릭왕)을(를) 3일 동안 정지할까요?');
  within(confirm).getByText(/바로 로그아웃돼요/);
  assert.deepEqual(patches(f.calls), [], '확인 전에는 보내지 않는다');
  assert.equal((screen.getByLabelText('회원 ID') as HTMLInputElement).disabled, true, '확인 중에는 대상을 바꿀 수 없다');
  fireEvent.click(within(confirm).getByRole('button', { name: '정지하기' }));
  await waitFor(() => assert.equal(screen.getByTestId('admin-user-status-done').textContent, '회원 #42 (클릭왕): 2027년 1월 2일 15:00까지 정지'));
  assert.deepEqual(patches(f.calls), [['PATCH /api/v1/admin/users/42/status', { status: 'SUSPENDED', version: 0, days: 3, reason: '욕설' }]]);
  assertAbsent(screen.queryByRole('group', { name: '상태 변경 확인' }));
  assert.match(await current(), /현재 상태2027년 1월 2일 15:00까지 정지정지 사유욕설$/);
});

test('취소하면 보내지 않고, 영구 정지·해제는 일수 없이 새 version으로 보내며 기록을 최근 순으로 남긴다', async () => {
  const f = mount();
  await openMember('7');
  pick('영구 정지');
  writeReason('매크로');
  next();
  fireEvent.click(await screen.findByRole('button', { name: '취소' }));
  assert.deepEqual(patches(f.calls), []);
  next();
  fireEvent.click(await screen.findByRole('button', { name: '영구 정지하기' }));
  await screen.findByTestId('admin-user-status-done');
  pick('해제');
  assertAbsent(screen.queryByLabelText(/^정지 사유/));
  next();
  fireEvent.click(await screen.findByRole('button', { name: '해제하기' }));
  await waitFor(() => assert.equal(screen.getByTestId('admin-user-status-done').textContent, '회원 #7 (클릭왕): 정상'));
  assert.deepEqual(patches(f.calls).map(([, body]) => body), [{ status: 'BANNED', version: 0, reason: '매크로' }, { status: 'ACTIVE', version: 1 }]);
  const log = screen.getByRole('region', { name: '이 화면에서 바꾼 기록' });
  assert.deepEqual([...log.querySelectorAll('li')].map((item) => item.textContent), ['회원 #7 (클릭왕): 정상', '회원 #7 (클릭왕): 영구 정지']);
});

test('409: 다른 관리자가 먼저 바꿨으면 덮지 않고 최신 상태와 안내를 보이며, 입력은 남는다', async () => {
  const f = mount();
  await openMember('8');
  const confirm = await confirmSuspension('도배');
  f.members.set(8, { userId: 8, status: 'BANNED', suspendedUntil: null, reason: '매크로', version: 1 });
  fireEvent.click(within(confirm).getByRole('button', { name: '정지하기' }));
  assert.match((await screen.findByRole('alert')).textContent ?? '', /그 사이 회원 상태가 바뀌어서 적용하지 않았어요/);
  await waitFor(() => assert.match(screen.getByTestId('admin-user-current').textContent ?? '', /현재 상태영구 정지정지 사유매크로$/));
  assertAbsent(screen.queryByRole('group', { name: '상태 변경 확인' }));
  assertAbsent(screen.queryByTestId('admin-user-status-done'));
  assert.equal(f.members.get(8)?.status, 'BANNED');
  assert.equal((screen.getByLabelText(/^정지 사유/) as HTMLTextAreaElement).value, '도배');
  next();
  fireEvent.click(await screen.findByRole('button', { name: '정지하기' }));
  await screen.findByTestId('admin-user-status-done');
  assert.deepEqual(patches(f.calls).map(([, body]) => (body as { version: number }).version), [0, 1], '다시 하면 최신 version을 보낸다');
});

test('빈 ID·정수가 아닌 ID·내 ID는 조회하지 않고 안내한다', async () => {
  const f = mount();
  await open('회원 정지·해제');
  lookUp();
  assert.equal((await screen.findByRole('alert')).textContent, '회원 ID를 입력해 주세요.');
  for (const value of ['0', '-3', '1.5', 'abc', '99999999999999999999']) {
    typeId(value);
    lookUp();
    assert.equal((await screen.findByRole('alert')).textContent, '회원 ID는 1 이상의 정수로 입력해 주세요.', value);
    assert.equal(screen.getByLabelText('회원 ID').getAttribute('aria-invalid'), 'true');
  }
  typeId(String(ADMIN.id));
  lookUp();
  assert.equal((await screen.findByRole('alert')).textContent, '내 계정의 상태는 바꿀 수 없어요.');
  assert.deepEqual(f.calls.filter(({ route }) => /admin\/users/.test(route)), []);
});

test('상태·기간·사유가 빠지거나 범위를 벗어나면 확인으로 넘어가지 않는다', async () => {
  const f = mount();
  await openMember('5');
  const problem = async () => (await screen.findByRole('alert')).textContent;
  next();
  assert.equal(await problem(), '바꿀 상태를 골라 주세요.');
  pick('기간 정지');
  pick('직접 입력');
  writeReason('도배');
  const days = screen.getByLabelText('정지 일수 (1~365)');
  for (const value of ['', '0', '366', '1.5', '-1', '일주일']) {
    fireEvent.change(days, { target: { value } });
    next();
    assert.equal(await problem(), '정지 기간은 1일부터 365일까지 입력해 주세요.', value);
    assert.equal(days.getAttribute('aria-invalid'), 'true');
  }
  fireEvent.change(days, { target: { value: '365' } });
  writeReason('  ');
  next();
  assert.equal(await problem(), '정지 사유를 입력해 주세요.');
  writeReason('도배');
  next();
  await screen.findByText('회원 #5 (클릭왕)을(를) 365일 동안 정지할까요?');
  assert.deepEqual(patches(f.calls), []);
});

test('없는 회원과 조회 실패를 구분해 안내하고, 다시 조회할 수 있다', async () => {
  let reply: () => Response | undefined = () => fail(404, 'USER_NOT_FOUND', '회원을 찾을 수 없습니다.');
  mount({ handle: ({ route }) => route === 'GET /api/v1/admin/users/404/status' ? reply() : undefined });
  await open('회원 정지·해제');
  typeId('404');
  lookUp();
  assert.equal((await screen.findByRole('alert')).textContent, '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.');
  assertAbsent(screen.queryByRole('form', { name: '회원 상태 변경' }));
  reply = () => fail(400, 'COMMON_INVALID_INPUT', '입력값이 올바르지 않습니다.');
  lookUp();
  await waitFor(() => assert.match(screen.getByRole('alert').textContent ?? '', /^회원을 조회하지 못했어요\./));
  reply = () => undefined;
  lookUp();
  assert.match(await current(), /현재 상태정상$/);
});

test('변경이 404나 400이면 확인 단계에 남아 안내하고, 다시 시도할 수 있다', async () => {
  let reply: () => Response = () => fail(404, 'USER_NOT_FOUND', '회원을 찾을 수 없습니다.');
  const f = mount({ handle: ({ route }) => route.startsWith('PATCH ') ? reply() : undefined });
  await openMember('9');
  fireEvent.click(within(await confirmSuspension()).getByRole('button', { name: '정지하기' }));
  assert.equal((await screen.findByRole('alert')).textContent, '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.');
  reply = () => fail(400, 'COMMON_INVALID_INPUT', '입력값이 올바르지 않습니다.');
  fireEvent.click(screen.getByRole('button', { name: '정지하기' }));
  await waitFor(() => assert.match(screen.getByRole('alert').textContent ?? '', /^상태를 바꾸지 못했어요\./));
  assertAbsent(screen.queryByTestId('admin-user-status-done'));
  assert.equal(patches(f.calls).length, 2);
});

test('상태 변경이 403이면 권한 안내를 보이고 내 정보를 다시 읽는다', async () => {
  const f = mount({ handle: ({ route }) => route.startsWith('PATCH ') ? fail(403, 'COMMON_FORBIDDEN', '권한이 없습니다.') : undefined });
  await openMember('9');
  fireEvent.click(within(await confirmSuspension()).getByRole('button', { name: '정지하기' }));
  await screen.findByTestId('admin-forbidden');
  await waitFor(() => assert.equal(f.calls.filter(({ route }) => route === 'GET /api/v1/users/me').length, 2));
});

test('어뷰징 순위: 20명씩 보이고, 닉네임이 없으면 알 수 없는 회원으로 표시한다', async () => {
  const ranking = Array.from({ length: 23 }, (_, index) => rank(index + 1, 100 + index, index === 1 ? null : `회원${index + 1}`, 1000 - index));
  const f = mount({ ranking });
  await open('어뷰징 순위');
  await waitFor(() => assert.equal(screen.getAllByTestId('admin-abuse-row').length, 20));
  const second = screen.getAllByTestId('admin-abuse-row')[1];
  within(second).getByText('2위 · 알 수 없는 회원');
  within(second).getByText('회원 #101 · 부정행위 999회');
  screen.getByText('1페이지 · 전체 23명');
  fireEvent.click(screen.getByRole('button', { name: '다음 페이지' }));
  await waitFor(() => assert.equal(screen.getAllByTestId('admin-abuse-row').length, 3));
  assert.deepEqual(f.calls.filter(({ route }) => route === 'GET /api/v1/admin/abuse-rankings').map(({ search }) => search.toString()),
    ['page=0&size=20', 'page=1&size=20']);
});

test('순위가 비면 최근 3일 기록이 없다고 보인다', async () => {
  mount();
  await open('어뷰징 순위');
  await screen.findByText('최근 3일 동안 기록된 부정행위가 없어요.');
});

test('순위의 상태 변경은 그 회원을 바로 조회해 열고, 뒤로가기는 순위로 돌아간다', async () => {
  const f = mount({ ranking: [rank(1, 55, '클릭왕', 30)] });
  await open('어뷰징 순위');
  fireEvent.click(await screen.findByRole('button', { name: '회원 #55 (클릭왕) 상태 변경' }));
  await screen.findByRole('heading', { name: '회원 정지·해제' });
  assert.equal((screen.getByLabelText('회원 ID') as HTMLInputElement).value, '55');
  assert.match(await current(), /회원 #55 \(클릭왕\)/);
  fireEvent.click(within(await confirmSuspension()).getByRole('button', { name: '정지하기' }));
  await screen.findByTestId('admin-user-status-done');
  assert.deepEqual(patches(f.calls), [['PATCH /api/v1/admin/users/55/status', { status: 'SUSPENDED', version: 0, days: 7, reason: '욕설' }]]);
  fireEvent.click(screen.getByRole('button', { name: '어뷰징 순위로 돌아가기' }));
  await screen.findByRole('heading', { name: '어뷰징 순위' });
});

test('어뷰징 순위가 403이면 권한 안내를 보인다', async () => {
  mount({ handle: ({ route }) => route === 'GET /api/v1/admin/abuse-rankings' ? fail(403, 'COMMON_FORBIDDEN', '권한이 없습니다.') : undefined });
  await open('어뷰징 순위');
  await screen.findByTestId('admin-forbidden');
});

test('parseUserStatusTarget은 양의 안전한 정수만 받고 관리자 자신을 거른다', () => {
  assert.deepEqual(parseUserStatusTarget(' 12 ', 1), { userId: 12 });
  assert.deepEqual(parseUserStatusTarget('1', 1), { problem: '내 계정의 상태는 바꿀 수 없어요.' });
  for (const value of ['', ' ']) assert.deepEqual(parseUserStatusTarget(value, 1), { problem: '회원 ID를 입력해 주세요.' });
  for (const value of ['0', '+3', '1e3', '9007199254740993', '٣']) {
    assert.deepEqual(parseUserStatusTarget(value, 1), { problem: '회원 ID는 1 이상의 정수로 입력해 주세요.' }, value);
  }
});

test('계약 센서: 회원 상태 변경과 어뷰징 순위 계약이 바뀌면 화면을 다시 확인한다', () => {
  const main = new URL('../../src/main/java/com/back/nbe1214finalsour/', import.meta.url);
  const read = (path: string) => readJava(new URL(path, main));
  const fix = 'admin.ts 타입과 AdminUsersPanel 화면을 백엔드 계약에 맞춰 고친 뒤 이 센서를 갱신하세요.';
  const users = read('domain/user/controller/AdminUserController.java');
  assert.match(users, /@RequestMapping\("\/api\/v1\/admin\/users"\)/, fix);
  assert.match(users, /@PatchMapping\("\/\{userId\}\/status"\)/, fix);
  assert.match(users, /@GetMapping\("\/\{userId\}\/status"\)/, fix);
  assert.match(read('domain/user/dto/AdminUserStatusRequest.java'),
    /record AdminUserStatusRequest\(\s*@NotNull UserStatus status,\s*@Min\(1\) @Max\(365\) Integer days,\s*@Size\(max = 500\) String reason,\s*@NotNull Long version\)/, fix);
  assert.match(read('domain/user/dto/AdminUserStatusResponse.java'),
    /record AdminUserStatusResponse\(\s*Long userId,\s*UserStatus status,\s*OffsetDateTime suspendedUntil,\s*String reason,\s*long version\)/, fix);
  assert.match(read('global/exception/ErrorCode.java'), /USER_STATUS_CONFLICT\(HttpStatus\.CONFLICT, "USER_STATUS_CONFLICT"/, fix);
  assert.match(read('domain/user/entity/UserStatus.java'), /ACTIVE,[\s\S]*SUSPENDED,[\s\S]*BANNED,[\s\S]*WITHDRAWN\s*\}/, fix);
  const service = read('domain/user/service/AdminUserService.java');
  assert.match(service, /userId\.equals\(adminId\)[\s\S]*COMMON_INVALID_INPUT/, fix);
  assert.match(service, /request\.status\(\) != UserStatus\.ACTIVE\)\s*\{\s*refreshTokenService\.revokeAll\(userId\)/, fix);
  const abuse = read('domain/click/controller/AdminAbuseController.java');
  assert.match(abuse, /@RequestMapping\("\/api\/v1\/admin\/abuse-rankings"\)/, fix);
  assert.match(abuse, /@Min\(1\) @Max\(100\) int size/, fix);
  const ranking = read('domain/click/dto/AbuseRankingResponse.java');
  assert.match(ranking, /List<AbuseRankingItem> content,\s*int page,\s*int size,\s*long totalElements,\s*boolean hasNext/, fix);
  assert.match(ranking, /record AbuseRankingItem\(\s*long rank,\s*Long userId,\s*String nickname,\s*long abuseCount\s*\)/, fix);
  assert.match(read('domain/click/service/AbuseRankingService.java'), /RANK_DAYS = 3;/, fix);
  assert.match(read('global/exception/ErrorCode.java'), /USER_NOT_FOUND\(HttpStatus\.NOT_FOUND, "USER_NOT_FOUND"/, fix);
});
