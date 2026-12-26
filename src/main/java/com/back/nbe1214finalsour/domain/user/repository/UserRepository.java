package com.back.nbe1214finalsour.domain.user.repository;

import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import com.back.nbe1214finalsour.domain.user.repository.projections.UserUniv;
import com.back.nbe1214finalsour.global.security.Role;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface UserRepository extends JpaRepository<User, Long> {

    boolean existsByIdAndStatusAndDeletedAtIsNull(Long id, UserStatus status);

    boolean existsByIdAndDeletedAtIsNull(Long id);

    /** 탈퇴하지 않은 회원 중에 이 권한을 가진 회원이 있는지 */
    boolean existsByRoleAndDeletedAtIsNull(Role role);

    /** 채팅 수신 직전 최신 회원/학교 소속을 확인한다. 개인정보 엔티티나 TTL 상태 캐시는 읽지 않는다. */
    boolean existsByIdAndUniversityIdAndStatusAndDeletedAtIsNull(Long id, Long universityId,
            UserStatus status);

    /** 탈퇴하지 않은 회원 중에 이 이메일 해시가 있는지. {@code uk_users_email_hash}와 같은 조건이다 */
    boolean existsByEmailHashAndDeletedAtIsNull(String emailHash);

    /** 탈퇴하지 않은 회원 중 이 이메일 해시를 가진 회원 ({@code uk_users_email_hash}로 많아야 하나) */
    Optional<User> findByEmailHashAndDeletedAtIsNull(String emailHash);

    /**
     * 탈퇴하지 않은 회원 중에 대소문자만 다른 닉네임까지 같은 닉네임이 있는지.
     * {@code uk_users_nickname_ci}(lower(nickname))와 같은 기준이 되도록 {@code lower}로 비교한다
     * (Spring Data의 {@code IgnoreCase}는 {@code upper}를 쓴다)
     */
    @Query("select count(u) > 0 from User u where lower(u.nickname) = lower(:nickname) and u.deletedAt is null")
    boolean existsActiveNicknameIgnoreCase(@Param("nickname") String nickname);

    /** {@link #existsActiveNicknameIgnoreCase}에서 이 회원은 빼고 본다 (프로필 수정: 자기 닉네임의 대소문자만 바꾸는 경우) */
    @Query("select count(u) > 0 from User u where lower(u.nickname) = lower(:nickname) and u.deletedAt is null"
            + " and u.id <> :userId")
    boolean existsActiveNicknameIgnoreCaseExcept(@Param("nickname") String nickname, @Param("userId") Long userId);

    @Query("select u.id, u.universityId from User u where u.id in :ids")
    List<UserUniv> findUniversityIdsByIdIn(@Param("ids") Collection<Long> ids);

    /**
     * 회원 행을 잠가 최신 값으로 읽는다. 상태 변경, 로그인 세션 발급, 탈퇴가 한 회원에 대해 한 줄로 서게 한다.
     * 같은 트랜잭션에서 이 회원을 먼저 읽지 말아야 한다 (영속성 컨텍스트의 옛 값이 돌아온다). refresh 토큰 행보다 먼저 잠근다.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from User u where u.id = :id")
    Optional<User> findByIdForUpdate(@Param("id") Long id);

    /** {@link #findByIdForUpdate}를 여러 회원에 대해 한다. 서로를 바꾸는 요청끼리 교착되지 않게 ID 순서로 잠근다 */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from User u where u.id in :ids order by u.id asc")
    List<User> findAllByIdForUpdate(@Param("ids") Collection<Long> ids);

    /**
     * 활동 중인 관리자(ADMIN·ACTIVE·미탈퇴) 행을 ID 오름차순으로 잠가 조회한다.
     * 관리자끼리 동시에 서로를 해제할 때 한 줄로 세워 마지막 관리자가 남게 한다.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select u from User u where u.role = com.back.nbe1214finalsour.global.security.Role.ADMIN"
            + " and u.status = com.back.nbe1214finalsour.domain.user.entity.UserStatus.ACTIVE"
            + " and u.deletedAt is null order by u.id asc")
    List<User> findActiveAdminsForUpdate();

    /**
     * 권한 열만 바꾼다. {@code updated_at}은 {@code trg_users_updated_at} 트리거가 값이 바뀔 때만 갱신한다.
     * 영속성 컨텍스트를 거치지 않는 벌크 UPDATE라 앞뒤로 flush·clear 한다.
     *
     * @return 바뀐 행 수. 0이면 없거나 탈퇴한 회원
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE users SET role = :role WHERE id = :id AND deleted_at IS NULL", nativeQuery = true)
    int updateRole(@Param("id") Long id, @Param("role") String role);
}
