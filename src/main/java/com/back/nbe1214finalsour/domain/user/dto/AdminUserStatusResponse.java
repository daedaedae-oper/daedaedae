package com.back.nbe1214finalsour.domain.user.dto;

import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;

/** {@code GET·PATCH /api/v1/admin/users/{userId}/status} 응답 (추가 명세 §3-9) */
public record AdminUserStatusResponse(
        @Schema(description = "회원 ID", example = "1")
        Long userId,
        @Schema(description = "회원 상태. 기간이 끝난 정지는 ACTIVE로 알려 준다", example = "SUSPENDED")
        UserStatus status,
        @Schema(description = "정지가 끝나는 시각. SUSPENDED일 때만 있다", nullable = true)
        OffsetDateTime suspendedUntil,
        @Schema(description = "지금 정지의 사유. 정지 중이 아니거나 기록이 없으면 null", nullable = true)
        String reason,
        @Schema(description = "상태가 바뀔 때마다 오르는 번호. 변경 요청에 그대로 보낸다", example = "1")
        long version) {
}
