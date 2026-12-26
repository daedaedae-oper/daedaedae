import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import {
  USER_NOT_FOUND_CODE, parseUserRoleTarget, useChangeUserRole, useRecheckRoleOnForbidden,
  type AdminUserRole,
} from '../api/admin';
import { errorMessage, isApiError } from '../api/errors';
import { useUserProfile } from '../api/users';
import { ADMIN_BOX, ADMIN_BUTTON, ADMIN_INPUT, AdminForbiddenNotice } from './adminUi';

// Admin role management (plan .agents/01-PLAN/261226-1856-admin_role_management.md). Every confirmation fetches a
// fresh public profile before enabling execution so an admin never promotes or demotes based on stale cache data.

const ROLE_OPTIONS: ReadonlyArray<{
  value: AdminUserRole;
  label: string;
  verb: string;
  done: string;
  effect: string;
  caution?: string;
}> = [
  {
    value: 'ADMIN',
    label: '관리자로 지정',
    verb: '지정하기',
    done: '관리자로 지정됨',
    effect: '그 회원은 바로 로그아웃되고, 다시 로그인하면 관리자 기능을 쓸 수 있어요.',
    caution: '여러 사람이 함께 쓰는 계정은 지정하지 마세요.',
  },
  {
    value: 'USER',
    label: '관리자에서 해제',
    verb: '해제하기',
    done: '관리자에서 해제됨',
    effect: '그 회원은 바로 로그아웃되고, 관리자 기능을 쓸 수 없어요.',
  },
];

const option = (role: AdminUserRole) => ROLE_OPTIONS.find(({ value }) => value === role)!;
const who = (userId: number, nickname?: string | null) => `회원 #${userId}${nickname ? ` (${nickname})` : ''}`;

interface PendingConfirmation {
  userId: number;
  role: AdminUserRole;
  attempt: number;
}

export function AdminUserRolePanel({ adminId, onGoToLogin }: { adminId: number; onGoToLogin: () => void }) {
  const id = useId();
  const [input, setInput] = useState('');
  const [role, setRole] = useState<AdminUserRole | null>(null);
  const [confirming, setConfirming] = useState<PendingConfirmation | null>(null);
  const [problem, setProblem] = useState<{ field: 'userId' | 'role'; message: string } | null>(null);
  const [latest, setLatest] = useState<{ userId: number; nickname: string; role: AdminUserRole } | null>(null);
  const attemptRef = useRef(0);
  const change = useChangeUserRole();
  const forbidden = useRecheckRoleOnForbidden(change.error);
  const problemAlert = useRef<HTMLParagraphElement>(null);

  useEffect(() => { if (problem) problemAlert.current?.focus(); }, [problem]);

  if (forbidden) return <AdminForbiddenNotice onGoToLogin={onGoToLogin} />;

  const next = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseUserRoleTarget(input, adminId);
    if ('problem' in parsed) { setProblem({ field: 'userId', message: parsed.problem }); return; }
    if (role === null) { setProblem({ field: 'role', message: '바꿀 권한을 골라 주세요.' }); return; }
    setProblem(null);
    change.reset();
    attemptRef.current += 1;
    setConfirming({ userId: parsed.userId, role, attempt: attemptRef.current });
  };

  const apply = (target: PendingConfirmation, nickname: string) => {
    if (change.isPending) return;
    change.mutate({ userId: target.userId, role: target.role }, {
      onSuccess: (result) => {
        setLatest({ userId: result.userId, nickname, role: result.role });
        setConfirming(null);
        setInput('');
        setRole(null);
      },
    });
  };

  const failure = change.error ? (isApiError(change.error) && change.error.code === USER_NOT_FOUND_CODE
    ? '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.' : `권한을 바꾸지 못했어요. ${errorMessage(change.error)}`) : null;

  return <>
    {latest && !confirming && <p role="status" data-testid="admin-user-role-done" className={`${ADMIN_BOX} text-xs text-[#14532d]`}>
      {who(latest.userId, latest.nickname)}: {option(latest.role).done}
    </p>}
    <form noValidate onSubmit={next} aria-label="관리자 권한 변경" className={`${ADMIN_BOX} text-xs`}>
      <p>회원 ID는 그 회원의 내 정보 화면에서 볼 수 있어요.</p>
      <label htmlFor={`${id}-user`} className="font-bold">회원 ID</label>
      <input id={`${id}-user`} name="userId" inputMode="numeric" autoComplete="off" value={input} disabled={change.isPending || confirming !== null}
        onChange={(event) => { setInput(event.target.value); setProblem(null); }} aria-invalid={problem?.field === 'userId'}
        aria-describedby={problem?.field === 'userId' ? `${id}-problem` : undefined} className={ADMIN_INPUT} />
      <fieldset className="flex flex-col gap-1.5" disabled={change.isPending || confirming !== null}>
        <legend className="font-bold mb-1">바꿀 권한</legend>
        {ROLE_OPTIONS.map(({ value, label }) => (
          <label key={value} className="flex items-center gap-2 min-h-11 cursor-pointer">
            <input type="radio" name="role" value={value} checked={role === value} className="w-5 h-5"
              onChange={() => { setRole(value); setProblem(null); }} />
            {label}
          </label>
        ))}
      </fieldset>
      {problem && <p id={`${id}-problem`} ref={problemAlert} role="alert" tabIndex={-1} className="text-[#7f1d1d]">{problem.message}</p>}
      {!confirming && <button type="submit" className={`${ADMIN_BUTTON} plaque-yellow`}>다음</button>}
    </form>
    {confirming && (
      <RoleChangeConfirm
        key={confirming.attempt}
        target={confirming}
        isPending={change.isPending}
        failure={failure}
        errorToken={change.error}
        onApply={(nickname) => apply(confirming, nickname)}
        onCancel={() => { setConfirming(null); change.reset(); }}
      />
    )}
  </>;
}

function RoleChangeConfirm({ target, isPending, failure, errorToken, onApply, onCancel }: {
  target: PendingConfirmation;
  isPending: boolean;
  failure: string | null;
  errorToken: unknown;
  onApply: (nickname: string) => void;
  onCancel: () => void;
}) {
  const profile = useUserProfile(target.userId);
  const { refetch } = profile;
  const [freshReady, setFreshReady] = useState(false);
  const mounted = useRef(true);
  const confirmBox = useRef<HTMLDivElement>(null);
  const failureAlert = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    mounted.current = true;
    confirmBox.current?.focus();
    void refetch({ cancelRefetch: false }).then((result) => {
      if (mounted.current && result.isSuccess) setFreshReady(true);
    });
    return () => { mounted.current = false; };
  }, [refetch]);

  useEffect(() => {
    if (errorToken) failureAlert.current?.focus();
  }, [errorToken]);

  const retryProfile = () => {
    setFreshReady(false);
    void refetch({ cancelRefetch: false }).then((result) => {
      if (mounted.current && result.isSuccess) setFreshReady(true);
    });
  };

  const selected = option(target.role);
  const profileReady = freshReady && !profile.isFetching && !profile.isError && Boolean(profile.data);
  const profileNotFound = profile.isError && isApiError(profile.error) && profile.error.code === USER_NOT_FOUND_CODE;

  return (
    <div ref={confirmBox} tabIndex={-1} role="group" aria-label="권한 변경 확인" className={`${ADMIN_BOX} text-xs`}>
      {profileReady && profile.data ? (
        <>
          <p className="font-black text-sm">{who(target.userId, profile.data.nickname)}을(를) {selected.label}할까요?</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
            <div className="contents">
              <dt className="text-[#8b5327] font-bold">회원 ID</dt>
              <dd>{profile.data.id}</dd>
            </div>
            <div className="contents">
              <dt className="text-[#8b5327] font-bold">닉네임</dt>
              <dd className="break-all">{profile.data.nickname}</dd>
            </div>
            <div className="contents">
              <dt className="text-[#8b5327] font-bold">학교</dt>
              <dd className="break-all">{profile.data.university.name}</dd>
            </div>
            <div className="contents">
              <dt className="text-[#8b5327] font-bold">학과</dt>
              <dd className="break-all">{profile.data.department.name}</dd>
            </div>
          </dl>
        </>
      ) : profile.isError && !profile.isFetching ? (
        <div role="alert" className="flex flex-col gap-2 text-[#7f1d1d]">
          <p>
            {profileNotFound
              ? '회원을 찾을 수 없어요. 없거나 탈퇴한 회원이에요.'
              : `회원 정보를 불러오지 못했어요. ${errorMessage(profile.error)}`}
          </p>
          {!profileNotFound && (
            <button type="button" className={`${ADMIN_BUTTON} self-start`} disabled={profile.isFetching} onClick={retryProfile}>
              다시 조회
            </button>
          )}
        </div>
      ) : (
        <p role="status">회원 정보를 조회하는 중…</p>
      )}
      <p>{selected.effect}</p>
      {selected.caution && <p className="font-bold">{selected.caution}</p>}
      {failure && <p ref={failureAlert} role="alert" tabIndex={-1} className="text-[#7f1d1d]">{failure}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          className={`${ADMIN_BUTTON} plaque-yellow flex-1`}
          disabled={isPending || !profileReady}
          onClick={() => { if (!isPending && profileReady && profile.data) onApply(profile.data.nickname); }}
        >
          {isPending ? '바꾸는 중…' : selected.verb}
        </button>
        <button type="button" className={`${ADMIN_BUTTON} flex-1`} disabled={isPending} onClick={onCancel}>취소</button>
      </div>
    </div>
  );
}
