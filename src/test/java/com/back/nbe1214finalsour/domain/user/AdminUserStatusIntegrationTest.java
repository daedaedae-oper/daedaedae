package com.back.nbe1214finalsour.domain.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.domain.user.dto.AdminUserStatusRequest;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.entity.UserStatus;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.user.service.AdminUserService;
import com.back.nbe1214finalsour.global.crypto.EmailHasher;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import com.back.nbe1214finalsour.global.security.AuthUser;
import com.back.nbe1214finalsour.global.security.Role;
import com.back.nbe1214finalsour.global.security.jwt.JwtProvider;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/**
 * 관리자 계정 정지·해제 (추가 명세 §3-9, SCRUM-93)를 PostgreSQL·Redis(Testcontainers)로 확인한다.
 */
@IntegrationTest
@AutoConfigureMockMvc
class AdminUserStatusIntegrationTest {

    private static final String DOMAIN = "scrum93-test.ac.kr";
    private static final String EMAIL = "student@" + DOMAIN;
    private static final String PASSWORD = "Passw0rd!";
    private static final String SUSPEND_7_DAYS =
            "{\"status\":\"SUSPENDED\",\"days\":7,\"reason\":\"욕설\",\"version\":0}";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private StringRedisTemplate redis;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private EmailHasher emailHasher;
    @Autowired
    private AdminUserService adminUserService;
    @Autowired
    private JwtProvider jwtProvider;

    private long universityId;
    private long departmentId;
    private User admin;
    private User user;

    @BeforeEach
    void setUp() {
        universityId = jdbcTemplate.queryForObject(
                "INSERT INTO university (name) VALUES ('정지테스트대') RETURNING id", Long.class);
        departmentId = jdbcTemplate.queryForObject(
                "INSERT INTO department (university_id, name) VALUES (?, '컴퓨터공학과') RETURNING id", Long.class,
                universityId);
        jdbcTemplate.update("INSERT INTO uni_domain (university_id, domain) VALUES (?, ?)", universityId, DOMAIN);
        admin = createUser("관리자", "admin@" + DOMAIN);
        jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", admin.getId());
        user = createUser("정지대상", EMAIL);
        clearRedis();
    }

    @AfterEach
    void tearDown() {
        clearRedis();
        jdbcTemplate.update("DELETE FROM refresh_token WHERE user_id IN (SELECT id FROM users WHERE university_id = ?)",
                universityId);
        jdbcTemplate.update("DELETE FROM user_status_history WHERE user_id IN (SELECT id FROM users WHERE university_id = ?)",
                universityId);
        jdbcTemplate.update("DELETE FROM users WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM uni_domain WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM department WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM university WHERE id = ?", universityId);
    }

    @ParameterizedTest(name = "{0}")
    @EnumSource(value = UserStatus.class, names = {"SUSPENDED", "BANNED"})
    @DisplayName("정지·차단: DB 상태 변경, refresh 토큰 모두 삭제, 커밋 뒤 로그인 세션 삭제·상태 캐시 갱신, 남은 access 토큰 401")
    void suspend(UserStatus target) throws Exception {
        String accessToken = loginAndGetAccessToken();
        assertThat(tokenHashesOf(user.getId())).hasSize(1);
        assertThat(redis.hasKey(RedisKey.AUTH_SESSION.of(user.getId()))).isTrue();

        UserStatus changed = changeStatusTo(target);

        assertThat(changed).isEqualTo(target);
        assertThat(statusOf(user.getId())).isEqualTo(target.name());
        assertThat(tokenHashesOf(user.getId())).isEmpty();
        assertThat(redis.hasKey(RedisKey.AUTH_SESSION.of(user.getId()))).isFalse();
        assertThat(redis.opsForValue().get(RedisKey.USER_STATUS.of(user.getId()))).isEqualTo(target.name());
        me(accessToken)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("COMMON_EXPIRED_TOKEN"));
        login().andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("USER_SUSPENDED"));
    }

    @Test
    @DisplayName("해제: ACTIVE로 돌아가고 상태 캐시도 ACTIVE, 다시 로그인할 수 있다")
    void reactivate() throws Exception {
        changeStatusTo(UserStatus.SUSPENDED);

        UserStatus changed = changeStatusTo(UserStatus.ACTIVE);

        assertThat(changed).isEqualTo(UserStatus.ACTIVE);
        assertThat(statusOf(user.getId())).isEqualTo("ACTIVE");
        assertThat(redis.opsForValue().get(RedisKey.USER_STATUS.of(user.getId()))).isEqualTo("ACTIVE");
        login().andExpect(status().isOk());
    }

    @Test
    @DisplayName("ACTIVE로 바꾸는 것은 로그인 상태를 끊지 않는다")
    void activatingKeepsSession() throws Exception {
        String accessToken = loginAndGetAccessToken();

        changeStatusTo(UserStatus.ACTIVE);

        assertThat(tokenHashesOf(user.getId())).hasSize(1);
        me(accessToken).andExpect(status().isOk());
    }

    @Test
    @DisplayName("이미 영구 정지여도 최신 version이면 다시 정지할 수 있다")
    void idempotent() {
        changeStatusTo(UserStatus.BANNED);

        assertThat(changeStatusTo(UserStatus.BANNED))
                .isEqualTo(UserStatus.BANNED);
        assertThat(statusOf(user.getId())).isEqualTo("BANNED");
    }

    @Test
    @DisplayName("없는 회원이면 404 USER_NOT_FOUND")
    void notFound() {
        assertThatThrownBy(() -> adminUserService.changeStatus(admin.getId(), Long.MAX_VALUE,
                requestOf(UserStatus.SUSPENDED, 0)))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.USER_NOT_FOUND));
    }

    @Test
    @DisplayName("탈퇴한 회원이면 404 USER_NOT_FOUND이고 상태는 그대로다")
    void withdrawnUserIsNotFound() {
        jdbcTemplate.update("UPDATE users SET status = 'WITHDRAWN', deleted_at = now() WHERE id = ?", user.getId());

        assertThatThrownBy(() -> changeStatusTo(UserStatus.ACTIVE))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.USER_NOT_FOUND));
        assertThat(statusOf(user.getId())).isEqualTo("WITHDRAWN");
    }

    @Test
    @DisplayName("WITHDRAWN으로는 바꿀 수 없다: 400 COMMON_INVALID_INPUT")
    void cannotWithdraw() {
        assertThatThrownBy(() -> changeStatusTo(UserStatus.WITHDRAWN))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.COMMON_INVALID_INPUT));
        assertThat(statusOf(user.getId())).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("관리자 자신의 상태는 바꿀 수 없다: 400 COMMON_INVALID_INPUT")
    void cannotChangeSelf() {
        assertThatThrownBy(() -> adminUserService.changeStatus(admin.getId(), admin.getId(),
                requestOf(UserStatus.SUSPENDED, 0)))
                .isInstanceOfSatisfying(BusinessException.class,
                        e -> assertThat(e.getErrorCode()).isEqualTo(ErrorCode.COMMON_INVALID_INPUT));
        assertThat(statusOf(admin.getId())).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("다른 회원의 상태·refresh 토큰은 그대로다")
    void otherUserIsNotAffected() {
        insertToken(admin.getId(), "b".repeat(64));

        changeStatusTo(UserStatus.SUSPENDED);

        assertThat(statusOf(admin.getId())).isEqualTo("ACTIVE");
        assertThat(tokenHashesOf(admin.getId())).containsExactly("b".repeat(64));
    }

    @Test
    @DisplayName("API 정지: 200 {userId, status}, 그 회원의 남은 access 토큰 401·재발급 401·로그인 403")
    void suspendViaApi() throws Exception {
        MockHttpServletResponse loginResponse = login().andExpect(status().isOk()).andReturn().getResponse();
        String accessToken = JsonPath.read(loginResponse.getContentAsString(), "$.data.accessToken");
        String refreshToken = loginResponse.getCookie("refreshToken").getValue();

        changeStatus(adminAccessToken(), user.getId(), SUSPEND_7_DAYS)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value(user.getId()))
                .andExpect(jsonPath("$.data.status").value("SUSPENDED"));

        assertThat(statusOf(user.getId())).isEqualTo("SUSPENDED");
        me(accessToken).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/auth/reissue").cookie(new Cookie("refreshToken", refreshToken)))
                .andExpect(status().isUnauthorized());
        login().andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("USER_SUSPENDED"));
    }

    @Test
    @DisplayName("API 해제: 200 ACTIVE, 다시 로그인할 수 있다")
    void reactivateViaApi() throws Exception {
        changeStatus(adminAccessToken(), user.getId(), "{\"status\":\"BANNED\",\"reason\":\"욕설\",\"version\":0}").andExpect(status().isOk());

        changeStatus(adminAccessToken(), user.getId(), "{\"status\":\"ACTIVE\",\"version\":1}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACTIVE"));

        login().andExpect(status().isOk());
    }

    @Test
    @DisplayName("API 권한: 익명 401, 일반 회원 403이고 상태는 그대로다")
    void apiRequiresAdmin() throws Exception {
        mockMvc.perform(patch(statusUrl(user.getId())).contentType(MediaType.APPLICATION_JSON)
                        .content(SUSPEND_7_DAYS))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("COMMON_UNAUTHORIZED"));
        String userToken = jwtProvider.createAccessToken(
                new AuthUser(admin.getId(), universityId, departmentId, Role.USER), null);
        changeStatus(userToken, user.getId(), SUSPEND_7_DAYS)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("COMMON_FORBIDDEN"));

        assertThat(statusOf(user.getId())).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("API 없는 회원: 404 USER_NOT_FOUND")
    void apiNotFound() throws Exception {
        changeStatus(adminAccessToken(), Long.MAX_VALUE, SUSPEND_7_DAYS)
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"));
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {
            "{\"status\":\"WITHDRAWN\",\"reason\":\"욕설\",\"version\":0}",
            "{\"status\":\"PAUSED\",\"reason\":\"욕설\",\"version\":0}",
            "{\"status\":null,\"reason\":\"욕설\",\"version\":0}",
            "{}",
            "{\"status\":\"SUSPENDED\",\"reason\":\"욕설\",\"version\":0}",
            "{\"status\":\"SUSPENDED\",\"days\":0,\"reason\":\"욕설\",\"version\":0}",
            "{\"status\":\"SUSPENDED\",\"days\":366,\"reason\":\"욕설\",\"version\":0}",
            "{\"status\":\"SUSPENDED\",\"days\":7,\"reason\":\" \",\"version\":0}",
            "{\"status\":\"SUSPENDED\",\"days\":7,\"reason\":\"욕설\"}",
            "{\"status\":\"BANNED\",\"days\":7,\"reason\":\"욕설\",\"version\":0}",
            "{\"status\":\"BANNED\",\"version\":0}"})
    @DisplayName("API 잘못된 상태·일수·사유·version: 400 COMMON_INVALID_INPUT이고 상태는 그대로다")
    void apiInvalidStatus(String body) throws Exception {
        changeStatus(adminAccessToken(), user.getId(), body)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("COMMON_INVALID_INPUT"));

        assertThat(statusOf(user.getId())).isEqualTo("ACTIVE");
    }

    @Test
    @DisplayName("API 자기 자신: 400 COMMON_INVALID_INPUT")
    void apiCannotChangeSelf() throws Exception {
        changeStatus(adminAccessToken(), admin.getId(), SUSPEND_7_DAYS)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("COMMON_INVALID_INPUT"));
    }

    @Test
    @DisplayName("기간 정지: 끝나는 시각을 서버가 계산하고, 관리자 조회에는 사유까지, 로그인 403에는 끝나는 시각만 알려 준다")
    void suspendForPeriod() throws Exception {
        OffsetDateTime before = OffsetDateTime.now();

        changeStatus(adminAccessToken(), user.getId(), SUSPEND_7_DAYS).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.version").value(1));

        OffsetDateTime until = suspendedUntilOf(user.getId());
        assertThat(until).isBetween(before.plusDays(7).minusSeconds(1), OffsetDateTime.now().plusDays(7));
        mockMvc.perform(get(statusUrl(user.getId())).header("Authorization", "Bearer " + adminAccessToken()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("SUSPENDED"))
                .andExpect(jsonPath("$.data.suspendedUntil").isNotEmpty())
                .andExpect(jsonPath("$.data.reason").value("욕설"))
                .andExpect(jsonPath("$.data.version").value(1));
        String body = login().andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("USER_SUSPENDED"))
                .andExpect(jsonPath("$.data.status").value("SUSPENDED"))
                .andExpect(jsonPath("$.data.reason").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        assertThat(OffsetDateTime.parse(JsonPath.<String>read(body, "$.data.suspendedUntil")).toInstant())
                .isEqualTo(until.toInstant());
    }

    @Test
    @DisplayName("영구 정지: 로그인 403에 BANNED와 빈 끝나는 시각을 알려 준다")
    void banHasNoEnd() throws Exception {
        changeStatusTo(UserStatus.BANNED);

        login().andExpect(status().isForbidden())
                .andExpect(jsonPath("$.data.status").value("BANNED"))
                .andExpect(jsonPath("$.data.suspendedUntil").isEmpty());
    }

    @Test
    @DisplayName("기간이 끝난 정지: 조회는 ACTIVE, 로그인하면 풀리고 자동 해제 이력이 남는다")
    void expiredSuspensionIsReleasedOnLogin() throws Exception {
        changeStatusTo(UserStatus.SUSPENDED);
        jdbcTemplate.update("UPDATE users SET suspended_until = now() - interval '1 second' WHERE id = ?", user.getId());
        assertThat(adminUserService.getStatus(user.getId()).status()).isEqualTo(UserStatus.ACTIVE);

        login().andExpect(status().isOk());

        assertThat(statusOf(user.getId())).isEqualTo("ACTIVE");
        assertThat(suspendedUntilOf(user.getId())).isNull();
        assertThat(redis.opsForValue().get(RedisKey.USER_STATUS.of(user.getId()))).isEqualTo("ACTIVE");
        assertThat(jdbcTemplate.queryForList("SELECT from_status || '>' || to_status || ':' || (admin_id IS NULL) "
                + "FROM user_status_history WHERE user_id = ? ORDER BY id", String.class, user.getId()))
                .containsExactly("ACTIVE>SUSPENDED:false", "SUSPENDED>ACTIVE:true");
    }

    @Test
    @DisplayName("조회한 뒤 상태가 바뀌었으면 409 USER_STATUS_CONFLICT이고 먼저 한 영구 정지를 덮지 않는다")
    void staleVersionConflicts() throws Exception {
        changeStatusTo(UserStatus.BANNED);

        changeStatus(adminAccessToken(), user.getId(), SUSPEND_7_DAYS)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("USER_STATUS_CONFLICT"));

        assertThat(statusOf(user.getId())).isEqualTo("BANNED");
    }

    @Test
    @DisplayName("요청한 사람이 이미 정지된 관리자면 403 COMMON_FORBIDDEN")
    void suspendedAdminIsForbidden() throws Exception {
        String token = adminAccessToken();
        jdbcTemplate.update("UPDATE users SET status = 'BANNED' WHERE id = ?", admin.getId());

        changeStatus(token, user.getId(), SUSPEND_7_DAYS)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("COMMON_FORBIDDEN"));
        assertThat(statusOf(user.getId())).isEqualTo("ACTIVE");
    }

    /** 지금 version으로 바꾼다 */
    private UserStatus changeStatusTo(UserStatus target) {
        long version = jdbcTemplate.queryForObject("SELECT status_version FROM users WHERE id = ?", Long.class,
                user.getId());
        return adminUserService.changeStatus(admin.getId(), user.getId(), requestOf(target, version)).status();
    }

    private static AdminUserStatusRequest requestOf(UserStatus target, long version) {
        return new AdminUserStatusRequest(target, target == UserStatus.SUSPENDED ? 7 : null, "욕설", version);
    }

    private OffsetDateTime suspendedUntilOf(Long userId) {
        return jdbcTemplate.queryForObject("SELECT suspended_until FROM users WHERE id = ?", OffsetDateTime.class, userId);
    }

    private String adminAccessToken() {
        return jwtProvider.createAccessToken(new AuthUser(admin.getId(), universityId, departmentId, Role.ADMIN), null);
    }

    private static String statusUrl(Long userId) {
        return "/api/v1/admin/users/" + userId + "/status";
    }

    private ResultActions changeStatus(String accessToken, Long userId, String body) throws Exception {
        return mockMvc.perform(patch(statusUrl(userId))
                .header("Authorization", "Bearer " + accessToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private User createUser(String nickname, String email) {
        return userRepository.saveAndFlush(User.create(universityId, departmentId, nickname, email,
                emailHasher.hash(email), passwordEncoder.encode(PASSWORD), OffsetDateTime.now()));
    }

    private ResultActions login() throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + EMAIL + "\",\"password\":\"" + PASSWORD + "\"}"));
    }

    private String loginAndGetAccessToken() throws Exception {
        String body = login().andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.data.accessToken");
    }

    private ResultActions me(String accessToken) throws Exception {
        return mockMvc.perform(get("/api/v1/users/me").header("Authorization", "Bearer " + accessToken));
    }

    private void insertToken(Long userId, String tokenHash) {
        jdbcTemplate.update("INSERT INTO refresh_token (user_id, token, expired_at) VALUES (?, ?, ?)",
                userId, tokenHash, OffsetDateTime.now().plusDays(1));
    }

    private List<String> tokenHashesOf(Long userId) {
        return jdbcTemplate.queryForList("SELECT token FROM refresh_token WHERE user_id = ?", String.class, userId);
    }

    private String statusOf(Long userId) {
        return jdbcTemplate.queryForObject("SELECT status FROM users WHERE id = ?", String.class, userId);
    }

    /** 인증 키({@code auth:*})와 이 테스트 회원들의 상태 캐시를 지운다 */
    private void clearRedis() {
        Set<String> keys = redis.keys("auth:*");
        if (!keys.isEmpty()) {
            redis.delete(keys);
        }
        for (User member : List.of(admin, user)) {
            redis.delete(List.of(RedisKey.USER_STATUS.of(member.getId()), RedisKey.USER_STATUS_VERSION.of(member.getId())));
        }
    }
}
