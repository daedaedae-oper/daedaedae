package com.back.nbe1214finalsour.domain.auth.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class LoginStatusPolicyTest {

    private final LoginStatusPolicy policy = new LoginStatusPolicy();

    @Test
    @DisplayName("탈퇴하지 않은 ACTIVE 회원이면 true를 반환한다")
    void activeUserCanLogin() {
        // given
        User user = activeUser();

        // when
        boolean result = policy.canLogin(user);

        // then
        assertThat(result).isTrue();
    }

    @Test
    @DisplayName("SUSPENDED 회원이면 false를 반환한다")
    void suspendedUserCannotLogin() {
        // given
        User user = activeUser();
        user.changeStatus(UserStatus.SUSPENDED);

        // when
        boolean result = policy.canLogin(user);

        // then
        assertThat(result).isFalse();
    }

    @Test
    @DisplayName("BANNED 회원이면 false를 반환한다")
    void bannedUserCannotLogin() {
        // given
        User user = activeUser();
        user.changeStatus(UserStatus.BANNED);

        // when
        boolean result = policy.canLogin(user);

        // then
        assertThat(result).isFalse();
    }

    @Test
    @DisplayName("탈퇴한 회원이면 false를 반환한다")
    void withdrawnUserCannotLogin() {
        // given
        User user = activeUser();
        user.withdraw(OffsetDateTime.of(2026, 12, 25, 12, 0, 0, 0, ZoneOffset.UTC));

        // when
        boolean result = policy.canLogin(user);

        // then
        assertThat(result).isFalse();
    }

    private static User activeUser() {
        return User.create(12L, 34L, "테스트유저", "student@snu.ac.kr", "hash", "encoded",
                OffsetDateTime.of(2026, 12, 1, 0, 0, 0, 0, ZoneOffset.UTC));
    }
}
