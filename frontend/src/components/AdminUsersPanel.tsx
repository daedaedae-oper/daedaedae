import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import {
  SUSPENSION_RULES, USER_NOT_FOUND_CODE, USER_STATUS_CONFLICT_CODE, parseUserStatusTarget, useAbuseRankings, useAdminUser,
  useChangeUserStatus, useRecheckRoleOnForbidden, type AdminUser, type AdminUserStatus, type AdminUserStatusRequest,
  type AdminUserStatusResponse,
} from '../api/admin';
import { errorMessage, isApiError } from '../api/errors';
import { formatSuspendedUntil } from '../utils/formatSuspension';
import { ADMIN_BOX, ADMIN_BUTTON, ADMIN_INPUT, AdminForbiddenNotice } from './adminUi';

// Member status and abuse ranking (SCRUM-174, plan .agents/01-PLAN/261119-1054-scrum174_admin_users_abuse.md).
// The admin looks the member up first: the change carries the version they saw, so it never overwrites a status another
// admin set in between (409 USER_STATUS_CONFLICT).

const LOGGED_OUT = '그 회원은 바로 로그아웃돼요.';
const STATUS_OPTIONS: ReadonlyArray<{ value: AdminUserStatus; label: string; verb: string; effect: string }> = [
  { value: 'SUSPENDED', label: '기간 정지', verb: '정지하기', effect: `${LOGGED_OUT} 기간이 끝나면 다시 로그인할 수 있어요.` },
  { value: 'BANNED', label: '영구 정지', verb: '영구 정지하기', effect: `${LOGGED_OUT} 관리자가 해제할 때까지 다시 로그인할 수 없어요.` },
  { value: 'ACTIVE', label: '해제', verb: '해제하기', effect: '회원은 바로 다시 로그인할 수 있어요.' },
];
const DAY_PRESETS = [1, 3, 7, 30];
const option = (status: AdminUserStatus) => STATUS_OPTIONS.find(({ value }) => value === status)!;
const who = (userId: number, nickname?: string | null) => `회원 #${userId}${nickname ? ` (${nickname})` : ''}`;

function statusText({ status, suspendedUntil }: AdminUserStatusResponse): string {
  if (status === 'BANNED') return '영구 정지';
  if (status === 'SUSPENDED') return suspendedUntil ? `${formatSuspendedUntil(suspendedUntil)}까지 정지` : '정지';
  return '정상';
}

export interface AdminUserTarget {
  userId: number;
  nickname: string | null;
}

/** Key it by the target: a prefilled ID from the abuse ranking starts a fresh form and is looked up at once. */
export function AdminUserStatusPanel({ adminId, target, onGoToLogin }: { adminId: number; target?: AdminUserTarget; onGoToLogin: () => void }) {
  const id = useId();
  const [input, setInput] = useState(target ? String(target.userId) : '');
  const [userId, setUserId] = useState<number | null>(target && target.userId !== adminId ? target.userId : null);
  const [problem, setProblem] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ nickname: string; result: AdminUserStatusResponse }>>([]);
  const [busy, setBusy] = useState(false);
  const user = useAdminUser(adminId, userId);
  const [changeError, setChangeError] = useState<unknown>(null);
  const forbidden = useRecheckRoleOnForbidden(changeError ?? user.error);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (problem) alert.current?.focus(); }, [problem]);
  if (forbidden) return <AdminForbiddenNotice onGoToLogin={onGoToLogin} />;

  const lookUp = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseUserStatusTarget(input, adminId);
    if ('problem' in parsed) { setProblem(parsed.problem); return; }
    setProblem(null);
    if (parsed.userId === userId) void user.refetch();
    else setUserId(parsed.userId);
  };
  const notFound = isApiError(user.error) && user.error.code === USER_NOT_FOUND_CODE;
  const latest = history[0];

  return <>
    {latest && <p role="status" data-testid="admin-user-status-done" className={`${ADMIN_BOX} text-xs text-[#14532d]`}>
      {who(latest.result.userId, latest.nickname)}: {statusText(latest.result)}
    </p>}
    <form noValidate onSubmit={lookUp} aria-label="회원 조회" className={`${ADMIN_BOX} text-xs`}>
      <label htmlFor={`${id}-user`} className="font-bold">회원 ID</label>
      <input id={`${id}-user`} name="userId" inputMode="numeric" autoComplete="off" value={input} disabled={busy}
        onChange={(event) => { setInput(event.target.value); setProblem(null); setUserId(null); }} aria-invalid={problem !== null}
        aria-describedby={problem ? `${id}-problem` : undefined} className={ADMIN_INPUT} />
      {problem && <p id={`${id}-problem`} ref={alert} role="alert" tabIndex={-1} className="text-[#7f1d1d]">{problem}</p>}
      <button type="submit" className={ADMIN_BUTTON} disabled={busy || user.isFetching}>조회</button>
    </form>
    {userId !== null && (user.isError && !user.isFetching ? (
      <p role="alert" className={`${ADMIN_BOX} text-xs text-[#7f1d1d]`}>
        {notFound ? '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.' : `회원을 조회하지 못했어요. ${errorMessage(user.error)}`}
      </p>
    ) : user.data ? (
      <StatusForm key={userId} adminId={adminId} user={user.data} refreshing={user.isFetching} onRefresh={() => void user.refetch()}
        onBusy={setBusy} onError={setChangeError}
        onDone={(result) => setHistory((list) => [{ nickname: user.data.profile.nickname, result }, ...list])} />
    ) : <p role="status" className={`${ADMIN_BOX} text-xs`}>회원을 조회하는 중…</p>)}
    {history.length > 0 && (
      <section aria-label="이 화면에서 바꾼 기록" className={`${ADMIN_BOX} text-xs`}>
        <h2 className="font-black text-sm">이 화면에서 바꾼 기록</h2>
        <ol className="list-disc pl-5">
          {history.map(({ nickname, result }, index) => <li key={index}>{who(result.userId, nickname)}: {statusText(result)}</li>)}
        </ol>
        <p className="text-[11px]">화면을 나가면 기록은 사라져요.</p>
      </section>
    )}
  </>;
}

type FormProblem = { field: 'status' | 'days' | 'reason'; message: string };

/** The member's current status, the change form and its confirmation. */
function StatusForm({ adminId, user, refreshing, onRefresh, onBusy, onError, onDone }: {
  adminId: number; user: AdminUser; refreshing: boolean; onRefresh: () => void;
  /** True from the confirmation to its end: the member ID must not change under it. */
  onBusy: (busy: boolean) => void; onError: (error: unknown) => void; onDone: (result: AdminUserStatusResponse) => void;
}) {
  const id = useId();
  const { profile, status: current } = user;
  const [choice, setChoice] = useState<AdminUserStatus | null>(null);
  const [days, setDays] = useState<number | 'custom'>(7);
  const [customDays, setCustomDays] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [conflict, setConflict] = useState(false);
  const [confirming, setConfirming] = useState<AdminUserStatusRequest | null>(null);
  const change = useChangeUserStatus(adminId);
  const alert = useRef<HTMLParagraphElement>(null);
  const confirmBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (problem || conflict || change.error) alert.current?.focus(); }, [problem, conflict, change.error]);
  useEffect(() => { if (confirming) confirmBox.current?.focus(); onBusy(confirming !== null); }, [confirming, onBusy]);

  const needsReason = choice === 'SUSPENDED' || choice === 'BANNED';
  const next = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setConflict(false);
    if (choice === null) { setProblem({ field: 'status', message: '바꿀 상태를 골라 주세요.' }); return; }
    const chosenDays = days === 'custom' ? Number(/^\d+$/.test(customDays.trim()) ? customDays : NaN) : days;
    if (choice === 'SUSPENDED' && !(chosenDays >= 1 && chosenDays <= SUSPENSION_RULES.maxDays)) {
      setProblem({ field: 'days', message: `정지 기간은 1일부터 ${SUSPENSION_RULES.maxDays}일까지 입력해 주세요.` });
      return;
    }
    if (needsReason && !reason.trim()) { setProblem({ field: 'reason', message: '정지 사유를 입력해 주세요.' }); return; }
    setProblem(null);
    change.reset();
    setConfirming({
      status: choice, version: current.version,
      ...(choice === 'SUSPENDED' && { days: chosenDays }),
      ...(needsReason && { reason: reason.trim() }),
    });
  };
  const apply = () => {
    if (!confirming || change.isPending) return;
    onError(null);
    change.mutate({ userId: profile.id, request: confirming }, {
      onSuccess: (result) => {
        onDone(result);
        setConfirming(null);
        setChoice(null);
        setReason('');
      },
      onError: (error) => {
        onError(error);
        if (isApiError(error) && error.code === USER_STATUS_CONFLICT_CODE) {
          setConfirming(null);
          setConflict(true);
          change.reset();
          onRefresh();
        }
      },
    });
  };
  const failure = change.error ? (isApiError(change.error) && change.error.code === USER_NOT_FOUND_CODE
    ? '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.' : `상태를 바꾸지 못했어요. ${errorMessage(change.error)}`) : null;
  const disabled = refreshing || confirming !== null;
  // "해제" has nothing to do for a member in good standing.
  const options = STATUS_OPTIONS.filter(({ value }) => value !== 'ACTIVE' || current.status !== 'ACTIVE');
  const rows: Array<[string, string]> = [
    ['회원', who(profile.id, profile.nickname)],
    ['소속', `${profile.university.name} ${profile.department.name}`],
    ['현재 상태', statusText(current)],
    ...(current.reason ? [['정지 사유', current.reason] as [string, string]] : []),
  ];
  const problemProps = (field: FormProblem['field']) => ({
    'aria-invalid': problem?.field === field, 'aria-describedby': problem?.field === field ? `${id}-problem` : undefined,
  });

  return <>
    <dl aria-label="회원 상태" data-testid="admin-user-current" aria-busy={refreshing} className={`${ADMIN_BOX} text-xs`}>
      {rows.map(([name, value]) => <div key={name} className="flex gap-2">
        <dt className="font-bold shrink-0 w-16">{name}</dt><dd className="min-w-0 break-words whitespace-pre-wrap">{value}</dd>
      </div>)}
    </dl>
    {conflict && <p ref={alert} role="alert" tabIndex={-1} className={`${ADMIN_BOX} text-xs text-[#7f1d1d]`}>
      그 사이 회원 상태가 바뀌어서 적용하지 않았어요. 위의 최신 상태를 확인하고 다시 시도해 주세요.
    </p>}
    <form noValidate onSubmit={next} aria-label="회원 상태 변경" className={`${ADMIN_BOX} text-xs`}>
      <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
        <legend className="font-bold mb-1">바꿀 상태</legend>
        {options.map(({ value, label }) => (
          <label key={value} className="flex items-center gap-2 min-h-11 cursor-pointer">
            <input type="radio" name="status" value={value} checked={choice === value} className="w-5 h-5"
              onChange={() => { setChoice(value); setProblem(null); }} />
            {label}
          </label>
        ))}
      </fieldset>
      {choice === 'SUSPENDED' && <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
        <legend className="font-bold mb-1">정지 기간</legend>
        <div className="flex flex-wrap gap-x-4">
          {[...DAY_PRESETS, 'custom' as const].map((value) => (
            <label key={value} className="flex items-center gap-2 min-h-11 cursor-pointer">
              <input type="radio" name="days" value={value} checked={days === value} className="w-5 h-5"
                onChange={() => { setDays(value); setProblem(null); }} />
              {value === 'custom' ? '직접 입력' : `${value}일`}
            </label>
          ))}
        </div>
        {days === 'custom' && <input aria-label={`정지 일수 (1~${SUSPENSION_RULES.maxDays})`} inputMode="numeric" autoComplete="off" value={customDays}
          placeholder={`1~${SUSPENSION_RULES.maxDays}`} onChange={(event) => { setCustomDays(event.target.value); setProblem(null); }}
          {...problemProps('days')} className={ADMIN_INPUT} />}
      </fieldset>}
      {needsReason && <>
        <label htmlFor={`${id}-reason`} className="font-bold">정지 사유 (관리자만 볼 수 있어요)</label>
        <textarea id={`${id}-reason`} rows={3} maxLength={SUSPENSION_RULES.maxReasonLength} value={reason} disabled={disabled}
          onChange={(event) => { setReason(event.target.value); setProblem(null); }} {...problemProps('reason')} className={ADMIN_INPUT} />
      </>}
      {problem && <p id={`${id}-problem`} ref={alert} role="alert" tabIndex={-1} className="text-[#7f1d1d]">{problem.message}</p>}
      {!confirming && <button type="submit" className={`${ADMIN_BUTTON} plaque-yellow`} disabled={disabled}>다음</button>}
    </form>
    {confirming && (
      <div ref={confirmBox} tabIndex={-1} role="group" aria-label="상태 변경 확인" className={`${ADMIN_BOX} text-xs`}>
        <p className="font-black text-sm">
          {who(profile.id, profile.nickname)}을(를) {confirming.days ? `${confirming.days}일 동안 정지` : option(confirming.status).label}할까요?
        </p>
        <p>{option(confirming.status).effect}</p>
        {confirming.reason && <p className="break-words whitespace-pre-wrap">사유: {confirming.reason}</p>}
        {failure && <p ref={alert} role="alert" tabIndex={-1} className="text-[#7f1d1d]">{failure}</p>}
        <div className="flex gap-2">
          <button type="button" className={`${ADMIN_BUTTON} plaque-yellow flex-1`} disabled={change.isPending} onClick={apply}>
            {change.isPending ? '바꾸는 중…' : option(confirming.status).verb}
          </button>
          <button type="button" className={`${ADMIN_BUTTON} flex-1`} disabled={change.isPending} onClick={() => { setConfirming(null); change.reset(); }}>취소</button>
        </div>
      </div>
    )}
  </>;
}

export function AdminAbuseRanking({ adminId, page, onPage, onChangeStatus, onGoToLogin }: {
  adminId: number; page: number; onPage: (page: number) => void; onChangeStatus: (target: AdminUserTarget) => void; onGoToLogin: () => void;
}) {
  const query = useAbuseRankings(adminId, page);
  const forbidden = useRecheckRoleOnForbidden(query.error);
  if (forbidden) return <AdminForbiddenNotice onGoToLogin={onGoToLogin} />;
  const data = query.data;
  return <>
    <p className="text-xs">최근 3일(오늘 포함, 한국 시간) 동안 클릭 제한을 넘긴 횟수가 많은 순서예요.</p>
    <button type="button" className={ADMIN_BUTTON} onClick={() => void query.refetch()} disabled={query.isFetching}>순위 새로고침</button>
    <div aria-busy={query.isFetching} className="text-xs">
      {query.isPending ? <p role="status">어뷰징 순위를 불러오는 중…</p> : query.isError ? (
        <div className={ADMIN_BOX}>
          <p role="alert">어뷰징 순위를 불러오지 못했어요. {errorMessage(query.error)}</p>
          <button type="button" className={ADMIN_BUTTON} onClick={() => void query.refetch()}>어뷰징 순위 다시 조회</button>
        </div>
      ) : query.data.content.length === 0 ? (
        <p className={ADMIN_BOX}>{page === 0 ? '최근 3일 동안 기록된 부정행위가 없어요.' : '이 페이지에 순위가 없어요. 이전 페이지를 확인해 주세요.'}</p>
      ) : (
        <ol aria-label="어뷰징 순위" className="flex flex-col gap-2">
          {query.data.content.map((item) => (
            <li key={item.userId} data-testid="admin-abuse-row" className={`${ADMIN_BOX} flex-row items-center justify-between gap-2`}>
              <div className="min-w-0 break-words">
                <p className="font-bold">{item.rank}위 · {item.nickname ?? '알 수 없는 회원'}</p>
                <p className="text-[11px]">회원 #{item.userId} · 부정행위 {item.abuseCount.toLocaleString()}회</p>
              </div>
              <button type="button" className={`${ADMIN_BUTTON} shrink-0`} aria-label={`${who(item.userId, item.nickname)} 상태 변경`}
                onClick={() => onChangeStatus({ userId: item.userId, nickname: item.nickname })}>상태 변경</button>
            </li>
          ))}
        </ol>
      )}
    </div>
    <p role="status" className="text-xs">{page + 1}페이지{data && !query.isError ? ` · 전체 ${data.totalElements.toLocaleString()}명` : ''}{query.isFetching ? ' · 조회 중…' : ''}</p>
    <nav aria-label="어뷰징 순위 페이지" className="flex justify-between gap-3 mt-auto">
      <button type="button" className={ADMIN_BUTTON} disabled={page === 0 || query.isFetching} onClick={() => onPage(page - 1)}>이전 페이지</button>
      <button type="button" className={ADMIN_BUTTON} disabled={query.isFetching || query.isError || !data?.hasNext} onClick={() => onPage(page + 1)}>다음 페이지</button>
    </nav>
  </>;
}
