package com.back.nbe1214finalsour.domain.user.event;

/**
 * 회원 권한이 DB에서 바뀜 ({@code AdminUserService.changeRole}). 커밋 뒤 로그인 세션을 지워
 * ({@code LoginSessionCleanupListener}) 권한이 담긴 기존 access 토큰도 다음 요청부터 401이 되게 한다.
 * 트랜잭션 안에서 발행해야 한다 (리스너는 커밋 뒤에만 실행).
 */
public record UserRoleChangedEvent(Long userId) {
}
