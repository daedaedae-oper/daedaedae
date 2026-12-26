import type { ReactNode } from 'react';
import type { UserProfile } from '../api/users';
import { ImageFallback } from './SharedImage';

/** 내 정보와 공개 프로필이 공유하는 표시 필드. 비공개 내용은 호출자가 명시적으로 전달한다. */
/** clickPowerHidden drops the per-click points from the clicker row (another student's info shows the level only). */
export function StudentProfileCard({ info, label, memberId, email, admin, footer, clickPowerHidden = false }: {
  info: UserProfile; label: string; memberId?: number; email?: string; admin?: boolean; footer?: ReactNode; clickPowerHidden?: boolean;
}) {
  const rows: Array<[string, string, string]> = [
    ...(memberId === undefined ? [] : [['회원 ID', String(memberId), 'my-info-id'] as [string, string, string]]),
    ...(email === undefined ? [] : [['학교 이메일', email, 'my-info-email'] as [string, string, string]]),
    ['학교', info.university.name, 'my-info-university'],
    ['학과', info.department.name, 'my-info-department'],
    ['클리커', clickPowerHidden ? `Lv.${info.clicker.level}` : `Lv.${info.clicker.level} · 클릭당 ${info.clicker.clickPower}점`, 'my-info-clicker'],
    ['기여도', `${info.totalContribScore.toLocaleString()}점`, 'my-info-contribution'],
    ['공격 점수', `${info.totalAttackScore.toLocaleString()}점`, 'my-info-attack'],
  ];
  return (
    <section aria-label={label} className="rpg-box p-3 bg-[#fdf5df] border-2 border-[#261608] shadow-[2px_2px_0px_#261608] flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <div className="w-14 h-14 shrink-0 border-2 border-[#261608] bg-[#faecc7] overflow-hidden flex items-center justify-center text-lg font-black">
          <ImageFallback url={info.profileImageUrl ?? undefined} name={info.nickname} fallback={info.nickname.slice(0, 1)} className="w-full h-full" />
        </div>
        <div className="min-w-0">
          <p data-testid="my-info-nickname" className="text-base font-black truncate">{info.nickname}</p>
          {admin && <p className="text-[10px] font-bold text-[#1d4ed8]">관리자</p>}
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
        {rows.map(([rowLabel, value, testId]) => (
          <div key={rowLabel} className="contents">
            <dt className="text-[#8b5327] font-bold">{rowLabel}</dt>
            <dd data-testid={testId} className="break-all">{value}</dd>
          </div>
        ))}
      </dl>
      {footer}
    </section>
  );
}
