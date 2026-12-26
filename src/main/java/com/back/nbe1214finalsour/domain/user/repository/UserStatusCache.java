package com.back.nbe1214finalsour.domain.user.repository;

import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import com.back.nbe1214finalsour.global.security.jwt.JwtProperties;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Repository;

/**
 * 클릭이 요청마다 DB를 읽지 않고 회원 상태를 확인하도록 두는 캐시 ({@link RedisKey#USER_STATUS}). 원본은 DB {@code users.status}.
 *
 * <ul>
 *   <li>채우기: 캐시가 없을 때 DB 값을 읽은 쪽(클릭)이 {@link #fill}로 채운다</li>
 *   <li>덮어쓰기: <b>회원 상태를 바꾸는 코드는 커밋 뒤 {@link #put}을 부른다</b> (탈퇴: {@code UserStatusCacheSyncListener}).
 *       관리자 정지·차단·해제({@code AdminUserService})도 같은 이벤트를 쓴다</li>
 *   <li>순서: 두 경우 모두 {@code users.status_version}이 더 새로운 값은 덮지 않는다</li>
 *   <li>TTL: 설정 {@code jwt.access-token-ttl}(access 토큰 유효 시간). 갱신을 빠뜨린 경로가 있어도 TTL 뒤에는 DB 값으로 돌아온다</li>
 * </ul>
 */
@Repository
@RequiredArgsConstructor
public class UserStatusCache {

    private static final RedisScript<String> PUT_IF_NOT_OLDER =
            RedisScript.of(new ClassPathResource("redis/put-user-status.lua"), String.class);

    private final StringRedisTemplate redis;
    private final JwtProperties jwtProperties;

    public Optional<UserStatus> find(Long userId) {
        return Optional.ofNullable(redis.opsForValue().get(RedisKey.USER_STATUS.of(userId))).map(UserStatus::valueOf);
    }

    /**
     * 캐시가 없을 때 DB에서 읽은 값을 채운다. 그 사이 상태가 바뀌어 더 새로운 버전이 들어왔으면 덮지 않는다.
     *
     * @return 캐시에 들어 있는 상태. 다른 쪽이 더 새로운 값을 넣었으면 그 값
     */
    public UserStatus fill(Long userId, UserStatus status, long version) {
        String cached = store(userId, status, version);
        return cached == null ? status : UserStatus.valueOf(cached);
    }

    /** 상태를 바꾼 쪽이 커밋 뒤 저장한다. 나중에 커밋된 변경이 먼저 저장됐으면 덮지 않는다 */
    public void put(Long userId, UserStatus status, long version) {
        store(userId, status, version);
    }

    private String store(Long userId, UserStatus status, long version) {
        return redis.execute(PUT_IF_NOT_OLDER,
                List.of(RedisKey.USER_STATUS.of(userId), RedisKey.USER_STATUS_VERSION.of(userId)),
                status.name(), String.valueOf(version), String.valueOf(ttl().toMillis()));
    }

    private Duration ttl() {
        return jwtProperties.accessTokenTtl();
    }
}
