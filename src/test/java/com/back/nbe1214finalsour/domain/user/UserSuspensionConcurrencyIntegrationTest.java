package com.back.nbe1214finalsour.domain.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.domain.auth.service.LoginResult;
import com.back.nbe1214finalsour.domain.auth.service.LoginSessionIssuer;
import com.back.nbe1214finalsour.domain.auth.service.RefreshTokenService;
import com.back.nbe1214finalsour.domain.auth.service.TokenReissueService;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusRequest;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.user.repository.UserStatusCache;
import com.back.nbe1214finalsour.domain.user.service.AdminUserService;
import com.back.nbe1214finalsour.domain.user.service.UserService;
import com.back.nbe1214finalsour.global.crypto.EmailHasher;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import com.back.nbe1214finalsour.global.security.LoginSessionStore;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.invocation.InvocationOnMock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 정지가 다른 요청과 겹칠 때도 정지가 유지되는지 확인한다. 한쪽을 정해진 지점에서 멈추고 다른 쪽을 끼워 넣는다.
 * 다른 쪽이 회원 행 잠금을 기다리면 {@link #interleave}가 잠시 기다린 뒤 멈춘 쪽을 이어 간다.
 */
@IntegrationTest
class UserSuspensionConcurrencyIntegrationTest {

    private static final String PASSWORD = "Passw0rd!";

    @Autowired
    private AdminUserService adminUserService;
    @Autowired
    private UserStatusCache userStatusCache;
    @Autowired
    private UserService userService;
    @Autowired
    private LoginSessionIssuer loginSessionIssuer;
    @Autowired
    private TokenReissueService tokenReissueService;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private EmailHasher emailHasher;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private StringRedisTemplate redis;
    @Autowired
    private TransactionTemplate transactionTemplate;
    @MockitoSpyBean
    private RefreshTokenService refreshTokenService;
    @MockitoSpyBean
    private LoginSessionStore loginSessionStore;

    private long universityId;
    private User admin;
    private User otherAdmin;
    private User user;

    @BeforeEach
    void setUp() {
        universityId = jdbcTemplate.queryForObject(
                "INSERT INTO university (name) VALUES ('정지동시성대') RETURNING id", Long.class);
        long departmentId = jdbcTemplate.queryForObject(
                "INSERT INTO department (university_id, name) VALUES (?, '컴퓨터공학과') RETURNING id", Long.class,
                universityId);
        admin = createUser(departmentId, "동시성관리자");
        jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", admin.getId());
        otherAdmin = createUser(departmentId, "동시성관리자2");
        user = createUser(departmentId, "동시성대상");
    }

    @AfterEach
    void tearDown() {
        for (Long id : List.of(admin.getId(), otherAdmin.getId(), user.getId())) {
            redis.delete(List.of(RedisKey.USER_STATUS.of(id), RedisKey.USER_STATUS_VERSION.of(id),
                    RedisKey.AUTH_SESSION.of(id)));
        }
        jdbcTemplate.update("DELETE FROM refresh_token WHERE user_id IN (SELECT id FROM users WHERE university_id = ?)",
                universityId);
        jdbcTemplate.update("DELETE FROM user_status_history WHERE user_id IN (SELECT id FROM users WHERE university_id = ?)",
                universityId);
        jdbcTemplate.update("DELETE FROM users WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM department WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM university WHERE id = ?", universityId);
    }

    @Test
    @DisplayName("닉네임 변경이 회원을 읽은 뒤 정지되어도, 닉네임 저장이 정지를 되돌리지 않는다")
    void nicknameChangeKeepsSuspension() {
        AtomicReference<CompletableFuture<Void>> other = new AtomicReference<>();

        transactionTemplate.executeWithoutResult(tx -> {
            User loaded = userRepository.findById(user.getId()).orElseThrow();
            other.set(interleave(this::suspend));
            loaded.changeNickname("바뀐닉네임");
        });
        other.get().join();

        assertThat(statusOf(user)).isEqualTo("SUSPENDED");
        assertThat(userRepository.findById(user.getId()).orElseThrow().getNickname()).isEqualTo("바뀐닉네임");
    }

    @Test
    @DisplayName("정지 처리 중에 탈퇴 요청이 끼어들어도 탈퇴한 회원이 정지 상태로 되살아나지 않는다")
    void suspensionDoesNotReviveWithdrawnUser() {
        AtomicReference<CompletableFuture<Void>> other = interleaveOnRevokeAll(
                () -> userService.withdraw(user.getId(), PASSWORD));

        suspend();
        // 정지가 먼저 끝나므로 기다리던 탈퇴는 거절되어야 한다
        assertThat(other.get().handle((ok, error) -> error != null).join()).as("탈퇴 거절").isTrue();

        assertThat(statusOf(user)).isEqualTo("SUSPENDED");
        assertThat(refreshTokenCount()).isZero();
    }

    @Test
    @DisplayName("로그인이 세션을 저장하기 직전에 정지되면 로그인은 실패하고 세션과 refresh 토큰이 남지 않는다")
    void loginRacingWithSuspensionLeavesNoSession() {
        AtomicReference<CompletableFuture<Void>> other = interleaveOnSessionPut();
        User loaded = userRepository.findById(user.getId()).orElseThrow();

        boolean rejected = failed(() -> loginSessionIssuer.issue(loaded, null));
        other.get().join();

        assertThat(statusOf(user)).isEqualTo("SUSPENDED");
        assertThat(loginSessionStore.find(user.getId())).isEmpty();
        assertThat(refreshTokenCount()).isZero();
        assertThat(rejected).isTrue();
    }

    @Test
    @DisplayName("재발급이 세션을 저장하기 직전에 정지되어도 세션과 refresh 토큰이 남지 않는다")
    void reissueRacingWithSuspensionLeavesNoSession() {
        LoginResult login = loginSessionIssuer.issue(userRepository.findById(user.getId()).orElseThrow(), null);
        AtomicReference<CompletableFuture<Void>> other = interleaveOnSessionPut();

        failed(() -> tokenReissueService.reissue(login.refreshToken()));
        other.get().join();

        assertThat(statusOf(user)).isEqualTo("SUSPENDED");
        assertThat(loginSessionStore.find(user.getId())).isEmpty();
        assertThat(refreshTokenCount()).isZero();
    }

    @Test
    @DisplayName("기간이 끝난 정지를 관리자가 늘리는 중에 로그인해도, 자동 해제가 늘린 정지를 풀지 않는다")
    void loginDoesNotReleaseExtendedSuspension() {
        suspend();
        jdbcTemplate.update("UPDATE users SET suspended_until = now() - interval '1 second' WHERE id = ?", user.getId());
        User loaded = userRepository.findById(user.getId()).orElseThrow();
        AtomicReference<CompletableFuture<Void>> login = interleaveOnRevokeAll(
                () -> loginSessionIssuer.issue(loaded, null));

        suspend();

        assertThat(login.get().handle((ok, error) -> error != null).join()).as("로그인 거절").isTrue();
        assertThat(statusOf(user)).isEqualTo("SUSPENDED");
        assertThat(loginSessionStore.find(user.getId())).isEmpty();
    }

    @Test
    @DisplayName("관리자 둘이 같은 상태를 보고 동시에 처리하면 한 명만 되고 다른 한 명은 409다")
    void concurrentAdminsDoNotOverwriteEachOther() {
        jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", otherAdmin.getId());
        for (int round = 0; round < 10; round++) {
            long version = versionOf(user);

            List<ErrorCode> results = runTogether(
                    () -> change(admin, user, UserStatus.BANNED, version),
                    () -> change(otherAdmin, user, UserStatus.SUSPENDED, version));

            assertThat(results).containsOnlyOnce(ErrorCode.USER_STATUS_CONFLICT).containsNull();
            assertThat(versionOf(user)).isEqualTo(version + 1);
        }
    }

    @Test
    @DisplayName("관리자 둘이 동시에 서로를 정지하면 한 명만 되고 활동 중인 관리자가 남는다")
    void mutualSuspensionKeepsOneAdmin() {
        for (int round = 0; round < 10; round++) {
            jdbcTemplate.update("UPDATE users SET role = 'ADMIN', status = 'ACTIVE' WHERE id IN (?, ?)",
                    admin.getId(), otherAdmin.getId());
            long adminVersion = versionOf(admin);
            long otherVersion = versionOf(otherAdmin);

            List<ErrorCode> results = runTogether(
                    () -> change(admin, otherAdmin, UserStatus.BANNED, otherVersion),
                    () -> change(otherAdmin, admin, UserStatus.BANNED, adminVersion));

            assertThat(results).containsOnlyOnce(ErrorCode.COMMON_FORBIDDEN).containsNull();
            assertThat(List.of(statusOf(admin), statusOf(otherAdmin))).containsExactlyInAnyOrder("ACTIVE", "BANNED");
        }
    }

    @Test
    @DisplayName("상태 캐시: 해제보다 늦게 도착한 정지나 옛 DB 값이 새 상태를 덮지 않는다")
    void cacheIgnoresOlderVersions() {
        userStatusCache.put(user.getId(), UserStatus.BANNED, 2);

        userStatusCache.put(user.getId(), UserStatus.ACTIVE, 1);
        assertThat(userStatusCache.find(user.getId())).contains(UserStatus.BANNED);
        assertThat(userStatusCache.fill(user.getId(), UserStatus.ACTIVE, 0)).isEqualTo(UserStatus.BANNED);

        userStatusCache.put(user.getId(), UserStatus.ACTIVE, 3);
        assertThat(userStatusCache.find(user.getId())).contains(UserStatus.ACTIVE);
        assertThat(redis.getExpire(RedisKey.USER_STATUS.of(user.getId()))).isPositive();
        assertThat(redis.getExpire(RedisKey.USER_STATUS_VERSION.of(user.getId()))).isPositive();
    }

    private void change(User by, User target, UserStatus status, long version) {
        adminUserService.changeStatus(by.getId(), target.getId(),
                new AdminUserStatusRequest(status, status == UserStatus.SUSPENDED ? 7 : null, "욕설", version));
    }

    /** 두 작업을 동시에 시작한다. 성공은 {@code null}, 실패는 오류 코드 */
    private static List<ErrorCode> runTogether(Runnable first, Runnable second) {
        CyclicBarrier start = new CyclicBarrier(2);
        List<CompletableFuture<ErrorCode>> futures = Stream.of(first, second)
                .map(action -> CompletableFuture.supplyAsync(() -> {
                    try {
                        start.await(5, TimeUnit.SECONDS);
                        action.run();
                        return null;
                    } catch (BusinessException e) {
                        return e.getErrorCode();
                    } catch (Exception e) {
                        throw new IllegalStateException(e);
                    }
                }, runnable -> new Thread(runnable).start()))
                .toList();
        return futures.stream().map(CompletableFuture::join).collect(Collectors.toCollection(ArrayList::new));
    }

    private long versionOf(User target) {
        return jdbcTemplate.queryForObject("SELECT status_version FROM users WHERE id = ?", Long.class, target.getId());
    }

    private void suspend() {
        change(admin, user, UserStatus.SUSPENDED, versionOf(user));
    }

    /** 다른 스레드에서 실행하고 끝날 때까지 기다린다. 잠금 때문에 못 끝나면 1초 뒤 돌아온다 */
    private static CompletableFuture<Void> interleave(Runnable action) {
        CompletableFuture<Void> future = CompletableFuture.runAsync(action);
        try {
            future.get(1, TimeUnit.SECONDS);
        } catch (TimeoutException e) {
            // 잠금을 기다리는 중이다. 멈춘 쪽이 끝나면 이어진다
        } catch (Exception e) {
            // 결과는 부른 쪽이 future로 확인한다
        }
        return future;
    }

    private AtomicReference<CompletableFuture<Void>> interleaveOnRevokeAll(Runnable action) {
        AtomicReference<CompletableFuture<Void>> other = new AtomicReference<>();
        AtomicBoolean first = new AtomicBoolean(true);
        doAnswer(call -> runOnce(call, first, other, action)).when(refreshTokenService).revokeAll(user.getId());
        return other;
    }

    private AtomicReference<CompletableFuture<Void>> interleaveOnSessionPut() {
        AtomicReference<CompletableFuture<Void>> other = new AtomicReference<>();
        AtomicBoolean first = new AtomicBoolean(true);
        doAnswer(call -> runOnce(call, first, other, this::suspend))
                .when(loginSessionStore).put(eq(user.getId()), any());
        return other;
    }

    private static Object runOnce(InvocationOnMock call, AtomicBoolean first,
            AtomicReference<CompletableFuture<Void>> other, Runnable action) throws Throwable {
        if (first.compareAndSet(true, false)) {
            other.set(interleave(action));
        }
        return call.callRealMethod();
    }

    private static boolean failed(Runnable action) {
        try {
            action.run();
            return false;
        } catch (RuntimeException e) {
            return true;
        }
    }

    private User createUser(long departmentId, String nickname) {
        String email = nickname + "@suspension-race.ac.kr";
        return userRepository.saveAndFlush(User.create(universityId, departmentId, nickname, email,
                emailHasher.hash(email), passwordEncoder.encode(PASSWORD), OffsetDateTime.now()));
    }

    private String statusOf(User target) {
        return jdbcTemplate.queryForObject("SELECT status FROM users WHERE id = ?", String.class, target.getId());
    }

    private int refreshTokenCount() {
        return jdbcTemplate.queryForObject("SELECT count(*) FROM refresh_token WHERE user_id = ?", Integer.class,
                user.getId());
    }
}
