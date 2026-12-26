package com.back.nbe1214finalsour.domain.auth.service;

import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import org.springframework.stereotype.Component;

/**
 * 로그인할 수 있는 회원인지 판별한다.
 *
 * <p>로그인(403 {@code USER_SUSPENDED})과 재발급(401 {@code AUTH_INVALID_REFRESH_TOKEN})의 오류 코드가 달라
 * 예외는 던지지 않고 참·거짓만 돌려준다. 오류 처리는 부르는 쪽이 정한다.
 */
@Component
public class LoginStatusPolicy {

    /** 탈퇴하지 않은 {@link UserStatus#ACTIVE} 회원이면 {@code true} */
    public boolean canLogin(User user) {
        return user.getDeletedAt() == null && user.getStatus() == UserStatus.ACTIVE;
    }
}
