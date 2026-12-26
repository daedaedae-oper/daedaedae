# 성능 테스트 (k6)

```text
perf/
├── bin/
│   ├── export-universities.sh  # 테스트 계정 학교 100곳 → data/universities.csv
│   └── export-attack-targets.sh # 소속 학교 ID → 공격 대상 학교 ID
├── data/                       # universities.csv, tokens.json, attack-targets.csv (커밋하지 않음)
├── lib/
│   ├── config.js               # BASE_URL, 운영 보호 장치
│   ├── accounts.js             # VU → 학교·계정 이메일
│   ├── sessions.js             # 사전 발급 토큰, 요청 간격 공통 설정
│   ├── clicks.js               # 클릭 단독 요청과 임계값
│   ├── mixed.js                # 클릭·공격 교대 요청과 임계값
│   ├── campus.js               # 내 캠퍼스 Before/After 조회와 임계값
│   └── combat.js               # 클릭·공격·지원 8:1:1 요청, 연합 짝, 임계값
├── scenarios/
│   ├── clicks/                 # POST /api/v1/clicks
│   │   ├── tokens.js           # 두 종류의 테스트에 쓸 access 토큰을 미리 발급
│   │   ├── smoke.js            # 스크립트·계정 확인
│   │   ├── load.js             # 부하 테스트
│   │   ├── spike.js            # 스파이크 테스트
│   │   └── stress.js           # 스트레스 테스트 (운영 불가)
│   ├── mixed/                  # POST /api/v1/clicks + /api/v1/attacks
│   │   ├── smoke.js            # 6 VU, 1분
│   │   └── load.js             # 기본 50 VU까지 2분 증가, 10분 유지, 30초 감소
│   ├── campus/                 # 내 캠퍼스 통합 조회 Before/After
│   │   ├── smoke.js            # 5 VU, Before와 After 각 1분
│   │   └── load.js             # 기본 300 VU, 5분 휴식 후 비교
│   └── combat/                 # POST /api/v1/clicks + /api/v1/attacks + /api/v1/assists
│       ├── alliances.js        # 학교 2곳씩 연합 50개 만들기 (먼저 실행)
│       ├── smoke.js            # 10 VU(연합 5개), 1분
│       └── load.js             # 기본 100 VU까지 2분 증가, 10분 유지, 30초 감소
├── tests/                      # 로컬 HTTP 모형 서버로 시나리오 계약 검증
└── results/                    # 결과 JSON (커밋하지 않음)
```

## 테스트 계정

서버의 `PerfAccountInitializer`가 앱 시작 때 만든다. 공개 학교 100곳 × 학교당 `DEV_ACCOUNT_DEMO_COUNT`개다.

| 서버 환경 변수 | 의미 |
|---|---|
| `DEV_ACCOUNT_ENABLED=true` | 켜기 (운영 프로필은 기본 꺼짐) |
| `DEV_ACCOUNT_PASSWORD` | 모든 테스트 계정의 비밀번호 |
| `DEV_ACCOUNT_DEMO_COUNT` | 학교당 계정 수 (예: 50 → 5,000개) |

- 학교: 숨김 학교를 빼고, 학과·도메인이 모두 있는 공개 학교를 ID 순으로 100곳
- 이메일: 학교 도메인에서 만든다. 하위 도메인은 뺀다
  - `catholic.ac.kr` → `catholic1@catholic.ac.kr` … `catholic50@catholic.ac.kr`
  - `student.kyungnam.ac.kr` → `kyungnam1@kyungnam.ac.kr`
- 닉네임: `학교이름1`, `학교이름2` … (12자를 넘으면 학교 이름 뒤를 자른다)

## 준비

1. k6 설치: `brew install k6`. **검증 버전은 k6 v2.4.0**이다. `k6 version`으로 확인한다. 기본 데이터 경로는 스크립트를 어디서 불러오든 `perf/lib/` 기준으로 고정하기 위해 [`import.meta.resolve()`](https://grafana.com/docs/k6/latest/javascript-api/import.meta/resolve/)를 사용한다. 이 기능이 없는 구버전(k6 v0.53.0 미만)은 지원하지 않는다. 도메인 목록을 뽑으려면 `psql`도 필요하다: `brew install libpq`.
2. 대상 서버에 테스트 계정을 만든다 (위 환경 변수로 서버를 시작)
3. 그 서버의 DB에서 학교 도메인 목록을 뽑는다. 이메일이 DB의 학교 도메인으로 정해지기 때문이다

   ```bash
   DATABASE_URL='postgresql://user:password@host:5432/db' perf/bin/export-universities.sh
   ```

4. Turnstile이 꺼져 있어야 한다 (`TURNSTILE_ENABLED=false`)

비밀번호와 DB 주소는 환경 변수로만 넘기고 커밋하지 않는다.

## 실행

저장소 루트에서 실행한다.

```bash
read -s DEV_ACCOUNT_PASSWORD && export DEV_ACCOUNT_PASSWORD
```

1. 토큰을 미리 발급한다. 로그인을 10개씩만 동시에 보내 `perf/data/tokens.json`에 저장한다

   ```bash
   k6 run -e BASE_URL=http://localhost:8080 -e PER_UNIVERSITY=50 perf/scenarios/clicks/tokens.js
   ```

2. **55분 안에** 같은 `BASE_URL`, `PER_UNIVERSITY`로 클릭 시나리오를 실행한다

   ```bash
   k6 run -e BASE_URL=http://localhost:8080 -e PER_UNIVERSITY=50 --summary-export perf/results/clicks-smoke.json perf/scenarios/clicks/smoke.js
   ```

| 환경 변수 | 기본값 | 설명 |
|---|---|---|
| `BASE_URL` | `http://localhost:8080` | 대상 API 서버 |
| `DEV_ACCOUNT_PASSWORD` | 없음 | 서버와 같은 값 (`tokens.js`만 쓴다) |
| `PER_UNIVERSITY` | `50` | 학교당 계정 수. 서버의 `DEV_ACCOUNT_DEMO_COUNT`와 같게 준다 |
| `VUS` | 계정 전부 (100 × `PER_UNIVERSITY`) | `tokens.js`가 발급할 토큰 수, `load.js`·`spike.js`의 최대 VU 수 |
| `CLICK_COUNT` | `14` | 한 번에 보내는 클릭 수 (1~14) |
| `DOMAINS_FILE` | `perf/data/universities.csv` | 학교 도메인 목록 |
| `TOKENS_FILE` | `perf/data/tokens.json` | 토큰 파일 |
| `ALLOW_PROD` | 없음 | 운영 주소로 실행할 때 `1` |

### 왜 토큰을 미리 발급하나

서버의 로그인 IP 한도(`AuthIpRateLimiter`, IP당 10분 30회)는 비밀번호 확인이 끝날 때까지 **진행 중인 로그인도 실패로 센다**.
k6는 IP 하나에서 실행하므로, VU 수천 개가 각자 로그인하면 동시에 30개를 넘어 429 `AUTH_TOO_MANY_REQUESTS`가 난다.
한 번 막히면 첫 실패부터 10분이 지나야 풀린다.

클릭 시나리오는 토큰 파일이 `BASE_URL`, `PER_UNIVERSITY`와 맞지 않거나, 발급한 지 55분이 지났거나(토큰 유효 60분),
최대 VU 수보다 토큰이 적으면 시작하지 않는다. 클릭이 401이면 테스트를 멈춘다.

## 시나리오

VU 1개가 계정 1개를 쓰고 1초에 한 번 요청한다. 회원당 한도(10초 12회, 60초 900클릭)를 넘지 않기 위해서다.
그래서 **초당 요청 수 ≈ VU 수**다. 계정은 학교를 번갈아 배정한다
(VU 1 → 1번 학교 1번 계정, VU 2 → 2번 학교 1번 계정 … VU 101 → 1번 학교 2번 계정). VU가 적어도 100곳에 고르게 퍼진다.

`tokens.js`는 로그인이 한 번이라도 실패하면 바로 멈춘다(실패는 IP 한도에 10분 동안 남으므로).
비밀번호, `PER_UNIVERSITY`, 도메인 목록이 서버와 맞는지 확인한다. 계정 5,000개 발급은 몇 분 걸린다.

`PER_UNIVERSITY=50` 기준:

| 파일 | 형태 | 최대 VU |
|---|---|---|
| `smoke.js` | 5 VU(학교 5곳), 1분 | 5 |
| `load.js` | `VUS`까지 2분 동안 늘리고 → 10분 유지 | 5,000 |
| `spike.js` | `VUS`까지 10초 만에 → 1분 유지 | 5,000 |
| `stress.js` | 계정의 20% → 50% → 100%로 3분씩 늘리고 유지 | 5,000 |

순서는 `smoke.js` → `load.js` → `spike.js` → `stress.js`. 앞 단계가 통과하면 다음으로 간다.
처음에는 `-e VUS=500`처럼 작게 시작한다.

기준(처음 값, 측정 후 조정): 클릭 실패율 1% 미만, p95 300ms 미만, p99 1초 미만.
429나 403이 한 건이라도 나오면 계정이 막히기 전에 바로 멈춘다.

## 내 캠퍼스 조회 Before/After

조회만 수행하며, 같은 서버 빌드에서 기존 세 API와 통합 API의 부하를 비교한다. 운영 배포와 측정 시간은 팀이 별도로 승인한다.

1. 운영 측정은 새벽에 진행하고 `ALLOW_PROD=1`을 명시한다.
2. 사용자는 클릭 없이 내 캠퍼스를 보기만 한다.
3. 1초마다 반복하며 Before는 상세 차례에 활동·상세를 병렬로 요청한다. 상세 차례는 VU마다 분산한다.
4. 한 실행에서 Before와 After를 순서대로 돌리고 부하 측정 중간에 5분 쉰다.
5. 기본 최대 300 VU다. 같은 유지 구간 기준 예상 요청량은 Before 약 `1.2 × VUS`, After 약 `VUS`건/초다.
6. 적용 효과는 첫 반복에만 조회한다. 테스트 계정에 지속 효과가 없다는 가정이다.
7. 시나리오별 HTTP 실패율 1% 미만, 요청 종류별 p95 300ms 미만을 기준으로 하며 401·403·429면 즉시 중단한다.

먼저 위의 테스트 계정·도메인 목록과 Grafana 접근을 준비하고 배포된 빌드가 통합 API를 포함하는지 확인한다. 비밀번호는 환경 변수로만 제공한다. 아래는 **3단계 운영 측정 시** 팀 승인 후 실행할 명령이며, 모든 명령에 같은 `BASE_URL`, `PER_UNIVERSITY`를 사용한다.

```bash
read -s DEV_ACCOUNT_PASSWORD && export DEV_ACCOUNT_PASSWORD
k6 run -e BASE_URL=https://api.devcproject.cloud -e ALLOW_PROD=1 -e PER_UNIVERSITY=50 -e VUS=300 perf/scenarios/clicks/tokens.js
k6 run -e BASE_URL=https://api.devcproject.cloud -e ALLOW_PROD=1 -e PER_UNIVERSITY=50 --summary-export perf/results/campus-smoke.json perf/scenarios/campus/smoke.js
k6 run -e BASE_URL=https://api.devcproject.cloud -e ALLOW_PROD=1 -e PER_UNIVERSITY=50 -e VUS=300 --summary-export perf/results/campus-load.json perf/scenarios/campus/load.js
```

토큰 발급부터 load 종료까지 55분 이내여야 한다. 재측정 시 토큰을 다시 발급한 뒤 `-e ORDER=after-first`를 load 명령에 추가하면 순서를 바꾼다. 각 시나리오는 2분 증가, 10분 유지, 30초 감소다. 중단 시 진행 중 반복은 즉시 종료한다. 초기 상세와 5초 상세 주기는 독립이라 첫 요청 직후 상세가 다시 나갈 수 있다.

유지 구간 각각의 시작·끝 시각을 기록하고 같은 구간의 Grafana 초당 요청, API별 p95, 앱 CPU·GC·힙, Hikari 사용·대기, RDS CPU, Redis 초당 명령을 읽는다. k6 요약의 `name`별 p50/p95/p99, 시나리오별 요청 수·실패율과 받은 바이트를 함께 기록한다. `campus_partial_failure`는 통합 응답의 부분 실패 비율이며 중단시키지 않는다. 실패율·지연 기준 미달이나 부분 실패 발생 시 원인을 확인하고 진행 여부를 결정한다.

로컬 모형 서버 계약 검사: `python3 -m unittest perf/tests/campus_test.py -v` (원격 서버에 요청하지 않음).

## 클릭·공격 5:5 혼합 테스트

**격리된 로컬·스테이징 전용**이다. 학교 점수와 개인 공격 점수가 바뀐다. 알려진 운영 도메인은 `ALLOW_PROD=1`로도 실행할 수 없다. WAS뿐 아니라 PostgreSQL과 Redis도 운영과 공유하지 않는지 먼저 확인한다.

1. 위의 계정·도메인 준비를 마친 뒤, 같은 격리 DB에서 `MIXED_TEST_ENV=1 bash perf/bin/export-attack-targets.sh`를 실행한다 (`DATABASE_URL`, `psql` 필요). 결과는 헤더 없는 `소속 학교 ID,대상 학교 ID` 목록이다. 자기 학교와 현재 동맹을 제외하고 다음 공개 학교를 골라 분산한다. 테스트 중 학교 소속이나 동맹 관계를 바꾸지 않는다.
2. 대상 학교 점수에 초기값을 준비한다. 권장 방법은 **전용 앱을 멈춘 상태**에서 PostgreSQL의 대상 `university.total_score`를 채운 뒤, **새 전용 Redis**로 앱을 시작하고 `rank:univ`에 점수가 올라왔는지 확인하는 것이다. 이미 랭킹이 있는 Redis로 앱만 재시작하면 기존 점수를 유지한다. 계산할 때는 대상별 공격 VU 수 × VU당 최대 공격 횟수 × 1회 최대 피해량보다 여유 있게 잡고, 다음 실행은 같은 시작 스냅샷에서 재개한다. 운영 DB나 Redis에서 이 절차를 실행하지 않는다.
3. 최신 `tokens.js`로 최대 VU 수만큼 토큰을 다시 발급한다. 혼합 테스트는 로그인 당시의 실제 학교 ID도 읽으므로 이전 토큰 파일은 쓸 수 없다. 발급 시작부터 종료까지 55분 안에 들어오도록 실행한다.

```bash
# BASE_URL과 PER_UNIVERSITY는 세 명령에서 같게 설정한다 (미지정 시 localhost:8080, 50).
k6 run -e VUS=50 perf/scenarios/clicks/tokens.js
k6 run -e MIXED_TEST_ENV=1 --summary-export perf/results/mixed-smoke.json perf/scenarios/mixed/smoke.js
k6 run -e MIXED_TEST_ENV=1 -e VUS=50 --summary-export perf/results/mixed-load.json perf/scenarios/mixed/load.js
```

- **5:5는 발송한 HTTP 요청 수 기준**이다. VU마다 계정 1개를 고정하고 두 액션을 교대한다. 홀수·짝수 VU가 서로 다른 액션으로 시작한다. 한 계정의 요청 시작 간격은 최소 1초이며 `CLICK_COUNT` 기본값은 12, 허용 범위는 정수 1~14다. `VUS`는 두 액션을 합친 값이며 부하에서는 짝수만 받는다. 스모크는 고정 6 VU다. `TARGETS_FILE`을 지정하면 기본 `perf/data/attack-targets.csv` 대신 그 파일을 읽는다 (절대 경로 권장).
- 공격 비중 48~52%(램프·종료 구간의 차이 허용), API별 실패율 1% 미만·p95 300ms 미만·p99 1초 미만을 초기 기준으로 둔다. `200`이어도 본문·학교 ID·수락 수가 다르거나 공격 피해가 0이면 실패다. 0 피해는 별도 집계하며 한 건도 허용하지 않는다. 401·403·429는 즉시 중단한다.
- `mixed_successful_requests{name:clicks}`와 `{name:attacks}`의 `rate`는 전체 실행의 API별 성공 RPS다. **지속 처리량은 유지 구간**에서 Grafana의 API별 실제 RPS·p95와 함께 판단한다. VU 수가 목표 RPS는 아니다. 앱 CPU·GC, HikariCP 대기, PostgreSQL의 동맹 조회 지연도 같은 시간 구간에서 본다. 스모크 후 50 → 100 → 200 VU처럼 별도 실행으로 늘린다.
- 로컬 모형 서버 회귀 검증: `python3 perf/tests/mixed_test.py` (k6 필요, 실서버에는 요청하지 않음).

## 클릭·공격·지원 8:1:1 테스트

실행하려면 `MIXED_TEST_ENV=1`이 필요하다. 운영 주소는 클릭 테스트와 같이 `ALLOW_PROD=1`을 붙여야 하고, VU는 `PROD_MAX_VUS`까지다.
학교 점수가 바뀌고, 테스트 연합이 `ALLIANCE_HOURS`(기본 72시간) 동안 남는다(연합을 지우는 API는 없다).
운영에서 실행하면 그 점수와 연합이 운영 화면에 그대로 보인다. 짧게 남기려면 `alliances.js`를 `-e ALLIANCE_HOURS=6`으로 실행한다.

연합은 학교 순서(`universities.csv`)로 2곳씩 묶는다: 1·2번, 3·4번, … 99·100번 학교.

- 지원: 내 연합의 짝 학교
- 공격: 다음 짝의 첫 학교. 이번 실행에서 VU가 있는 학교 안에서만 돌아서(VU 10개면 9·10번 학교 → 1번 학교) 점수가 쌓이는 학교만 공격한다

```bash
# BASE_URL과 PER_UNIVERSITY는 모든 명령에서 같게 설정한다 (미지정 시 localhost:8080, 50).
# 토큰은 100개 이상 필요하다 (학교마다 1번 계정의 토큰으로 학교 ID와 연합을 다룬다)
k6 run -e VUS=100 perf/scenarios/clicks/tokens.js
k6 run -e MIXED_TEST_ENV=1 perf/scenarios/combat/alliances.js
k6 run -e MIXED_TEST_ENV=1 --summary-export perf/results/combat-smoke.json perf/scenarios/combat/smoke.js
k6 run -e MIXED_TEST_ENV=1 -e VUS=100 --summary-export perf/results/combat-load.json perf/scenarios/combat/load.js
```

- `alliances.js`는 짝마다 앞 학교의 1번 계정이 연합을 만들고, 뒤 학교의 1번 계정이 신청하고, 앞 학교 계정이 승인한다. 이미 그 짝으로 연합이 있으면 건너뛰어서 다시 실행해도 된다. 테스트 학교가 다른 학교와 연합이면 바로 멈춘다
- **8:1:1은 VU마다 10번 요청 중** 클릭 8번, 공격 1번, 지원 1번이다. VU마다 시작 위치를 달리해 공격·지원이 같은 초에 몰리지 않는다. 회원당 한도는 세 API가 함께 쓰므로 VU 1개 = 계정 1개, 1초에 한 번이다
- 요청마다 `clickIntervals`(길이 `CLICK_COUNT - 1`, 값 0.05초)를 보낸다. 서버는 길이가 다르거나, 0.01 이하인 간격이 3번 이어지면(동시 클릭 4번) `CLICK_SHORT_INTERVAL`로 거절한다
- `CLICK_COUNT` 기본값은 11, 허용 범위는 정수 1~11이다. 12클릭 이상 요청은 180초에 150번까지라(`SustainedClickLimiter`) 1초에 한 번 보내면 약 151초째에 429가 난다. 12/02 측정(14클릭)은 이 한도가 생기기 전이다
- 공격 대상 학교에 점수가 없으면 피해가 0이라 실패로 센다. 점수가 없는 새 환경이면 혼합 테스트의 2번처럼 초기 점수를 준비한다
- 기준: 공격·지원 비중 각 8~12%, API별 성공률 99% 초과·p95 300ms 미만·p99 1초 미만. `200`이어도 학교 ID·수락 수가 다르거나 피해·지원 점수가 0이면 실패다
- 401·403·429, `CLICK_SHORT_INTERVAL`, `ATTACK_ALLY_UNIVERSITY`, `ASSIST_NOT_ALLY`가 나오면 바로 멈춘다. 시작 전에도 쓰는 학교의 연합을 확인해서, 없으면 요청을 보내지 않는다
- 공격·지원은 요청마다 DB로 연합 관계를 확인한다(`AllianceAllyChecker`). 클릭과 달리 요청의 20%가 DB를 쓰므로 HikariCP 대기와 PostgreSQL 지연도 함께 본다
- 로컬 모형 서버 회귀 검증: `python3 perf/tests/combat_test.py` (k6 필요, 실서버에는 요청하지 않음)

## 운영 보호 장치

`devcproject.cloud`와 그 하위 도메인은 운영으로 본다.

- 운영 주소는 `-e ALLOW_PROD=1`을 붙여야 실행된다
- `stress.js`는 `ALLOW_PROD=1`이어도 운영에서 실행되지 않는다
- 운영에서는 VU를 `PROD_MAX_VUS`(`lib/config.js`)개까지만 쓴다

초당 수천 건은 운영 WAS(t4g.small 1대)가 버틸 수 있는 양이 아니다. 계정 5,000개 규모는 운영과 같은 사양의 별도 환경에서,
같은 리전의 EC2에서 k6를 실행한다. 집 회선 하나로는 실행하는 쪽이 먼저 막힌다.

## 결과 보기

- k6 요약의 `http_req_duration{name:clicks}`는 네트워크를 포함한 사용자 체감 시간이다. 로그인은 `tokens.js`에서 따로 하므로 섞이지 않는다
- 서버 성능과 전후 비교는 Grafana의 서버 쪽 `http_server_requests` p95로 판단한다
- 두 값의 차이가 계속 커지면 실행하는 쪽 네트워크가 병목이다

## 알려진 한계

- 좌표를 보내지 않아 도서관 보너스 경로는 재지 않는다
- 학과는 학교마다 하나라 학과 순위 키는 학교당 하나에 몰린다
