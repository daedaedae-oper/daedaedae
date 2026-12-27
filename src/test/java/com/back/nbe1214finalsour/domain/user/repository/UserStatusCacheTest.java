package com.back.nbe1214finalsour.domain.user.repository;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;

import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.global.security.jwt.JwtProperties;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

@ExtendWith(MockitoExtension.class)
class UserStatusCacheTest {

    private static final Long USER_ID = 7L;
    private static final String KEY = "user:7:status";
    /** 설정 기본값(60분)과 다른 값: TTL이 설정을 따르는지 확인한다 */
    private static final Duration ACCESS_TOKEN_TTL = Duration.ofMinutes(15);

    @Mock
    private StringRedisTemplate redis;
    @Mock
    private ValueOperations<String, String> valueOperations;

    private UserStatusCache cache;

    @BeforeEach
    void setUp() {
        cache = new UserStatusCache(redis,
                new JwtProperties("unused-secret", ACCESS_TOKEN_TTL, Duration.ofDays(30)));
    }

    @Test
    @DisplayName("find: 캐시 값이 있으면 상태로, 없으면 빈 값으로 돌려준다")
    void find() {
        given(redis.opsForValue()).willReturn(valueOperations);
        given(valueOperations.get(KEY)).willReturn("SUSPENDED", (String) null);

        assertThat(cache.find(USER_ID)).contains(UserStatus.SUSPENDED);
        assertThat(cache.find(USER_ID)).isEmpty();
    }

    @Test
    @DisplayName("fill: 상태·버전·jwt.access-token-ttl을 넘기고, 캐시에 있는 더 새로운 상태를 돌려준다")
    void fillReturnsNewerCachedStatus() {
        given(redis.execute(any(), eq(List.of(KEY, "user:7:status-version")), eq("ACTIVE"), eq("3"), eq("900000")))
                .willReturn("WITHDRAWN");

        assertThat(cache.fill(USER_ID, UserStatus.ACTIVE, 3)).isEqualTo(UserStatus.WITHDRAWN);
    }

    @Test
    @DisplayName("fill: 캐시에 상태가 없으면 DB에서 읽은 값을 돌려준다")
    void fillFallsBackToDatabaseValue() {
        assertThat(cache.fill(USER_ID, UserStatus.ACTIVE, 3)).isEqualTo(UserStatus.ACTIVE);
    }
}
