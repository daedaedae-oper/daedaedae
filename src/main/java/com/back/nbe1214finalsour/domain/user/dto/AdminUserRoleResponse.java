package com.back.nbe1214finalsour.domain.user.dto;

import com.back.nbe1214finalsour.global.security.Role;
import io.swagger.v3.oas.annotations.media.Schema;

/** {@code PATCH /api/v1/admin/users/{userId}/role} 응답 */
public record AdminUserRoleResponse(
        @Schema(description = "회원 ID", example = "1")
        Long userId,
        @Schema(description = "변경된 회원 권한", example = "ADMIN")
        Role role) {
}
