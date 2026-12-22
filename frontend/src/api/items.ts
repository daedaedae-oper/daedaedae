import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useApiClient } from './ApiProvider';
import type { ApiClient } from './client';

/** ItemType.java / PayType.java. */
export type ItemType = 'MULTIPLIER' | 'LOGO_UNIVERSITY' | 'LOGO_DEPARTMENT' | 'LOGO_PROFILE';
export type PayType = 'CONTRIBUTION';
export interface ShopItem {
  id: number;
  name: string;
  content: string;
  type: ItemType;
  payType: PayType;
  price: number;
  durationSeconds: number | null;
}
export interface ItemPurchaseResponse {
  userItemId: number;
  item: { id: number; name: string; payType: PayType };
  price: number;
  expiredAt: string | null;
  myContribScore: number;
}
/** PurchaseHistoryResponse.java. Missing catalog entries and permanent items are nullable. */
export interface PurchaseHistoryItem {
  userItemId: number;
  item: { id: number; name: string; payType: PayType } | null;
  price: number;
  createdAt: string;
  expiredAt: string | null;
}
export interface PurchaseHistoryResponse {
  items: PurchaseHistoryItem[];
  page: number;
  size: number;
  totalCount: number;
  hasNext: boolean;
}
export interface ActiveItemEffect {
  itemId: number;
  name: string | null;
  multiplier: number;
  expiredAt: string;
  remainingSeconds: number;
}
/** 로고 변경권(학교·학과·개인). 물약과 같은 기여도로 사지만 이미지를 함께 보내고 효과가 없다 */
const LOGO_TYPES: ReadonlySet<ItemType> = new Set(['LOGO_UNIVERSITY', 'LOGO_DEPARTMENT', 'LOGO_PROFILE']);
export const isLogoItem = (item: Pick<ShopItem, 'type'>): boolean => LOGO_TYPES.has(item.type);
export interface EffectSnapshot { effect: ActiveItemEffect | null; receivedAt: number }
export const itemKeys = {
  catalog: ['items', 'catalog'] as const,
  histories: ['items', 'history'] as const,
  history: (userId: number) => ['items', 'history', userId] as const,
  historyPage: (userId: number, page: number) => ['items', 'history', userId, page] as const,
  active: (userId: number | undefined, generation?: number) => generation === undefined
    ? ['items', 'active', userId] as const : ['items', 'active', userId, generation] as const,
};
export function getItems(client: ApiClient, signal?: AbortSignal): Promise<ShopItem[]> {
  return client.get('/items', { anonymous: true, signal });
}
export function getActiveItemEffect(client: ApiClient, signal?: AbortSignal): Promise<ActiveItemEffect | null> {
  return client.get('/items/me/active', { signal });
}
/** Server order: createdAt DESC, userItemId DESC. Do not sort a single page client-side. */
export function getPurchaseHistory(client: ApiClient, page = 0, signal?: AbortSignal): Promise<PurchaseHistoryResponse> {
  return client.get('/items/me/history', { query: { page, size: 20 }, signal });
}
/** 토큰을 다시 받아 재전송할 때도 같은 멱등 키를 쓴다. 물약은 본문 없이, 로고 상품은 고른 이미지를 multipart의 logoImage 파트로 보낸다 (ItemController, 같은 구매 API) */
export function purchaseItem(client: ApiClient, itemId: number, idempotencyKey: string, signal?: AbortSignal, logoImage?: Blob): Promise<ItemPurchaseResponse> {
  let body: FormData | undefined;
  if (logoImage) {
    body = new FormData();
    body.append('logoImage', logoImage);
  }
  return client.request(`/items/${itemId}/purchase`, { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey }, body, signal });
}
export function useItemCatalog() {
  const client = useApiClient();
  return useQuery({ queryKey: itemKeys.catalog, queryFn: ({ signal }) => getItems(client, signal) });
}
/** Use elapsed monotonic time, not the browser wall clock or a decrement-per-timer counter. */
export function effectSecondsLeft(snapshot: EffectSnapshot | undefined, now: number): number {
  if (!snapshot?.effect) return 0;
  return Math.max(0, Math.ceil(snapshot.effect.remainingSeconds - Math.max(0, now - snapshot.receivedAt) / 1000));
}
/**
 * The item multiplier the server applies to this member's clicks right now (ClickService: USER_EFFECT), from the newest
 * cached active-effect snapshot. 1 without a snapshot or once it ran out; the server's answer corrects any gap.
 */
export function cachedItemMultiplier(queryClient: QueryClient, userId: number, now = performance.now()): number {
  let latest: { updatedAt: number; snapshot: EffectSnapshot } | null = null;
  for (const query of queryClient.getQueryCache().findAll({ queryKey: itemKeys.active(userId) })) {
    const snapshot = query.state.data as EffectSnapshot | undefined;
    if (snapshot && (!latest || query.state.dataUpdatedAt > latest.updatedAt)) latest = { updatedAt: query.state.dataUpdatedAt, snapshot };
  }
  const effect = latest?.snapshot.effect;
  return effect && effectSecondsLeft(latest?.snapshot, now) > 0 && Number.isFinite(effect.multiplier) && effect.multiplier > 0 ? effect.multiplier : 1;
}
