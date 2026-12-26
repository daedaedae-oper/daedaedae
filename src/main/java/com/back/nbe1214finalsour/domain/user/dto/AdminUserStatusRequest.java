package com.back.nbe1214finalsour.domain.user.dto;

import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/**
 * {@code PATCH /api/v1/admin/users/{userId}/status} 요청 (추가 명세 §3-9).
 *
 * @param status  {@code SUSPENDED}(기간 정지)·{@code BANNED}(영구 정지)·{@code ACTIVE}(해제). {@code WITHDRAWN}과
 *                그 밖의 문자열은 400이다
 * @param days    정지 일수. 기간 정지에만 필요하고, 끝나는 시각은 서버가 지금부터 계산한다
 * @param reason  사유. 정지에는 필요하고 해제에는 없어도 된다. 회원에게는 보여 주지 않는다
 * @param version 관리자가 본 {@code GET .../status}의 {@code version}. 그 사이 상태가 바뀌었으면 409
 */
public record AdminUserStatusRequest(
        @Schema(description = "변경할 회원 상태", example = "SUSPENDED", allowableValues = {"ACTIVE", "SUSPENDED", "BANNED"})
        @NotNull UserStatus status,
        @Schema(description = "정지 일수 (SUSPENDED만)", example = "7")
        @Min(1) @Max(365) Integer days,
        @Schema(description = "사유 (SUSPENDED·BANNED는 필수)", example = "욕설")
        @Size(max = 500) String reason,
        @Schema(description = "조회한 상태의 version", example = "0")
        @NotNull Long version) {

    @Schema(hidden = true)
    @AssertTrue(message = "WITHDRAWN으로는 바꿀 수 없습니다")
    public boolean isStatusAllowed() {
        return status != UserStatus.WITHDRAWN;
    }

    @Schema(hidden = true)
    @AssertTrue(message = "days는 SUSPENDED에만 필요합니다")
    public boolean isDaysMatchingStatus() {
        return (status == UserStatus.SUSPENDED) == (days != null);
    }

    @Schema(hidden = true)
    @AssertTrue(message = "정지에는 사유가 필요합니다")
    public boolean isReasonPresentForSuspension() {
        return status == null || status == UserStatus.ACTIVE || (reason != null && !reason.isBlank());
    }
}
