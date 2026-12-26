import type { UniversityItem } from './universitiesData.ts';

/** Administrative regions for the map; keep the existing broad region fields for other screens. */
export const ADMINISTRATIVE_REGIONS = [
  '서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종',
  '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주',
] as const;
export type AdministrativeRegion = (typeof ADMINISTRATIVE_REGIONS)[number];
export type AdministrativeMapRegion = '전체' | AdministrativeRegion;

type SchoolLocation = { region: UniversityItem['region'] | '기타'; city: string };

const DIRECT_REGIONS = {
  서울: '서울', 인천: '인천', 경기: '경기', 강원: '강원', 충북: '충북', 제주: '제주',
} as const satisfies Partial<Record<SchoolLocation['region'], AdministrativeRegion>>;

// Resolve ambiguous city names within the existing data region (e.g. 경기 광주 vs 광주광역시).
const SPLIT_REGIONS: Partial<Record<SchoolLocation['region'], Readonly<Partial<Record<string, AdministrativeRegion>>>>> = {
  '충남·대전': {
    대전: '대전', 세종: '세종', 천안: '충남', 아산: '충남', 공주: '충남', 논산: '충남',
    서산: '충남', 홍성: '충남', 금산: '충남',
  },
  전라: {
    광주: '광주', 전주: '전북', 익산: '전북', 군산: '전북', 완주: '전북', 임실: '전북',
    순천: '전남', 목포: '전남', 나주: '전남',
  },
  경상: {
    부산: '부산', 대구: '대구', 울산: '울산', 포항: '경북', 경산: '경북', 구미: '경북',
    안동: '경북', 칠곡: '경북', 영주: '경북', 경주: '경북', 창원: '경남', 진주: '경남', 김해: '경남',
  },
};

export function administrativeRegionOf({ region, city }: SchoolLocation): AdministrativeRegion | undefined {
  if (Object.hasOwn(DIRECT_REGIONS, region)) return DIRECT_REGIONS[region as keyof typeof DIRECT_REGIONS];
  const cities = SPLIT_REGIONS[region];
  return cities && Object.hasOwn(cities, city) ? cities[city] : undefined;
}

/** Keep the input's rank order; unclassified/hidden schools are excluded from the map. */
export function schoolsInAdministrativeRegion<T extends SchoolLocation>(schools: readonly T[], region: AdministrativeMapRegion): T[] {
  return schools.filter((school) => {
    const actual = administrativeRegionOf(school);
    return actual !== undefined && (region === '전체' || actual === region);
  });
}

/** Count all administrative regions, including empty ones; service navigation excludes empty 세종. */
export function countAdministrativeRegions(schools: readonly SchoolLocation[]): Map<AdministrativeRegion, number> {
  const counts = new Map<AdministrativeRegion, number>(ADMINISTRATIVE_REGIONS.map((region) => [region, 0]));
  for (const school of schools) {
    const region = administrativeRegionOf(school);
    if (region !== undefined) counts.set(region, counts.get(region)! + 1);
  }
  return counts;
}

/** Only regions with registered schools appear in the service navigation. */
export const SERVICE_REGION_GROUPS = {
  수도권: ['서울', '경기', '인천'], 강원: [], 충청: ['충북', '충남', '대전'],
  경상: ['경북', '경남', '부산', '대구', '울산'], 전라: ['전북', '전남', '광주'], 제주: [],
} as const satisfies Record<string, readonly AdministrativeRegion[]>;
export type BroadMapRegion = keyof typeof SERVICE_REGION_GROUPS;
export const BROAD_MAP_REGIONS = Object.keys(SERVICE_REGION_GROUPS) as BroadMapRegion[];
export function broadRegionOf(region: string): BroadMapRegion | undefined {
  return BROAD_MAP_REGIONS.find(group => group === region || (SERVICE_REGION_GROUPS[group] as readonly string[]).includes(region));
}
export function childMapRegions(region: string): readonly AdministrativeRegion[] {
  return Object.hasOwn(SERVICE_REGION_GROUPS, region) ? SERVICE_REGION_GROUPS[region as BroadMapRegion] : [];
}
export function parentMapRegion(region: string): BroadMapRegion | '전체' {
  const broad = broadRegionOf(region);
  return broad && broad !== region ? broad : '전체';
}
