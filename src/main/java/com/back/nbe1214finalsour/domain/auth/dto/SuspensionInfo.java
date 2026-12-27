package com.back.nbe1214finalsour.domain.auth.dto;

import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;

/** 정지된 회원의 로그인 403 {@code USER_SUSPENDED} 응답 {@code data}. 사유는 관리자만 본다 */
public record SuspensionInfo(
        @Schema(description = "SUSPENDED(기간 정지) 또는 BANNED(영구 정지)", example = "SUSPENDED")
        UserStatus status,
        @Schema(description = "정지가 끝나는 시각. 영구 정지면 null", nullable = true)
        OffsetDateTime suspendedUntil) {
}
