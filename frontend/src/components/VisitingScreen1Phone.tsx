import type { SchoolId } from '../data/schoolIds.ts';
import { useEffect, useRef, useState } from 'react';
import { House, Map, Trophy } from 'lucide-react';
import { API_MODE } from '../api/mode';
import { soundManager } from '../utils/sound';
import { formatContribution } from '../utils/formatContribution';
import { BottomNav, NavTab } from './BottomNav';
import { BottomSheetDialog } from './BottomSheetDialog';
import { CampusSignButton, CampusStage, GuestbookBoardButton } from './CampusStage';
import { GameScreenLayout } from './GameScreenLayout';
import { WorkspaceShortcut } from './GameWorkspace';
import { TopHUD, schoolHudProps } from './TopHUD';
import { LiveClicksEmpty, SPECTATOR_NOTICE, SpectatorBar, VisitNotFoundPhone, VisitSchoolInfoSheet, formatScore } from './VisitingParts.tsx';
import { LoadNotice } from './LoadNotice';
import { useVisitSchool, type VisitSchool } from '../hooks/useVisitSchool.ts';
import { CAMPUS_ACTION_LABEL, type CampusActionKind, type CampusAttacks } from '../hooks/useCampusAttacks';
import { VisitAttackBar } from './VisitAttackBar';
import { TapFloatingNumbers, useTapFloatingNumbers } from './TapFloatingNumbers';
import { AttackPebbles, useAttackPebbles } from './AttackPebbles';
import { useReducedMotion } from './CampusAmbience';
import { wobbleBuildings, wobbleCampusAttack } from '../utils/campusWobble';
import { useCampusTimePhase } from '../hooks/useCampusTimePhase';
import { useOtherClicks } from '../hooks/useMockOtherClicks';
import { MOCK_REALTIME_CONFIG } from '../data/mockRealtime';
import { useUniversityActivityFeed, useUniversityActivitySource } from '../hooks/useUniversityActivity';
import { OtherActivityParticles, campusActivityMessage } from './OtherActivityParticles';
import { CLICK_KEYS, INITIAL_KEY_GATE, keyPressDown, keyPressUp } from '../utils/clickGuard';
import { useCampusGrowthRoom } from '../hooks/useCampusGrowthRoom';
import { CompactCampusHud } from './CompactCampusHud';
import { useTouchGate } from '../hooks/useTouchGate';
import { useClickRateGauge } from '../hooks/useClickRateGauge';
import { ClickRateGauge } from './ClickRateGauge';

const noOwnClicks = () => 0;

interface VisitingScreen1PhoneProps {
  /** Visited school ID from the map (M2). Mock rows, or the server's school detail in API mode (SCRUM-163). */
  /** null: no school was chosen; the screen shows the not-found notice. */
  schoolId: SchoolId | null;
  onBackToMap?: () => void;
  onBackToMySchool?: () => void;
  onNavigateTab?: (tab: NavTab) => void;
  onOpenGuestbook?: () => void;
  /** In the wide workspace the campus signs open the side panel instead of a dialog. */
  onOpenDetails?: () => void;
  embedded?: boolean;
  mainRef?: React.Ref<HTMLElement>;
  /** The game's sound setting (App). Without it, as on the comparison mockup, the screen keeps its own. */
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  /** API-only attack queue, kept at App root so navigation cannot retarget or drop a batch (SCRUM-168). */
  attacks?: CampusAttacks | null;
  wideApplied?: boolean;
  wideEnabled?: boolean;
  wideExpandAction?: React.ReactNode;
  measurementPaused?: boolean;
  onGrowthRoomChange?: (room: boolean) => void;
}

/**
 * Visit screen in the main game's layout (V1·V2, docs/261110-2005-visit_ui_jeju_map_plan.md §4): the same header,
 * campus frame and footer as my campus, with a "방문 중" HUD, a 학교 정보 sign where 상세 스탯 is, and the spectator
 * bar where the chat preview is. Mock/guest spectating never scores; signed-in API members attack without granting
 * contribution or consuming a mock buff (SCRUM-168), and assist a school of their current alliance instead (SCRUM-187).
 */
export function VisitingScreen1Phone(props: VisitingScreen1PhoneProps) {
  const { schoolId } = props;
  const visit = useVisitSchool(schoolId);
  return <VisitCampusScreen {...props} visit={visit} />;
}

/** The service workspace shares one visit result between this campus and the left panel. */
export function VisitCampusScreen({
  schoolId,
  visit,
  onBackToMap = () => {},
  onBackToMySchool = () => {},
  onNavigateTab = () => {},
  onOpenGuestbook = () => {},
  onOpenDetails,
  embedded = false,
  mainRef,
  soundEnabled,
  onToggleSound,
  attacks = null,
  wideApplied = false,
  wideEnabled = false,
  wideExpandAction,
  measurementPaused = false,
  onGrowthRoomChange,
}: VisitingScreen1PhoneProps & { visit: VisitSchool }) {
  const keyGate = useRef(INITIAL_KEY_GATE);
  const frameRef = useRef<HTMLDivElement>(null);
  useCampusGrowthRoom(frameRef, onGrowthRoomChange, measurementPaused, visit.status === 'ready' && !!visit.school);
  const [clickNoticeToast, setClickNoticeToast] = useState(false);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [localSound, setLocalSound] = useState(() => soundManager.enabled);
  const tapNumbers = useTapFloatingNumbers();
  const pebbles = useAttackPebbles();
  // The visited school's first-ranked department on its signboard (server detail; mock visits have none).
  const top = visit.extras?.topDepartments.find((row) => row.rank === 1) ?? visit.extras?.topDepartments[0];
  const visitSign = top ? { name: top.name, score: top.totalScore } : null;
  const reducedMotion = useReducedMotion();
  const clickGauge = useClickRateGauge();
  const ambience = useCampusTimePhase();
  const { school, isMyUniversity } = visit;
  const serviceVisit = API_MODE === 'api';
  // Clicks by this school's students and the attacks and assists it received (2026-11-28): polled while this screen
  // shows it, guests and spectators included; my own attack or assist answers stand in for the poll while I tap.
  // A mock visit has no source and so no particles.
  const visitFeed = useUniversityActivityFeed(useUniversityActivitySource(), school?.id ?? null);
  const { particles: activityParticles, activity: visitActivity } = useOtherClicks({ getMyClicksSinceLastTick: noOwnClicks, feed: visitFeed, mockPolling: false });
  const attackMode = !!attacks?.ready && !!school && !isMyUniversity && attacks.myUniversityId !== school.id;
  // The server decides who is an ally; an ally is assisted, never attacked.
  const actionKind: CampusActionKind = visit.isMyAlly ? 'assist' : 'attack';
  const attackBlocked = !!attacks && (attacks.blocked || (attacks.pendingTargetId !== null && attacks.pendingTargetId !== schoolId));
  const touchGate = useTouchGate(visit.status === 'ready' && attackMode && !attackBlocked);
  // The server says this is my own school (e.g. a stale map entry): my campus is where clicks count.
  useEffect(() => {
    if (isMyUniversity) onBackToMySchool();
  }, [isMyUniversity, onBackToMySchool]);
  useEffect(() => {
    if (embedded) setIsInfoOpen(false);
  }, [embedded]);

  useEffect(() => {
    keyGate.current = INITIAL_KEY_GATE;
  }, [attackBlocked, schoolId, actionKind, attackMode]);

  // Attack and assist taps show their damage like a campus click; the score itself changes on the server's answer.
  const handleActionTap = (button: HTMLButtonElement, inputAt: number, position?: { clientX: number; clientY: number }) => {
    if (!attacks || !school || attackBlocked || button.disabled) return;
    const outcome = attacks.tap(school.id, actionKind, inputAt);
    if (!outcome) return;
    clickGauge.recordClick();
    if (actionKind === 'assist') soundManager.playAssistSound(outcome.isCrit);
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(outcome.isCrit ? 25 : 12);
    const stage = button.closest('[data-campus-stage]');
    const rect = button.getBoundingClientRect();
    // A keyboard press has no pointer position: show it in the middle.
    const x = position ? position.clientX - rect.left : rect.width / 2;
    const y = position ? position.clientY - rect.top : rect.height / 2;
    const land = () => {
      // Attack: the buildings shake left and right and the surroundings the opposite way.
      // Assist: only the buildings squash and stretch, as on a campus click.
      if (actionKind === 'attack') {
        soundManager.playAttackImpactSound(outcome.isCrit);
        wobbleCampusAttack(stage, reducedMotion);
      } else wobbleBuildings(stage, reducedMotion);
      tapNumbers.add(x, y, `${actionKind === 'assist' ? '+' : '-'}${outcome.points}${outcome.isCrit ? '!' : ''}`, outcome.isCrit);
    };
    // An attack throws a pebble and hits when it lands. Reduced motion has no flight, so it hits at once.
    if (actionKind === 'attack' && !reducedMotion) {
      if (pebbles.launch(x, y, land)) soundManager.playAttackLaunchSound();
    } else land();
  };

  const handleCampusClick = () => {
    soundManager.playTapSound();
    setClickNoticeToast(true);
    setTimeout(() => setClickNoticeToast(false), 2000);
  };
  const toggleSound = onToggleSound ?? (() => {
    soundManager.enabled = !localSound;
    setLocalSound(!localSound);
  });
  const closeInfo = () => {
    setIsInfoOpen(false);
    soundManager.playTabSound();
  };

  if (visit.status === 'not-found') return <VisitNotFoundPhone schoolId={schoolId} onBackToMap={onBackToMap} embedded={embedded} />;
  if (visit.status !== 'ready' || !school) {
    return (
      <LoadNotice
        variant={embedded ? 'panel' : 'phone'}
        status={visit.status === 'failed' ? 'failed' : 'loading'}
        name="방문 학교"
        failureDetail={visit.failureDetail}
        onRetry={visit.retry}
        onBack={onBackToMap}
        backLabel="지도로 돌아가기"
      />
    );
  }

  return (
    <GameScreenLayout
      kind="visit"
      embedded={embedded}
      mainRef={mainRef}
      fillMain
      header={<>
        <div id={wideEnabled ? 'campus-hud' : undefined} className="campus-collapse" data-hidden={wideApplied}><div inert={wideApplied} className="min-h-0"><TopHUD
          mode="visit"
          onBack={onBackToMap}
          onOpenSchoolInfo={serviceVisit ? (embedded ? onOpenDetails : () => setIsInfoOpen(true)) : undefined}
          {...schoolHudProps(school)}
          schoolScore={school.score}
          rank={school.rank}
          rankDelta={school.rankChange}
          campusLevel={school.campusLevel}
          soundEnabled={soundEnabled ?? localSound}
          onToggleSound={toggleSound}
          onOpenRankings={() => onNavigateTab('rankings')}
        /></div></div>
        {wideApplied && <CompactCampusHud mode="visit" schoolName={school.name} schoolInitial={school.firstSyllable} schoolLogoUrl={school.logoUrl} schoolId={school.id} badgeColor={school.badgeColor} score={school.score} rank={school.rank} rankDelta={school.rankChange} onOpenRankings={() => onNavigateTab('rankings')} />}
      </>}
      previewBar={attackMode && attacks
        ? <VisitAttackBar attacks={attacks} schoolId={school.id} onBackToMySchool={onBackToMySchool} kind={actionKind} compact={serviceVisit} />
        : <SpectatorBar mySchoolShortName={visit.mySchoolShortName} onBackToMySchool={onBackToMySchool} compact={serviceVisit} />}
      nav={embedded ? (
        <nav aria-label="캠퍼스 메뉴" className="game-center-nav">
          <WorkspaceShortcut icon="shop" onClick={() => onNavigateTab('shop')}>상점</WorkspaceShortcut>
        </nav>
      ) : (
        <BottomNav
          activeTab="map"
          onChangeTab={(tab) => {
            soundManager.playTabSound();
            onNavigateTab(tab);
          }}
          hasShopUpgrade={false}
          hasRankChange={false}
        />
      )}
      overlays={
        !embedded && isInfoOpen && (
          <BottomSheetDialog label={`${school.name} 학교 정보`} onClose={closeInfo}>
            <VisitSchoolInfoSheet
              school={school}
              extras={visit.extras}
              onOpenGuestbook={() => {
                setIsInfoOpen(false);
                onOpenGuestbook();
              }}
            />
          </BottomSheetDialog>
        )
      }
    >
      <CampusStage
        level={school.campusLevel}
        sign={visitSign}
        fill
        frameRef={frameRef}
        bubbleHidden={wideApplied}
        bubbleActionSlot={wideEnabled}
        frameAction={wideExpandAction}
        rightGauge={attackMode ? <ClickRateGauge gauge={clickGauge} /> : undefined}
        bubble={attackMode ? <span>{campusActivityMessage(visitActivity, actionKind)}</span> : <LiveClicksEmpty />}
        bubbleDot="#0284c7"
        sceneLabelPrefix={school.name}
        frameProps={{
          ...(serviceVisit ? { 'data-campus-ui': '' } : {}),
          ...{ 'data-visit-frame': '' },
          tabIndex: -1,
          ...(!attackMode ? { role: 'button', 'aria-label': `${school.name} 캠퍼스 (관전 모드)`, onClick: handleCampusClick } : {}),
        }}
      >
        {attackMode && attacks && (
          <button type="button" data-visit-action aria-label={`${school.name} 캠퍼스 ${CAMPUS_ACTION_LABEL[actionKind]}`} disabled={attackBlocked}
            className={`absolute inset-0 z-10 ${actionKind === 'assist' ? 'cursor-pointer' : 'cursor-crosshair'} touch-none focus-visible:outline-4 focus-visible:outline-offset-[-8px] focus-visible:outline-[#facc15] disabled:cursor-not-allowed`}
            onPointerDown={(event) => {
              if (event.pointerType !== 'touch' || attackBlocked || event.currentTarget.disabled) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              if (touchGate.down(event.pointerId, Date.now())) handleActionTap(event.currentTarget, event.timeStamp, event);
            }}
            onPointerUp={(event) => touchGate.release(event.pointerId)}
            onPointerCancel={(event) => touchGate.release(event.pointerId)}
            onLostPointerCapture={(event) => touchGate.release(event.pointerId)}
            onClick={(event) => {
              const pointerType = (event.nativeEvent as PointerEvent).pointerType;
              if (pointerType === 'touch' || (event.detail !== 0 && !touchGate.shouldClick(pointerType, Date.now()))) return;
              handleActionTap(event.currentTarget, event.timeStamp, event.detail === 0 ? undefined : event);
            }}
            onKeyDown={(event) => {
              if (!CLICK_KEYS.includes(event.key)) return;
              event.preventDefault();
              keyGate.current = keyPressDown(keyGate.current, event.key, event.repeat);
            }}
            onKeyUp={(event) => {
              if (!CLICK_KEYS.includes(event.key)) return;
              event.preventDefault();
              const result = keyPressUp(keyGate.current, event.key);
              keyGate.current = result.gate;
              if (result.click) handleActionTap(event.currentTarget, event.timeStamp);
            }}
            onBlur={() => { keyGate.current = INITIAL_KEY_GATE; }} />
        )}
        <OtherActivityParticles particles={activityParticles} lifetimeMs={MOCK_REALTIME_CONFIG.particleLifetimeMs}
          palette={ambience.particlePalette} reducedMotion={reducedMotion} />
        {attackMode && <AttackPebbles pebbles={pebbles} />}
        {attackMode && <TapFloatingNumbers items={tapNumbers.items} />}
        {!attackMode && clickNoticeToast && (
          <div className="absolute inset-0 bg-[#261608]/50 flex items-center justify-center p-3 animate-fadeIn z-30 pointer-events-none">
            <div className="rpg-box p-2 bg-[#ffffff] border-2 border-[#261608] shadow-[2px_2px_0px_#261608] flex items-center gap-1.5">
              <span className="text-base">🚫</span>
              <span role="status" className="font-pixel text-[10px] font-bold text-[#b45309]">
                {SPECTATOR_NOTICE}
              </span>
            </div>
          </div>
        )}

        <GuestbookBoardButton ariaLabel={`${school.name} 방명록 보기`} onOpen={onOpenGuestbook} />
        {serviceVisit ? (
          <div data-testid="visit-nav-buttons" className="absolute bottom-2 right-2.5 z-25 flex gap-1">
            <button type="button" aria-label="지도로 돌아가기" onClick={(event) => { event.stopPropagation(); onBackToMap(); }}
              className="pixel-plaque plaque-green min-h-11 px-2 font-pixel text-[13px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap">
              <Map className="w-4 h-4 shrink-0" aria-hidden="true" />{embedded ? '지도로 돌아가기' : '지도로'}
            </button>
            <button type="button" aria-label="내 학교로 돌아가기" onClick={(event) => { event.stopPropagation(); onBackToMySchool(); }}
              className="pixel-plaque plaque-red min-h-11 px-2 font-pixel text-[13px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap">
              <House className="w-4 h-4 shrink-0" aria-hidden="true" />내 학교로
            </button>
          </div>
        ) : <CampusSignButton
          aboveWideButton={wideEnabled && !!wideExpandAction}
          testId="visit-info-button"
          icon={<Trophy className="w-3 h-3" aria-hidden="true" />}
          title="학교 정보"
          value={formatContribution(school.score)}
          tooltip={`학교 정보 보기 · 학교 점수 ${formatScore(school.score)}`}
          ariaLabel={`학교 정보 보기, 학교 점수 ${formatScore(school.score)}`}
          onOpen={onOpenDetails ?? (() => setIsInfoOpen(true))}
        />}
      </CampusStage>
    </GameScreenLayout>
  );
}
