package com.back.nbe1214finalsour.domain.auth.service;

import com.back.nbe1214finalsour.domain.auth.dto.LoginResponse;
import java.time.Duration;

/**
 * @param refreshToken    refresh 토큰 원문. 쿠키로만 보낸다
 * @param refreshTokenTtl 쿠키 {@code Max-Age}
 */
public record LoginResult(LoginResponse response, String refreshToken, Duration refreshTokenTtl) {

    /** 토큰이 로그에 남지 않도록 가린다 */
    @Override
    public String toString() {
        return "LoginResult[userId=" + response.user().id() + ", tokens=****]";
    }
}
