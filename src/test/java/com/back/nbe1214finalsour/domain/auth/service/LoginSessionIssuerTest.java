package com.back.nbe1214finalsour.domain.auth.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.inOrder;

import com.back.nbe1214finalsour.domain.auth.service.LoginSessionTxService.StartedSession;
import com.back.nbe1214finalsour.domain.auth.service.RefreshTokenService.IssuedSession;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import com.back.nbe1214finalsour.global.security.AuthUser;
import com.back.nbe1214finalsour.global.security.LoginSessionStore;
import com.back.nbe1214finalsour.global.security.Role;
import com.back.nbe1214finalsour.global.security.jwt.JwtProvider;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class LoginSessionIssuerTest {

    @Mock
    private LoginSessionTxService loginSessionTxService;
    @Mock
    private LoginSessionStore loginSessionStore;
    @Mock
    private JwtProvider jwtProvider;

    @InjectMocks
    private LoginSessionIssuer issuer;

    @Test
    @DisplayName("ACTIVE 회원이면 세션 저장 후 같은 세션 ID로 Redis에 기록하고 토큰이 담긴 결과를 반환한다")
    void issueForActiveUser() {
        // given
        User user = userWithId(1024L);
        String previousRefreshToken = "old-refresh-token";
        String sessionId = "session-id-123";
        String newRefreshToken = "new-refresh-token";
        String accessToken = "access.jwt.token";
        Duration refreshTtl = Duration.ofDays(30);
        AuthUser authUser = new AuthUser(1024L, 12L, 34L, Role.USER);

        given(loginSessionTxService.start(1024L, previousRefreshToken))
                .willReturn(new StartedSession(user, new IssuedSession(newRefreshToken, sessionId)));
        given(jwtProvider.createAccessToken(authUser, sessionId)).willReturn(accessToken);
        given(jwtProvider.accessTokenExpiresInSeconds()).willReturn(3600L);
        given(jwtProvider.refreshTokenTtl()).willReturn(refreshTtl);

        // when
        LoginResult result = issuer.issue(user, previousRefreshToken);

        // then
        InOrder inOrder = inOrder(loginSessionTxService, loginSessionStore);
        then(loginSessionTxService).should(inOrder).start(1024L, previousRefreshToken);
        then(loginSessionStore).should(inOrder).put(1024L, sessionId);
        then(loginSessionTxService).should(inOrder).requireStillAllowed(1024L);

        assertThat(result.refreshToken()).isEqualTo(newRefreshToken);
        assertThat(result.refreshTokenTtl()).isEqualTo(refreshTtl);
        assertThat(result.response().accessToken()).isEqualTo(accessToken);
        assertThat(result.response().expiresInSeconds()).isEqualTo(3600L);
        assertThat(result.response().user().id()).isEqualTo(1024L);
        assertThat(result.response().user().nickname()).isEqualTo("테스트유저");
        assertThat(result.response().user().universityId()).isEqualTo(12L);
        assertThat(result.response().user().role()).isEqualTo(Role.USER);
    }

    @Test
    @DisplayName("로그인할 수 없는 회원이면 USER_SUSPENDED를 던지고 세션 저장·Redis 변경·토큰 발급을 하지 않는다")
    void rejectUserWhoCannotLogin() {
        // given
        User user = userWithId(1024L);
        user.suspend(OffsetDateTime.now().plusDays(1));
        given(loginSessionTxService.start(1024L, "old-refresh-token"))
                .willThrow(new BusinessException(ErrorCode.USER_SUSPENDED));

        // when / then
        assertThatThrownBy(() -> issuer.issue(user, "old-refresh-token"))
                .isInstanceOf(BusinessException.class)
                .extracting(e -> ((BusinessException) e).getErrorCode())
                .isEqualTo(ErrorCode.USER_SUSPENDED);

        then(loginSessionStore).shouldHaveNoInteractions();
        then(jwtProvider).shouldHaveNoInteractions();
    }

    private static User userWithId(Long id) {
        User user = User.create(12L, 34L, "테스트유저", "student@snu.ac.kr", "hash", "encoded",
                OffsetDateTime.of(2026, 12, 1, 0, 0, 0, 0, ZoneOffset.UTC));
        ReflectionTestUtils.setField(user, "id", id);
        return user;
    }
}
