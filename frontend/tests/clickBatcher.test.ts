import assert from 'node:assert/strict';
import { readJava } from './helpers/javaSource';
import { test } from 'node:test';
import { CLICK_BATCH_WINDOW_MS, MAX_CLICK_BATCH_SIZE, MAX_CLICK_REQUEST_CAP, submitClicks, type ClickCoordinates, type ClickRequest, type ClickResponse } from '../src/api/clicks';
import { createApiClient } from '../src/api/client';
import { ApiError } from '../src/api/errors';
import { clickTapPoints, clickTapPointsWith, createClickBatcher, DAMAGE_SLOT_FRESH_MS, estimateTap, type ClickBatchSnapshot, type DamageSlots } from '../src/utils/clickBatcher';
import { MAX_TOUCHES } from '../src/utils/touchGate';

const response: ClickResponse = {
  acceptedClicks: 2, earnedScore: 4, multiplier: 1, myContribScore: 14,
  university: { id: 1, totalScore: 104, rank: 3, logoUrl: 'tempUrl' },
  // Java ClickResponse 필드 순서 그대로 (아래 계약 센서가 순서까지 비교한다)
  department: { id: 7, totalScore: 24 }, schoolClicksLastSecond: 5, schoolAttacksLastSecond: 1, schoolAssistsLastSecond: 2,
  libraryBonus: false, criticalIndex: [], damageRateIndex: [], second: 1_795_852_440,
};
const network = () => new ApiError({ kind: 'network', code: 'CLIENT_NETWORK_ERROR', status: null });

function fixture(send: (request: ClickRequest) => Promise<ClickResponse> = async () => response, getCoordinates?: () => ClickCoordinates | undefined,
  getSlots?: (response: ClickResponse) => DamageSlots | null) {
  let time = 0;
  let sequence = 0;
  const tasks = new Map<number, { at: number; run: () => void }>();
  const sent: ClickRequest[] = [];
  const accepted: Array<[ClickResponse, number]> = [];
  const snapshots: ClickBatchSnapshot[] = [];
  const controller = createClickBatcher({
    now: () => time,
    getCoordinates,
    getSlots,
    createId: () => `submission-${++sequence}`,
    schedule(run, delay) {
      const id = ++sequence;
      tasks.set(id, { at: time + delay, run });
      return () => { tasks.delete(id); };
    },
    send: async (request) => { sent.push({ ...request }); return send(request); },
    onAccepted: (data, pending) => { accepted.push([data, pending]); },
    onChange: (snapshot) => { snapshots.push(snapshot); },
  });
  async function advance(ms: number) {
    const until = time + ms;
    while (true) {
      const next = [...tasks.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      time = Math.max(time, next[1].at);
      tasks.delete(next[0]);
      next[1].run();
      for (let i = 0; i < 12; i++) await Promise.resolve();
    }
    time = until;
    for (let i = 0; i < 12; i++) await Promise.resolve();
  }
  return { controller, sent, accepted, snapshots, advance, tasks, now: () => time, suspend: (ms: number) => { time += ms; } };
}

test('randomUUID 없는 환경의 기본 제출 ID는 UUID v4다', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
  let callback: (() => void) | undefined;
  const sent: ClickRequest[] = [];
  const controller = createClickBatcher({
    schedule: (run) => { callback = run; return () => {}; },
    send: async (request) => { sent.push(request); return response; },
    onAccepted: () => {}, onChange: () => {},
  });
  try {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: undefined });
    controller.enqueue(1);
    assert.ok(callback);
    callback();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(sent.length, 1);
    assert.match(sent[0].submissionId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    controller.dispose();
    if (descriptor) Object.defineProperty(globalThis.crypto, 'randomUUID', descriptor);
    else Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
  }
});

const restoringError = () => new ApiError({ kind: 'http', status: 503, code: 'RESTORE_SCORE_RESTORING' });

test('복구 503: 대기 후 같은 배치와 ID로 성공하고 뒤의 대기분도 전송한다', async () => {
  let calls = 0;
  let reject!: (error: unknown) => void;
  const f = fixture(async () => ++calls === 1 ? new Promise((_resolve, fail) => { reject = fail; }) : response);
  for (let i = 0; i < 20; i++) f.controller.enqueue(2);
  await f.advance(1000);
  for (let i = 0; i < 5; i++) f.controller.enqueue(2);
  reject(restoringError());
  await f.advance(0);
  assert.equal(f.controller.getSnapshot().pendingClicks, 25);
  assert.equal(f.controller.enqueue(2), false);
  assert.equal((f.controller.getSnapshot() as ClickBatchSnapshot & { restoring: boolean }).restoring, true);
  await f.advance(1999); assert.equal(f.sent.length, 1);
  await f.advance(1); assert.deepEqual(f.sent[1], f.sent[0]);
  assert.equal(f.controller.getSnapshot().pendingClicks, 5);
  await f.advance(1000);
  assert.equal(f.sent[2].clickCount, 5);
  assert.notEqual(f.sent[2].submissionId, f.sent[0].submissionId);
  assert.equal(f.controller.getSnapshot().pendingClicks, 0);
});

test('복구 503 백오프는 2, 4, 8, 16, 30초이며 같은 ID와 대기분을 보존한다', async () => {
  const f = fixture(async () => { throw restoringError(); });
  for (let i = 0; i < 25; i++) f.controller.enqueue(1);
  await f.advance(1000);
  for (const delay of [2000, 4000, 8000, 16000, 30000, 30000]) {
    const count = f.sent.length;
    await f.advance(delay - 1); assert.equal(f.sent.length, count);
    await f.advance(1); assert.equal(f.sent.length, count + 1);
    assert.deepEqual(f.sent.at(-1), f.sent[0]);
    assert.equal(f.controller.getSnapshot().pendingClicks, 25);
  }
  f.controller.dispose();
});

test('통신 재시도 뒤 복구 503은 8초 경계 전엔 같은 ID, 경계에서는 중단한다', async () => {
  let calls = 0;
  const f = fixture(async () => { if (++calls === 1) throw network(); throw restoringError(); });
  for (let i = 0; i < 25; i++) f.controller.enqueue(1);
  await f.advance(2000);
  assert.deepEqual(f.sent[1], f.sent[0]);
  await f.advance(2000);
  assert.deepEqual(f.sent[2], f.sent[0]);
  f.suspend(5000);
  await f.advance(0);
  assert.equal(f.sent.length, 3, '8초 경계 이후에는 재전송 금지');
  assert.equal(f.controller.getSnapshot().pendingClicks, 25);
  assert.ok(f.controller.getSnapshot().error);
});

test('본문 없는 프록시 503은 복구 대기가 아닌 기존 네트워크 재시도 후 보류다', async () => {
  const f = fixture(async () => { throw new ApiError({ kind: 'network', status: 503, code: 'CLIENT_NETWORK_ERROR' }); });
  f.controller.enqueue(1); await f.advance(10000);
  assert.equal(f.sent.length, 2);
  assert.deepEqual(f.sent[0], f.sent[1]);
  assert.equal(f.controller.getSnapshot().pendingClicks, 1);
  assert.ok(f.controller.getSnapshot().error);
});

test('복구 대기 중 dispose는 타이머를 취소한다', async () => {
  const f = fixture(async () => { throw restoringError(); });
  f.controller.enqueue(1); await f.advance(1000);
  assert.equal(f.tasks.size, 1);
  f.controller.dispose(); assert.equal(f.tasks.size, 0);
  await f.advance(60000); assert.equal(f.sent.length, 1);
});

for (const initial of [undefined, { latitude: 37.5, longitude: 127 }]) {
  test(`위치${initial ? '있음' : '없음'}: 새 제출에서만 읽고 네트워크 재시도는 위치 변경·중지와 무관하게 본문을 유지한다`, async () => {
    let coordinates = initial;
    let attempts = 0, reads = 0;
    const f = fixture(async () => { if (++attempts === 1) throw network(); return response; }, () => { reads++; return coordinates; });
    f.controller.enqueue(2);
    await f.advance(1000);
    assert.deepEqual(f.sent[0], { submissionId: f.sent[0].submissionId, clickCount: 1, clickIntervals: [], ...initial });
    coordinates = initial ? undefined : { latitude: 0, longitude: 0 };
    f.controller.enqueue(2);
    await f.advance(1000);
    assert.deepEqual(f.sent[1], f.sent[0], '재시도에 위치를 새로 붙이거나 빼지 않는다');
    assert.equal(reads, 1);
    await f.advance(1000);
    assert.deepEqual(f.sent[2], { submissionId: f.sent[2].submissionId, clickCount: 1, clickIntervals: [], ...coordinates });
    assert.equal(reads, 2);
    assert.notEqual(f.sent[2].submissionId, f.sent[0].submissionId);
    f.controller.dispose();
  });
}

test('봇 확인 뒤 재개도 같은 제출에 처음 위치를 유지한다', async () => {
  let coordinates: ClickCoordinates | undefined = { latitude: 37.5, longitude: 127 };
  let attempts = 0;
  const f = fixture(async () => {
    if (++attempts === 1) throw new ApiError({ kind: 'http', status: 403, code: 'ABUSE_VERIFICATION_REQUIRED' });
    return response;
  }, () => coordinates);
  f.controller.enqueue(2);
  await f.advance(1000);
  coordinates = undefined;
  assert.equal(f.controller.resumeAfterVerification(), true);
  await f.advance(1000);
  assert.deepEqual(f.sent[1], f.sent[0]);
  assert.equal(f.sent[1].latitude, 37.5);
  f.controller.dispose();
});

test('idle 잠금은 같은 프레임의 클릭·중복 강화를 막고 이전 release가 다음 잠금을 풀지 못한다', () => {
  const f = fixture();
  const release = f.controller.acquireIdleLock();
  assert.ok(release);
  assert.equal(f.controller.getSnapshot().locked, true);
  assert.equal(f.controller.enqueue(1), false);
  assert.equal(f.controller.acquireIdleLock(), null);
  release();
  const releaseNext = f.controller.acquireIdleLock();
  assert.ok(releaseNext);
  release();
  assert.equal(f.controller.getSnapshot().locked, true, '이전 release는 멱등이며 새 잠금을 건드리지 않는다');
  releaseNext();
  assert.equal(f.controller.enqueue(1), true);
  f.controller.dispose();
});

test('수집·전송·오류 보류·폐기 상태에서는 강화용 잠금을 얻을 수 없다', async () => {
  let resolve!: (value: ClickResponse) => void;
  const f = fixture(() => new Promise((done) => { resolve = done; }));
  f.controller.enqueue(2);
  assert.equal(f.controller.acquireIdleLock(), null);
  await f.advance(1000);
  assert.equal(f.controller.acquireIdleLock(), null);
  resolve(response);
  await f.advance(0);
  const release = f.controller.acquireIdleLock();
  assert.ok(release);
  f.controller.dispose();
  release();
  assert.equal(f.controller.acquireIdleLock(), null);
  const paused = fixture(async () => { throw new ApiError({ kind: 'http', status: 403, code: 'ABUSE_VERIFICATION_REQUIRED' }); });
  paused.controller.enqueue(1);
  await paused.advance(1000);
  assert.equal(paused.controller.acquireIdleLock(), null);
  assert.equal(paused.controller.getSnapshot().pendingClicks, 1);
  paused.controller.dispose();
});

test('첫 클릭부터 1초 모으며 연속 클릭은 타이머를 미루지 않는다; 빈 배치는 보내지 않는다', async () => {
  const f = fixture();
  await f.advance(5000);
  assert.equal(f.sent.length, 0);
  f.controller.enqueue(2);
  await f.advance(999);
  f.controller.enqueue(2);
  assert.equal(f.sent.length, 0);
  await f.advance(1);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].clickCount, 2);
  assert.deepEqual(f.accepted, [[response, 0]]);
  assert.equal(f.controller.getSnapshot().pendingClicks, 0);
  await f.advance(5000);
  assert.equal(f.sent.length, 1);
});

test('1초 안의 25회는 자르지 않고 하나의 요청으로 보낸다', async () => {
  const f = fixture();
  for (let i = 0; i < 25; i++) f.controller.enqueue(2);
  await f.advance(1000);
  assert.deepEqual(f.sent.map((request) => request.clickCount), [25]);
});

test('느린 응답 중 다른 윈도우의 클릭은 분리한다', async () => {
  let release!: (value: ClickResponse) => void;
  const f = fixture(() => new Promise((resolve) => { release = resolve; }));
  for (let i = 0; i < 25; i++) f.controller.enqueue(2);
  await f.advance(1000);
  for (let i = 0; i < 5; i++) f.controller.enqueue(2);
  await f.advance(1200);
  release(response);
  await f.advance(0);
  await f.advance(0);
  assert.deepEqual(f.sent.map((request) => request.clickCount), [25, 5]);
  assert.notEqual(f.sent[0].submissionId, f.sent[1].submissionId);
});

test('방어적 1000회 상한을 초과하면 나머지를 별도 전송한다', async () => {
  const f = fixture();
  for (let i = 0; i < 1005; i++) f.controller.enqueue(1);
  await f.advance(2000);
  assert.deepEqual(f.sent.map((request) => request.clickCount), [1000, 5]);
});

test('500ms 응답 지연에도 초당 14회는 각 윈도우에서 20회를 넘지 않는다', async () => {
  const replies: Array<{ at: number; resolve: (value: ClickResponse) => void }> = [];
  const f = fixture(() => new Promise((resolve) => { replies.push({ at: f.now() + 500, resolve }); }));
  for (let ms = 0; ms < 5000; ms += 10) {
    if (ms < 4000 && Math.floor((ms % 1000) * 14 / 1000) !== Math.floor(((ms % 1000) - 10) * 14 / 1000)) f.controller.enqueue(1);
    await f.advance(10);
    while (replies.length && replies[0].at <= f.now()) replies.shift()!.resolve(response);
    await f.advance(0);
  }
  assert.equal(f.sent.reduce((sum, request) => sum + request.clickCount, 0), 56);
  assert.ok(f.sent.every((request) => request.clickCount <= 20));
});

test('clickIntervals는 한 배치 안 연속 클릭 사이 간격(초)이고 개수는 클릭 수 − 1이다', async () => {
  const f = fixture();
  f.controller.enqueue(2);
  f.suspend(120);
  f.controller.enqueueTap(10);
  f.suspend(250);
  f.controller.enqueue(2);
  await f.advance(1000);
  assert.deepEqual(f.sent[0].clickIntervals, [0.12, 0.25]);
  assert.equal(f.sent[0].clickIntervals.length, f.sent[0].clickCount - 1);
  assert.deepEqual(Object.keys(f.sent[0]), ['submissionId', 'clickCount', 'clickIntervals']);
});

test('클릭 1번이면 clickIntervals는 빈 배열이다', async () => {
  const f = fixture();
  f.controller.enqueue(2);
  await f.advance(1000);
  assert.deepEqual(f.sent[0], { submissionId: 'submission-2', clickCount: 1, clickIntervals: [] });
});

test('20회 상한으로 나눈 배치는 각자 안의 간격만 보내고 배치 사이 간격은 넣지 않는다', async () => {
  const f = fixture();
  for (let i = 0; i < 21; i++) { f.controller.enqueue(2); f.suspend(50); }
  await f.advance(1000);
  await f.advance(1000);
  assert.deepEqual(f.sent.map((request) => request.clickCount), [20, 1]);
  assert.deepEqual(f.sent[0].clickIntervals, Array<number>(19).fill(0.05));
  assert.deepEqual(f.sent[1].clickIntervals, []);
});

test('동시에 들어온 클릭(여러 손가락)은 간격 0을 그대로 보낸다: 판정은 서버가 한다', async () => {
  const f = fixture();
  f.controller.enqueueTap(10);
  f.controller.enqueueTap(10);
  f.suspend(3);
  f.controller.enqueueTap(10);
  await f.advance(1000);
  assert.deepEqual(f.sent[0].clickIntervals, [0, 0.003]);
});

test('밀린 클릭을 한꺼번에 처리해도 간격은 실제 입력 시각으로 잰다', async () => {
  const f = fixture();
  // Three taps 90 ms and 110 ms apart, all handled in the same instant after the screen froze.
  for (const inputAt of [5000, 5090, 5200]) f.controller.enqueueTap(10, undefined, inputAt);
  await f.advance(1000);
  assert.deepEqual(f.sent[0].clickIntervals, [0.09, 0.11]);
});

test('동시에 닿은 손가락의 입력 시각 순서가 바뀌어도 음수 간격은 보내지 않는다', async () => {
  const f = fixture();
  for (const inputAt of [5002, 5000, 5200]) f.controller.enqueueTap(10, undefined, inputAt);
  await f.advance(1000);
  assert.deepEqual(f.sent[0].clickIntervals, [0, 0.2]);
});

test('통신 재시도는 같은 clickIntervals를 다시 보낸다', async () => {
  let attempt = 0;
  const f = fixture(async () => { if (++attempt === 1) throw network(); return response; });
  f.controller.enqueue(2);
  f.suspend(200);
  f.controller.enqueue(2);
  await f.advance(1000);
  await f.advance(1000);
  assert.equal(f.sent.length, 2);
  assert.deepEqual(f.sent.map((request) => request.clickIntervals), [[0.2], [0.2]]);
  assert.equal(f.sent[0].submissionId, f.sent[1].submissionId);
});

test('느린 응답 중 새 클릭을 보존하고 병렬 요청이나 역순 점수 덮어쓰기를 만들지 않는다', async () => {
  let resolve!: (value: ClickResponse) => void;
  const delayed = new Promise<ClickResponse>((done) => { resolve = done; });
  const f = fixture(async () => delayed);
  f.controller.enqueue(2);
  await f.advance(1000);
  f.controller.enqueue(3);
  f.controller.enqueue(3);
  await f.advance(5000);
  assert.equal(f.sent.length, 1);
  assert.equal(f.controller.getSnapshot().pendingScore, 8);
  resolve(response);
  await f.advance(0);
  assert.deepEqual(f.accepted, [[response, 6]]);
  await f.advance(0);
  assert.equal(f.sent[1].clickCount, 2);
});

test('통신 실패 1회는 같은 submissionId와 clickCount로 재시도하며 뒤의 클릭은 별도 배치다', async () => {
  let calls = 0;
  const f = fixture(async () => { if (++calls === 1) throw network(); return response; });
  f.controller.enqueue(2);
  await f.advance(1000);
  f.controller.enqueue(2);
  await f.advance(1000);
  assert.deepEqual(f.sent[0], f.sent[1]);
  assert.equal(f.sent[1].clickCount, 1);
  assert.deepEqual(f.accepted, [[response, 2]]);
  await f.advance(1000);
  assert.notEqual(f.sent[2].submissionId, f.sent[0].submissionId);
});

test('느린 통신 실패 뒤에도 재시도 전에 1초를 기다린다', async () => {
  let reject!: (error: unknown) => void;
  const f = fixture(() => new Promise((_resolve, fail) => { reject = fail; }));
  f.controller.enqueue(1);
  await f.advance(1000);
  await f.advance(2500);
  reject(network());
  await f.advance(0);
  await f.advance(999);
  assert.equal(f.sent.length, 1);
  await f.advance(1);
  assert.deepEqual(f.sent[1], f.sent[0]);
  f.controller.dispose();
});

test('통신 재시도도 실패하면 전송을 멈추고 원래 배치와 대기 클릭을 모두 보존한다', async () => {
  const f = fixture(async () => { throw network(); });
  f.controller.enqueue(2);
  await f.advance(1000);
  f.controller.enqueue(2);
  await f.advance(10000);
  assert.equal(f.sent.length, 2);
  assert.equal(f.controller.getSnapshot().pendingClicks, 2);
  assert.equal(f.controller.enqueue(2), false);
  assert.equal(f.accepted.length, 0);
  assert.equal(f.controller.getSnapshot().pendingScore, 4);
});

for (const [status, code] of [
  [429, 'CLICK_TOO_FREQUENT'], [429, 'CLICK_COUNT_EXCEEDED'],
  [403, 'ABUSE_VERIFICATION_REQUIRED'], [409, 'CLICK_DUPLICATE_SUBMISSION'],
  [500, 'COMMON_INTERNAL_ERROR'],
] as const) {
  test(`${status} ${code}: 자동 재전송·클릭 유실 없이 보류하고 후속 입력을 거절한다`, async () => {
    const failure = new ApiError({ kind: 'http', status, code });
    const f = fixture(async () => { throw failure; });
    f.controller.enqueue(3);
    await f.advance(1000);
    assert.equal(f.controller.getSnapshot().error, failure);
    assert.equal(f.controller.getSnapshot().pendingClicks, 1);
    assert.equal(f.controller.enqueue(3), false);
    await f.advance(20000);
    assert.equal(f.sent.length, 1);
    assert.equal(f.controller.getSnapshot().pendingScore, 3);
  });
}

test('최초 403은 확인 뒤 같은 ID·횟수로 재개하고 20회 뒤의 대기 클릭도 보존한다', async () => {
  let calls = 0;
  let reject!: (error: unknown) => void;
  const f = fixture(async () => ++calls === 1 ? new Promise((_resolve, fail) => { reject = fail; }) : response);
  for (let i = 0; i < 20; i++) f.controller.enqueue(2);
  await f.advance(1000);
  for (let i = 0; i < 5; i++) f.controller.enqueue(2);
  reject(new ApiError({ kind: 'http', status: 403, code: 'ABUSE_VERIFICATION_REQUIRED' }));
  await f.advance(0);
  assert.equal(f.controller.getSnapshot().recoverable, true);
  assert.equal(f.controller.getSnapshot().pendingClicks, 25);
  await f.advance(20000); // Solving the challenge may outlive the original dedupe window: 403 consumed no ID.
  assert.equal(f.controller.resumeAfterVerification(), true);
  await f.advance(0);
  assert.deepEqual(f.sent[1], f.sent[0]);
  assert.equal(f.controller.getSnapshot().pendingClicks, 5);
  await f.advance(1000);
  assert.equal(f.sent[2].clickCount, 5);
  assert.notEqual(f.sent[2].submissionId, f.sent[0].submissionId);
  assert.equal(f.controller.getSnapshot().pendingClicks, 0);
});

for (const [status, code] of [[429, 'CLICK_TOO_FREQUENT'], [429, 'CLICK_COUNT_EXCEEDED'],
  [429, 'CLICK_SUSTAINED_HIGH_RATE'], [400, 'CLICK_SHORT_INTERVAL']] as const) {
  test(`${code}: 명시적 재개는 거절 배치만 제외하고 후속 대기분을 새 배치로 전송한다`, async () => {
    let calls = 0;
    let reject!: (error: unknown) => void;
    const f = fixture(async () => ++calls === 1 ? new Promise((_resolve, fail) => { reject = fail; }) : response);
    for (let i = 0; i < 20; i++) f.controller.enqueue(2);
    await f.advance(1000);
    for (let i = 0; i < 5; i++) f.controller.enqueue(2);
    reject(new ApiError({ kind: 'http', status, code }));
    await f.advance(0);
    assert.equal(f.controller.getSnapshot().recoverable, true);
    assert.equal(f.controller.resumeAfterVerification(), false);
    assert.deepEqual(f.controller.discardRateLimitedBatch(), { clicks: 20, score: 40 });
    assert.equal(f.controller.getSnapshot().pendingClicks, 5);
    assert.equal(f.controller.discardRateLimitedBatch(), null, '같은 배치를 두 번 제외하지 않는다');
    await f.advance(1000);
    assert.equal(f.sent[1].clickCount, 5);
    assert.notEqual(f.sent[1].submissionId, f.sent[0].submissionId);
    assert.equal(f.controller.getSnapshot().pendingScore, 0);
  });
}

for (const [status, code] of [[403, 'ABUSE_VERIFICATION_REQUIRED'], [429, 'CLICK_TOO_FREQUENT'], [409, 'CLICK_DUPLICATE_SUBMISSION']] as const) {
  test(`통신 실패 뒤 ${status}는 최초 요청의 처리 여부가 불명확해 복구 API도 재전송하지 않는다`, async () => {
    let calls = 0;
    const f = fixture(async () => {
      if (++calls === 1) throw network();
      throw new ApiError({ kind: 'http', status, code });
    });
    f.controller.enqueue(2);
    await f.advance(2000);
    assert.deepEqual(f.sent[0], f.sent[1]);
    assert.equal(f.controller.getSnapshot().recoverable, false);
    assert.equal(f.controller.resumeAfterVerification(), false);
    assert.equal(f.controller.discardRateLimitedBatch(), null);
    await f.advance(20000);
    assert.equal(f.sent.length, 2);
    assert.equal(f.controller.getSnapshot().pendingScore, 2);
  });
}

test('성공·진행 중·다른 429·폐기된 큐에는 복구 명령을 적용하지 않는다', async () => {
  const active = fixture(() => new Promise(() => undefined));
  active.controller.enqueue(1);
  await active.advance(1000);
  assert.equal(active.controller.resumeAfterVerification(), false);
  assert.equal(active.controller.discardRateLimitedBatch(), null);
  active.controller.dispose();
  const other = fixture(async () => { throw new ApiError({ kind: 'http', status: 429, code: 'COMMON_TOO_MANY_REQUESTS' }); });
  other.controller.enqueue(1);
  await other.advance(1000);
  assert.equal(other.controller.getSnapshot().recoverable, false);
  assert.equal(other.controller.discardRateLimitedBatch(), null);
  other.controller.dispose();
  assert.equal(other.controller.resumeAfterVerification(), false);
});

test('응답 유실 뒤 409는 성공으로 간주하지 않고 미확정 클릭을 보존한다', async () => {
  let calls = 0;
  const f = fixture(async () => {
    if (++calls === 1) throw network();
    throw new ApiError({ kind: 'http', status: 409, code: 'CLICK_DUPLICATE_SUBMISSION' });
  });
  f.controller.enqueue(2);
  await f.advance(10000);
  assert.deepEqual(f.sent[0], f.sent[1]);
  assert.equal(f.accepted.length, 0);
  assert.equal(f.controller.getSnapshot().pendingClicks, 1);
  assert.equal(f.controller.enqueue(2), false);
});

test('오래 걸린 통신 실패는 dedupe 만료 후 재전송하지 않는다', async () => {
  let reject!: (error: unknown) => void;
  const f = fixture(() => new Promise((_resolve, fail) => { reject = fail; }));
  f.controller.enqueue(2);
  await f.advance(10000);
  reject(network());
  await f.advance(10000);
  assert.equal(f.sent.length, 1);
  assert.equal(f.controller.getSnapshot().pendingClicks, 1);
  assert.equal(f.controller.enqueue(2), false);
});

test('백그라운드 탭에서 재시도 타이머가 늦게 실행되면 dedupe 만료 전에 전송을 보류한다', async () => {
  const f = fixture(async () => { throw network(); });
  f.controller.enqueue(2);
  await f.advance(1000);
  f.suspend(10000);
  await f.advance(0);
  assert.equal(f.sent.length, 1);
  assert.equal(f.controller.getSnapshot().pendingClicks, 1);
  assert.equal(f.controller.enqueue(2), false);
});

test('폐기는 예약 전송을 취소하고 진행 중 응답이 다음 계정 점수를 바꾸지 못한다', async () => {
  const idle = fixture();
  idle.controller.enqueue(1);
  idle.controller.dispose();
  await idle.advance(2000);
  assert.equal(idle.sent.length, 0);
  assert.equal(idle.tasks.size, 0);

  let resolve!: (value: ClickResponse) => void;
  const active = fixture(() => new Promise((done) => { resolve = done; }));
  active.controller.enqueue(1);
  await active.advance(1000);
  active.controller.dispose();
  resolve(response);
  await active.advance(2000);
  assert.equal(active.accepted.length, 0);
  assert.equal(active.controller.enqueue(1), false);
});

test('POST /clicks에는 인증 토큰과 DTO 두 필드만 보내고 만료 토큰 재시도에도 같은 ID를 쓴다', async () => {
  const sent: Array<{ path: string; body: unknown; token: string | null }> = [];
  const client = createApiClient({ fetch: (async (input, init) => {
    const path = String(input);
    sent.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null, token: new Headers(init?.headers).get('Authorization') });
    const body = path.endsWith('/reissue') ? { accessToken: 'new', expiresInSeconds: 3600 }
      : sent.length === 1 ? null : response;
    const expired = sent.length === 1;
    return new Response(JSON.stringify({ code: expired ? 'COMMON_EXPIRED_TOKEN' : 'SUCCESS', message: '응답', data: body }), { status: expired ? 401 : 200 });
  }) as typeof fetch });
  client.session.signIn('old');
  const request = { submissionId: 'same-id', clickCount: 2, clickIntervals: [0.1] };
  assert.deepEqual(await submitClicks(client, request), response);
  assert.deepEqual(sent, [
    { path: '/api/v1/clicks', body: request, token: 'Bearer old' },
    { path: '/api/v1/auth/reissue', body: null, token: null },
    { path: '/api/v1/clicks', body: request, token: 'Bearer new' },
  ]);
});

test('클릭 응답 필드·입력 상한·중복 TTL 센서: Java 계약 변경 시 프론트 배치 정책을 재검토한다', () => {
  const javaRoot = new URL('../../src/main/java/com/back/nbe1214finalsour/domain/click/', import.meta.url);
  const source = readJava(new URL('dto/ClickResponse.java', javaRoot));
  const records = new Map([...source.matchAll(/record (\w+)\(([^)]*)\)/g)].map((m) => [
    m[1], m[2].split(',').map((part) => part.trim().split(/\s+/).at(-1)),
  ]));
  const fix = 'src/api/clicks.ts의 DTO와 배치 정책을 Java 클릭 계약에 맞추세요';
  assert.deepEqual(records.get('ClickResponse'), Object.keys(response), fix);
  assert.deepEqual(records.get('ClickUniversityResponse'), Object.keys(response.university), fix);
  assert.deepEqual(records.get('ClickDepartmentResponse'), Object.keys(response.department), fix);
  const requestSource = readJava(new URL('dto/ClickRequest.java', javaRoot));
  assert.match(requestSource, new RegExp(`@Max\\(value = ${MAX_CLICK_REQUEST_CAP},`), fix);
  assert.match(requestSource, /@Min\(value = 1,/, fix);
  assert.match(readJava(new URL('service/ClickCountLimiter.java', javaRoot)), new RegExp(`MAX_CLICKS_PER_BATCH = ${MAX_CLICK_BATCH_SIZE}`), fix);
  // clickIntervals is required (an empty array for one click); location remains optional so declining it never blocks clicks.
  assert.match(requestSource, /Integer clickCount,\s*@NotNull\([^)]*\)\s*double\[\] clickIntervals,\s*Double latitude,\s*Double longitude\s*\)/, fix);
  // The batcher sends clickCount - 1 gaps in seconds; the guard rejects any other count and more clicks
  // within 0.01s of each other than the touch gate lets through at once.
  const guard = readJava(new URL('service/ClickActionGuard.java', javaRoot));
  assert.match(guard, /clickIntervals\.length != clickCount - 1/, fix);
  assert.match(guard, new RegExp(`MAX_SIMULTANEOUS_CLICKS = ${MAX_TOUCHES};`), fix);
  assert.match(guard, /SIMULTANEOUS_INTERVAL = 0\.01;/, fix);
  assert.equal(CLICK_BATCH_WINDOW_MS, 1000);
  assert.match(readJava(new URL('service/ClickActionGuard.java', javaRoot)), /Duration.ofSeconds\(10L\)/,
    '중복 방지 TTL이 바뀌면 clickBatcher의 재시도 안전 시간도 재검토하세요');
});

// Server-decided crits and damage rates (ClickActionGuard): answer N holds the slots for batch N+1.
const RATES = [130, 70, 89, ...Array<number>(17).fill(100)];
const withSlots = (criticalIndex: number[], damageRateIndex: number[] = RATES): ClickResponse => ({ ...response, criticalIndex, damageRateIndex });
const slotsOf = (data: ClickResponse) => data;

async function slotFixture(answer: ClickResponse = withSlots([1])) {
  const f = fixture(async () => answer, undefined, slotsOf);
  f.controller.enqueueTap(10);
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.equal(f.accepted.length, 1);
  return f;
}

test('크리티컬·배율: 첫 응답 전에는 정해진 칸이 없어 기본 파워로 보여 준다', () => {
  const f = fixture(async () => withSlots([0]), undefined, slotsOf);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 10, isCrit: false, known: false });
});

test('크리티컬·배율: 응답 뒤 탭은 응답이 정한 0번부터 차례로 칸을 쓴다', async () => {
  const f = await slotFixture();
  assert.deepEqual(f.controller.enqueueTap(10), { points: 13, isCrit: false, known: true });
  assert.deepEqual(f.controller.enqueueTap(10), { points: 14, isCrit: true, known: true }, '70% × 크리티컬 2배');
  assert.deepEqual(f.controller.enqueueTap(10), { points: 8, isCrit: false, known: true }, '89%는 탭마다 버림');
  assert.equal(f.controller.getSnapshot().pendingScore, 35);
});

test('크리티컬·배율: 21번째 탭은 서버 칸 범위를 넘어 아직 알 수 없다', async () => {
  const f = await slotFixture(withSlots([], Array<number>(20).fill(130)));
  for (let i = 0; i < MAX_CLICK_BATCH_SIZE; i++) assert.equal(f.controller.enqueueTap(10)?.known, true);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 10, isCrit: false, known: false });
});

test('크리티컬·배율: 응답을 기다리는 동안 누른 탭은 기본 파워로 보이고, 응답이 오면 새 칸으로 다시 계산한다', async () => {
  let release: (data: ClickResponse) => void = () => {};
  const f = fixture(() => new Promise<ClickResponse>((resolve) => { release = resolve; }), undefined, slotsOf);
  f.controller.enqueueTap(10);
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.equal(f.sent.length, 1);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 10, isCrit: false, known: false });
  release(withSlots([0]));
  await f.advance(0);
  assert.equal(f.accepted.length, 1);
  assert.equal(f.accepted[0][1], 26, '대기 중이던 탭은 0번 칸(130% × 2배)으로 다시 계산');
  assert.equal(f.controller.getSnapshot().pendingScore, 26);
});

test('크리티컬·배율: 칸을 받은 지 오래되면 서버 만료 전에 버리고 기본 파워로 보여 준다', async () => {
  const f = await slotFixture(withSlots([0]));
  f.suspend(DAMAGE_SLOT_FRESH_MS);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 10, isCrit: false, known: false });
});

test('크리티컬·배율: 한 번 보낸 배치의 칸은 다음 탭에 다시 쓰지 않는다', async () => {
  const f = await slotFixture(withSlots([0]));
  f.controller.enqueueTap(10);
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.equal(f.accepted.length, 2);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 26, isCrit: true, known: true }, '두 번째 응답이 정한 칸');
});

test('크리티컬·배율: 첫 시도 429로 제외한 배치의 칸은 서버가 읽지 않았으므로 다음 탭이 이어 쓴다', async () => {
  let calls = 0;
  const f = fixture(async () => {
    if (++calls === 2) throw new ApiError({ kind: 'http', status: 429, code: 'CLICK_TOO_FREQUENT' });
    return withSlots([0]);
  }, undefined, slotsOf);
  f.controller.enqueueTap(10);
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 26, isCrit: true, known: true });
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.deepEqual(f.controller.discardRateLimitedBatch(), { clicks: 1, score: 26 });
  assert.deepEqual(f.controller.enqueueTap(10), { points: 26, isCrit: true, known: true });
});

test('크리티컬·배율: 칸 필드가 없는 응답이면 모든 탭을 기본 파워로 보여 준다', async () => {
  const f = fixture(async () => response, undefined, () => null);
  f.controller.enqueueTap(10);
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.deepEqual(f.controller.enqueueTap(10), { points: 10, isCrit: false, known: false });
});

test('크리티컬·배율: 공격처럼 비율을 넘긴 탭은 응답 뒤 다시 계산할 때도 그 비율을 쓴다', async () => {
  let release: (data: ClickResponse) => void = () => {};
  const f = fixture(() => new Promise<ClickResponse>((resolve) => { release = resolve; }), undefined, slotsOf);
  const attackPoints = (scaled: number) => Math.floor((scaled * 3) / 1000);
  f.controller.enqueueTap(10, attackPoints);
  await f.advance(CLICK_BATCH_WINDOW_MS);
  assert.deepEqual(f.controller.enqueueTap(10, attackPoints), { points: 3, isCrit: false, known: false });
  release(withSlots([0]));
  await f.advance(0);
  assert.equal(f.controller.getSnapshot().pendingScore, 7, '0번 칸 130% × 2배 × 0.3 = 7.8');
});

test('아이템 배율이 있으면 탭 점수는 기본 점수 × 배율을 내림한다 (ClickService)', () => {
  const slots: DamageSlots = { criticalIndex: [0], damageRateIndex: [110, 70] };
  // 치명타: 3 × 110% × 2 = 6.6 → ×1.2 = 7.92 → 7
  assert.equal(estimateTap(3, slots, 0, clickTapPointsWith(1.2)).points, 7);
  // 일반: 3 × 70% = 2.1 → ×2 = 4.2 → 4 (배율 없이는 2)
  assert.equal(estimateTap(3, slots, 1, clickTapPointsWith(2)).points, 4);
  assert.equal(estimateTap(3, slots, 1).points, 2);
  // 100 × 1.1처럼 부동소수 오차가 나는 값도 1점을 잃지 않는다
  assert.equal(clickTapPointsWith(1.1)(10_000), 110);
  assert.equal(clickTapPointsWith(1), clickTapPoints);
});
