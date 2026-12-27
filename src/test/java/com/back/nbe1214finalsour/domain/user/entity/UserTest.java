package com.back.nbe1214finalsour.domain.user.entity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import java.time.OffsetDateTime;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class UserTest {

    private static final OffsetDateTime UNTIL = OffsetDateTime.parse("2026-12-10T12:00:00+09:00");

    @Test
    @DisplayName("기간 정지·영구 정지·해제: 끝나는 시각은 기간 정지에만 있고, 바꿀 때마다 버전이 1씩 오른다")
    void suspendBanRelease() {
        User user = newUser();

        user.suspend(UNTIL);
        assertThat(user.getStatus()).isEqualTo(UserStatus.SUSPENDED);
        assertThat(user.getSuspendedUntil()).isEqualTo(UNTIL);
        assertThat(user.getStatusVersion()).isEqualTo(1);

        user.ban();
        assertThat(user.getStatus()).isEqualTo(UserStatus.BANNED);
        assertThat(user.getSuspendedUntil()).isNull();
        assertThat(user.getStatusVersion()).isEqualTo(2);

        user.release();
        assertThat(user.getStatus()).isEqualTo(UserStatus.ACTIVE);
        assertThat(user.getSuspendedUntil()).isNull();
        assertThat(user.getStatusVersion()).isEqualTo(3);
    }

    @Test
    @DisplayName("기간 정지는 끝나는 시각부터 끝난 것으로 본다. 영구 정지는 끝나지 않는다")
    void suspensionExpiry() {
        User user = newUser();
        user.suspend(UNTIL);

        assertThat(user.isSuspensionExpired(UNTIL.minusSeconds(1))).isFalse();
        assertThat(user.isSuspensionExpired(UNTIL)).isTrue();
        user.ban();
        assertThat(user.isSuspensionExpired(UNTIL.plusYears(100))).isFalse();
    }

    @Test
    @DisplayName("탈퇴한 회원의 상태는 바꿀 수 없다: 404 USER_NOT_FOUND")
    void cannotChangeWithdrawnUser() {
        User user = newUser();
        user.withdraw(OffsetDateTime.now());

        assertThatThrownBy(user::release)
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.USER_NOT_FOUND));
        assertThat(user.getStatus()).isEqualTo(UserStatus.WITHDRAWN);
    }

    private static User newUser() {
        return User.create(1L, 2L, "닉네임", "student@test.ac.kr", "h".repeat(64), "{bcrypt}x", OffsetDateTime.now());
    }
}
