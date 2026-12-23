package com.back.nbe1214finalsour.domain.item.service;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.global.crypto.EmailCipher;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import io.awspring.cloud.s3.S3Template;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

// 커밋·롤백을 실제로 확인해야 하므로 @Transactional(테스트 후 롤백)을 쓰지 않고, 넣은 데이터는 직접 지운다
// 로고 이미지는 Floci(S3 에뮬레이터)에 실제로 올라간다
@IntegrationTest
class LogoPurchaseIntegrationTest {

    private static final byte[] PNG_BYTES = {(byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0, 1, 2};
    private static final int THREAD_COUNT = 10;
    private static final UUID KEY = UUID.fromString("123e4567-e89b-12d3-a456-426614174000");

    @Autowired
    private ItemPurchaseService itemPurchaseService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @Autowired
    private EmailCipher emailCipher;

    @Autowired
    private S3Template s3Template;

    @Value("${file.logo-bucket}")
    private String bucket;

    @Value("${file.logo-public-base-url}")
    private String publicBaseUrl;

    private Long universityId;
    private Long departmentId;
    private Long userId;
    private Long universityLogoItemId;
    private Long departmentLogoItemId;
    private Long profileLogoItemId;

    @BeforeEach
    void setUp() {
        universityId = jdbcTemplate.queryForObject(
                "INSERT INTO university (name) VALUES ('로고구매테스트대') RETURNING id", Long.class);
        departmentId = jdbcTemplate.queryForObject(
                "INSERT INTO department (university_id, name) VALUES (?, '컴퓨터공학과') RETURNING id",
                Long.class, universityId);
        userId = jdbcTemplate.queryForObject("""
                INSERT INTO users (university_id, department_id, nickname, email, email_hash, password, approved_at)
                VALUES (?, ?, '로고구매유저', ?, ?, 'password', now())
                RETURNING id
                """, Long.class, universityId, departmentId,
                // 개인 로고 변경권은 User 엔티티를 읽으므로 이메일이 복호화돼야 한다
                emailCipher.encrypt("logo-purchase@test.com"), "3".repeat(64));

        // 로고 변경권은 시드(V24, V28)에 종류별로 하나씩 있다
        universityLogoItemId = itemIdOf("LOGO_UNIVERSITY");
        departmentLogoItemId = itemIdOf("LOGO_DEPARTMENT");
        profileLogoItemId = itemIdOf("LOGO_PROFILE");
    }

    @AfterEach
    void tearDown() {
        redisTemplate.delete(RedisKey.RANK_USER.of(universityId));
        redisTemplate.opsForSet().remove(RedisKey.DIRTY_USER.of(), String.valueOf(userId));
        redisTemplate.delete(RedisKey.PURCHASE_DEDUPE.of(userId, KEY));

        // FK 순서대로 삭제: user_item → users → department → university
        jdbcTemplate.update("DELETE FROM user_item WHERE user_id = ?", userId);
        jdbcTemplate.update("DELETE FROM users WHERE id = ?", userId);
        jdbcTemplate.update("DELETE FROM department WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM university WHERE id = ?", universityId);
    }

    private Long itemIdOf(String type) {
        return jdbcTemplate.queryForObject("SELECT id FROM item WHERE type = ?", Long.class, type);
    }

    private MockMultipartFile logoImage() {
        return new MockMultipartFile("logoImage", "logo.png", "image/png", PNG_BYTES);
    }

    // 이 회원 폴더(custom-logo/{userId}/)에 남아 있는 이미지 수. userId가 테스트마다 새로 생겨서 다른 테스트와 섞이지 않는다
    private int uploadedLogoCount() {
        return s3Template.listObjects(bucket, "custom-logo/" + userId + "/").size();
    }

    private long priceOf(Long itemId) {
        return jdbcTemplate.queryForObject("SELECT price FROM item WHERE id = ?", Long.class, itemId);
    }

    // 기여도 원본은 Redis ZSET
    private void setScore(long score) {
        redisTemplate.opsForZSet().add(RedisKey.RANK_USER.of(universityId), String.valueOf(userId), score);
    }

    private Double score() {
        return redisTemplate.opsForZSet().score(RedisKey.RANK_USER.of(universityId), String.valueOf(userId));
    }

    private long purchaseCount() {
        return jdbcTemplate.queryForObject("SELECT count(*) FROM user_item WHERE user_id = ?", Long.class, userId);
    }

    private String logoOf(String table, Long id) {
        return jdbcTemplate.queryForObject("SELECT logo_url FROM " + table + " WHERE id = ?", String.class, id);
    }

    @Test
    @DisplayName("학교 로고 변경권을 사면 기여도 차감·구매 이력·학교 로고가 모두 반영되고, 이미지가 S3에 남는다")
    void purchase_universityLogo_appliesAll() {
        // given: 가격보다 1100 많은 기여도
        setScore(priceOf(universityLogoItemId) + 1100);

        // when
        itemPurchaseService.purchase(userId, universityId, departmentId, universityLogoItemId, logoImage(), KEY);

        // then
        assertThat(score()).isEqualTo(1100.0);
        assertThat(purchaseCount()).isEqualTo(1L);
        // 로고 주소: {공개 주소}/custom-logo/{회원}/{UUID}.png
        assertThat(logoOf("university", universityId))
                .startsWith(publicBaseUrl + "/custom-logo/" + userId + "/")
                .endsWith(".png");
        assertThat(uploadedLogoCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("개인 로고 변경권을 사면 올린 이미지 주소로 프로필 이미지가 바뀐다")
    void purchase_profileLogo_changesProfileImage() {
        // given: 가격과 똑같은 기여도
        setScore(priceOf(profileLogoItemId));

        // when
        itemPurchaseService.purchase(userId, universityId, departmentId, profileLogoItemId, logoImage(), KEY);

        // then
        assertThat(score()).isZero();
        assertThat(purchaseCount()).isEqualTo(1L);
        // 주소는 서버가 만든다 (클라이언트가 URL을 보낼 수 없음)
        assertThat(logoOf("users", userId))
                .startsWith(publicBaseUrl + "/custom-logo/" + userId + "/")
                .endsWith(".png");
        assertThat(uploadedLogoCount()).isEqualTo(1);
    }

    @Test
    @DisplayName("기여도가 부족하면 ITEM_NOT_ENOUGH_SCORE이고 아무것도 바뀌지 않으며, 올린 이미지도 지운다")
    void purchase_notEnoughScore_changesNothing() {
        // given: 가격보다 1 적은 기여도
        long price = priceOf(universityLogoItemId);
        setScore(price - 1);

        // when
        Throwable thrown = catchThrowable(() -> itemPurchaseService.purchase(
                userId, universityId, departmentId, universityLogoItemId, logoImage(), KEY));

        // then
        assertThat(thrown)
                .isInstanceOf(BusinessException.class)
                .extracting("errorCode")
                .isEqualTo(ErrorCode.ITEM_NOT_ENOUGH_SCORE);
        assertThat(score()).isEqualTo((double) (price - 1));
        assertThat(purchaseCount()).isZero();
        assertThat(logoOf("university", universityId)).isNull();
        assertThat(uploadedLogoCount()).isZero();
    }

    @Test
    @DisplayName("로고 적용에서 실패하면 이력은 롤백되고 기여도는 복구되며, 멱등 키와 올린 이미지도 지운다")
    void purchase_failsAfterDeduct_restoresAll() {
        // given: 기여도는 충분하지만 토큰의 학과가 DB에 없음 → 차감·이력 저장 후 로고 적용 단계에서 실패
        long scoreBefore = priceOf(departmentLogoItemId) + 1000;
        setScore(scoreBefore);

        // when
        Throwable thrown = catchThrowable(() -> itemPurchaseService.purchase(
                userId, universityId, 999_999L, departmentLogoItemId, logoImage(), KEY));

        // then
        assertThat(thrown)
                .isInstanceOf(BusinessException.class)
                .extracting("errorCode")
                .isEqualTo(ErrorCode.UNIV_DEPARTMENT_NOT_FOUND);
        // DB: 앞에서 저장한 이력이 롤백됨
        assertThat(purchaseCount()).isZero();
        // Redis: DB 롤백으로 돌아오지 않으므로 복구 Lua가 되돌림
        assertThat(score()).isEqualTo((double) scoreBefore);
        assertThat(redisTemplate.hasKey(RedisKey.PURCHASE_DEDUPE.of(userId, KEY))).isFalse();
        // S3: 먼저 올린 이미지는 직접 지움
        assertThat(uploadedLogoCount()).isZero();
    }

    @Test
    @DisplayName("같은 회원이 동시에 10번 사도 기여도만큼만 성공하고, 기여도는 음수가 되지 않으며, S3에는 성공한 만큼만 남는다")
    void concurrentPurchase_noOverspend() throws InterruptedException {
        // given: 정확히 2번 살 수 있는 기여도 + 100
        long price = priceOf(universityLogoItemId);
        setScore(price * 2 + 100);

        CountDownLatch startSignal = new CountDownLatch(1);
        CountDownLatch finished = new CountDownLatch(THREAD_COUNT);
        AtomicInteger successCount = new AtomicInteger();
        AtomicInteger notEnoughCount = new AtomicInteger();
        List<Throwable> unexpectedErrors = Collections.synchronizedList(new ArrayList<>());

        // when
        try (ExecutorService executor = Executors.newFixedThreadPool(THREAD_COUNT)) {
            for (int i = 0; i < THREAD_COUNT; i++) {
                executor.submit(() -> {
                    try {
                        startSignal.await();
                        itemPurchaseService.purchase(userId, universityId, departmentId, universityLogoItemId, logoImage(), UUID.randomUUID());
                        successCount.incrementAndGet();
                    } catch (BusinessException e) {
                        if (e.getErrorCode() == ErrorCode.ITEM_NOT_ENOUGH_SCORE) {
                            notEnoughCount.incrementAndGet();   // 정상적인 실패
                        } else {
                            unexpectedErrors.add(e);
                        }
                    } catch (Throwable e) {
                        unexpectedErrors.add(e);
                    } finally {
                        finished.countDown();
                    }
                });
            }
            startSignal.countDown();
            // 이제 요청마다 S3 업로드(실패 시 삭제)가 붙어서 기존 10초보다 넉넉히
            assertThat(finished.await(30, TimeUnit.SECONDS)).isTrue();
        }

        // then
        assertThat(unexpectedErrors).isEmpty();
        assertThat(successCount.get()).isEqualTo(2);
        assertThat(notEnoughCount.get()).isEqualTo(8);
        assertThat(score()).isEqualTo(100.0);
        assertThat(purchaseCount()).isEqualTo(2L);
        // 실패한 8건이 올린 이미지는 지워지고 성공한 2건만 남음
        assertThat(uploadedLogoCount()).isEqualTo(2);
    }
}