package com.back.nbe1214finalsour.domain.user.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.OffsetDateTime;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** 정지·해제 이력 ({@code user_status_history}). 추가만 하고 고치지 않는다. 사유는 관리자에게만 보여 준다 */
@Entity
@Table(name = "user_status_history")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class UserStatusHistory {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 처리한 관리자. 기간이 끝나 자동으로 풀렸으면 {@code null} */
    @Column(name = "admin_id")
    private Long adminId;

    @Enumerated(EnumType.STRING)
    @Column(name = "from_status", nullable = false, length = 20)
    private UserStatus fromStatus;

    @Enumerated(EnumType.STRING)
    @Column(name = "to_status", nullable = false, length = 20)
    private UserStatus toStatus;

    @Column(name = "suspended_until")
    private OffsetDateTime suspendedUntil;

    @Column(length = 500)
    private String reason;

    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private OffsetDateTime createdAt;

    /** @param user 상태를 바꾼 뒤의 회원 */
    public UserStatusHistory(User user, UserStatus fromStatus, Long adminId, String reason) {
        this.userId = user.getId();
        this.adminId = adminId;
        this.fromStatus = fromStatus;
        this.toStatus = user.getStatus();
        this.suspendedUntil = user.getSuspendedUntil();
        this.reason = reason;
    }
}
