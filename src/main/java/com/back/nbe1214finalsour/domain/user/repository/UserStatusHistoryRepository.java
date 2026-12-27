package com.back.nbe1214finalsour.domain.user.repository;

import com.back.nbe1214finalsour.domain.user.entity.UserStatusHistory;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserStatusHistoryRepository extends JpaRepository<UserStatusHistory, Long> {

    /** 가장 최근 정지·해제 기록 */
    Optional<UserStatusHistory> findFirstByUserIdOrderByIdDesc(Long userId);
}
