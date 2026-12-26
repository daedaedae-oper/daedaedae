package com.back.nbe1214finalsour.domain.user.dto;

import com.back.nbe1214finalsour.global.security.Role;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;

/**
 * {@code PATCH /api/v1/admin/users/{userId}/role} 요청.
 *
 * @param role 변경할 회원 권한 ({@code USER}·{@code ADMIN})
 */
public record AdminUserRoleRequest(
        @Schema(description = "변경할 회원 권한", example = "ADMIN")
        @NotNull Role role) {
}
