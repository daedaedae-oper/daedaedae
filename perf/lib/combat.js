// 클릭·공격·지원을 8:1:1로 섞는 시나리오(scenarios/combat/)가 함께 쓰는 설정과 요청.
//
// - 로그인과 연합은 측정 전에 끝낸다: tokens.js(토큰) → combat/alliances.js(연합)
// - 연합은 학교 순서로 2곳씩 묶는다: 1·2번, 3·4번, … 99·100번 학교 (연합 정원이 2곳)
// - 공격 대상은 다음 짝의 첫 학교다(1·2번 학교 → 3번 학교). 이번 실행에서 VU가 있는 학교 안에서만 돌아서
//   (VU 10개면 9·10번 학교 → 1번 학교), 점수가 쌓이는 학교만 공격한다. 내 연합이 아니어서 공격할 수 있다
// - 지원 대상은 내 연합의 짝 학교다
// - 클릭·공격·지원은 회원당 요청·클릭 한도를 함께 쓴다. VU 1개 = 계정 1개, 1초에 한 번이라 한도를 넘지 않는다
// - 서버는 클릭 간격(clickIntervals, 길이 clickCount - 1, 동시 클릭 3번까지)을 검사하고, 12클릭 이상 요청을 180초에
//   150번까지만 받는다(SustainedClickLimiter). 1초에 한 번 보내므로 클릭 수는 11 이하여야 한다
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Rate } from 'k6/metrics';
import { BASE_URL, guardProd } from './config.js';
import { UNIVERSITIES, accountForVu } from './accounts.js';
import { PACE_SECONDS, tokenForVu, universityIdForVu, validateSessions } from './sessions.js';

const CLICK_COUNT = Number(__ENV.CLICK_COUNT || 11);
/** 클릭 사이 간격(초). 서버는 0.01 이하가 3번 이어지면 CLICK_SHORT_INTERVAL로 거절한다 */
const CLICK_INTERVAL_SECONDS = 0.05;
const PAIRS = UNIVERSITIES / 2;

const attackShare = new Rate('combat_attack_share');
const assistShare = new Rate('combat_assist_share');
const successes = new Counter('combat_successful_requests');

/**
 * 공격·지원이 학교 점수를 바꾸고 연합이 남으므로 실행 전에 확인한다.
 * 운영 주소는 클릭 테스트와 같이 ALLOW_PROD=1과 VU 상한(PROD_MAX_VUS)을 거친다(lib/config.js).
 */
export function guardCombatEnv(scenario, peakVus) {
  guardProd(scenario, peakVus);
  if (__ENV.MIXED_TEST_ENV !== '1') {
    throw new Error('격리된 환경임을 확인한 뒤 -e MIXED_TEST_ENV=1을 붙여 실행하세요.');
  }
}

/**
 * 학교 번호(0부터, universities.csv 순서) → 학교 ID.
 * VU 1~100은 각 학교의 1번 계정이라(lib/accounts.js), 그 토큰의 학교 ID를 쓴다. 그래서 토큰이 100개 이상 필요하다.
 */
let schoolIds;

/** init 단계에서 부른다. 보호 장치(guardCombatEnv) 뒤에 읽도록 늦게 만든다 */
export function loadSchoolIds() {
  schoolIds ??= new SharedArray('combat-school-ids', () => {
    validateSessions(UNIVERSITIES);
    return Array.from({ length: UNIVERSITIES }, (_, index) => universityIdForVu(index + 1));
  });
}

export function schoolId(index) {
  return schoolIds[index];
}

/** 연합 짝: 0↔1, 2↔3, … */
export function allyIndex(index) {
  return index ^ 1;
}

/** 공격 대상: 다음 짝의 첫 학교. usedPairs는 이번 실행에서 VU가 있는 짝의 수 */
export function attackTargetIndex(index, usedPairs) {
  return ((Math.floor(index / 2) + 1) % usedPairs) * 2;
}

/** k번째 연합(0부터)의 두 학교 번호 */
export function pairAt(k) {
  return [2 * k, 2 * k + 1];
}

export { PAIRS };

/** 학교의 현재 연합. 로그인이 필요해서 그 학교 1번 계정(VU 번호 = 학교 번호 + 1)의 토큰을 쓴다 */
function allianceOf(index) {
  const universityId = schoolId(index);
  const res = http.get(`${BASE_URL}/api/v1/universities/${universityId}/alliance`, {
    headers: { Authorization: `Bearer ${tokenForVu(index + 1)}` },
    tags: { name: 'setup' },
  });
  if (res.status !== 200) {
    throw new Error(`학교 ${universityId}의 연합 조회 실패: HTTP ${res.status} ${res.body}`);
  }
  return res.json('data');
}

/** 연합 k의 두 학교가 같은 연합인지. 둘 다 없으면 null, 같은 연합이면 그 연합, 어긋나면 예외 */
export function currentPair(k) {
  const [ia, ib] = pairAt(k);
  const [a, b] = [schoolId(ia), schoolId(ib)];
  const allianceA = allianceOf(ia);
  const allianceB = allianceOf(ib);
  if (!allianceA && !allianceB) return null;
  if (allianceA && allianceB && allianceA.id === allianceB.id) return allianceA;
  throw new Error(`학교 ${a}(연합 ${allianceA?.id ?? '없음'})와 학교 ${b}(연합 ${allianceB?.id ?? '없음'})가 같은 연합이 아닙니다. `
    + '테스트 학교가 다른 연합에 들어가 있으면 만료되거나 탈퇴한 뒤 다시 실행하세요.');
}

function peakVusOf(scenario) {
  return scenario.vus ?? Math.max(...scenario.stages.map(({ target }) => target));
}

let accounts;

/** 입력 검사를 거쳐 k6 options를 만든다. runtimeMinutes는 토큰이 테스트 도중 만료되지 않는지 검사하는 데 쓴다 */
export function combatOptions(scenario, runtimeMinutes) {
  const peakVus = peakVusOf(scenario);
  guardCombatEnv('combat', peakVus);
  validateSessions(peakVus, runtimeMinutes);
  loadSchoolIds();
  if (peakVus < 3) {
    throw new Error('최대 VU 수는 3 이상이어야 합니다 (공격할 다른 연합이 필요).');
  }
  const usedPairs = Math.ceil(Math.min(peakVus, UNIVERSITIES) / 2);
  if (!Number.isInteger(CLICK_COUNT) || CLICK_COUNT < 1 || CLICK_COUNT > 11) {
    throw new Error('CLICK_COUNT는 1~11 범위의 정수여야 합니다 (12클릭 이상은 180초에 150번까지라 1초 간격이면 429).');
  }

  // VU마다 내 학교, 지원 대상, 공격 대상을 미리 정한다
  accounts = new SharedArray('combat-accounts', () => Array.from({ length: peakVus }, (_, i) => {
    const vu = i + 1;
    const index = accountForVu(vu).university - 1;
    const own = schoolId(index);
    if (universityIdForVu(vu) !== own) {
      throw new Error(`VU ${vu}의 학교 ID(${universityIdForVu(vu)})가 ${index + 1}번 학교(${own})와 다릅니다. tokens.js를 다시 실행하세요.`);
    }
    return { own, ally: schoolId(allyIndex(index)), attackTarget: schoolId(attackTargetIndex(index, usedPairs)) };
  }));

  return {
    scenarios: { combat: scenario },
    summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
    thresholds: {
      combat_attack_share: ['rate>=0.08', 'rate<=0.12'],
      combat_assist_share: ['rate>=0.08', 'rate<=0.12'],
      'checks{name:clicks}': ['rate>0.99'],
      'checks{name:attacks}': ['rate>0.99'],
      'checks{name:assists}': ['rate>0.99'],
      'http_req_duration{name:clicks}': ['p(95)<300', 'p(99)<1000'],
      'http_req_duration{name:attacks}': ['p(95)<300', 'p(99)<1000'],
      'http_req_duration{name:assists}': ['p(95)<300', 'p(99)<1000'],
    },
  };
}

/** 측정 전에 쓰는 학교의 연합이 모두 맞는지 확인한다. 어긋나면 요청을 보내기 전에 멈춘다 */
export function verifyAlliances() {
  const used = new Set();
  for (const { own } of accounts) used.add(own);
  for (let k = 0; k < PAIRS; k++) {
    const [a, b] = pairAt(k).map(schoolId);
    if (!used.has(a) && !used.has(b)) continue;
    if (!currentPair(k)) {
      throw new Error(`학교 ${a}·${b}의 연합이 없습니다. 먼저 perf/scenarios/combat/alliances.js를 실행하세요.`);
    }
  }
}

/**
 * VU마다 10번 중 클릭 8번, 공격 1번, 지원 1번을 보낸다. VU마다 시작 위치를 달리해 공격·지원이 같은 초에 몰리지 않게 한다.
 * 보낸 뒤 1초 간격이 되도록 남은 시간만 쉰다.
 */
export function combatOnce() {
  const startedAt = Date.now();
  const vu = exec.vu.idInTest;
  const account = accounts[vu - 1];
  if (!account) exec.test.abort('설정한 VU 범위를 벗어났습니다. 최대 VU 수는 -e VUS로만 지정하세요.');

  const slot = (vu + exec.vu.iterationInScenario) % 10;
  const name = slot === 8 ? 'attacks' : slot === 9 ? 'assists' : 'clicks';
  const payload = {
    submissionId: crypto.randomUUID(),
    clickCount: CLICK_COUNT,
    clickIntervals: Array(CLICK_COUNT - 1).fill(CLICK_INTERVAL_SECONDS),
  };
  if (name === 'attacks') payload.targetUniversityId = account.attackTarget;
  if (name === 'assists') payload.targetUniversityId = account.ally;
  const tags = { name };

  attackShare.add(name === 'attacks');
  assistShare.add(name === 'assists');
  const res = http.post(`${BASE_URL}/api/v1/${name}`, JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenForVu(vu)}` },
    tags,
    redirects: 0,
  });

  let body;
  try {
    body = res.json();
  } catch {
    // JSON이 아닌 응답(nginx 오류 페이지 등)도 실패로 센다
  }
  // 계속 보내면 계정이 막히거나(401·403·429, 간격 오류는 어뷰징 의심 표시) 준비가 잘못된 것(연합 오류)이라 바로 멈춘다
  if ([401, 403, 429].includes(res.status)) {
    exec.test.abort(`${name} HTTP ${res.status}: 토큰 또는 계정의 요청·클릭 한도를 확인하세요.`);
  }
  if (body?.code === 'CLICK_SHORT_INTERVAL') {
    exec.test.abort(`${name} CLICK_SHORT_INTERVAL: clickIntervals의 길이(clickCount - 1)와 값(0.01 이하가 3번 이어지면 거절)을 확인하세요.`);
  }
  if (['ATTACK_ALLY_UNIVERSITY', 'ASSIST_NOT_ALLY'].includes(body?.code)) {
    exec.test.abort(`${name} ${body.code}: 연합이 바뀌었습니다. alliances.js로 연합을 다시 확인하세요.`);
  }

  const data = body?.data;
  const applied = res.status === 200 && body?.code === 'SUCCESS' && data?.acceptedClicks === CLICK_COUNT && (
    name === 'clicks' ? data.university?.id === account.own
      : name === 'attacks' ? data.targetUniversity?.id === account.attackTarget && data.damage > 0
        : data.targetUniversity?.id === account.ally && data.assistScore > 0
  );
  successes.add(Number(check(res, { 'status 200 and action applied': () => applied }, tags)), tags);

  sleep(Math.max(0, PACE_SECONDS - (Date.now() - startedAt) / 1000));
}
