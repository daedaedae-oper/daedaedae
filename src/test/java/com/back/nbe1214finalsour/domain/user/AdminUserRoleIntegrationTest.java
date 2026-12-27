package com.back.nbe1214finalsour.domain.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.global.crypto.EmailHasher;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import com.back.nbe1214finalsour.global.security.AuthUser;
import com.back.nbe1214finalsour.global.security.Role;
import com.back.nbe1214finalsour.global.security.jwt.JwtProvider;
import com.jayway.jsonpath.JsonPath;
import jakarta.servlet.http.Cookie;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 관리자 지정·해제 ({@code PATCH /api/v1/admin/users/{userId}/role}) 통합 테스트.
 */
@IntegrationTest
@AutoConfigureMockMvc
class AdminUserRoleIntegrationTest {

    private static final String DOMAIN = "admin-role-test.ac.kr";
    private static final String ADMIN_EMAIL = "admin@" + DOMAIN;
    private static final String USER_EMAIL = "student@" + DOMAIN;
    private static final String PASSWORD = "Passw0rd!";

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
    private JwtProvider jwtProvider;
    @Autowired
    private PlatformTransactionManager transactionManager;

    private long universityId;
    private long departmentId;
    private User admin;
    private User user;

    @BeforeEach
    void setUp() {
        universityId = jdbcTemplate.queryForObject(
                "INSERT INTO university (name) VALUES ('권한테스트대') RETURNING id", Long.class);
        departmentId = jdbcTemplate.queryForObject(
                "INSERT INTO department (university_id, name) VALUES (?, '컴퓨터공학과') RETURNING id", Long.class,
                universityId);
        jdbcTemplate.update("INSERT INTO uni_domain (university_id, domain) VALUES (?, ?)", universityId, DOMAIN);
        admin = createUser("권한관리자", ADMIN_EMAIL);
        jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", admin.getId());
        user = createUser("권한대상", USER_EMAIL);
        clearRedis();
    }

    @AfterEach
    void tearDown() {
        clearRedis();
        jdbcTemplate.update("DELETE FROM refresh_token WHERE user_id IN (SELECT id FROM users WHERE university_id = ?)",
                universityId);
        jdbcTemplate.update("DELETE FROM users WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM uni_domain WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM department WHERE university_id = ?", universityId);
        jdbcTemplate.update("DELETE FROM university WHERE id = ?", universityId);
    }

    @Test
    @DisplayName("관리자로 지정하면 200·ADMIN이 되고 기존 토큰·재발급은 401, 재로그인 토큰으로 관리자 API는 200이다")
    void promoteToAdmin() throws Exception {
        // given
        MockHttpServletResponse loginResponse = login(USER_EMAIL).andExpect(status().isOk()).andReturn().getResponse();
        String oldAccessToken = JsonPath.read(loginResponse.getContentAsString(), "$.data.accessToken");
        String oldRefreshToken = loginResponse.getCookie("refreshToken").getValue();

        // when
        ResultActions result = changeRole(adminAccessToken(admin.getId()), user.getId(), "{\"role\":\"ADMIN\"}");

        // then
        result.andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value(user.getId()))
                .andExpect(jsonPath("$.data.role").value("ADMIN"));
        assertThat(roleOf(user.getId())).isEqualTo("ADMIN");
        me(oldAccessToken).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/auth/reissue").cookie(new Cookie("refreshToken", oldRefreshToken)))
                .andExpect(status().isUnauthorized());

        String newAccessToken = loginAndGetAccessToken(USER_EMAIL);
        adminSupports(newAccessToken).andExpect(status().isOk());
    }

    @Test
    @DisplayName("관리자를 해제하면 200·USER가 되고 기존 토큰은 401, 재로그인 토큰으로 관리자 API는 403이다")
    void demoteToUser() throws Exception {
        // given
        jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", user.getId());
        String oldAccessToken = loginAndGetAccessToken(USER_EMAIL);

        // when
        ResultActions result = changeRole(adminAccessToken(admin.getId()), user.getId(), "{\"role\":\"USER\"}");

        // then
        result.andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value(user.getId()))
                .andExpect(jsonPath("$.data.role").value("USER"));
        assertThat(roleOf(user.getId())).isEqualTo("USER");
        me(oldAccessToken).andExpect(status().isUnauthorized());

        String newAccessToken = loginAndGetAccessToken(USER_EMAIL);
        adminSupports(newAccessToken).andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("자기 자신의 권한을 바꾸려 하면 400이고 DB role은 그대로다")
    void cannotChangeSelf() throws Exception {
        // given
        String token = adminAccessToken(admin.getId());

        // when
        ResultActions result = changeRole(token, admin.getId(), "{\"role\":\"USER\"}");

        // then
        result.andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("COMMON_INVALID_INPUT"));
        assertThat(roleOf(admin.getId())).isEqualTo("ADMIN");
    }

    @Test
    @DisplayName("익명은 401, 일반 회원은 403이고 DB role은 그대로다")
    void requiresAdmin() throws Exception {
        // given
        String userToken = jwtProvider.createAccessToken(
                new AuthUser(admin.getId(), universityId, departmentId, Role.USER), null);

        // when / then
        mockMvc.perform(patch(roleUrl(user.getId()))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"role\":\"ADMIN\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("COMMON_UNAUTHORIZED"));
        changeRole(userToken, user.getId(), "{\"role\":\"ADMIN\"}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("COMMON_FORBIDDEN"));
        assertThat(roleOf(user.getId())).isEqualTo("USER");
    }

    @Test
    @DisplayName("없거나 탈퇴한 회원의 권한을 바꾸려 하면 404 USER_NOT_FOUND이다")
    void notFoundOrWithdrawn() throws Exception {
        // given
        String token = adminAccessToken(admin.getId());
        jdbcTemplate.update("UPDATE users SET status = 'WITHDRAWN', deleted_at = now() WHERE id = ?", user.getId());

        // when / then
        changeRole(token, Long.MAX_VALUE, "{\"role\":\"ADMIN\"}")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"));
        changeRole(token, user.getId(), "{\"role\":\"ADMIN\"}")
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"));
        assertThat(roleOf(user.getId())).isEqualTo("USER");
    }

    @ParameterizedTest(name = "{0}")
    @ValueSource(strings = {"{}", "{\"role\":null}", "{\"role\":\"SUPER_ADMIN\"}"})
    @DisplayName("role이 없거나 모르는 값이면 400이고 DB role은 그대로다")
    void invalidRoleBody(String body) throws Exception {
        // given
        String token = adminAccessToken(admin.getId());

        // when
        ResultActions result = changeRole(token, user.getId(), body);

        // then
        result.andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("COMMON_INVALID_INPUT"));
        assertThat(roleOf(user.getId())).isEqualTo("USER");
    }

    @Test
    @DisplayName("ADMIN 토큰이지만 DB에서 USER이거나 정지된 요청자는 403이고 대상 role은 그대로다")
    void staleAdminTokenRejected() throws Exception {
        // given
        String staleAdminToken = adminAccessToken(admin.getId());
        jdbcTemplate.update("UPDATE users SET role = 'USER' WHERE id = ?", admin.getId());

        // when / then
        changeRole(staleAdminToken, user.getId(), "{\"role\":\"ADMIN\"}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("COMMON_FORBIDDEN"));
        assertThat(roleOf(user.getId())).isEqualTo("USER");

        jdbcTemplate.update("UPDATE users SET role = 'ADMIN', status = 'SUSPENDED', "
                + "suspended_until = now() + interval '1 day' WHERE id = ?", admin.getId());
        changeRole(staleAdminToken, user.getId(), "{\"role\":\"ADMIN\"}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("COMMON_FORBIDDEN"));
        assertThat(roleOf(user.getId())).isEqualTo("USER");
    }

    @Test
    @DisplayName("관리자 둘이 동시에 서로를 해제하면 하나만 200이고 활동 중인 관리자가 남는다")
    void concurrentMutualDemotionKeepsOneActiveAdmin() throws Exception {
        // given
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            for (int round = 0; round < 5; round++) {
                jdbcTemplate.update("UPDATE users SET role = 'ADMIN', status = 'ACTIVE' WHERE id IN (?, ?)",
                        admin.getId(), user.getId());
                String tokenA = loginAndGetAccessToken(ADMIN_EMAIL);
                String tokenB = loginAndGetAccessToken(USER_EMAIL);
                CountDownLatch ready = new CountDownLatch(2);
                CountDownLatch start = new CountDownLatch(1);

                // when
                Future<Integer> statusA = executor.submit(() -> {
                    ready.countDown();
                    start.await(5, TimeUnit.SECONDS);
                    return changeRole(tokenA, user.getId(), "{\"role\":\"USER\"}")
                            .andReturn().getResponse().getStatus();
                });
                Future<Integer> statusB = executor.submit(() -> {
                    ready.countDown();
                    start.await(5, TimeUnit.SECONDS);
                    return changeRole(tokenB, admin.getId(), "{\"role\":\"USER\"}")
                            .andReturn().getResponse().getStatus();
                });
                assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
                start.countDown();

                int resultA = statusA.get(10, TimeUnit.SECONDS);
                int resultB = statusB.get(10, TimeUnit.SECONDS);

                // then
                List<Integer> statuses = List.of(resultA, resultB);
                assertThat(statuses.stream().filter(s -> s == 200).count()).isEqualTo(1);
                assertThat(statuses.stream().filter(s -> s != 200).findFirst().orElseThrow()).isIn(401, 403);
                Integer activeAdmins = jdbcTemplate.queryForObject(
                        "SELECT COUNT(*) FROM users WHERE university_id = ? AND role = 'ADMIN'"
                                + " AND status = 'ACTIVE' AND deleted_at IS NULL",
                        Integer.class, universityId);
                assertThat(activeAdmins).isEqualTo(1);
            }
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    @DisplayName("권한 변경 전에 읽어 둔 User로 닉네임을 저장해도 바뀐 role은 유지된다")
    void staleUserSaveDoesNotOverwriteRole() {
        // given
        TransactionTemplate tx1 = new TransactionTemplate(transactionManager);
        TransactionTemplate tx2 = new TransactionTemplate(transactionManager);
        tx2.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);

        // when
        tx1.executeWithoutResult(status1 -> {
            User staleUser = userRepository.findById(user.getId()).orElseThrow();
            assertThat(staleUser.getRole()).isEqualTo(Role.USER);

            tx2.executeWithoutResult(status2 ->
                    jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", user.getId()));

            staleUser.changeNickname("바뀐닉네임");
            userRepository.saveAndFlush(staleUser);
        });

        // then
        assertThat(roleOf(user.getId())).isEqualTo("ADMIN");
        assertThat(nicknameOf(user.getId())).isEqualTo("바뀐닉네임");
    }

    private String adminAccessToken(Long userId) {
        return jwtProvider.createAccessToken(new AuthUser(userId, universityId, departmentId, Role.ADMIN), null);
    }

    private static String roleUrl(Long userId) {
        return "/api/v1/admin/users/" + userId + "/role";
    }

    private ResultActions changeRole(String accessToken, Long userId, String body) throws Exception {
        return mockMvc.perform(patch(roleUrl(userId))
                .header("Authorization", "Bearer " + accessToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private User createUser(String nickname, String email) {
        return userRepository.saveAndFlush(User.create(universityId, departmentId, nickname, email,
                emailHasher.hash(email), passwordEncoder.encode(PASSWORD), OffsetDateTime.now()));
    }

    private ResultActions login(String email) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"));
    }

    private String loginAndGetAccessToken(String email) throws Exception {
        String body = login(email).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return JsonPath.read(body, "$.data.accessToken");
    }

    private ResultActions me(String accessToken) throws Exception {
        return mockMvc.perform(get("/api/v1/users/me").header("Authorization", "Bearer " + accessToken));
    }

    private ResultActions adminSupports(String accessToken) throws Exception {
        return mockMvc.perform(get("/api/v1/admin/supports").header("Authorization", "Bearer " + accessToken));
    }

    private String roleOf(Long userId) {
        return jdbcTemplate.queryForObject("SELECT role FROM users WHERE id = ?", String.class, userId);
    }

    private String nicknameOf(Long userId) {
        return jdbcTemplate.queryForObject("SELECT nickname FROM users WHERE id = ?", String.class, userId);
    }

    private void clearRedis() {
        Set<String> keys = redis.keys("auth:*");
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
        redis.delete(List.of(RedisKey.USER_STATUS.of(admin.getId()), RedisKey.USER_STATUS.of(user.getId())));
    }
}
