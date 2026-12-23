import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useApiClient, useAuthSession } from '../api/ApiProvider';
import { getActiveItemEffect, isLogoItem, itemKeys, purchaseItem, useItemCatalog, type ActiveItemEffect, type EffectSnapshot, type ItemPurchaseResponse, type ShopItem } from '../api/items';
import { errorMessage, isApiError } from '../api/errors';
import { selectByMode } from '../api/mode';
import { userKeys, useMyInfo, type MyInfo } from '../api/users';
import { universityKeys } from '../api/universities';
import { mapKeys } from '../api/map';
import { rankingKeys } from '../api/rankings';
import { allianceKeys } from '../api/alliances';
import type { ClickUpgradeGate } from './useCampusClicks';
import { createUuid } from '../utils/uuid';

type Phase = 'idle' | 'buying' | 'uncertain' | 'checking';

/** 로고를 산 뒤 다시 불러올 데이터. 그 로고가 보이는 화면의 데이터만 고른다 */
const LOGO_REFRESH: Partial<Record<ShopItem['type'], readonly QueryKey[]>> = {
  // 학교 로고: 내 정보(university.logoUrl), 학교 상세·검색, 지도, 학교 순위, 연합 목록
  LOGO_UNIVERSITY: [userKeys.me, universityKeys.all, mapKeys.universities, rankingKeys.all, allianceKeys.all],
  // 학과 로고: 학과 순위
  LOGO_DEPARTMENT: [rankingKeys.all],
  // 개인 로고: 내 정보(profileImageUrl), 개인 순위
  LOGO_PROFILE: [userKeys.me, rankingKeys.all],
};
interface Attempt { userId: number; itemId: number; idempotencyKey: string; previousExpiry: string | null; abort: AbortController; release: () => void }
export interface ItemShopView {
  items: readonly ShopItem[];
  catalogNotice: string | null;
  reloadCatalog: () => void;
  effect: EffectSnapshot | undefined;
  seedEffect?: (effect: ActiveItemEffect | null, receivedAt: number) => void;
  effectNotice: string | null;
  effectChecking: boolean;
  reloadEffect: () => void;
  registerEffectPanel: () => () => void;
  pauseEffectRefresh: () => () => void;
  effectRefreshPaused: boolean;
  effectFetching: boolean;
  effectNextRefreshAt: number | null;
  balance: number | null;
  pending: boolean;
  error: string | null;
  status: string | null;
  receipt: ItemPurchaseResponse | null;
  disabledReason: (item: ShopItem) => string | null;
  /** 로고 상품은 고른 이미지를 함께 넘긴다 */
  purchase: (itemId: number, logoImage?: Blob) => void;
  reconcile: (() => void) | null;
}
/** 응답을 받지 못했거나 5xx라 서버가 구매를 처리했는지 알 수 없는 실패 */
const isUnconfirmed = (failure: unknown): boolean => !isApiError(failure) || failure.kind === 'network' || failure.kind === 'invalid-response'
  || (failure.status !== null && failure.status >= 500);
const ItemShopContext = createContext<ItemShopView | null>(null);

/** One root controller shares the click/upgrade wallet lock and survives shop tab navigation. */
export function useApiItemShopController(gate: ClickUpgradeGate): ItemShopView {
  const client = useApiClient();
  const signedIn = useAuthSession().status === 'signed-in';
  const me = useMyInfo();
  const userId = signedIn ? me.data?.id : undefined;
  const catalog = useItemCatalog();
  const queryClient = useQueryClient();
  const [generation, setGeneration] = useState(0);
  const generationRef = useRef(generation);
  generationRef.current = generation;
  const [panelCount, setPanelCount] = useState(0);
  const [pauseCount, setPauseCount] = useState(0);
  const [manualCheck, setManualCheck] = useState<{ userId: number; generation: number; token: object } | null>(null);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const registerEffectPanel = useCallback(() => {
    setPanelCount((count) => count + 1);
    return () => setPanelCount((count) => count - 1);
  }, []);
  const pauseEffectRefresh = useCallback(() => {
    setPauseCount((count) => count + 1);
    return () => setPauseCount((count) => count - 1);
  }, []);
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const activeKey = itemKeys.active(userId, generation);
  const effects = useQuery({
    queryKey: activeKey,
    enabled: userId !== undefined,
    queryFn: async ({ signal }): Promise<EffectSnapshot> => ({ effect: await getActiveItemEffect(client, signal), receivedAt: performance.now() }),
    staleTime: 0,
    // Stop polling at null. Focus refetch and elapsed-time rendering cover background-tab throttling.
    refetchInterval: (query) => !pauseCount && !panelCount && query.state.data?.effect
      ? Math.min(30_000, Math.max(1000, query.state.data.effect.remainingSeconds * 1000 + 100)) : false,
  });
  const base = Math.max(effects.dataUpdatedAt, effects.errorUpdatedAt);
  const nextRefreshAt = pauseCount === 0 && panelCount > 0 && userId !== undefined && visible && base > 0 ? base + 3000 : null;
  const refetchEffect = effects.refetch;
  useEffect(() => {
    if (nextRefreshAt === null || effects.isFetching) return;
    const timer = window.setTimeout(() => { void refetchEffect({ cancelRefetch: false }); }, Math.max(0, nextRefreshAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [nextRefreshAt, effects.isFetching, refetchEffect]);
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const attempt = useRef<Attempt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ItemPurchaseResponse | null>(null);
  useEffect(() => {
    const cancel = () => {
      attempt.current?.abort.abort(); attempt.current?.release(); attempt.current = null; phaseRef.current = 'idle';
    };
    setPhase('idle'); setError(null); setStatus(null); setReceipt(null);
    const unsubscribe = client.session.subscribe(() => {
      if (client.session.getState().status === 'signed-in') return;
      cancel(); setPhase('idle'); setError(null); setStatus(null); setReceipt(null);
      void queryClient.cancelQueries({ queryKey: itemKeys.active(userId) });
      for (const query of queryClient.getQueryCache().findAll({ queryKey: itemKeys.active(userId) })) query.reset();
      generationRef.current += 1;
      setGeneration(generationRef.current);
    });
    return () => { unsubscribe(); cancel(); void queryClient.cancelQueries({ queryKey: itemKeys.active(userId) }); };
  }, [client, queryClient, userId]);
  const seedEffect = useCallback((effect: ActiveItemEffect | null, receivedAt: number) => {
    if (userId === undefined || generationRef.current !== generation || phaseRef.current !== 'idle'
      || client.session.getState().status !== 'signed-in' || queryClient.getQueryData<MyInfo>(userKeys.me)?.id !== userId) return;
    queryClient.setQueryData<EffectSnapshot>(itemKeys.active(userId, generation), (current) => current ?? { effect, receivedAt });
  }, [client, generation, queryClient, userId]);
  const changePhase = (value: Phase) => { phaseRef.current = value; setPhase(value); };
  const active = (work: Attempt) => attempt.current === work && !work.abort.signal.aborted
    && client.session.getState().status === 'signed-in' && queryClient.getQueryData<MyInfo>(userKeys.me)?.id === work.userId;
  const finish = (work: Attempt) => { attempt.current = null; work.release(); changePhase('idle'); };
  const refreshHistory = (memberId: number) => {
    const queryKey = itemKeys.history(memberId);
    // invalidateQueries alone reuses an initial fetch with no cached data. Cancel that stale snapshot too.
    void queryClient.cancelQueries({ queryKey }).then(() => queryClient.invalidateQueries({ queryKey }));
  };
  const catalogNotice = catalog.isError ? `아이템 목록을 불러오지 못했습니다. ${errorMessage(catalog.error)}`
    : catalog.isPending ? '아이템 목록을 불러오는 중…' : !catalog.data?.length ? '판매 중인 아이템이 없습니다.' : null;
  const effectNotice = !signedIn ? '적용 효과를 보려면 로그인해 주세요.'
    : effects.isError ? `적용 효과를 확인하지 못했습니다. ${errorMessage(effects.error)}` : null;
  const effectChecking = signedIn && (userId === undefined || (effects.isPending && !effects.isError)
    || (manualCheck?.userId === userId && manualCheck.generation === generation));
  // 로고 상품은 효과가 아니라서 적용 효과 확인만 건너뛴다. 기여도를 쓰므로 잔액과 클릭·강화 잠금은 물약과 똑같이 본다
  const disabledReason = (item: ShopItem): string | null => item.type !== 'MULTIPLIER' && !isLogoItem(item) ? '아직 지원하지 않는 상품입니다.'
    : !signedIn ? '아이템을 구매하려면 로그인해 주세요.'
    : me.isError || !me.data ? '내 정보를 확인한 뒤 구매할 수 있습니다.'
    : !isLogoItem(item) && (effects.data === undefined || effects.isError || effects.isFetching) ? '적용 효과를 확인한 뒤 구매할 수 있습니다.'
    : catalogNotice ?? (phase === 'uncertain' ? '구매 결과를 먼저 서버에서 확인해 주세요.'
      : phase !== 'idle' ? '구매 결과를 확인하는 중…' : gate.upgradeBlocked ? '미확정 클릭 또는 구매·강화가 끝난 뒤 구매할 수 있습니다.'
      : me.data.totalContribScore < item.price ? '아이템 구매에 필요한 기여도가 부족합니다.' : null);

  // 로고 상품: 같은 구매 API에 이미지를 담아 보낸다. 클릭과 같은 기여도를 쓰므로 구매하는 동안 클릭·강화를 잠근다
  const buyLogo = async (item: ShopItem, logoImage: Blob | undefined, profile: MyInfo | undefined) => {
    if (!logoImage || !profile || profile.id !== userId) return;
    if (profile.totalContribScore < item.price) { setError('아이템 구매에 필요한 기여도가 부족합니다.'); return; }
    const release = gate.beginUpgrade();
    if (!release) { setError('미확정 클릭 또는 구매·강화가 끝난 뒤 구매할 수 있습니다.'); return; }
    const work: Attempt = { userId: profile.id, itemId: item.id, idempotencyKey: createUuid(), previousExpiry: null, abort: new AbortController(), release };
    attempt.current = work; changePhase('buying'); setError(null); setStatus(null); setReceipt(null);
    // 구매 전에 시작한 내 정보 조회가 늦게 끝나 차감 후 기여도를 덮지 않게 한다
    const cancelMe = () => queryClient.cancelQueries({ queryKey: userKeys.me, exact: true });
    try {
      await cancelMe();
      if (!active(work)) return;
      const result = await purchaseItem(client, item.id, work.idempotencyKey, work.abort.signal, logoImage);
      if (!active(work)) return;
      await cancelMe();
      if (!active(work)) return;
      queryClient.setQueryData<MyInfo>(userKeys.me, (current) => current?.id === work.userId ? { ...current, totalContribScore: result.myContribScore } : current);
      setReceipt(result);
      setStatus(`${item.name} 구매 완료. 로고를 바꿨습니다.`);
      finish(work);
      for (const queryKey of LOGO_REFRESH[item.type] ?? []) void queryClient.invalidateQueries({ queryKey });
      refreshHistory(work.userId);
    } catch (failure) {
      if (!active(work)) return;
      // 로고는 적용 효과처럼 결과를 대조할 값이 없다. 처리 여부를 모르면 기여도를 다시 불러오고, 로고를 확인한 뒤 다시 사도록 안내한다
      setError(isUnconfirmed(failure)
        ? `구매가 처리됐는지 확인하지 못했습니다. 로고와 기여도를 확인한 뒤 다시 시도해 주세요. ${errorMessage(failure)}` : errorMessage(failure));
      finish(work);
      void queryClient.invalidateQueries({ queryKey: userKeys.me, exact: true });
    }
  };

  const buy = async (itemId: number, logoImage?: Blob) => {
    if (phaseRef.current !== 'idle' || !signedIn || catalogNotice) return;
    const item = catalog.data?.find((row) => row.id === itemId);
    const profile = queryClient.getQueryData<MyInfo>(userKeys.me);
    if (item && isLogoItem(item)) { await buyLogo(item, logoImage, profile); return; }
    const baseline = queryClient.getQueryData<EffectSnapshot>(activeKey);
    if (!baseline || effects.isError || effects.isFetching) return;
    if (!item || item.type !== 'MULTIPLIER' || !profile || profile.id !== userId) return;
    if (profile.totalContribScore < item.price) { setError('아이템 구매에 필요한 기여도가 부족합니다.'); return; }
    const idempotencyKey = createUuid();
    const release = gate.beginUpgrade();
    if (!release) { setError('미확정 클릭 또는 구매·강화가 끝난 뒤 구매할 수 있습니다.'); return; }
    const work: Attempt = { userId: profile.id, itemId, idempotencyKey, previousExpiry: baseline.effect?.expiredAt ?? null, abort: new AbortController(), release };
    attempt.current = work; changePhase('buying'); setError(null); setStatus(null); setReceipt(null);
    try {
      await Promise.all([queryClient.cancelQueries({ queryKey: userKeys.me, exact: true }), queryClient.cancelQueries({ queryKey: activeKey, exact: true })]);
      if (!active(work)) return;
      const result = await purchaseItem(client, itemId, work.idempotencyKey, work.abort.signal);
      if (!active(work)) return;
      await Promise.all([queryClient.cancelQueries({ queryKey: userKeys.me, exact: true }), queryClient.cancelQueries({ queryKey: activeKey, exact: true })]);
      if (!active(work)) return;
      queryClient.setQueryData<MyInfo>(userKeys.me, (current) => current?.id === work.userId ? { ...current, totalContribScore: result.myContribScore } : current);
      setReceipt(result);
      finish(work);
      // A failed GET must never turn a confirmed purchase into a retryable POST.
      void queryClient.invalidateQueries({ queryKey: activeKey, exact: true });
      refreshHistory(work.userId);
    } catch (failure) {
      if (!active(work)) return;
      const duplicate = isApiError(failure) && failure.status === 409 && failure.code === 'ITEM_DUPLICATE_PURCHASE';
      setError(duplicate ? '이미 처리된 구매일 수 있습니다. 서버에서 결과를 확인해 주세요.' : errorMessage(failure));
      if (duplicate || isUnconfirmed(failure)) changePhase('uncertain'); else finish(work);
    }
  };
  const reconcile = async () => {
    const work = attempt.current;
    if (!work || phaseRef.current !== 'uncertain' || !active(work)) return;
    changePhase('checking');
    try {
      await Promise.all([queryClient.cancelQueries({ queryKey: userKeys.me, exact: true }), queryClient.cancelQueries({ queryKey: activeKey, exact: true })]);
      if (!active(work)) return;
      const [profile, effect] = await Promise.all([
        client.get<MyInfo>('/users/me', { signal: work.abort.signal }), getActiveItemEffect(client, work.abort.signal),
      ]);
      if (!active(work)) return;
      if (profile.id !== work.userId) throw new Error('Unexpected profile');
      queryClient.setQueryData(userKeys.me, profile);
      queryClient.setQueryData<EffectSnapshot>(activeKey, { effect, receivedAt: performance.now() });
      if (effect?.itemId !== work.itemId || effect.remainingSeconds <= 0 || effect.expiredAt === work.previousExpiry) {
        setError('새 적용 효과가 확인되지 않았습니다. 원래 구매가 처리 중일 수 있어 클릭·구매·강화를 계속 보류합니다. 잠시 후 다시 조회해 주세요.');
        changePhase('uncertain'); return;
      }
      setError(null); setStatus('서버의 새 적용 효과와 기여도를 확인했습니다. 구매 요청은 다시 보내지 않았습니다.'); finish(work);
      refreshHistory(work.userId);
    } catch (failure) {
      if (!active(work)) return;
      setError(`구매 결과를 확인하지 못했습니다. ${errorMessage(failure)}`); changePhase('uncertain');
    }
  };
  return {
    items: catalog.data ?? [], catalogNotice, reloadCatalog: () => { void catalog.refetch(); },
    effect: signedIn ? effects.data : undefined, seedEffect, effectNotice, effectChecking,
    registerEffectPanel, pauseEffectRefresh, effectRefreshPaused: pauseCount > 0,
    effectFetching: effects.isFetching, effectNextRefreshAt: nextRefreshAt,
    reloadEffect: () => {
      if (userId === undefined) return;
      const token = {};
      setManualCheck({ userId, generation, token });
      void effects.refetch({ cancelRefetch: false }).finally(() => {
        setManualCheck((current) => current?.token === token ? null : current);
      });
    },
    balance: signedIn ? me.data?.totalContribScore ?? null : null,
    pending: phase === 'buying' || phase === 'checking', error, status, receipt, disabledReason,
    purchase: (id, logoImage) => { void buy(id, logoImage); }, reconcile: phase === 'uncertain' ? () => { void reconcile(); } : null,
  };
}
export const useItemShopController = selectByMode({ api: useApiItemShopController, mock: (_gate: ClickUpgradeGate): ItemShopView | null => null });
export function ItemShopProvider({ value, children }: { value: ItemShopView | null; children: ReactNode }) {
  return <ItemShopContext.Provider value={value}>{children}</ItemShopContext.Provider>;
}
export function useItemShop(): ItemShopView | null { return useContext(ItemShopContext); }
