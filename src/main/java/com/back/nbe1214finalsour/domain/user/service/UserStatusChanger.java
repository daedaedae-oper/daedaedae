package com.back.nbe1214finalsour.domain.user.service;

import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.entity.UserStatusHistory;
import com.back.nbe1214finalsour.domain.user.event.UserStatusChangedEvent;
import com.back.nbe1214finalsour.domain.user.repository.UserStatusHistoryRepository;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.function.Consumer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * 정지·해제를 적용하고 이력과 이벤트를 남긴다.
 *
 * <p>부르는 쪽이 같은 트랜잭션에서 회원 행을 잠근 뒤({@code UserRepository.find...ForUpdate}) 불러야 한다.
 */
@Slf4j
@Component
@RequiredArgsConstructor
@Transactional(propagation = Propagation.MANDATORY)
public class UserStatusChanger {

    private final UserStatusHistoryRepository historyRepository;
    private final ApplicationEventPublisher eventPublisher;
    private final Clock clock;

    /**
     * @param change  {@link User#suspend}·{@link User#ban}·{@link User#release} 중 하나
     * @param adminId 처리한 관리자. 자동 해제면 {@code null}
     */
    public void change(User lockedUser, Consumer<User> change, Long adminId, String reason) {
        UserStatus previous = lockedUser.getStatus();
        change.accept(lockedUser);
        historyRepository.save(new UserStatusHistory(lockedUser, previous, adminId, reason));
        eventPublisher.publishEvent(UserStatusChangedEvent.of(lockedUser));
        log.info("회원 상태 변경 adminId={}, userId={}, {} -> {}, suspendedUntil={}", adminId, lockedUser.getId(),
                previous, lockedUser.getStatus(), lockedUser.getSuspendedUntil());
    }

    /**
     * 끝나는 시각이 지난 기간 정지를 푼다. 스케줄러 없이 로그인할 때 부른다.
     * 행을 잠근 뒤 판단하므로 관리자가 그 사이 기간을 늘렸거나 영구 정지했으면 풀지 않는다.
     */
    public void releaseIfExpired(User lockedUser) {
        if (lockedUser.isSuspensionExpired(OffsetDateTime.now(clock))) {
            change(lockedUser, User::release, null, null);
        }
    }
}
