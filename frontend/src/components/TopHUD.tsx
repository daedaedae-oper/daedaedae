import type { SchoolId } from '../data/schoolIds.ts';
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSoundSettings } from '../hooks/useSoundSettings';
import { isAudible } from '../utils/audioSettings';
import { SoundSettingsPopover } from './SoundSettingsPopover';
import { ArrowLeft, Info, Volume2, VolumeX } from 'lucide-react';
import { CampusRankButton, CampusScoreBox } from './CampusScoreRank';
import { soundManager } from '../utils/sound';
import { SharedImage } from './SharedImage.tsx';
import type { SchoolView } from '../data/schoolDirectory.ts';
import { MarqueeText } from './MarqueeText.tsx';
import { CampusProgressBar } from './CampusProgressBar';
import { CAMPUS_STAGES } from '../data/gameRules';

interface TopHUDProps {
  /** 표시할 학교명. 칸보다 길면 MarqueeText로 왕복 표시한다. */
  schoolName: string;
  /** The player's school (M4). */
  schoolId: SchoolId;
  schoolBadgeColor: string;
  /** Badge letter when there is no logo. Defaults to the first letter of the name. */
  schoolInitial?: string;
  /** 서버의 학교 로고. 없으면 기본 로고, 그것도 없으면 글자를 보여 준다. */
  schoolLogoUrl?: string | null;
  /** Shown in the badge title, e.g. "서울 · 수도권". */
  schoolRegion: string;
  schoolScore: number;
  /** Null while the school has no server ranking (API visit, SCRUM-163). */
  rank: number | null;
  /** Null hides the change badge (signed out, not loaded, or nothing to compare against 00:00 KST). */
  rankDelta: string | null;
  campusLevel: number;
  /** Only the actual my-campus screen opts into the experience bar. */
  showCampusProgress?: boolean;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onOpenRankings?: () => void;
  onOpenMap?: () => void;
  /**
   * 'visit' shows another school (V2, docs/261110-2005-visit_ui_jeju_map_plan.md §4-2): a "방문 중" tag instead of the
   * game tag, a plain level badge (Q3), a back-to-map button, and the visit-score / visit-rank test IDs.
   */
  mode?: 'mine' | 'visit';
  /** Visit mode: back to the map, left of the badge. */
  onBack?: () => void;
  /** Service visit HUD: open the visited school's information. */
  onOpenSchoolInfo?: () => void;
}

/** Keeps a portalled panel aligned with its trigger and handles light dismissal. */
function useAnchoredPopover(
  open: boolean,
  buttonRef: React.RefObject<HTMLButtonElement | null>,
  popoverRef: React.RefObject<HTMLDivElement | null>,
  setOpen: React.Dispatch<React.SetStateAction<boolean>>,
) {
  const [position, setPosition] = useState({ left: 8, top: 8 });

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const button = buttonRef.current?.getBoundingClientRect();
      const panel = popoverRef.current?.getBoundingClientRect();
      if (!button) return;
      const width = Math.min(280, window.innerWidth - 16);
      setPosition({
        left: Math.max(8, Math.min(button.right - width, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(button.bottom + 4, window.innerHeight - (panel?.height ?? 0) - 8)),
      });
    };
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (popoverRef.current) observer?.observe(popoverRef.current);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, buttonRef, popoverRef]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !popoverRef.current?.contains(target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open, buttonRef, popoverRef, setOpen]);

  return position;
}

/** HUD school props for a school row (comparison screens use the player's school). */
export const schoolHudProps = (school: Pick<SchoolView, 'name' | 'id' | 'badgeColor' | 'firstSyllable' | 'city' | 'filterRegion' | 'logoUrl'>) => ({
  schoolName: school.name,
  schoolId: school.id,
  schoolBadgeColor: school.badgeColor,
  schoolInitial: school.firstSyllable,
  schoolLogoUrl: school.logoUrl,
  schoolRegion: `${school.city} · ${school.filterRegion}`,
});

export const TopHUD: React.FC<TopHUDProps> = ({
  schoolName,
  schoolId,
  schoolBadgeColor,
  schoolInitial,
  schoolLogoUrl,
  schoolRegion,
  schoolScore,
  rank,
  rankDelta,
  campusLevel,
  showCampusProgress = false,
  soundEnabled,
  onToggleSound,
  onOpenRankings,
  onOpenMap,
  mode = 'mine',
  onBack,
  onOpenSchoolInfo,
}) => {
  const sound = useSoundSettings();
  const [open, setOpen] = useState(false);
  const [localSound, setLocalSound] = useState(() => soundManager.enabled);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const position = useAnchoredPopover(open, buttonRef, popoverRef, setOpen);
  const enabled = sound ? isAudible(sound.settings.bgm) || isAudible(sound.settings.sfx) : soundEnabled ?? localSound;
  const visiting = mode === 'visit';
  const showProgress = showCampusProgress && !visiting;
  // Reserve enough room for every score in this stage. The final stage has no upper cap.
  const nextStage = CAMPUS_STAGES.find((stage) => stage.level === campusLevel + 1);
  const reserveScore = Math.max(schoolScore, nextStage
    ? nextStage.requiredScore - 1
    : CAMPUS_STAGES[CAMPUS_STAGES.length - 1].requiredScore);
  const reserveFormat = reserveScore.toLocaleString('ko-KR');

  return (
    <header className="game-campus-hud rpg-box px-2.5 py-2 relative z-30 select-none">
      {/* Top row: 로고, 게임 태그, 학교명(넘치면 왕복), 레벨, 소리. 지역은 로고 title로 제공해 한 줄로 유지 */}
      <div className="flex items-center justify-between gap-1.5 border-b-2 border-[#261608]/20 pb-1.5 mb-1.5">
        {/* Left: Square Pixel Badge & School Name */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {visiting && !onOpenSchoolInfo && (
            <button
              type="button"
              onClick={() => {
                soundManager.playTabSound();
                onBack?.();
              }}
              title="지도로 돌아가기"
              aria-label="지도로 돌아가기"
              className="pixel-plaque plaque-parchment w-7 h-7 shrink-0 flex items-center justify-center cursor-pointer text-[#261608]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
          {onOpenSchoolInfo ? (
            <h1 aria-label={schoolName} className="min-w-0 flex-1 font-pixel text-sm font-bold text-[#261608] leading-none">
              <button type="button" onClick={onOpenSchoolInfo} aria-label={`${schoolName} 학교 정보 보기`}
                className="min-h-11 w-full min-w-0 flex items-center gap-1 text-left cursor-pointer">
                <span style={{ backgroundColor: schoolBadgeColor }} className="w-7 h-7 shrink-0 border-2 border-[#261608] shadow-[1px_1px_0px_#261608] flex items-center justify-center">
                  <SharedImage target={{ type: 'school', id: schoolId }} url={schoolLogoUrl} name={schoolName} fallback={schoolInitial ?? schoolName.charAt(0)} className="w-full h-full font-pixel font-black text-white text-sm" />
                </span>
                <span data-testid="visit-tag" aria-hidden="true" className="shrink-0 font-pixel text-xs font-bold text-[#fef08a] bg-[#0284c7] border border-[#261608] px-1 leading-tight">방문 중</span>
                <span className="min-w-0 flex-1"><MarqueeText text={schoolName} /></span>
                <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </h1>
          ) : <>
          {/* Simple square pixel badge showing "한" in white on solid blue (#0284c7) */}
          <div title={`${schoolName} · ${schoolRegion}`} style={{ backgroundColor: schoolBadgeColor }} className="w-7 h-7 shrink-0 border-2 border-[#261608] shadow-[1px_1px_0px_#261608] flex items-center justify-center">
            <SharedImage target={{ type: 'school', id: schoolId }} url={schoolLogoUrl} name={schoolName} fallback={schoolInitial ?? schoolName.charAt(0)} className="w-full h-full font-pixel font-black text-white text-sm" />
          </div>

          <div className="min-w-0 flex-1 flex items-center gap-1">
            {/* "대대대" tag; "방문 중" while visiting */}
            {visiting ? (
              <span data-testid="visit-tag" className="shrink-0 font-pixel text-xs font-bold text-[#fef08a] bg-[#0284c7] border border-[#261608] px-1 rounded-none leading-tight">
                방문 중
              </span>
            ) : (
              <span className="shrink-0 font-pixel text-xs font-bold text-[#e11d48] bg-[#ffe4e6] border border-[#f43f5e] px-1 rounded-none leading-tight">
                대대대
              </span>
            )}
            {/* 학교명: 칸보다 길면 양 끝 페이드와 함께 좌우로 천천히 왕복 */}
            <h1 className="min-w-0 flex-1 font-pixel text-sm font-bold text-[#261608] leading-none">
              <MarqueeText text={schoolName} />
            </h1>
          </div>
          </>}
        </div>

        {/* Right: Campus Level "Lv.4" & Sound Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {visiting ? (
            <span
              title={`캠퍼스 Lv.${campusLevel}`}
              className="pixel-plaque plaque-wood px-2 py-1 text-xs font-pixel font-bold flex items-center gap-1"
            >
              <span className="w-1.5 h-1.5 bg-[#4ade80] inline-block" />
              <span>Lv.{campusLevel}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={onOpenMap}
              title="캠퍼스 성장도 확인하기"
              className="pixel-plaque plaque-wood px-2 py-1 text-xs font-pixel font-bold cursor-pointer flex items-center gap-1"
            >
              <span className="w-1.5 h-1.5 bg-[#4ade80] inline-block animate-pixel-blink" />
              <span>Lv.{campusLevel}</span>
            </button>
          )}

          {/* The chat comparison HUD's parent has pointer-events-none. */}
          <button
            ref={buttonRef}
            type="button"
            onClick={() => {
              if (sound) {
                if (!open) soundManager.playTabSound();
                setOpen(!open);
              } else {
                if (onToggleSound) onToggleSound();
                else { soundManager.enabled = !enabled; setLocalSound(!enabled); }
                soundManager.playTabSound();
              }
            }}
            title={sound ? '소리 설정' : enabled ? '소리 끄기' : '소리 켜기'}
            className="pixel-plaque plaque-parchment w-7 h-7 flex items-center justify-center cursor-pointer text-[#261608] pointer-events-auto"
            aria-label={sound ? '소리 설정' : enabled ? '소리 끄기' : '소리 켜기'}
            aria-expanded={sound ? open : undefined}
            aria-controls={sound ? id : undefined}
          >
            {enabled ? <Volume2 className="w-3.5 h-3.5 text-[#261608]" /> : <VolumeX className="w-3.5 h-3.5 text-stone-500" />}
          </button>
          {/* HUD-relative absolute positioning is clipped in the 320px comparison view (pi-clip-proof.log). */}
          {sound && open && createPortal(
            <div
              ref={popoverRef}
              style={{
                position: 'fixed',
                left: position.left,
                top: position.top,
                zIndex: 9999,
                maxHeight: 'calc(100vh - 16px)',
                overflowY: 'auto',
                overscrollBehavior: 'contain',
              }}
            >
              <SoundSettingsPopover
                id={id}
                sound={sound}
                onEscape={() => {
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
              />
            </div>,
            document.body,
          )}
        </div>
      </div>

      {/* Bottom row: School Score ("학교 점수 1,333,872점") & Rank Badge ("전국 7위 ▲2") */}
      <div className={showProgress ? "campus-progress-row" : "flex items-center justify-between gap-2"}>
        {/* School Score with Sunflower Yellow Accent */}
        <div className="flex items-baseline gap-1.5 min-w-0">
          <span className="game-campus-score-label text-[11px] text-[#8b5327] font-bold font-pixel shrink-0">
            학교 점수
          </span>
          <CampusScoreBox score={schoolScore} visiting={visiting} showProgress={showProgress} reserveFormat={reserveFormat} />
        </div>

        {showProgress && <CampusProgressBar score={schoolScore} />}

        {/* Rank Badge: "전국 7위 ▲2" */}
        <CampusRankButton rank={rank} rankDelta={rankDelta} visiting={visiting} onOpenRankings={onOpenRankings} />
      </div>
    </header>
  );
};
