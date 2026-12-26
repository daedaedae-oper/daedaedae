import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import type { SchoolId } from './data/schoolIds';
import { TopHUD } from './components/TopHUD';
import { CompactCampusHud } from './components/CompactCampusHud';
import { useCampusWideControls } from './hooks/useCampusWideControls';
import { CampusWideButton } from './components/CampusStage';
import { CampusView } from './components/CampusView';
import { CampusLibraryContext, LibraryEffectContext } from './components/LibraryBonusContext';
import { useCampusTopDepartment } from './hooks/useCampusTopDepartment';
import { PhoneShellVariantContext } from './components/PhoneShell';
import { GameScreenLayout } from './components/GameScreenLayout';
import { CampusMatchScoreBand } from './components/MatchScoreBand';
import { useDeviceMode, useGameLayout } from './hooks/useDeviceMode';
import { ApiEntry } from './components/ApiEntry';
import { GameWorkspace, WorkspaceShortcut } from './components/GameWorkspace';
import { GameSchoolPanel, LazyApiChat, type SchoolPanelTab } from './components/GameSchoolPanel';
import { GameCompetitionPanel, type CompetitionTab } from './components/GameCompetitionPanel';
import { GameAllianceFlow, type AllianceScreen } from './components/GameAllianceFlow';
import type { AllianceEntry } from './components/ApiAllianceScreenPhone';
import { GameProfileBar } from './components/GameProfileBar';
import { AllianceNavProvider, BottomNav, NavTab, type AllianceNavValue } from './components/BottomNav';
import { RankingsView } from './components/RankingsView';
import { ShopView } from './components/ShopView';
import { ShopScreenPhone } from './components/ShopScreenPhone';
import { ClickerSummaryBar } from './components/ClickerSummaryBar';
import { OnboardingFlow } from './components/OnboardingFlow';
import { SpriteSheetViewer } from './components/SpriteSheetViewer';
import { RankingScreenPhone } from './components/RankingScreenPhone';
import { TwoPhoneMapComparison } from './components/TwoPhoneMapComparison';
import { MapIllustrationViewer } from './components/MapIllustrationViewer';
import { MapScreenPhone, INITIAL_MAP_CONTEXT, type MapContext } from './components/MapScreenPhone';
import { VisitCampusScreen } from './components/VisitingScreen1Phone';
import { useVisitSchool } from './hooks/useVisitSchool';
import { VisitingScreen2Phone } from './components/VisitingScreen2Phone';
import { OnboardingPhone } from './components/onboarding/OnboardingPhone';
import { ApiSignupPhone } from './components/onboarding/ApiSignupPhone';
import { ApiAccountNavLabel, ApiLoginPhone } from './components/onboarding/ApiLoginPhone';
import { ApiPlayerSync } from './components/ApiPlayerSync';
import { ApiSchoolScoreSync } from './components/ApiSchoolScoreSync';
import { API_MODE, selectByMode } from './api/mode';
import { useMySchool } from './hooks/useSchoolViews';
import { TwoPhoneChatComparison } from './components/TwoPhoneChatComparison';
import { TwoPhoneVisitingComparison } from './components/TwoPhoneVisitingComparison';
import { TwoPhoneOurSchoolGuestbookComparison } from './components/TwoPhoneOurSchoolGuestbookComparison';
import { TwoPhoneRankingComparison } from './components/TwoPhoneRankingComparison';
import { OurSchoolGuestbookBottomSheet } from './components/OurSchoolGuestbookBottomSheet';
import { ApiGuestbookBottomSheet } from './components/ApiGuestbookBottomSheet';
import { ChatPreviewBar } from './components/ChatPreviewBar';
import { ApiCampusChatPreview } from './components/ApiCampusChatPreview';
import { ChatBottomSheet } from './components/ChatBottomSheet';
import { BottomSheetDialog } from './components/BottomSheetDialog';
import { BotCheckDialog } from './components/BotCheckDialog';
import { ApiBotCheckDialog } from './components/ApiBotCheckDialog';
import { SupportGuestScreenPhone } from './components/SupportGuestScreenPhone';
import { SupportMemberScreenPhone } from './components/SupportMemberScreenPhone';
import { MyInfoScreenPhone } from './components/MyInfoScreenPhone';
import { NicknameScreenPhone, PasswordScreenPhone, WithdrawalScreenPhone } from './components/AccountScreens';
import { AdminScreenPhone } from './components/AdminScreenPhone';
import { ApiTestToolsNotice } from './components/AdminTestToolsPanel';
import { DEMO_SCHOOL_NAMES, type DemoSchoolNameId } from './data/demoSchoolNames';
import { PurchaseHistoryScreenPhone } from './components/PurchaseHistoryScreenPhone';
import { CampusStatsSheet } from './components/CampusStatsSheet';
import { useMySchoolLogo } from './hooks/useMySchoolLogo';
import { useMySchoolRank } from './hooks/useMySchoolRank';
import { MockGameProvider, useMockGame } from './hooks/useMockGame';
import { useCampusClicks } from './hooks/useCampusClicks';
import { useCampusAttacks } from './hooks/useCampusAttacks';
import { AttackNotice } from './components/VisitAttackBar';
import { ClickerProvider, useClickerController } from './hooks/useClicker';
import { ItemShopProvider, useItemShopController } from './hooks/useItemShop';
import { UniversityActivityContext, useApiUniversityActivitySource, type UniversityActivitySource } from './hooks/useUniversityActivity';
import { useCampusSnapshot } from './hooks/useCampusSnapshot';
import { useMockRequest } from './hooks/useMockRequest';
import { MOCK_REQUEST_MODES, type MockRequestMode } from './utils/mockRequest';
import { MockLoadGate } from './components/MockLoadGate';
import { AllianceProvider, useAlliance } from './hooks/useMockAlliance';
import { BattleProvider, useBattle } from './hooks/useMockBattle';
import { CampusAmbienceProvider, useAmbienceControl } from './hooks/useCampusTimePhase';
import { BgmPlaybackGate, SoundSettingsProvider } from './hooks/useSoundSettings';
import type { AmbienceOverride } from './data/campusAmbience';
import { soundManager } from './utils/sound';
import { MOCK_TOOLS } from './utils/mockTools';
import { Smartphone, Gamepad2, Layers, Trophy, ShoppingBag, MapPin, Image as ImageIcon, Compass, MessageSquare, BookOpen, Sparkles, Wrench } from 'lucide-react';

/** Service flow screens (M5-D). Demo tools and design comparisons are left out of the 44px touch areas. */
const SERVICE_VIEW_MODES = new Set<string>(['gameplay', 'signup', 'login', 'single_map', 'visiting', 'ranking', 'shop', 'alliance_apply', 'current_alliance', 'battle_apply', 'battle_status', 'support_guest', 'my_info', 'purchase_history', 'member_support', 'nickname', 'password', 'withdrawal', 'admin']);
type ProfileModalKind = 'my_info' | 'member_support' | 'nickname' | 'password' | 'withdrawal' | 'admin';
const PROFILE_MODAL_TITLES: Record<ProfileModalKind, string> = {
  my_info: '내 정보',
  member_support: '내 문의',
  nickname: '닉네임 변경',
  password: '비밀번호 변경',
  withdrawal: '회원 탈퇴',
  admin: '관리자',
};
const isProfileModalMode = (mode: GameView['mode']): mode is ProfileModalKind => mode in PROFILE_MODAL_TITLES;
/** Sign-up: the backend in API mode (SCRUM-151), the mock onboarding otherwise. */
const SignupScreen = selectByMode<React.FC<{ onGoToCampus: () => void; onGoToLogin?: () => void }>>({ api: ApiSignupPhone, mock: OnboardingPhone });
type OtherView = AllianceScreen | 'ranking_screens' | 'our_guestbook_screens' | 'visiting_screens' | 'chat_screens' | 'single_map'
  | 'map_screens' | 'map_illustration' | 'ranking' | 'spritesheet' | 'onboarding' | 'signup' | 'login' | 'gameplay'
  | 'support_guest' | 'my_info' | 'purchase_history' | 'member_support' | 'nickname' | 'password' | 'withdrawal' | 'admin';
type GameView = ({ mode: 'visiting'; schoolId: SchoolId }
  | { mode: 'shop'; schoolId: SchoolId | null } // Retain the campus under the shop, irrespective of viewport.
  | { mode: 'ranking'; schoolId: SchoolId | null } // From a visit: the 학과·개인 boards keep showing the visited school.
  | { mode: OtherView; schoolId: null }) & { focusCenter?: boolean; allianceEntry?: AllianceEntry; openShopOnArrival?: boolean };

const useActivitySource = selectByMode<(myUniversityId: number | null) => UniversityActivitySource | null>({
  api: useApiUniversityActivitySource,
  mock: () => null,
});

const useSnapshotOwner = selectByMode({ api: useCampusSnapshot, mock: (source: UniversityActivitySource | null, _seed: Parameters<typeof useCampusSnapshot>[1]) => ({ source, active: false, ready: true, detailPrimed: true }) });

function findShopNavButton() {
  const nav = document.querySelector('nav[aria-label="주요 메뉴"], nav[aria-label="캠퍼스 메뉴"]');
  return [...(nav?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.trim() === '상점');
}

function AppContent() {
  const [view, setView] = useState<GameView>({ mode: 'gameplay', schoolId: null, focusCenter: API_MODE === 'api' });
  const { mode: viewMode, schoolId: visitSchoolId } = view;
  const setViewMode = useCallback((mode: OtherView) => {
    if (MOCK_TOOLS || SERVICE_VIEW_MODES.has(mode)) setView({ mode, schoolId: null });
  }, []);
  const [isChatSheetOpen, setIsChatSheetOpen] = useState<boolean>(false);
  const [isOurGuestbookSheetOpen, setIsOurGuestbookSheetOpen] = useState<boolean>(false);
  const [isStatsSheetOpen, setIsStatsSheetOpen] = useState<boolean>(false);
  const [schoolPanelTab, setSchoolPanelTab] = useState<SchoolPanelTab>('detail');
  const [competition, setCompetition] = useState<{ tab: CompetitionTab; allianceEntry?: AllianceEntry }>({ tab: 'map' });
  const setCompetitionTab = useCallback((tab: CompetitionTab) => setCompetition({ tab }), []);
  const [purchaseConfirming, setPurchaseConfirming] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [profileModal, setProfileModal] = useState<ProfileModalKind | null>(null);
  const [isMockMenuOpen, setIsMockMenuOpen] = useState<boolean>(false);
  const [mapContext, setMapContext] = useState<MapContext>(INITIAL_MAP_CONTEXT);
  const [isVisitGuestbookOpen, setIsVisitGuestbookOpen] = useState<boolean>(false);

  const ambienceControl = useAmbienceControl();
  // T2 (plan §5): on a phone the service screens fill the viewport; demo comparisons keep their frames and scroll.
  const isPhone = useDeviceMode() === 'full';
  const gameLayout = useGameLayout();
  const isServiceView = SERVICE_VIEW_MODES.has(viewMode);
  const compact = isPhone || gameLayout === 'compact';
  const wideCampus = gameLayout === 'wide' && (viewMode === 'gameplay' || viewMode === 'visiting' || viewMode === 'shop');
  const serviceChrome = API_MODE === 'api' && isServiceView;
  const shellVariant = compact && isServiceView ? 'full' : 'framed';
  const backdrop = shellVariant === 'full'
    ? `device-full-with-profile min-h-dvh bg-[#f1f5f9]${serviceChrome ? ' device-full-with-profile--service' : ''}`
    : 'game-backdrop';
  const visit = useVisitSchool(visitSchoolId);
  const rankingSchool = visitSchoolId !== null && visit.status === 'ready' && visit.school && !visit.isMyUniversity
    ? { id: visit.school.id, name: visit.school.name, shortName: visit.school.shortName } : null;
  const viewWrap = shellVariant === 'full' ? 'game-compact-view w-full flex flex-col' : 'w-full flex flex-col items-center py-2 animate-fadeIn';
  const game = useMockGame();
  const campusClicks = useCampusClicks();
  const campusAttacks = useCampusAttacks(campusClicks.beginUpgrade);
  // API mode: campus and visit screens poll their school's previous-second activity (mock mode polls the mock source).
  const baseActivitySource = useActivitySource(campusAttacks?.myUniversityId ?? null);
  const clicker = useClickerController(campusClicks);
  const itemShop = useItemShopController(campusClicks);
  const snapshot = useSnapshotOwner(baseActivitySource, itemShop?.seedEffect);
  const activitySource = snapshot.source;
  const request = useMockRequest();
  const playerInfo = game.player;
  const schoolScore = game.state.schoolScore;
  const mySchool = useMySchool();
  const mySchoolLogoUrl = useMySchoolLogo();
  // The school signboard shows the school's first-ranked department (user request 2026-11-27).
  const campusSign = useCampusTopDepartment(mySchool.id, snapshot.active, snapshot.ready, snapshot.detailPrimed);
  // API mode: the server's rank and change against 00:00 KST (SCRUM-184). The score above follows the server's total
  // through ApiSchoolScoreSync and click answers (SCRUM-188).
  const schoolRanking = useMySchoolRank(schoolScore, playerInfo.schoolId);
  const { rank, change: rankDelta } = schoolRanking;
  const campusLevel = game.campus.level;
  const myContribution = game.state.contribution;
  const [activeStudents, setActiveStudents] = useState<number>(37);
  const [activeTab, setActiveTab] = useState<Exclude<NavTab, 'shop' | 'map'>>('campus');
  const centerTab = wideCampus ? 'campus' : activeTab;
  const visitingCampus = viewMode === 'visiting';
  const { applied: campusWideApplied, animating: campusAnimating, hasRoom: campusHasRoom, measurementPaused: campusMeasurementPaused,
    expandButton, restoreButton, onGrowthRoomChange, changeWide: changeCampusWide } = useCampusWideControls(
    !wideCampus && ((viewMode === 'gameplay' && centerTab === 'campus') || visitingCampus), visitingCampus,
  );
  const controls = 'campus-profile campus-hud campus-bubble';
  const campusExpandAction = !wideCampus && (campusWideApplied || campusHasRoom)
    ? <CampusWideButton ref={campusWideApplied ? restoreButton : expandButton} applied={campusWideApplied} controls={controls} aboveVisitNav={visitingCampus && API_MODE === 'api'} onChange={() => changeCampusWide(!campusWideApplied)} />
    : undefined;
  const setLibraryActive = campusClicks.library?.setActive;
  useLayoutEffect(() => {
    const update = () => setLibraryActive?.(viewMode === 'gameplay' && centerTab === 'campus' && profileModal === null && document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => { document.removeEventListener('visibilitychange', update); setLibraryActive?.(false); };
  }, [setLibraryActive, viewMode, centerTab, profileModal]);
  const buying = itemShop?.pending || request.isPending('shop-buy');
  let visitBlocked: string | undefined;
  if (buying) visitBlocked = '아이템 구매 처리가 끝난 뒤 방문할 수 있습니다.';
  else if ((API_MODE === 'api' ? shopOpen : viewMode === 'shop') && purchaseConfirming) visitBlocked = '아이템 구매 확인을 닫은 뒤 방문할 수 있습니다.';

  useEffect(() => {
    if (API_MODE === 'api') {
      if (view.openShopOnArrival) findShopNavButton()?.focus({ preventScroll: true });
      setShopOpen(view.openShopOnArrival === true);
      setPurchaseConfirming(false);
    }
  }, [view]);

  const centerMain = useRef<HTMLElement>(null);
  useEffect(() => {
    if (view.focusCenter) centerMain.current?.focus();
  }, [view]);

  // A mobile dialog and a wide panel never mount the same chat or guestbook together.
  useEffect(() => {
    if (!wideCampus) return;
    setIsChatSheetOpen(false);
    setIsOurGuestbookSheetOpen(false);
    setIsStatsSheetOpen(false);
    setIsVisitGuestbookOpen(false);
  }, [wideCampus]);

  // Sync profile modal and viewMode across PC <-> mobile viewport transitions.
  useEffect(() => {
    if (gameLayout === 'wide' && isProfileModalMode(viewMode)) {
      setProfileModal(viewMode);
      setView({ mode: 'gameplay', schoolId: null });
    } else if (gameLayout !== 'wide' && profileModal !== null) {
      setView({ mode: profileModal, schoolId: null });
      setProfileModal(null);
    } else if (!wideCampus && profileModal !== null) {
      setProfileModal(null);
    }
  }, [gameLayout, wideCampus, viewMode, profileModal]);

  const closeProfileModal = () => setProfileModal(null);
  const openProfileAction = (action: ProfileModalKind) => {
    if (gameLayout === 'wide') {
      setShopOpen(false);
      if (!wideCampus) setView({ mode: 'gameplay', schoolId: null });
      setProfileModal(action);
    } else {
      setProfileModal(null);
      setViewMode(action);
    }
  };

  const goToMySchool = () => {
    setProfileModal(null);
    setIsVisitGuestbookOpen(false);
    setActiveTab('campus');
    setView({ mode: 'gameplay', schoolId: null, focusCenter: true });
  };
  const openAllianceFromChat = (allianceEntry: AllianceEntry) => {
    if (wideCampus) setCompetition({ tab: 'alliance', allianceEntry });
    else {
      setIsChatSheetOpen(false);
      setView({ mode: 'current_alliance', schoolId: null, allianceEntry });
    }
  };
  const goToMap = () => {
    if (wideCampus) { setCompetitionTab('map'); return; }
    setIsVisitGuestbookOpen(false);
    setViewMode('single_map');
  };
  // 가입 신청 → applicant school name: the whole-country map with that school selected
  const showSchoolOnMap = (schoolId: SchoolId) => {
    setMapContext({ ...INITIAL_MAP_CONTEXT, focusSchoolId: schoolId });
    goToMap();
  };
  const openShop = () => {
    setProfileModal(null);
    if (API_MODE === 'api') { setShopOpen(true); return; }
    if (viewMode === 'shop') return;
    setIsVisitGuestbookOpen(false);
    setActiveTab('campus');
    setView({ mode: 'shop', schoolId: visitSchoolId, focusCenter: true });
  };
  const closeShop = () => {
    if (API_MODE === 'api') { setShopOpen(false); setPurchaseConfirming(false); return; }
    if (visitSchoolId === null) goToMySchool();
    else setView({ mode: 'visiting', schoolId: visitSchoolId, focusCenter: true });
  };
  const openGameTab = (tab: NavTab) => {
    if (tab === 'shop') openShop();
    else if (tab === 'map') goToMap();
    else if (wideCampus && tab !== 'campus') setCompetitionTab(tab);
    else setActiveTab(tab);
  };
  // Visit events are never queued. The purchase controllers already own the in-flight mutation.
  const openSchool = (schoolId: SchoolId) => {
    if (visitBlocked) return;
    if (schoolId === playerInfo.schoolId) {
      goToMySchool();
      return;
    }
    setActiveTab('campus');
    setIsVisitGuestbookOpen(false);
    setView({ mode: 'visiting', schoolId, focusCenter: true });
  };
  // Bottom-nav tabs from service screens outside the main game (visit, alliance·battle — T4, plan §7).
  const navigateTab = (tab: NavTab) => {
    if (tab === 'campus') goToMySchool();
    else if (tab === 'map') goToMap();
    else if (tab === 'rankings') {
      if (wideCampus) setCompetitionTab('rankings');
      else setView({ mode: 'ranking', schoolId: visitSchoolId });
    }
    else if (tab === 'shop') openShop();
  };
  const navigateShopTab = (tab: NavTab) => {
    if (tab === 'campus') closeShop();
    else if (tab !== 'shop') navigateTab(tab);
  };
  // [시연] header school name length check. In API mode the admin test tool sets it (SCRUM-175).
  const [demoSchoolNameId, setDemoSchoolNameId] = useState<DemoSchoolNameId>('default');
  const schoolNameTest = { value: demoSchoolNameId, onChange: setDemoSchoolNameId };
  const demoSchoolName = DEMO_SCHOOL_NAMES.find((d) => d.id === demoSchoolNameId)!.name ?? mySchool.name;

  // 기존 피버 연출은 유지하되 별도 EXP는 생성하지 않는다.
  const [_feverGauge, setFeverGauge] = useState<number>(35);
  const [isFever, setIsFever] = useState<boolean>(false);
  const shopItems = game.storeItems;
  const basePower = clicker.normalPower;
  const clickPower = clicker.criticalPower;

  // Fluctuating active student ticker count (no idle/auto income added to score)
  useEffect(() => {
    const teamInterval = setInterval(() => {
      const flu = Math.floor(Math.random() * 9) - 4;
      setActiveStudents((prev) => Math.max(30, Math.min(48, prev + flu)));
    }, 4500);

    return () => clearInterval(teamInterval);
  }, []);

  useEffect(() => {
    if (isFever) {
      const feverTimer = setTimeout(() => {
        setIsFever(false);
        setFeverGauge(0);
      }, 6000);
      return () => clearTimeout(feverTimer);
    } else {
      const decayTimer = setInterval(() => {
        setFeverGauge((prev) => Math.max(0, prev - 2));
      }, 800);
      return () => clearInterval(decayTimer);
    }
  }, [isFever]);

  const handleCampusTap = useCallback(
    (_x: number, _y: number, isCrit: boolean, _gainedPoints: number, inputAt?: number) => {
      const outcome = campusClicks.tap(isCrit, inputAt);
      // A refused click (M5-A) adds nothing, not even to the fever gauge.
      if (outcome === null) return null;

      if (!isFever) {
        setFeverGauge((prev) => {
          const next = prev + 5;
          if (next >= 100) {
            setIsFever(true);
            soundManager.playFeverSound();
            return 100;
          }
          return next;
        });
      }
      return outcome;
    },
    [campusClicks.tap, isFever]
  );

  const alliance = useAlliance();
  const battle = useBattle();
  const hasAllianceAlert =
    alliance.receivedRequests.some((r) => r.status === 'pending')
    || battle.pendingBattles.some((b) => battle.myAllianceId !== null && b.recipientAllianceId === battle.myAllianceId)
    || battle.isMyAllianceOccupied;
  const allianceNav = useMemo<AllianceNavValue>(
    () => ({ open: () => {
      if (wideCampus) setCompetitionTab('alliance');
      else setViewMode('current_alliance');
    }, hasAlert: hasAllianceAlert }),
    [wideCampus, hasAllianceAlert, setViewMode, setCompetitionTab],
  );

  const hasAffordableShopItem = itemShop
    ? itemShop.items.some((item) => item.payType === 'CONTRIBUTION' && item.type === 'MULTIPLIER' && myContribution >= item.price)
    : shopItems.some((item) => !item.previewOnly && myContribution >= item.cost)
      || (clicker.upgradeCost !== null && myContribution >= clicker.upgradeCost);

  // The launchers and settings mount only while the tool sheet is open.
  const viewMenus = MOCK_TOOLS && isMockMenuOpen && (
    <div className="flex flex-col items-start gap-2">
      <nav aria-label="서비스 흐름" className="flex items-center gap-1.5 flex-wrap">
        <span className="font-pixel text-[10px] font-black text-[#15803d]">서비스 흐름</span>
        <button
          onClick={() => {
            setViewMode('gameplay');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'gameplay' ? 'plaque-green' : 'plaque-wood'
          }`}
        >
          <Gamepad2 className="w-3.5 h-3.5 text-white" />
          <span>🎮 메인 게임 화면</span>
        </button>

        <button
          onClick={() => {
            setViewMode('signup');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'signup' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Smartphone className="w-3.5 h-3.5 text-[#261608]" />
          <span>📱 순차 온보딩 (Single Phone)</span>
        </button>

        {/* Login exists only with the backend (SCRUM-152); the mock has no accounts. */}
        {API_MODE === 'api' && (
          <button
            onClick={() => {
              setViewMode('login');
              soundManager.playTabSound();
            }}
            className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'login' ? 'plaque-yellow' : 'plaque-parchment'
            }`}
          >
            <ApiAccountNavLabel />
          </button>
        )}

        <button
          onClick={() => {
            setViewMode('single_map');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'single_map' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Compass className="w-3.5 h-3.5 text-[#261608]" />
          <span>🗺️ 단일 폰 지도</span>
        </button>

        <button
          onClick={() => {
            setViewMode('ranking');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'ranking' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 text-[#261608]" />
          <span>🏆 랭킹 화면 (Single Phone)</span>
        </button>

        <button
          onClick={() => {
            openShop();
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            (API_MODE === 'api' ? shopOpen : viewMode === 'shop') ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <ShoppingBag className="w-3.5 h-3.5 text-[#261608]" />
          <span>🏪 상점 & 강화 (Single Phone)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('alliance_apply');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'alliance_apply' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <span>🤝 연합 신청 (Alliance Apply)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('current_alliance');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'current_alliance' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <span>🛡️ 현재 연합 (Current Alliance)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('battle_apply');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'battle_apply' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <span>⚔️ 대결 신청 (Battle Apply)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('battle_status');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'battle_status' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <span>📊 대결 현황 (Battle Status)</span>
        </button>

        {/* SCRUM-122: guest inquiry with the bot check. */}
        <button
          onClick={() => {
            setViewMode('support_guest');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'support_guest' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <span>📮 비회원 문의</span>
        </button>
      </nav>
      <nav aria-label="[시연] 시안 비교·도구" className="flex items-center gap-1.5 flex-wrap">
        <span className="font-pixel text-[10px] font-black text-[#8b5327]">[시연] 시안 비교·도구</span>
        <button
          onClick={() => {
            setViewMode('ranking_screens');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'ranking_screens' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 text-[#d97706]" />
          <span>🏆 2-Phone 순위 비교 (무한 스크롤)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('our_guestbook_screens');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'our_guestbook_screens' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 text-[#e11d48]" />
          <span>📜 2-Phone 우리 방명록 (Screen 1 & 2)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('visiting_screens');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'visiting_screens' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5 text-[#0d9488]" />
          <span>📖 2-Phone 방문교 방명록</span>
        </button>

        <button
          onClick={() => {
            setViewMode('chat_screens');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'chat_screens' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5 text-[#261608]" />
          <span>💬 2-Phone 채팅 비교</span>
        </button>

        <button
          onClick={() => {
            setViewMode('map_screens');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'map_screens' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <MapPin className="w-3.5 h-3.5 text-[#261608]" />
          <span>📱📱 2-Phone 지도 비교</span>
        </button>

        <button
          onClick={() => {
            setViewMode('map_illustration');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'map_illustration' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <ImageIcon className="w-3.5 h-3.5 text-[#261608]" />
          <span>🖼️ 배경 맵 일러스트 (1080x1600)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('spritesheet');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'spritesheet' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Layers className="w-3.5 h-3.5 text-[#261608]" />
          <span>🏛️ 10단계 캠퍼스 성장 시트 (5x2)</span>
        </button>

        <button
          onClick={() => {
            setViewMode('onboarding');
            soundManager.playTabSound();
          }}
          className={`pixel-plaque px-2.5 py-1.5 text-xs font-pixel font-bold flex items-center gap-1.5 cursor-pointer ${
            viewMode === 'onboarding' ? 'plaque-yellow' : 'plaque-parchment'
          }`}
        >
          <Smartphone className="w-3.5 h-3.5 text-[#261608]" />
          <span>3단 온보딩 화면</span>
        </button>
      </nav>
    </div>
  );
  const demoTools = MOCK_TOOLS && isMockMenuOpen && (
    <section aria-label="[시연] 도구" className="mb-3 flex flex-wrap items-center justify-center gap-3 border-2 border-dashed border-[#8b5327] bg-[#fffbeb] px-3 py-1.5">
      <span className="font-pixel text-xs font-black text-[#8b5327]">[시연] 도구</span>
      <label className="font-pixel text-xs font-bold">[시연] 시간대{' '}
        <select aria-label="[시연] 시간대" value={ambienceControl?.override ?? 'auto'} onChange={(e) => ambienceControl?.setOverride(e.target.value as AmbienceOverride)} className="border-2 border-[#261608] bg-white px-2 py-1">
          <option value="auto">자동</option><option value="dawn">새벽</option><option value="day">낮</option><option value="dusk">노을</option><option value="night">밤</option>
        </select>
      </label>
      {/* API mode: the admin test tool (SCRUM-175) takes over the school name, request mode and click refusal. */}
      {API_MODE === 'mock' && <>
        <label className="font-pixel text-xs font-bold">[시연] 학교명{' '}
          <select aria-label="[시연] 학교명" value={demoSchoolNameId} onChange={(e) => setDemoSchoolNameId(e.target.value as DemoSchoolNameId)} className="border-2 border-[#261608] bg-white px-2 py-1">
            {DEMO_SCHOOL_NAMES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        {/* M5-B: how the next mock requests (auth, shop, ranking/map/visit queries) end. */}
        <label className="font-pixel text-xs font-bold">[시연] 요청{' '}
          <select aria-label="[시연] 요청 상태" value={request.mode} onChange={(e) => request.setMode(e.target.value as MockRequestMode)} className="border-2 border-[#261608] bg-white px-2 py-1">
            {MOCK_REQUEST_MODES.map((option) => <option key={option.mode} value={option.mode}>{option.label}</option>)}
          </select>
        </label>
        {/* M5-A: every click on my campus is refused while this is on. */}
        <label className="font-pixel text-xs font-bold flex items-center gap-1">
          <input type="checkbox" checked={game.clickRejectDemo} onChange={(e) => game.setClickRejectDemo(e.target.checked)} />
          [시연] 서버 클릭 거절 응답
        </label>
      </>}
      {/* SCRUM-121: stands in for the server's abuse flag. A click while on opens the bot check. */}
      <label className="font-pixel text-xs font-bold flex items-center gap-1">
        <input type="checkbox" checked={game.abuseFlagged} onChange={(e) => game.setAbuseFlagged(e.target.checked)} />
        [시연] 어뷰징 의심 표시 (봇 확인 요구)
      </label>
    </section>
  );

  return (
    <ClickerProvider value={clicker}>
    <ItemShopProvider value={itemShop}>
    <LibraryEffectContext.Provider value={campusClicks.library?.display ?? null}>
    <UniversityActivityContext.Provider value={activitySource}>
    <AllianceNavProvider value={allianceNav}>
      <div data-desktop-game={wideCampus ? '' : undefined} data-campus-animate={campusAnimating} className={`w-full flex flex-col items-center justify-start select-none text-[#261608] ${backdrop}`}>
        <div id="campus-profile" className="campus-collapse w-full" data-hidden={campusWideApplied}><div inert={campusWideApplied} className="min-h-0">
        <GameProfileBar mode={API_MODE} serviceChrome={serviceChrome} nickname={playerInfo.nickname} onCampus={goToMySchool} onNavigate={openProfileAction}
          tools={MOCK_TOOLS && <button type="button" aria-haspopup="dialog" className="game-workspace-action shrink-0"
            onClick={(event) => { event.currentTarget.focus(); setIsMockMenuOpen(true); soundManager.playTabSound(); }}>
            {serviceChrome && <Wrench className="size-4 shrink-0" aria-hidden="true" />}
            <span className="game-top-bar-text">테스트 도구</span>
          </button>} />
        </div></div>
        {API_MODE === 'api' && <ApiPlayerSync getPendingScore={campusClicks.getPendingScore} />}
        {API_MODE === 'api' && <ApiSchoolScoreSync getPendingScore={campusClicks.getPendingScore} isSending={campusClicks.isSending} />}
        {API_MODE === 'api' && <ApiTestToolsNotice schoolName={schoolNameTest} />}
        {/* The attack bar already shows pending work. Do not shift the campus under repeated taps with a lock banner. */}
        {campusClicks.notice && !(viewMode === 'visiting' && campusAttacks?.pendingClicks) && (
          <div role="alert" className="w-full max-w-3xl border-2 border-[#8b5327] bg-[#fffbeb] p-3 text-sm font-pixel">
            <p>{campusClicks.notice}</p>
            {campusClicks.retryLimited && (
              <button type="button" onClick={campusClicks.retryLimited} className="pixel-plaque plaque-yellow min-h-12 mt-2 px-3 py-2 text-xs font-bold cursor-pointer">거절된 배치를 제외하고 클릭 재개</button>
            )}
            {campusClicks.botCheck && (
              <button type="button" onClick={campusClicks.botCheck.onOpen} className="pixel-plaque plaque-yellow min-h-12 mt-2 px-3 py-2 text-xs font-bold cursor-pointer">자동 입력 방지 확인</button>
            )}
          </div>
        )}
        <AttackNotice attacks={campusAttacks} />
        {MOCK_TOOLS && isMockMenuOpen && (
          <BottomSheetDialog label="테스트 도구" onClose={() => setIsMockMenuOpen(false)}>
            {/* Choosing a screen closes the sheet; changing demo settings keeps it open. */}
            <div className="p-3 flex flex-col gap-3" onClick={(e) => { if ((e.target as Element).closest('nav button')) setIsMockMenuOpen(false); }}>
              {viewMenus}
              {demoTools}
            </div>
          </BottomSheetDialog>
        )}

        {/* Main Content Area based on viewMode. Service screens get 44px touch areas (src/index.css). */}
        <PhoneShellVariantContext.Provider value={shellVariant}>
        <div className="contents" data-touch-area={SERVICE_VIEW_MODES.has(viewMode) ? '44' : undefined}>
        <GameWorkspace wide={wideCampus}
          left={<GameSchoolPanel tab={schoolPanelTab} onTabChange={setSchoolPanelTab} mySchool={mySchool} ranking={schoolRanking}
            visit={visitSchoolId === null ? null : visit} onGoToMap={goToMap} onGoToShop={openShop} onOpenAlliance={openAllianceFromChat} />}
          right={<GameCompetitionPanel tab={competition.tab} onTabChange={setCompetitionTab}
            allianceNavigation={competition.allianceEntry && { entry: competition.allianceEntry, onArrive: () => setCompetitionTab('alliance') }}
            mapContext={mapContext} onMapContextChange={setMapContext} schoolScore={schoolScore} visitBlocked={visitBlocked}
            rankingSchool={rankingSchool} onVisit={openSchool} onGoToLogin={() => setViewMode('login')} />}
        >
        {viewMode === 'ranking_screens' ? (
          <TwoPhoneRankingComparison
            schoolScore={schoolScore}
            onNavigateTab={(tab) => {
              if (tab === 'campus') {
                setViewMode('gameplay');
              } else if (tab === 'map') {
                setViewMode('map_screens');
              } else if (tab === 'shop') {
                openShop();
              }
            }}
          />
        ) : viewMode === 'our_guestbook_screens' ? (
          <TwoPhoneOurSchoolGuestbookComparison
            schoolScore={schoolScore}
            rank={rank ?? undefined}
            rankDelta={rankDelta ?? undefined}
            campusLevel={campusLevel}
            clickPower={clickPower}
            basePower={basePower}
            activeStudents={activeStudents}
            onCampusTap={handleCampusTap}
            onNavigateTab={(tab) => {
              if (tab === 'campus') {
                setViewMode('gameplay');
              } else if (tab === 'map') {
                setViewMode('map_screens');
              } else if (tab === 'rankings') {
                setViewMode('ranking');
              } else if (tab === 'shop') {
                openShop();
              }
            }}
            onGoToMap={() => setViewMode('map_screens')}
          />
        ) : viewMode === 'visiting_screens' ? (
          <TwoPhoneVisitingComparison
            onBackToMySchool={goToMySchool}
            onNavigateTab={navigateTab}
          />
        ) : viewMode === 'chat_screens' ? (
          <TwoPhoneChatComparison
            schoolScore={schoolScore}
            rank={rank ?? undefined}
            rankDelta={rankDelta ?? undefined}
            campusLevel={campusLevel}
            clickPower={clickPower}
            basePower={basePower}
            activeStudents={activeStudents}
            onCampusTap={handleCampusTap}
            onNavigateTab={(tab) => {
              if (tab === 'campus') {
                setViewMode('gameplay');
              } else if (tab === 'map') {
                setViewMode('map_screens');
              } else if (tab === 'rankings') {
                setViewMode('ranking');
              } else if (tab === 'shop') {
                openShop();
              }
            }}
          />
        ) : viewMode === 'visiting' ? (
          <div className={wideCampus ? 'h-full' : viewWrap}>
            {!wideCampus && isVisitGuestbookOpen && (
              <VisitingScreen2Phone modal schoolId={visitSchoolId} onCloseGuestbook={() => setIsVisitGuestbookOpen(false)}
                onGoToLogin={() => { setIsVisitGuestbookOpen(false); setViewMode('login'); }} />
            )}
            <MockLoadGate key={`visit:${visitSchoolId ?? ''}`} name="방문 학교" variant={wideCampus ? 'panel' : 'phone'} onBack={goToMap} backLabel="지도로 돌아가기">
              <VisitCampusScreen
                schoolId={visitSchoolId}
                visit={visit}
                embedded={wideCampus}
                mainRef={centerMain}
                attacks={campusAttacks}
                wideApplied={campusWideApplied}
                wideEnabled={!wideCampus}
                wideExpandAction={campusExpandAction}
                measurementPaused={campusMeasurementPaused}
                onGrowthRoomChange={onGrowthRoomChange}
                onBackToMap={goToMap}
                onBackToMySchool={goToMySchool}
                onNavigateTab={navigateTab}
                onOpenDetails={wideCampus ? () => setSchoolPanelTab('detail') : undefined}
                onOpenGuestbook={() => wideCampus ? setSchoolPanelTab('guestbook') : setIsVisitGuestbookOpen(true)}
              />
            </MockLoadGate>
          </div>
        ) : viewMode === 'single_map' ? (
          <div className={viewWrap}>
            {visitBlocked && <p role="status" className="rpg-box px-3 py-2 text-sm font-pixel">{visitBlocked}</p>}
            <MockLoadGate key="map" name="학교 지도" onBack={goToMySchool}>
              <MapScreenPhone
                collapsibleChrome
                visitBlocked={visitBlocked}
                onGoToLogin={() => setViewMode('login')}
                context={mapContext}
                onContextChange={setMapContext}
                onSelectSchool={openSchool}
                onNavigateTab={(tab) => {
                  if (tab === 'campus') {
                    setActiveTab('campus');
                    setViewMode('gameplay');
                  } else if (tab === 'rankings') {
                    setViewMode('ranking');
                  } else if (tab === 'shop') {
                    openShop();
                  }
                }}
              />
            </MockLoadGate>
          </div>
        ) : viewMode === 'map_illustration' ? (
          <MapIllustrationViewer
            onGoToMapScreen={() => setViewMode('single_map')}
          />
        ) : viewMode === 'map_screens' ? (
          <TwoPhoneMapComparison
            onSelectSchool={openSchool}
            onNavigateTab={(tab) => {
              if (tab === 'campus') {
                setActiveTab('campus');
                setViewMode('gameplay');
              } else if (tab === 'rankings') {
                setViewMode('ranking');
              } else if (tab === 'shop') {
                openShop();
              }
            }}
            onGoToMySchool={() => {
              setActiveTab('campus');
              setViewMode('gameplay');
            }}
          />
        ) : viewMode === 'shop' ? (
          <div className={wideCampus ? 'h-full' : viewWrap}>
            <ShopView embedded={wideCampus} mainRef={centerMain} onBackToCampus={closeShop}
              onNavigateTab={navigateShopTab} onConfirmationChange={setPurchaseConfirming} />
          </div>
        ) : viewMode === 'ranking' ? (
          <div className={viewWrap}>
            <MockLoadGate key="ranking" name="순위" onBack={goToMySchool}>
              <RankingScreenPhone
                currentSchoolScore={schoolScore} school={rankingSchool} onVisitSchool={openSchool} visitBlocked={visitBlocked}
                onGoToLogin={() => setViewMode('login')}
                onNavigateTab={(tab) => {
                  if (tab === 'campus') {
                    setActiveTab('campus');
                    setViewMode('gameplay');
                  } else if (tab === 'shop') {
                    openShop();
                  } else if (tab === 'map') {
                    goToMap();
                  }
                }}
              />
            </MockLoadGate>
          </div>
        ) : viewMode === 'alliance_apply' || viewMode === 'current_alliance' || viewMode === 'battle_apply' || viewMode === 'battle_status' ? (
          <div className={viewWrap}>
            <GameAllianceFlow screen={viewMode} onScreenChange={setViewMode} onNavigateTab={navigateTab} onShowSchoolOnMap={showSchoolOnMap}
              navigation={view.allianceEntry && { entry: view.allianceEntry, onArrive: () => setViewMode(viewMode) }}
              onBack={() => setViewMode('gameplay')} onGoToLogin={() => setViewMode('login')} />
          </div>
        ) : viewMode === 'support_guest' ? (
          <div className={viewWrap}>
            <SupportGuestScreenPhone onBack={goToMySchool} />
          </div>
        ) : viewMode === 'my_info' ? (
          <div className={viewWrap}>
            <MyInfoScreenPhone onBack={goToMySchool} onGoToLogin={() => setViewMode('login')} library={campusClicks.library} onNavigateTab={navigateTab} />
          </div>
        ) : viewMode === 'nickname' ? (
          <div className={viewWrap}><NicknameScreenPhone onBack={goToMySchool} onGoToLogin={() => setViewMode('login')} onNavigateTab={navigateTab} /></div>
        ) : viewMode === 'password' ? (
          <div className={viewWrap}><PasswordScreenPhone onBack={goToMySchool} onGoToLogin={() => setViewMode('login')} onNavigateTab={navigateTab} /></div>
        ) : viewMode === 'withdrawal' ? (
          <div className={viewWrap}><WithdrawalScreenPhone onBack={goToMySchool} onGoToLogin={() => setViewMode('login')} onNavigateTab={navigateTab} /></div>
        ) : viewMode === 'purchase_history' ? (
            <div className={viewWrap}>
              <PurchaseHistoryScreenPhone onBack={() => {
                setActiveTab('campus');
                setView({ mode: 'gameplay', schoolId: null, openShopOnArrival: true });
              }} onGoToLogin={() => setViewMode('login')} />
            </div>
        ) : viewMode === 'member_support' ? (
            <div className={viewWrap}>
            <SupportMemberScreenPhone onBack={goToMySchool} onGoToLogin={() => setViewMode('login')} onNavigateTab={navigateTab} />
          </div>
        ) : viewMode === 'admin' ? (
          <div className={viewWrap}>
            <AdminScreenPhone onBack={goToMySchool} onGoToLogin={() => setViewMode('login')} schoolName={schoolNameTest} onNavigateTab={navigateTab} />
          </div>
        ) : viewMode === 'spritesheet' ? (
          <SpriteSheetViewer
            currentLevel={campusLevel}
            onSelectStageForGame={(level) => {
              game.previewCampus(level);
            }}
            onGoToGame={() => setViewMode('gameplay')}
          />
        ) : viewMode === 'onboarding' ? (
          <OnboardingFlow onStartSequential={() => setViewMode('signup')} />
        ) : viewMode === 'signup' ? (
          <SignupScreen onGoToCampus={goToMySchool} onGoToLogin={() => setViewMode('login')} />
        ) : viewMode === 'login' ? (
          <ApiLoginPhone onGoToSignup={() => setViewMode('signup')} onGoToCampus={goToMySchool} onOpenMyInfo={() => setViewMode('my_info')} />
        ) : (
          <div className={wideCampus ? 'h-full' : viewWrap}>
            <GameScreenLayout
              kind="my-campus"
              embedded={wideCampus}
              mainRef={centerMain}
              fillMain={centerTab === 'campus'}
              header={<>
                <div id="campus-hud" className="campus-collapse" data-hidden={campusWideApplied}><div inert={campusWideApplied} className="min-h-0">
                <TopHUD
                  schoolName={demoSchoolName}
                  schoolId={mySchool.id}
                  schoolBadgeColor={mySchool.badgeColor}
                  schoolInitial={demoSchoolNameId === 'default' ? mySchool.firstSyllable : undefined}
                  schoolLogoUrl={mySchoolLogoUrl}
                  schoolRegion={`${mySchool.city} · ${mySchool.filterRegion}`}
                  schoolScore={schoolScore}
                  rank={rank}
                  rankDelta={rankDelta}
                  campusLevel={campusLevel}
                  showCampusProgress={centerTab === 'campus'}
                  onOpenRankings={() => openGameTab('rankings')}
                  onOpenMap={() => openGameTab('map')}
                />
                </div></div>
                {campusWideApplied && <CompactCampusHud schoolName={demoSchoolName} schoolId={mySchool.id} schoolInitial={demoSchoolNameId === 'default' ? mySchool.firstSyllable : demoSchoolName.charAt(0)} schoolLogoUrl={mySchoolLogoUrl} badgeColor={mySchool.badgeColor} score={schoolScore} rank={rank} rankDelta={rankDelta} onOpenRankings={() => openGameTab('rankings')} />}
                {API_MODE === 'api' && viewMode === 'gameplay' && centerTab === 'campus' &&
                  <CampusMatchScoreBand onOpen={() => openAllianceFromChat('matches')} />}
              </>}
              previewBar={<>
                {!wideCampus && centerTab === 'campus' && <ClickerSummaryBar
                  level={clicker.level} power={clicker.power} contribution={myContribution}
                  canUpgrade={clicker.api?.canUpgrade ?? false}
                  onClick={() => { setIsStatsSheetOpen(true); soundManager.playTabSound(); }}
                />}
                {!wideCampus && <div id="campus-chat">
                  {API_MODE === 'api' ? <ApiCampusChatPreview active={viewMode === 'gameplay' && centerTab === 'campus'} onClick={() => {
                    setIsChatSheetOpen(true); soundManager.playTabSound();
                  }} /> : <ChatPreviewBar onClick={() => { setIsChatSheetOpen(true); soundManager.playTabSound(); }} />}
                </div>}
              </>}
              nav={wideCampus ? (
                <nav aria-label="캠퍼스 메뉴" className="game-center-nav">
                  <WorkspaceShortcut icon="campus" current onClick={() => setActiveTab('campus')}>내 캠퍼스</WorkspaceShortcut>
                  <WorkspaceShortcut icon="shop" current={shopOpen} onClick={openShop}>상점</WorkspaceShortcut>
                </nav>
              ) : (
                <BottomNav
                  activeTab={activeTab}
                  onChangeTab={openGameTab}
                  hasShopUpgrade={hasAffordableShopItem}
                  hasRankChange={rankDelta?.startsWith('▲') ?? false}
                />
              )}
              overlays={
                !wideCampus && <>
                  {/* Service sheets use the native top layer; short viewports must not clip controls. */}
                  {isChatSheetOpen && (
                    <BottomSheetDialog label="채팅" onClose={() => {
                      setIsChatSheetOpen(false);
                      soundManager.playTabSound();
                    }}>
                      {API_MODE === 'api' ? <React.Suspense fallback={<p role="status" className="p-3 font-pixel text-sm">채팅 화면을 여는 중이에요.</p>}>
                        <LazyApiChat
                          onOpenAlliance={openAllianceFromChat}
                          onClose={() => { setIsChatSheetOpen(false); soundManager.playTabSound(); }}
                          onGoToLogin={() => { setIsChatSheetOpen(false); setViewMode('login'); }} />
                      </React.Suspense> : <ChatBottomSheet
                        onClose={() => {
                          setIsChatSheetOpen(false);
                          soundManager.playTabSound();
                        }}
                        mySchoolInitial={mySchool.firstSyllable}
                        myNickname={playerInfo.nickname}
                        myDepartment={playerInfo.department}
                      />}
                    </BottomSheetDialog>
                  )}

                  {isStatsSheetOpen && (
                    <BottomSheetDialog label="상세 스탯" onClose={() => {
                      setIsStatsSheetOpen(false);
                      soundManager.playTabSound();
                    }}>
                      <CampusStatsSheet onGoToShop={() => {
                        setIsStatsSheetOpen(false);
                        openShop();
                        soundManager.playTabSound();
                      }} />
                    </BottomSheetDialog>
                  )}

                  {isOurGuestbookSheetOpen && (
                    <BottomSheetDialog label="우리 학교 방명록" onClose={() => {
                      setIsOurGuestbookSheetOpen(false);
                      soundManager.playTabSound();
                    }}>
                      {API_MODE === 'api' ? <ApiGuestbookBottomSheet onClose={() => {
                        setIsOurGuestbookSheetOpen(false);
                        soundManager.playTabSound();
                      }} onGoToMap={() => {
                        setIsOurGuestbookSheetOpen(false);
                        goToMap();
                      }} onGoToLogin={() => { setIsOurGuestbookSheetOpen(false); setViewMode('login'); }} /> : <OurSchoolGuestbookBottomSheet onClose={() => {
                        setIsOurGuestbookSheetOpen(false);
                        soundManager.playTabSound();
                      }} onGoToMap={() => {
                        setIsOurGuestbookSheetOpen(false);
                        goToMap();
                      }} mySchoolId={mySchool.id} schoolName={mySchool.name} />}
                    </BottomSheetDialog>
                  )}
                </>
              }
            >
              {centerTab === 'campus' && (
                <>
                  <CampusLibraryContext.Provider value={campusClicks.library?.display ?? null}>
                  <CampusView
                    sign={campusSign}
                    bubbleHidden={campusWideApplied}
                    bubbleActionSlot={!wideCampus}
                    measurementPaused={campusMeasurementPaused}
                    onGrowthRoomChange={onGrowthRoomChange}
                    frameAction={campusExpandAction}
                    guestbookBadge={API_MODE === 'api' ? null : 'N 5'}
                    onTap={handleCampusTap}
                    clickPower={clickPower}
                    basePower={basePower}
                    activeStudents={activeStudents}
                    onOpenGuestbook={() => {
                      if (wideCampus) setSchoolPanelTab('guestbook');
                      else setIsOurGuestbookSheetOpen(true);
                      soundManager.playTabSound();
                    }}
                    showGuestbookBoard={true}
                    showStatsButton={false}
                    tapPrompt={wideCampus ? '클릭!' : '터치!'}
                    fill
                  />
                  </CampusLibraryContext.Provider>

                </>
              )}

              {centerTab === 'rankings' && (
                <MockLoadGate name="순위" variant="panel" onBack={() => setActiveTab('campus')} backLabel="캠퍼스로">
                  <RankingsView
                    currentSchoolScore={schoolScore} onVisitSchool={openSchool} visitBlocked={visitBlocked}
                    onGoToLogin={() => setViewMode('login')}
                    onBackToCampus={() => setActiveTab('campus')}
                  />
                </MockLoadGate>
              )}

            </GameScreenLayout>
          </div>
        )}
        </GameWorkspace>
        </div>
        </PhoneShellVariantContext.Provider>
        {API_MODE === 'api' && shopOpen && <BottomSheetDialog label="캠퍼스 잡화점" onClose={closeShop}
          placement={gameLayout === 'wide' ? 'center' : 'sheet'} restoreFocus={() => findShopNavButton() ?? centerMain.current}>
          <ShopScreenPhone embedded onNavigateTab={navigateTab} onConfirmationChange={setPurchaseConfirming}
            onOpenPurchaseHistory={() => setView({ mode: 'purchase_history', schoolId: null })} />
        </BottomSheetDialog>}
        {wideCampus && profileModal && <BottomSheetDialog label={PROFILE_MODAL_TITLES[profileModal]} onClose={closeProfileModal}
          placement="center" size={profileModal === 'admin' ? 'wide' : 'auto'}
          restoreFocus={() => document.querySelector<HTMLElement>('.game-profile-trigger') ?? centerMain.current}>
          {profileModal === 'my_info' ? (
            <MyInfoScreenPhone embedded onBack={closeProfileModal} onGoToLogin={() => { setProfileModal(null); setViewMode('login'); }}
              library={campusClicks.library} />
          ) : profileModal === 'member_support' ? (
            <SupportMemberScreenPhone embedded onBack={closeProfileModal} onGoToLogin={() => { setProfileModal(null); setViewMode('login'); }} />
          ) : profileModal === 'nickname' ? (
            <NicknameScreenPhone embedded onBack={closeProfileModal} onGoToLogin={() => { setProfileModal(null); setViewMode('login'); }} />
          ) : profileModal === 'password' ? (
            <PasswordScreenPhone embedded onBack={closeProfileModal} onGoToLogin={() => { setProfileModal(null); setViewMode('login'); }} />
          ) : profileModal === 'withdrawal' ? (
            <WithdrawalScreenPhone embedded onBack={closeProfileModal} onGoToLogin={() => { setProfileModal(null); setViewMode('login'); }} />
          ) : (
            <AdminScreenPhone embedded onBack={closeProfileModal} onGoToLogin={() => { setProfileModal(null); setViewMode('login'); }} schoolName={schoolNameTest} />
          )}
        </BottomSheetDialog>}
        {/* SCRUM-121: one bot check for every screen that sends my campus clicks. */}
        {API_MODE === 'mock' && game.botCheckOpen && <BotCheckDialog onVerified={game.completeBotCheck} onClose={game.closeBotCheck} />}
        {campusClicks.botCheck?.open && <ApiBotCheckDialog onVerified={campusClicks.botCheck.onVerified} onClose={campusClicks.botCheck.onClose} />}
        {campusAttacks?.botCheck?.open && <ApiBotCheckDialog onVerified={campusAttacks.botCheck.onVerified} onClose={campusAttacks.botCheck.onClose} />}
      </div>
    </AllianceNavProvider>
    </UniversityActivityContext.Provider>
    </LibraryEffectContext.Provider>
    </ItemShopProvider>
    </ClickerProvider>
  );
}

function CampusGame({ standalone = true }: { standalone?: boolean }) {
  const campus = <>
    <BgmPlaybackGate />
    <AllianceProvider><BattleProvider><AppContent /></BattleProvider></AllianceProvider>
  </>;
  return standalone ? <CampusAmbienceProvider><SoundSettingsProvider>{campus}</SoundSettingsProvider></CampusAmbienceProvider> : campus;
}

function ApiApp() {
  return <CampusAmbienceProvider><SoundSettingsProvider initialPlaybackEnabled={false}>
    <ApiEntry><MockGameProvider><CampusGame standalone={false} /></MockGameProvider></ApiEntry>
  </SoundSettingsProvider></CampusAmbienceProvider>;
}

export default function App() {
  return API_MODE === 'api' ? <ApiApp /> : <CampusGame />;
}
