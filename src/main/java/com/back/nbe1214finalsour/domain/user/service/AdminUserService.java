package com.back.nbe1214finalsour.domain.user.service;

import com.back.nbe1214finalsour.domain.auth.service.RefreshTokenService;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusRequest;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusResponse;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.entity.UserStatusHistory;
import com.back.nbe1214finalsour.domain.user.event.UserRoleChangedEvent;
import com.back.nbe1214finalsour.domain.user.event.UserStatusChangedEvent;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.user.repository.UserStatusHistoryRepository;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import com.back.nbe1214finalsour.global.security.Role;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 관리자 회원 관리 (추가 명세 §3-9, SCRUM-93).
 *
 * <p>정지·차단하면 refresh 토큰을 모두 지우고, 커밋 뒤 {@link UserStatusChangedEvent}로 로그인 세션을 지운다
 * ({@code LoginSessionCleanupListener}). 그래서 남은 access 토큰도 바로 401이 되고, 클릭용 상태 캐시도 바뀐다
 * ({@code UserStatusCacheSyncListener}). 해제({@code ACTIVE})는 상태와 캐시만 바꾸고 로그인 상태는 건드리지 않는다.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AdminUserService {

    private final UserRepository userRepository;
    private final UserStatusHistoryRepository historyRepository;
    private final UserStatusChanger userStatusChanger;
    private final RefreshTokenService refreshTokenService;
    private final Clock clock;
    private final ApplicationEventPublisher eventPublisher;

    /**
     * 회원의 지금 상태.
     *
     * @throws BusinessException 404 {@code USER_NOT_FOUND}: 없거나 탈퇴한 회원
     */
    @Transactional(readOnly = true)
    public AdminUserStatusResponse getStatus(Long userId) {
        return toResponse(requireMember(userRepository.findById(userId), userId));
    }

    /**
     * 기간 정지·영구 정지·해제. 요청의 값 조합은 {@link AdminUserStatusRequest}가 확인한다.
     *
     * <p>요청한 관리자와 대상 회원의 행을 함께 잠근다. 관리자 둘이 서로를 정지해도 먼저 끝난 쪽만 되고,
     * 다른 관리자가 먼저 바꾼 상태는 {@code version}이 달라 덮지 않는다.
     *
     * @param adminId 요청한 관리자 ID. 자기 자신은 바꿀 수 없다 (스스로 잠기는 것 방지)
     * @return 바뀐 뒤의 상태
     * @throws BusinessException 400 {@code COMMON_INVALID_INPUT}: 자기 자신.
     *                           403 {@code COMMON_FORBIDDEN}: 요청한 사람이 더는 활동 중인 관리자가 아님.
     *                           404 {@code USER_NOT_FOUND}: 없거나 탈퇴한 회원.
     *                           409 {@code USER_STATUS_CONFLICT}: 관리자가 본 뒤 상태가 바뀜
     */
    @Transactional
    public AdminUserStatusResponse changeStatus(Long adminId, Long userId, AdminUserStatusRequest request) {
        if (userId.equals(adminId)) {
            throw new BusinessException(ErrorCode.COMMON_INVALID_INPUT, "관리자 자신의 상태 변경: adminId=" + adminId);
        }
        List<User> locked = userRepository.findAllByIdForUpdate(List.of(adminId, userId));
        boolean requesterIsActiveAdmin = find(locked, adminId)
                .filter(admin -> admin.getRole() == Role.ADMIN && admin.getStatus() == UserStatus.ACTIVE)
                .isPresent();
        if (!requesterIsActiveAdmin) {
            throw new BusinessException(ErrorCode.COMMON_FORBIDDEN, "활동 중인 관리자가 아님: adminId=" + adminId);
        }
        User user = requireMember(find(locked, userId), userId);
        if (user.getStatusVersion() != request.version()) {
            throw new BusinessException(ErrorCode.USER_STATUS_CONFLICT, "회원 상태 충돌: userId=" + userId
                    + ", 요청 version=" + request.version() + ", 현재 version=" + user.getStatusVersion());
        }
        if (request.status() == UserStatus.ACTIVE && user.getStatus() == UserStatus.ACTIVE) {
            return toResponse(user);
        }

        String reason = request.reason() == null || request.reason().isBlank() ? null : request.reason().strip();
        userStatusChanger.change(user, changeOf(request), adminId, reason);
        if (request.status() != UserStatus.ACTIVE) {
            refreshTokenService.revokeAll(userId);
        }
        return toResponse(user);
    }

    private Consumer<User> changeOf(AdminUserStatusRequest request) {
        return switch (request.status()) {
            case SUSPENDED -> {
                OffsetDateTime until = OffsetDateTime.now(clock).truncatedTo(ChronoUnit.SECONDS).plusDays(request.days());
                yield user -> user.suspend(until);
            }
            case BANNED -> User::ban;
            case ACTIVE -> User::release;
            case WITHDRAWN -> throw new BusinessException(ErrorCode.COMMON_INVALID_INPUT, "관리자는 탈퇴시킬 수 없다");
        };
    }

    private AdminUserStatusResponse toResponse(User user) {
        if (user.getStatus() == UserStatus.ACTIVE || user.isSuspensionExpired(OffsetDateTime.now(clock))) {
            return new AdminUserStatusResponse(user.getId(), UserStatus.ACTIVE, null, null, user.getStatusVersion());
        }
        String reason = historyRepository.findFirstByUserIdOrderByIdDesc(user.getId())
                .map(UserStatusHistory::getReason).orElse(null);
        return new AdminUserStatusResponse(user.getId(), user.getStatus(), user.getSuspendedUntil(), reason,
                user.getStatusVersion());
    }

    private static Optional<User> find(List<User> users, Long id) {
        return users.stream().filter(user -> user.getId().equals(id)).findFirst();
    }

    private static User requireMember(Optional<User> user, Long userId) {
        return user.filter(found -> found.getDeletedAt() == null)
                .orElseThrow(() -> new BusinessException(ErrorCode.USER_NOT_FOUND, "없는 회원: " + userId));
    }

    /**
     * 관리자 지정·해제. 같은 권한으로 다시 바꿔도 같은 처리를 한다 (멱등).
     *
     * <p>권한이 access 토큰에 들어 있으므로 지정과 해제 모두 refresh 토큰을 지우고 커밋 뒤 {@link UserRoleChangedEvent}로
     * 로그인 세션을 지워 다시 로그인하게 한다.
     *
     * <p>자기 자신은 바꿀 수 없고(1), 활동 중인 관리자 행을 잠근 뒤 요청한 사람이 아직 그 목록에 있는지 다시 확인하므로(2)
     * 요청한 관리자는 항상 남아 관리자가 0명이 되지 않는다.
     *
     * @param adminId 요청한 관리자 ID
     * @return 바뀐 뒤의 권한
     * @throws BusinessException 400 {@code COMMON_INVALID_INPUT}: 자기 자신.
     *                           403 {@code COMMON_FORBIDDEN}: 요청한 사람이 더는 활동 중인 관리자가 아님.
     *                           404 {@code USER_NOT_FOUND}: 없거나 탈퇴한 회원
     */
    @Transactional
    public Role changeRole(Long adminId, Long userId, Role role) {
        if (userId.equals(adminId)) {
            throw new BusinessException(ErrorCode.COMMON_INVALID_INPUT, "관리자 자신의 권한 변경: adminId=" + adminId);
        }
        boolean requesterIsActiveAdmin = userRepository.findActiveAdminsForUpdate().stream()
                .anyMatch(admin -> admin.getId().equals(adminId));
        if (!requesterIsActiveAdmin) {
            throw new BusinessException(ErrorCode.COMMON_FORBIDDEN, "활동 중인 관리자가 아님: adminId=" + adminId);
        }
        User target = userRepository.findById(userId)
                .filter(user -> user.getDeletedAt() == null)
                .orElseThrow(() -> new BusinessException(ErrorCode.USER_NOT_FOUND, "없는 회원: " + userId));

        Role previous = target.getRole();
        if (userRepository.updateRole(userId, role.name()) == 0) {
            throw new BusinessException(ErrorCode.USER_NOT_FOUND, "없는 회원: " + userId);
        }
        refreshTokenService.revokeAll(userId);
        eventPublisher.publishEvent(new UserRoleChangedEvent(userId));
        log.info("회원 권한 변경 adminId={}, userId={}, {} -> {}", adminId, userId, previous, role);
        return role;
    }
}
