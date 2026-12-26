package com.back.nbe1214finalsour.domain.user.controller.docs;

import com.back.nbe1214finalsour.domain.user.dto.AdminUserRoleRequest;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserRoleResponse;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusRequest;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusResponse;
import com.back.nbe1214finalsour.global.response.ApiResponse;
import com.back.nbe1214finalsour.global.security.AuthUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;

/** {@link com.back.nbe1214finalsour.domain.user.controller.AdminUserController}의 API 문서. */
@Tag(name = "관리자", description = "ADMIN 권한이 필요한 API")
public interface AdminUserApiDocs {
    @Operation(summary = "회원 상태 조회", description = "정지 여부, 끝나는 시각, 사유와 변경 요청에 보낼 version을 조회한다.")
    @ApiResponses({
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "200", description = "조회 성공"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "401",
                    description = UserErrorDocs.UNAUTHORIZED),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "403",
                    description = "`COMMON_FORBIDDEN` ADMIN 권한 없음"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "404",
                    description = "`USER_NOT_FOUND` 없거나 탈퇴한 회원")
    })
    ApiResponse<AdminUserStatusResponse> getStatus(Long userId);

    @Operation(summary = "회원 상태 변경", description = "회원을 기간 정지(SUSPENDED + days)·영구 정지(BANNED)하거나 해제(ACTIVE)한다. "
            + "정지하면 refresh 토큰과 세션을 지운다.")
    @ApiResponses({
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "200", description = "변경 성공"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "400",
                    description = "`COMMON_INVALID_INPUT` 상태·일수·사유·version 오류, 탈퇴 상태 요청 또는 관리자 자신의 상태 변경"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "401",
                    description = UserErrorDocs.UNAUTHORIZED),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "403",
                    description = "`COMMON_FORBIDDEN` 활동 중인 ADMIN 권한 없음"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "404",
                    description = "`USER_NOT_FOUND` 없거나 탈퇴한 회원"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "409",
                    description = "`USER_STATUS_CONFLICT` 조회한 뒤 상태가 바뀜")
    })
    ApiResponse<AdminUserStatusResponse> changeStatus(AuthUser admin, Long userId, AdminUserStatusRequest request);

    @Operation(summary = "회원 권한 변경", description = "회원을 관리자로 지정하거나 해제한다. 지정과 해제 모두 refresh 토큰과 세션을 지운다.")
    @ApiResponses({
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "200", description = "변경 성공"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "400",
                    description = "`COMMON_INVALID_INPUT` 권한 값 오류 또는 관리자 자신의 권한 변경"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "401",
                    description = UserErrorDocs.UNAUTHORIZED),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "403",
                    description = "`COMMON_FORBIDDEN` 활동 중인 ADMIN 권한 없음"),
            @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "404",
                    description = "`USER_NOT_FOUND` 없거나 탈퇴한 회원")
    })
    ApiResponse<AdminUserRoleResponse> changeRole(AuthUser admin, Long userId, AdminUserRoleRequest request);
}
