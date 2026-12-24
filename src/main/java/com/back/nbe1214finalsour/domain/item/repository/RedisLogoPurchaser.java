package com.back.nbe1214finalsour.domain.item.repository;

import com.back.nbe1214finalsour.global.redis.RedisKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Repository;

import java.time.Duration;
import java.util.List;
import java.util.UUID;

@Slf4j
@Repository
@RequiredArgsConstructor
public class RedisLogoPurchaser {

    private static final long DEDUPE_TTL_MILLIS = Duration.ofMinutes(5).toMillis();

    private static final RedisScript<Long> PURCHASE_SCRIPT =
            RedisScript.of(new ClassPathResource("redis/logo-purchase.lua"), Long.class);

    private static final RedisScript<Long> COMPENSATE_SCRIPT =
            RedisScript.of(new ClassPathResource("redis/logo-compensate.lua"), Long.class);

    private final StringRedisTemplate redisTemplate;

    // 5분 이내에 같은 멱등키로 구매할 시 중복으로 -2 반환
    // 잔액 부족 시 -1 반환
    // 정상 구매 시 잔액 반환
    public Long purchase(Long userId, Long universityId, long price, UUID idempotencyKey) {
        return redisTemplate.execute(
                PURCHASE_SCRIPT,
                List.of(
                        RedisKey.RANK_USER.of(universityId),
                        RedisKey.DIRTY_USER.of(),
                        RedisKey.PURCHASE_DEDUPE.of(userId, idempotencyKey)),
                String.valueOf(userId),
                String.valueOf(price),
                String.valueOf(DEDUPE_TTL_MILLIS));
    }

    public void compensate(Long userId, Long universityId, long price, UUID idempotencyKey){
        redisTemplate.execute(
                COMPENSATE_SCRIPT,
                List.of(
                        RedisKey.RANK_USER.of(universityId),
                        RedisKey.DIRTY_USER.of(),
                        RedisKey.PURCHASE_DEDUPE.of(userId, idempotencyKey)),
                String.valueOf(userId),
                String.valueOf(price));
    }
}
