import { AccountScreenShell, type AccountScreenProps } from './AccountScreenShell';
import { StudentProfileCard } from './StudentProfileCard';
import { LibraryBonusControl } from './LibraryBonusControl';
import type { LibraryClickControl } from '../hooks/useCampusClicks';

export function MyInfoScreenPhone({ library, ...props }: AccountScreenProps & {
  library?: LibraryClickControl | null;
}) {
  return <AccountScreenShell {...props} title="내 정보" signedOutText="로그인하면 내 정보를 볼 수 있어요">{(info) =>
    <><StudentProfileCard info={info} label="내 프로필" memberId={info.id} email={info.email} admin={info.role === 'ADMIN'}
      footer={<p className="text-[10px] text-[#8b5327] leading-tight">학과는 바꿀 수 없어요. 프로필 이미지는 상점의 개인 로고 변경권으로 바꿀 수 있어요.</p>} />{library && <LibraryBonusControl control={library} />}</>}</AccountScreenShell>;
}
