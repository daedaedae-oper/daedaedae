// Map presentation data, keyed by backend school ID (schoolIds.ts) or data region. Plan: docs/261108-1930-m1_school_map_data_plan.md 4-1, 4-2.
// Coordinates here are approximate placements on the pixel map image, not geographic coordinates.
// Keep them independent of library bonus coordinates (a university may have several libraries).
import { REAL_UNIVERSITIES, type UniversityItem } from './universitiesData.ts';
import { SCHOOL_ID, type SchoolId } from './schoolIds.ts';
import { ADMINISTRATIVE_REGIONS, administrativeRegionOf, BROAD_MAP_REGIONS, childMapRegions, type BroadMapRegion, type AdministrativeRegion, type AdministrativeMapRegion } from './schoolAdministrativeRegion.ts';
import { SCHOOL_MAP_PRESENTATION } from './schoolMapPresentation';
import mapLayers from '../assets/images/map/layers.json';

export type SchoolRegion = UniversityItem['region'];
export type SchoolFilterRegion = UniversityItem['filterRegion'];

export const MAP_REGIONS = ['전체', '수도권', '강원', '충청', '경상', '전라', '제주'] as const;
export const SERVICE_MAP_REGIONS = ['전체', ...BROAD_MAP_REGIONS, ...ADMINISTRATIVE_REGIONS.filter(region => region !== '세종' && region !== '강원' && region !== '제주')] as const;
export type MapRegion = (typeof MAP_REGIONS)[number] | AdministrativeMapRegion;

export function isMapRegion(value: string): value is MapRegion {
  return (MAP_REGIONS as readonly string[]).includes(value) || (SERVICE_MAP_REGIONS as readonly string[]).includes(value);
}

/** Data region → filter chip. Replaces string checks such as `includes('충남')`. */
export const REGION_TO_FILTER: Readonly<Record<SchoolRegion, SchoolFilterRegion>> = {
  서울: '수도권',
  인천: '수도권',
  경기: '수도권',
  강원: '강원',
  충북: '충청',
  '충남·대전': '충청',
  전라: '전라',
  경상: '경상',
  제주: '제주',
};

export interface Point {
  x: number;
  y: number;
}

/**
 * Frame the hand-placed percentages were drawn on (400px phone, sheet collapsed, before M6). MapLayer draws the
 * image and markers at this size and scales the whole layer to cover the map area, so every map area shows the
 * same arrangement: a percentage points at the same image spot and marker spacing stays as designed (M1-D2, D3).
 */
export const MAP_DESIGN_FRAME_PX = { width: 392, height: 530 } as const;

export interface Size {
  width: number;
  height: number;
}

/**
 * Map areas in use, measured in Chromium on 2026-11-09 (M1-D3): single phone at 360/390/≥430px viewports and the
 * 2-Phone comparison. Tests check that markers stay inside the part of the design frame each area shows.
 * Single phone height 488 → 492 after the search box became 44px tall (T44-D3).
 * Remeasured 2026-11-10 after the 390×844 PhoneShell (T1b, tests/e2e/map-layout.mjs): single phone 336/366/382×466 at
 * 360/390/≥430px viewports; both 2-Phone maps are now full width, 382×483.
 * Full-screen phones (T2) have other sizes; MAP_AREA_HEIGHT (MapSceneViewport.tsx) keeps them between the shortest and tallest
 * aspects here, and a crop depends only on the aspect (mapLayerFit), so these checks still cover them.
 */
export const MAP_AREAS_PX: readonly Size[] = [
  { width: 336, height: 466 }, { width: 366, height: 466 }, { width: 382, height: 466 },
  { width: 382, height: 483 },
];

/** How MapLayer fits the design frame into a map area: scale to cover, centred. Crops are in design pixels. */
export interface MapLayerFit {
  scale: number;
  cropX: number;
  cropY: number;
}

export function mapLayerFit(area: Size): MapLayerFit {
  const scale = Math.max(area.width / MAP_DESIGN_FRAME_PX.width, area.height / MAP_DESIGN_FRAME_PX.height);
  return {
    scale,
    cropX: (MAP_DESIGN_FRAME_PX.width - area.width / scale) / 2,
    cropY: (MAP_DESIGN_FRAME_PX.height - area.height / scale) / 2,
  };
}

/** Marker footprint (badge + short-name label) used by the overlap checks. */
export const MARKER_BOX_PX = { width: 44, height: 34 } as const;

export interface MapCluster<R extends string = SchoolRegion> {
  id: string;
  region: R;
  x: number;
  y: number;
  size: string;
  fontSize: string;
  bg: string;
  textColor: string;
}

/** National view bubbles, one per data region. School counts are derived, never stored. */
export const MAP_CLUSTERS: readonly MapCluster[] = [
  { id: 'seoul', region: '서울', x: 30.762, y: 20.831, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#fef08a', textColor: '#261608' },
  { id: 'incheon', region: '인천', x: 19.522, y: 22.704, size: 'w-9 h-9', fontSize: 'text-[8px]', bg: '#dbeafe', textColor: '#1e3a8a' },
  { id: 'gyeonggi', region: '경기', x: 41.066, y: 27.388, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#e0e7ff', textColor: '#312e81' },
  { id: 'gangwon', region: '강원', x: 59.800, y: 19.894, size: 'w-9 h-9', fontSize: 'text-[8px]', bg: '#dcfce7', textColor: '#14532d' },
  { id: 'chungbuk', region: '충북', x: 54.180, y: 35.818, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#fef3c7', textColor: '#78350f' },
  { id: 'chungnam_daejeon', region: '충남·대전', x: 29.825, y: 38.628, size: 'w-13 h-13', fontSize: 'text-[9px]', bg: '#fed7aa', textColor: '#7c2d12' },
  { id: 'jeolla', region: '전라', x: 30.762, y: 56.426, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#d1fae5', textColor: '#064e3b' },
  { id: 'gyeongsang', region: '경상', x: 66.357, y: 49.869, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#fee2e2', textColor: '#7f1d1d' },
  { id: 'jeju', region: '제주', x: 24, y: 93, size: 'w-8 h-8', fontSize: 'text-[8px]', bg: '#ffedd5', textColor: '#9a3412' },
];

// Service region bubbles use approximate representative-city points on the illustrated map.
// They are independent of campus and library coordinates; the illustration is not georeferenced.
const ADMINISTRATIVE_CENTERS: Readonly<Record<AdministrativeRegion, Point>> = {
  서울: { x: 32.636, y: 20.831 }, 인천: { x: 20.458, y: 22.704 }, 경기: { x: 34.509, y: 28.325 }, 강원: { x: 54.180, y: 27.388 },
  충북: { x: 44.813, y: 38.628 }, 충남: { x: 34.509, y: 33.945 }, 세종: { x: 37.319, y: 36.755 }, 대전: { x: 39.193, y: 45.185 },
  전북: { x: 33.572, y: 53.616 }, 광주: { x: 28.889, y: 61.109 }, 전남: { x: 43.876, y: 65.793 },
  경북: { x: 75.724, y: 47.996 }, 대구: { x: 63.547, y: 49.869 }, 울산: { x: 77.598, y: 57.363 },
  경남: { x: 62.610, y: 62.983 }, 부산: { x: 71.977, y: 62.046 }, 제주: { x: 24, y: 93 },
};

const ADMINISTRATIVE_COLORS: Readonly<Record<AdministrativeRegion, { bg: string; textColor: string }>> = {
  서울: { bg: '#f6ebad', textColor: '#6d5425' },
  경기: { bg: '#ded9f4', textColor: '#494182' },
  인천: { bg: '#dce5f7', textColor: '#354b83' },
  강원: { bg: '#dcf1dc', textColor: '#315e45' },
  충북: { bg: '#f7e8b9', textColor: '#805522' },
  충남: { bg: '#f7d9b5', textColor: '#884521' },
  대전: { bg: '#f3cbb5', textColor: '#874631' },
  세종: { bg: '#f5f5f4', textColor: '#57534e' },
  경북: { bg: '#f2d4cb', textColor: '#843e36' },
  경남: { bg: '#efdae8', textColor: '#783c5c' },
  대구: { bg: '#f4dfb6', textColor: '#815124' },
  부산: { bg: '#d7e5f3', textColor: '#31567d' },
  울산: { bg: '#d2e8ec', textColor: '#315d69' },
  전북: { bg: '#cfe8d0', textColor: '#315e45' },
  전남: { bg: '#cce9e2', textColor: '#315d56' },
  광주: { bg: '#e2ecd0', textColor: '#4e6532' },
  제주: { bg: '#f8e8d2', textColor: '#984c2e' },
};
export const SERVICE_MAP_CLUSTERS: readonly MapCluster<AdministrativeRegion>[] = ADMINISTRATIVE_REGIONS.filter(region => region !== '세종').map(region => ({
  id: `admin-${region}`, region, ...ADMINISTRATIVE_CENTERS[region], size: 'w-11 h-11', fontSize: 'text-[9px]',
  ...ADMINISTRATIVE_COLORS[region],
}));

// Broad bubbles represent the whole region, not the location of a single city.
export const SERVICE_BROAD_CLUSTERS: readonly MapCluster<BroadMapRegion>[] = [
  { id: 'capital', region: '수도권', x: 32.636, y: 21.768, size: 'w-12 h-12', fontSize: 'text-[9px]', bg: '#eee1fa', textColor: '#494182' },
  { id: 'gangwon', region: '강원', x: 54.180, y: 22.704, size: 'w-9 h-9', fontSize: 'text-[9px]', bg: '#dcf1dc', textColor: '#315e45' },
  { id: 'chungcheong', region: '충청', x: 38.256, y: 40.502, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#f7dfbb', textColor: '#804925' },
  { id: 'gyeongsang', region: '경상', x: 66.357, y: 52.679, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#f2dede', textColor: '#883d39' },
  { id: 'jeolla', region: '전라', x: 29.825, y: 61.109, size: 'w-11 h-11', fontSize: 'text-[9px]', bg: '#d5ede0', textColor: '#315d4e' },
  { id: 'jeju', region: '제주', x: 24, y: 93, size: 'w-9 h-9', fontSize: 'text-[9px]', bg: '#f8e8d2', textColor: '#984c2e' },
];

// Hand-placed national points (percent of the map frame), carried over from the old universitiesData x/y.
// hanyang, ajou, gachon, hknu, kunsan and woosuk moved 1–5 points for M1 so zoomed region markers do not overlap.
const PLACED_POINTS: Readonly<Record<SchoolId, Point>> = {
  [SCHOOL_ID.kaist]: { x: 38.256, y: 41.439 }, [SCHOOL_ID.pusan]: { x: 71.977, y: 62.046 }, [SCHOOL_ID.chonnam]: { x: 28.889, y: 61.109 }, [SCHOOL_ID.hanyang]: { x: 38.256, y: 20.831 },
  [SCHOOL_ID.ajou]: { x: 33.572, y: 28.325 }, [SCHOOL_ID.gachon]: { x: 42.939, y: 27.388 }, [SCHOOL_ID.kau]: { x: 28.889, y: 17.084 }, [SCHOOL_ID.daejin]: { x: 37.319, y: 14.274 },
  [SCHOOL_ID.suwon]: { x: 29.825, y: 31.135 }, [SCHOOL_ID.hknu]: { x: 41.066, y: 37.692 }, [SCHOOL_ID.kangwon]: { x: 50.433, y: 18.958 },
  [SCHOOL_ID.sangji]: { x: 54.180, y: 27.388 }, [SCHOOL_ID.cbu]: { x: 44.813, y: 38.628 }, [SCHOOL_ID.ut]: { x: 52.306, y: 33.008 }, [SCHOOL_ID.semyung]: { x: 59.800, y: 30.198 },
  [SCHOOL_ID.jungwon]: { x: 49.496, y: 35.818 }, [SCHOOL_ID.u1]: { x: 48.560, y: 46.122 }, [SCHOOL_ID.kut]: { x: 36.382, y: 35.818 }, [SCHOOL_ID.sch]: { x: 30.762, y: 36.755 },
  [SCHOOL_ID.gongju]: { x: 33.572, y: 42.375 }, [SCHOOL_ID.konyang]: { x: 34.509, y: 46.122 }, [SCHOOL_ID.hanseo]: { x: 24.205, y: 35.818 }, [SCHOOL_ID.chungwoon]: { x: 27.952, y: 39.565 },
  [SCHOOL_ID.jbnu]: { x: 33.572, y: 53.616 }, [SCHOOL_ID.wku]: { x: 30.762, y: 48.932 }, [SCHOOL_ID.kunsan]: { x: 25.142, y: 51.742 }, [SCHOOL_ID.scnu]: { x: 43.876, y: 65.793 },
  [SCHOOL_ID.mokpo]: { x: 21.395, y: 69.540 }, [SCHOOL_ID.woosuk]: { x: 35.446, y: 50.806 }, [SCHOOL_ID.knu]: { x: 63.547, y: 49.869 }, [SCHOOL_ID.postech]: { x: 75.724, y: 47.996 },
  [SCHOOL_ID.unist]: { x: 75.724, y: 57.363 }, [SCHOOL_ID.yu]: { x: 68.230, y: 52.679 }, [SCHOOL_ID.cwnu]: { x: 62.610, y: 62.983 }, [SCHOOL_ID.gnu]: { x: 52.306, y: 62.046 },
  // 2026-11-10 (J1, docs/261110-2005-visit_ui_jeju_map_plan.md §3-2): 26,92 and 33,93 lay in the sea north of the
  // island. Both schools are in 제주시, so they sit inland of the north coast; tests check they are on the island.
  [SCHOOL_ID.jejunu]: { x: 22.519, y: 91.459 }, [SCHOOL_ID.jeju_intl]: { x: 26.360, y: 92.114 },
  // 2026-11-09 (M1-D3): the second 강릉 slot ran off the right edge of the narrowest map area in the 강원 view.
  [SCHOOL_ID.cku]: { x: 66.357, y: 23.641 },
};

// Base points for cities where no school has a hand-placed point (decision D3, 2026-11-08).
const CITY_ANCHORS: Readonly<Record<string, Point>> = {
  인천: { x: 20.458, y: 23.641 },
  용인: { x: 36.382, y: 31.135 },
  오산: { x: 30.762, y: 35.818 },
  음성: { x: 46.686, y: 33.945 },
};

/**
 * Screen-pixel offsets for schools sharing a city point (decision D3). Slot 0 sits on the point; the
 * rest step by more than one marker box so badges and labels never overlap in the zoomed region view.
 */
// Order changed 2026-11-09 (M1-D3): 인천 fills right and down before left, and 서울's 10th school goes left,
// so the 수도권 view stays inside the narrowest map area.
export const SLOT_OFFSETS_PX: readonly Point[] = [
  { x: 0, y: 0 },
  { x: 48, y: 0 }, { x: 0, y: 38 }, { x: 0, y: -38 }, { x: 48, y: 38 },
  { x: 48, y: -38 }, { x: -48, y: 0 }, { x: -48, y: 38 }, { x: -48, y: -38 },
  { x: -96, y: 0 }, { x: 96, y: 0 }, { x: 96, y: 38 }, { x: -96, y: 38 },
];

export interface NationalPlacement {
  point: Point;
  slot: number;
}

// The existing hand-placed layout covers V2 only; V20 schools are available in the school list.
function buildNationalPlacements(): Readonly<Record<SchoolId, NationalPlacement>> {
  const layoutSchools = REAL_UNIVERSITIES.filter((school) => school.id <= SCHOOL_ID.jeju_intl);
  const placements: Record<SchoolId, NationalPlacement> = {};
  const cityPoint = new Map<string, Point>();
  const nextSlot = new Map<string, number>();
  for (const school of layoutSchools) {
    const point = PLACED_POINTS[school.id];
    if (!point) continue;
    placements[school.id] = { point, slot: 0 };
    if (!cityPoint.has(school.city)) {
      cityPoint.set(school.city, point);
      nextSlot.set(school.city, 1);
    }
  }
  for (const school of layoutSchools) {
    if (placements[school.id]) continue;
    const point = cityPoint.get(school.city) ?? CITY_ANCHORS[school.city];
    if (!point) continue; // Reported by tests/schoolDirectory.test.ts as a school without a map position.
    const slot = nextSlot.get(school.city) ?? 0;
    nextSlot.set(school.city, slot + 1);
    placements[school.id] = { point, slot };
  }
  return placements;
}

export const NATIONAL_PLACEMENTS = buildNationalPlacements();

// Service-only anchors use representative campus coordinates aligned to the illustrated map.
// Keep the original mock placements separate. Responsive pins can move to avoid collisions.
function buildServicePlacements(): Readonly<Partial<Record<SchoolId, NationalPlacement>>> {
  const placements: Partial<Record<SchoolId, NationalPlacement>> = {};
  for (const school of REAL_UNIVERSITIES) {
    const presentation = SCHOOL_MAP_PRESENTATION[school.id];
    if (presentation) placements[school.id] = { point: presentation.point, slot: 0 };
  }
  return placements;
}

export const SERVICE_NATIONAL_PLACEMENTS = buildServicePlacements();

/** TOP 3 ribbons in the national view keep clear of the cluster bubbles; other schools use their own point. */
const RIBBON_POINTS: Readonly<Record<SchoolId, Point>> = {
  [SCHOOL_ID.kaist]: { x: 47.0, y: 49.0 }, // 908x1224 scale + M1-D4: clear 충남·대전 and 전라 bubbles
  [SCHOOL_ID.pusan]: { x: 74.787, y: 63.0 }, // 908x1224 scale + M1-D4: clear 경상 bubble
  [SCHOOL_ID.chonnam]: { x: 25.142, y: 69.6 }, // 908x1224 scale + M1-D4: clear 전라 bubble
};

export function nationalRibbonPoint(schoolId: SchoolId): Point | undefined {
  return RIBBON_POINTS[schoolId] ?? NATIONAL_PLACEMENTS[schoolId]?.point;
}

export interface RegionViewport {
  cx: number;
  cy: number;
  zoom: number;
}

const MIN_ZOOM = 1.5;
const MAX_ZOOM = 4;

/** Box in percent of the map frame. */
export interface FrameBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Source map pixel → percent of the design frame, through the same object-cover box MapArt draws the layers in. */
export function mapImageToFrame(x: number, y: number): Point {
  const { width: fw, height: fh } = MAP_DESIGN_FRAME_PX;
  const s = Math.max(fw / mapLayers.width, fh / mapLayers.height);
  const left = (fw - mapLayers.width * s) / 2;
  const top = (fh - mapLayers.height * s) / 2;
  return { x: ((x * s + left) / fw) * 100, y: ((y * s + top) / fh) * 100 };
}

/** Outline of 제주도 written by scripts/map/split_layers.py (largest island, source pixels). */
export const JEJU_ISLAND = mapLayers.jeju;

/** 제주도's bounding box in percent of the design frame. */
export const JEJU_ISLAND_BOX: FrameBox = (() => {
  const a = mapImageToFrame(JEJU_ISLAND.x0, JEJU_ISLAND.y0);
  const b = mapImageToFrame(JEJU_ISLAND.x1 + 1, JEJU_ISLAND.y1 + 1);
  return { minX: a.x, maxX: b.x, minY: a.y, maxY: b.y };
})();

/**
 * Regions framed on their land rather than on their school points. 제주 (J2, 2026-11-10): the two schools sit close
 * together on the north side, so their centre left the island in the lower part of the view.
 */
const REGION_FOCUS: Partial<Record<SchoolFilterRegion, FrameBox>> = {
  제주: JEJU_ISLAND_BOX,
};

function fitViewport({ minX, maxX, minY, maxY }: FrameBox, maxZoom = MAX_ZOOM): RegionViewport {
  const zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, Math.min(60 / Math.max(maxX - minX, 1), 60 / Math.max(maxY - minY, 1))));
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, zoom };
}

/** Zoom the national map onto one filter region (decision D2). Fits the region's points, or its land, into the frame. */
export function regionViewport(region: Exclude<MapRegion, '전체'>, serviceLayout = false): RegionViewport {
  const focus = region === '제주' ? REGION_FOCUS.제주 : undefined;
  if (focus) return fitViewport(focus);
  const administrative = (ADMINISTRATIVE_REGIONS as readonly string[]).includes(region);
  const placements = serviceLayout ? SERVICE_NATIONAL_PLACEMENTS : NATIONAL_PLACEMENTS;
  const points = REAL_UNIVERSITIES.filter((school) => administrative ? administrativeRegionOf(school) === region : school.filterRegion === region)
    .map((school) => placements[school.id]?.point)
    .filter((point): point is Point => !!point);
  if (points.length === 0) {
    const center = administrative ? ADMINISTRATIVE_CENTERS[region as AdministrativeRegion] : { x: 50, y: 50 };
    return { cx: center.x, cy: center.y, zoom: 3 };
  }
  if (serviceLayout) points.push(...childMapRegions(region).map(child => ADMINISTRATIVE_CENTERS[child]));
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return fitViewport({ minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }, serviceLayout && administrative ? (region === '서울' ? 10 : 6) : MAX_ZOOM);
}

/** Point in the zoomed view, in percent of the map frame. */
export function projectToViewport(point: Point, viewport: RegionViewport): Point {
  return { x: 50 + viewport.zoom * (point.x - viewport.cx), y: 50 + viewport.zoom * (point.y - viewport.cy) };
}

/** Marker centre in design-frame pixels for a school in a zoomed region view. */
export function regionMarkerPx(schoolId: SchoolId, viewport: RegionViewport, serviceLayout = false): Point | undefined {
  const placement = (serviceLayout ? SERVICE_NATIONAL_PLACEMENTS : NATIONAL_PLACEMENTS)[schoolId];
  if (!placement) return undefined;
  const p = projectToViewport(placement.point, viewport);
  const offset = SLOT_OFFSETS_PX[placement.slot] ?? SLOT_OFFSETS_PX[0];
  return { x: (p.x / 100) * MAP_DESIGN_FRAME_PX.width + offset.x, y: (p.y / 100) * MAP_DESIGN_FRAME_PX.height + offset.y };
}

export interface ChungcheongPlacement extends Point {
  subRegion: string;
  leaderLine?: { dx: number; dy: number };
}

/**
 * Points on the dedicated 충청 screen (its own zoomed frame). The first 18 are the original hand placements.
 * The last 6 were added for M1 (2026-11-08): a least-squares fit from national to 충청 frame points of the
 * 7 schools placed on both maps, then nudged off neighbouring markers.
 */
export const CHUNGCHEONG_PLACEMENTS: Readonly<Record<SchoolId, ChungcheongPlacement>> = {
  [SCHOOL_ID.kaist]: { x: 39, y: 68, subRegion: '대전' },
  [SCHOOL_ID.cnu]: { x: 53, y: 63, subRegion: '대전' },
  [SCHOOL_ID.hanbat]: { x: 29, y: 76, subRegion: '대전' },
  [SCHOOL_ID.hannam]: { x: 62, y: 74, subRegion: '대전' },
  [SCHOOL_ID.cbu]: { x: 58, y: 43, subRegion: '청주' },
  [SCHOOL_ID.cheongju]: { x: 69, y: 35, subRegion: '청주' },
  [SCHOOL_ID.seowon]: { x: 70, y: 44, subRegion: '청주' },
  [SCHOOL_ID.knue]: { x: 50, y: 50, subRegion: '청주', leaderLine: { dx: -8, dy: 6 } },
  [SCHOOL_ID.cje]: { x: 77, y: 52, subRegion: '청주' },
  [SCHOOL_ID.ut]: { x: 72, y: 22, subRegion: '충주' },
  [SCHOOL_ID.semyung]: { x: 83, y: 14, subRegion: '제천' },
  [SCHOOL_ID.sch]: { x: 14, y: 28, subRegion: '아산' }, // x 17→14 (M1-D1): cleared 호서대
  [SCHOOL_ID.hoseo]: { x: 27, y: 25, subRegion: '아산' },
  [SCHOOL_ID.sunmoon]: { x: 23, y: 36, subRegion: '아산', leaderLine: { dx: 6, dy: 6 } },
  [SCHOOL_ID.kut]: { x: 44, y: 35, subRegion: '천안' },
  [SCHOOL_ID.baekseok]: { x: 46, y: 24, subRegion: '천안' },
  [SCHOOL_ID.nsu]: { x: 34, y: 17, subRegion: '천안' }, // y 19→17 (M1-D1): cleared 호서대
  [SCHOOL_ID.gongju]: { x: 25, y: 52, subRegion: '공주' },
  [SCHOOL_ID.jungwon]: { x: 59, y: 28, subRegion: '괴산' },
  [SCHOOL_ID.kdu]: { x: 58, y: 16, subRegion: '음성' },
  [SCHOOL_ID.u1]: { x: 62, y: 86, subRegion: '영동' },
  [SCHOOL_ID.konyang]: { x: 22, y: 86, subRegion: '논산' },
  [SCHOOL_ID.hanseo]: { x: 11, y: 18, subRegion: '서산' }, // x 8→11 (M1-D3): inside the narrowest map area
  [SCHOOL_ID.chungwoon]: { x: 13, y: 44, subRegion: '홍성' },
};
