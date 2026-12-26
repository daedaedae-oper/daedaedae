package com.back.nbe1214finalsour.domain.auth.service;

import com.back.nbe1214finalsour.domain.auth.dto.LoginResponse;
import com.back.nbe1214finalsour.domain.auth.dto.LoginResponse.LoginUser;
import com.back.nbe1214finalsour.domain.auth.service.RefreshTokenService.IssuedSession;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import com.back.nbe1214finalsour.global.security.AuthUser;
import com.back.nbe1214finalsour.global.security.LoginSessionStore;
import com.back.nbe1214finalsour.global.security.jwt.JwtProvider;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/**
 * 로그인 상태 확인과 새 로그인 세션 발급(계정당 1기기, SCRUM-84).
 *
 * <p>본인 확인(비밀번호 검증 등)은 부르는 쪽이 먼저 끝내야 한다.
 *
 * <p>트랜잭션 밖에서 불러야 한다. refresh 토큰 저장이 커밋된 뒤 Redis 현재 세션을 바꾸기 위해서다.
 * Redis가 실패하면 로그인은 500이고 다시 로그인하면 된다.
 */
@Service
@RequiredArgsConstructor
public class LoginSessionIssuer {

    private final LoginStatusPolicy loginStatusPolicy;
    private final RefreshTokenService refreshTokenService;
    private final LoginSessionStore loginSessionStore;
    private final JwtProvider jwtProvider;

    /**
     * @param previousRefreshToken 요청에 실려 온 {@code refreshToken} 쿠키 값 (없으면 {@code null}). 다른 회원의 토큰이어도 지운다
     * @throws BusinessException 403 {@code USER_SUSPENDED}: 로그인할 수 없는 상태
     */
    public LoginResult issue(User user, String previousRefreshToken) {
        if (!loginStatusPolicy.canLogin(user)) {
            throw new BusinessException(ErrorCode.USER_SUSPENDED,
                    "로그인 거부: userId=" + user.getId() + ", status=" + user.getStatus());
        }

        // DB 커밋 뒤 Redis 현재 세션을 바꾼다. Redis가 실패하면 로그인은 500이고 다시 로그인하면 된다
        IssuedSession session = refreshTokenService.startSession(user.getId(), previousRefreshToken);
        loginSessionStore.put(user.getId(), session.sessionId());

        AuthUser authUser = new AuthUser(user.getId(), user.getUniversityId(), user.getDepartmentId(), user.getRole());
        LoginResponse response = new LoginResponse(jwtProvider.createAccessToken(authUser, session.sessionId()),
                jwtProvider.accessTokenExpiresInSeconds(), LoginUser.from(user));
        return new LoginResult(response, session.refreshToken(), jwtProvider.refreshTokenTtl());
    }
}
