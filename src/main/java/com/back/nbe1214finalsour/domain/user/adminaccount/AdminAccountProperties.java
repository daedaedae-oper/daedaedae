package com.back.nbe1214finalsour.domain.user.adminaccount;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * 첫 관리자 계정 ({@code admin-account.*}). 탈퇴하지 않은 ADMIN이 없을 때 앱이 시작되면서 하나 만든다.
 * 바인딩 실패로 서버가 멈추지 않도록 값 검증 애너테이션과 {@code @Validated}를 붙이지 않는다.
 *
 * @param enabled        false면 아무것도 하지 않는다
 * @param email          로그인 이메일 ({@code ADMIN_ACCOUNT_EMAIL}). 기본값이 없고, 비어 있으면 만들지 않는다
 * @param password       원문 비밀번호 ({@code ADMIN_ACCOUNT_PASSWORD}). 기본값이 없고, 비어 있으면 만들지 않는다
 * @param nickname       닉네임 ({@code ADMIN_ACCOUNT_NICKNAME}). 회원가입과 같은 규칙
 * @param universityName 소속 학교 이름. 기본 와플대학교(V14 숨김 학교)
 * @param departmentName 소속 학과 이름. 기본 운영팀(V14)
 */
@ConfigurationProperties("admin-account")
public record AdminAccountProperties(
        boolean enabled,
        String email,
        String password,
        String nickname,
        String universityName,
        String departmentName) {

    public boolean hasEmail() {
        return email != null && !email.isBlank();
    }

    public boolean hasPassword() {
        return password != null && !password.isBlank();
    }

    /** 이메일과 비밀번호를 로그에 남기지 않는다 */
    @Override
    public String toString() {
        return "AdminAccountProperties[enabled=" + enabled + ", email=***, password=***, nickname=" + nickname
                + ", universityName=" + universityName + ", departmentName=" + departmentName + "]";
    }
}
