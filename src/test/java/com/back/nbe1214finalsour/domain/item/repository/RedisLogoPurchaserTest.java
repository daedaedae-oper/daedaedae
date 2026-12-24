package com.back.nbe1214finalsour.domain.item.repository;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;

import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/** 로고 구매·복구 Lua를 실제 Redis로 검증한다 (@Transactional 없음: Redis만 쓴다). */
@IntegrationTest
class RedisLogoPurchaserTest {

    private static final long USER_ID = 900_50L;
    private static final long UNIVERSITY_ID = 900_51L;
    private static final UUID KEY = UUID.fromString("00000000-0000-0000-0000-000000000001");

    private static final String MEMBER = String.valueOf(USER_ID);
    private static final String RANK_KEY = RedisKey.RANK_USER.of(UNIVERSITY_ID);
    private static final String DIRTY_KEY = RedisKey.DIRTY_USER.of();
    private static final String DEDUPE_KEY = RedisKey.PURCHASE_DEDUPE.of(USER_ID, KEY);

    @Autowired
    private RedisLogoPurchaser purchaser;

    @Autowired
    private StringRedisTemplate redis;

    @AfterEach
    void cleanUp() {
        redis.delete(RANK_KEY);
        redis.opsForSet().remove(DIRTY_KEY, MEMBER);
        redis.delete(DEDUPE_KEY);
    }

    @Test
    @DisplayName("기여도가 충분하면 차감 후 잔액을 돌려주고, DB 반영 표시와 5분짜리 멱등 키를 남긴다")
    void purchase_success() {
        // given
        redis.opsForZSet().add(RANK_KEY, MEMBER, 1000);

        // when
        Long remaining = purchaser.purchase(USER_ID, UNIVERSITY_ID, 300L, KEY);

        // then
        assertThat(remaining).isEqualTo(700L);
        assertThat(redis.opsForZSet().score(RANK_KEY, MEMBER)).isEqualTo(700.0);
        assertThat(redis.opsForSet().isMember(DIRTY_KEY, MEMBER)).isTrue();
        assertThat(redis.getExpire(DEDUPE_KEY, TimeUnit.MILLISECONDS)).isBetween(1L, 300_000L);
    }

    @Test
    @DisplayName("기여도가 부족하면 -1을 돌려주고 기여도와 멱등 키를 건드리지 않는다")
    void purchase_notEnoughScore() {
        // given: 가격보다 1 적은 기여도
        redis.opsForZSet().add(RANK_KEY, MEMBER, 299);

        // when
        Long outcome = purchaser.purchase(USER_ID, UNIVERSITY_ID, 300L, KEY);

        // then
        assertThat(outcome).isEqualTo(-1L);
        assertThat(redis.opsForZSet().score(RANK_KEY, MEMBER)).isEqualTo(299.0);
        assertThat(redis.hasKey(DEDUPE_KEY)).isFalse();
    }

    @Test
    @DisplayName("같은 멱등 키로 다시 사면 -2를 돌려주고 한 번만 차감한다")
    void purchase_duplicateKey() {
        // given: 첫 구매로 1000 → 700
        redis.opsForZSet().add(RANK_KEY, MEMBER, 1000);
        purchaser.purchase(USER_ID, UNIVERSITY_ID, 300L, KEY);

        // when
        Long outcome = purchaser.purchase(USER_ID, UNIVERSITY_ID, 300L, KEY);

        // then
        assertThat(outcome).isEqualTo(-2L);
        assertThat(redis.opsForZSet().score(RANK_KEY, MEMBER)).isEqualTo(700.0);
    }

    @Test
    @DisplayName("복구하면 기여도가 구매 전으로 돌아오고 DB 반영 표시가 남으며, 같은 멱등 키로 다시 살 수 있다")
    void compensate_restoresScoreAndAllowsRetry() {
        // given: 구매로 1000 → 700. 그 사이 배치가 반영 표시를 가져간 상황
        redis.opsForZSet().add(RANK_KEY, MEMBER, 1000);
        purchaser.purchase(USER_ID, UNIVERSITY_ID, 300L, KEY);
        redis.opsForSet().remove(DIRTY_KEY, MEMBER);

        // when
        purchaser.compensate(USER_ID, UNIVERSITY_ID, 300L, KEY);

        // then
        assertThat(redis.opsForZSet().score(RANK_KEY, MEMBER)).isEqualTo(1000.0);
        assertThat(redis.opsForSet().isMember(DIRTY_KEY, MEMBER)).isTrue();
        assertThat(purchaser.purchase(USER_ID, UNIVERSITY_ID, 300L, KEY)).isEqualTo(700L);
    }
}