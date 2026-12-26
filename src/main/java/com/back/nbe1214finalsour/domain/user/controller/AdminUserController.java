package com.back.nbe1214finalsour.domain.user.controller;

import com.back.nbe1214finalsour.domain.user.controller.docs.AdminUserApiDocs;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserRoleRequest;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserRoleResponse;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusRequest;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusResponse;
import com.back.nbe1214finalsour.domain.user.service.AdminUserService;
import com.back.nbe1214finalsour.global.response.ApiResponse;
import com.back.nbe1214finalsour.global.security.AuthUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 관리자 회원 관리 (추가 명세 §3-9).
 *
 * <p>권한은 {@code SecurityConfig}가 {@code /api/v1/admin/**} 경로로 한 번에 막는다 (익명 401, 일반 회원 403).
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/admin/users")
public class AdminUserController implements AdminUserApiDocs {

    private final AdminUserService adminUserService;

    /**
     * 계정 정지·차단·해제. 정지·차단하면 그 회원의 refresh 토큰과 로그인 세션을 지워 남은 토큰도 바로 401이 된다.
     * 없거나 탈퇴한 회원은 404 {@code USER_NOT_FOUND}, {@code WITHDRAWN}·자기 자신은 400 {@code COMMON_INVALID_INPUT}
     */
    @PatchMapping("/{userId}/status")
    public ApiResponse<AdminUserStatusResponse> changeStatus(
            @AuthenticationPrincipal AuthUser admin,
            @PathVariable Long userId,
            @RequestBody @Valid AdminUserStatusRequest request) {
        return ApiResponse.ok(new AdminUserStatusResponse(userId,
                adminUserService.changeStatus(admin.userId(), userId, request.status())));
    }

    /**
     * 관리자 지정·해제. 지정과 해제 모두 그 회원의 refresh 토큰과 로그인 세션을 지워 다시 로그인하게 한다.
     * 없거나 탈퇴한 회원은 404 {@code USER_NOT_FOUND}, 자기 자신은 400 {@code COMMON_INVALID_INPUT},
     * 요청한 사람이 더는 활동 중인 관리자가 아니면 403 {@code COMMON_FORBIDDEN}
     */
    @PatchMapping("/{userId}/role")
    public ApiResponse<AdminUserRoleResponse> changeRole(
            @AuthenticationPrincipal AuthUser admin,
            @PathVariable Long userId,
            @RequestBody @Valid AdminUserRoleRequest request) {
        return ApiResponse.ok(new AdminUserRoleResponse(userId,
                adminUserService.changeRole(admin.userId(), userId, request.role())));
    }
}
