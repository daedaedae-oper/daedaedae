package com.back.nbe1214finalsour.domain.auth.service;

import com.back.nbe1214finalsour.domain.auth.dto.SuspensionInfo;
import com.back.nbe1214finalsour.domain.auth.service.RefreshTokenService.IssuedSession;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.user.service.UserStatusChanger;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 로그인의 DB 부분. Redis 현재 세션은 커밋 뒤 {@link LoginSessionIssuer}가 바꾼다. */
@Service
@RequiredArgsConstructor
public class LoginSessionTxService {

    private final UserRepository userRepository;
    private final UserStatusChanger userStatusChanger;
    private final LoginStatusPolicy loginStatusPolicy;
    private final RefreshTokenService refreshTokenService;

    /**
     * 회원 행을 잠그고 상태 확인과 refresh 토큰 저장을 한 번에 한다. 기간이 끝난 정지는 여기서 푼다.
     * 동시에 정지하면 정지가 뒤에 와서 이 토큰을 지우거나, 먼저 끝나 여기서 거절된다.
     *
     * @throws BusinessException 403 {@code USER_SUSPENDED}: 로그인할 수 없는 상태
     */
    @Transactional
    public StartedSession start(Long userId, String previousRefreshToken) {
        User user = userRepository.findByIdForUpdate(userId)
                .orElseThrow(() -> new BusinessException(ErrorCode.USER_NOT_FOUND, "로그인 중 없어진 회원: " + userId));
        userStatusChanger.releaseIfExpired(user);
        requireCanLogin(user);
        return new StartedSession(user, refreshTokenService.startSession(userId, previousRefreshToken));
    }

    /**
     * Redis에 세션을 저장한 뒤 다시 확인한다. {@link #start} 커밋과 Redis 저장 사이에 정지되면 정지가 지운 세션을
     * 로그인이 되살리기 때문이다.
     *
     * @throws BusinessException 403 {@code USER_SUSPENDED}: 그 사이 로그인할 수 없게 됐다
     */
    @Transactional(readOnly = true)
    public void requireStillAllowed(Long userId) {
        requireCanLogin(userRepository.findById(userId)
                .orElseThrow(() -> new BusinessException(ErrorCode.USER_NOT_FOUND, "로그인 중 없어진 회원: " + userId)));
    }

    private void requireCanLogin(User user) {
        if (loginStatusPolicy.canLogin(user)) {
            return;
        }
        SuspensionInfo info = user.getStatus() == UserStatus.WITHDRAWN ? null
                : new SuspensionInfo(user.getStatus(), user.getSuspendedUntil());
        throw new BusinessException(ErrorCode.USER_SUSPENDED,
                "로그인 거부: userId=" + user.getId() + ", status=" + user.getStatus(), info);
    }

    /** @param user 잠근 뒤 읽은 최신 회원 */
    public record StartedSession(User user, IssuedSession session) {
    }
}
