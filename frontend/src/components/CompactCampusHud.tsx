import type { SchoolId } from '../data/schoolIds';
import { SharedImage } from './SharedImage';
import { CampusRankButton, CampusScoreBox } from './CampusScoreRank';

interface CompactCampusHudProps {
  schoolName: string;
  schoolInitial: string;
  /** 서버의 학교 로고. 없으면 기본 로고나 글자를 보여 준다. */
  schoolLogoUrl?: string | null;
  schoolId: SchoolId;
  badgeColor: string;
  score: number;
  rank: number | null;
  rankDelta: string | null;
  mode?: 'mine' | 'visit';
  onOpenRankings: () => void;
}

export function CompactCampusHud({ schoolName, schoolInitial, schoolLogoUrl, schoolId, badgeColor, score, rank, rankDelta, mode = 'mine', onOpenRankings }: CompactCampusHudProps) {
  return <div className="campus-compact-hud rpg-box flex items-center gap-1.5 px-2 min-h-11 font-pixel">
    {mode === 'visit' && <span className="shrink-0 font-pixel text-xs font-bold text-[#fef08a] bg-[#0284c7] border border-[#261608] px-1 leading-tight">방문 중</span>}
    <span className="shrink-0 size-7 border-2 border-[#261608] flex items-center justify-center font-bold" style={{ backgroundColor: badgeColor }}><SharedImage target={{ type: 'school', id: schoolId }} url={schoolLogoUrl} name={schoolName} className="size-full" fallback={schoolInitial} /></span>
    <span className="min-w-0 flex-1 truncate font-pixel text-xs font-bold" title={schoolName}>{schoolName}</span>
    <CampusScoreBox score={score} compact />
    <CampusRankButton rank={rank} rankDelta={rankDelta} compact onOpenRankings={onOpenRankings} />
  </div>;
}
