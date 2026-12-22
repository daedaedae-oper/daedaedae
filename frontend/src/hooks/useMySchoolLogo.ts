import { useAuthSession } from '../api/ApiProvider';
import { selectByMode } from '../api/mode';
import { useMyInfo } from '../api/users';

/** 메인 화면 학교 배지에 쓸 서버의 내 학교 로고. 학교 로고를 사면 내 정보를 다시 불러오므로 배지도 함께 바뀐다 */
export function useApiMySchoolLogo(): string | null {
  const signedIn = useAuthSession().status === 'signed-in';
  const me = useMyInfo().data;
  return signedIn ? me?.university.logoUrl ?? null : null;
}

export const useMySchoolLogo = selectByMode({ api: useApiMySchoolLogo, mock: (): string | null => null });
