package com.back.nbe1214finalsour.domain.user.adminaccount;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.domain.university.repository.DepartmentRepository;
import com.back.nbe1214finalsour.domain.university.repository.UniversityRepository;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.global.crypto.EmailHasher;
import com.back.nbe1214finalsour.global.redis.RedisKey;
import com.back.nbe1214finalsour.global.security.Role;
import jakarta.validation.Validator;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 첫 관리자 계정 자동 등록 통합 테스트. 테스트 설정은 {@code admin-account.enabled=false}라 설정을 직접 넣어 실행한다.
 */
@IntegrationTest
@AutoConfigureMockMvc
@ExtendWith(OutputCaptureExtension.class)
class AdminAccountInitializerIntegrationTest {

    private static final String EMAIL = "First-Admin@Admin-Test.example";
    private static final String NORMALIZED_EMAIL = "first-admin@admin-test.example";
    private static final String OTHER_EMAIL = "other-admin@admin-test.example";
    private static final String PASSWORD = "Adm1n!Password";
    private static final String OTHER_PASSWORD = "Chang3d!Password";
    private static final String NICKNAME = "첫관리자테스트";
    private static final String OTHER_NICKNAME = "다른관리자테스트";

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private StringRedisTemplate redis;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private UniversityRepository universityRepository;
    @Autowired
    private DepartmentRepository departmentRepository;
    @Autowired
    private EmailHasher emailHasher;
    @Autowired
    private PasswordEncoder passwordEncoder;
    @Autowired
    private Validator validator;
    @Autowired
    private Clock clock;
    @Autowired
    private JsonMapper jsonMapper;

    private List<Long> preExistingAdminIds = List.of();

    @BeforeEach
    void demotePreExistingAdmins() {
        // 셸에 DEV_ACCOUNT_*가 있으면 컨텍스트 기동 시 관리자가 생기므로 테스트 동안만 USER로 내린다.
        preExistingAdminIds = jdbcTemplate.queryForList(
                "SELECT id FROM users WHERE role = 'ADMIN' AND deleted_at IS NULL", Long.class);
        for (Long id : preExistingAdminIds) {
            jdbcTemplate.update("UPDATE users SET role = 'USER' WHERE id = ?", id);
        }
    }

    @AfterEach
    void tearDown() {
        for (String email : List.of(NORMALIZED_EMAIL, OTHER_EMAIL)) {
            String hash = emailHasher.hash(email);
            jdbcTemplate.queryForList("SELECT id FROM users WHERE email_hash = ?", Long.class, hash)
                    .forEach(id -> redis.delete(RedisKey.AUTH_SESSION.of(id)));
            jdbcTemplate.update(
                    "DELETE FROM refresh_token WHERE user_id IN (SELECT id FROM users WHERE email_hash = ?)", hash);
            jdbcTemplate.update("DELETE FROM users WHERE email_hash = ?", hash);
        }
        for (Long id : preExistingAdminIds) {
            jdbcTemplate.update("UPDATE users SET role = 'ADMIN' WHERE id = ?", id);
        }
        preExistingAdminIds = List.of();
    }

    @Test
    @DisplayName("관리자가 없으면 와플대학교 운영팀 소속 ADMIN을 만들고 로그인 API로 로그인된다")
    void createsAdminThatCanLogIn() throws Exception {
        // given
        AdminAccountInitializer target = initializer(properties(true, EMAIL, PASSWORD, NICKNAME, "와플대학교", "운영팀"));

        // when
        boolean created = target.createIfAbsent();

        // then
        assertThat(created).isTrue();
        User user = userRepository.findByEmailHashAndDeletedAtIsNull(emailHasher.hash(NORMALIZED_EMAIL)).orElseThrow();
        long waffleId = universityRepository.findByName("와플대학교").orElseThrow().getId();
        assertThat(user.getUniversityId()).isEqualTo(waffleId);
        assertThat(user.getDepartmentId()).isEqualTo(
                departmentRepository.findByUniversity_IdAndName(waffleId, "운영팀").orElseThrow().getId());
        assertThat(user.getRole()).isEqualTo(Role.ADMIN);

        login(NORMALIZED_EMAIL, PASSWORD)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.user.nickname").value(NICKNAME))
                .andExpect(jsonPath("$.data.user.universityId").value(waffleId))
                .andExpect(jsonPath("$.data.user.role").value("ADMIN"));
    }

    @Test
    @DisplayName("만든 첫 관리자 토큰으로 관리자 문의 목록 API를 호출하면 200을 반환한다")
    void createdAdminTokenCanCallAdminSupportsApi() throws Exception {
        // given
        initializer(properties(true, EMAIL, PASSWORD, NICKNAME, "와플대학교", "운영팀")).createIfAbsent();
        String loginResponse = login(NORMALIZED_EMAIL, PASSWORD)
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        String accessToken = jsonMapper.readTree(loginResponse).path("data").path("accessToken").asString();

        // when
        ResultActions result = mockMvc.perform(get("/api/v1/admin/supports")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken));

        // then
        result.andExpect(status().isOk());
    }

    @Test
    @DisplayName("다른 이메일의 관리자가 이미 있으면 만들지 않고 다시 실행해도 기존 비밀번호를 유지한다")
    void skipsWhenAnotherAdminAlreadyExists() throws Exception {
        // given
        insertUser(OTHER_EMAIL, OTHER_NICKNAME, PASSWORD, Role.ADMIN);
        AdminAccountInitializer target = initializer(
                properties(true, EMAIL, OTHER_PASSWORD, NICKNAME, "와플대학교", "운영팀"));

        // when
        boolean created = target.createIfAbsent();

        // then
        assertThat(created).isFalse();
        assertThat(userRepository.existsByEmailHashAndDeletedAtIsNull(emailHasher.hash(NORMALIZED_EMAIL))).isFalse();
        login(OTHER_EMAIL, PASSWORD)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.user.role").value("ADMIN"));
    }

    @Test
    @DisplayName("같은 이메일의 USER가 이미 있으면 만들지 않고 권한도 USER 그대로 둔다")
    void skipsWithoutPromotingExistingUser() {
        // given
        insertUser(NORMALIZED_EMAIL, OTHER_NICKNAME, PASSWORD, Role.USER);
        AdminAccountInitializer target = initializer(properties(true, EMAIL, PASSWORD, NICKNAME, "와플대학교", "운영팀"));

        // when
        boolean created = target.createIfAbsent();

        // then
        assertThat(created).isFalse();
        User existing = userRepository.findByEmailHashAndDeletedAtIsNull(emailHasher.hash(NORMALIZED_EMAIL)).orElseThrow();
        assertThat(existing.getRole()).isEqualTo(Role.USER);
    }

    @Test
    @DisplayName("꺼져 있거나 설정이 비어 있거나 규칙 위반·중복 닉네임·없는 학교면 예외 없이 false이고 저장되지 않는다")
    void skipsInvalidOrDisabledConfigWithoutThrowing(CapturedOutput output) {
        // given
        insertUser(OTHER_EMAIL, OTHER_NICKNAME, PASSWORD, Role.USER);
        String badEmail = "not-an-email-secret";
        String badPassword = "short-secret-value";

        // when
        boolean disabled = initializer(properties(false, EMAIL, PASSWORD, NICKNAME, "와플대학교", "운영팀"))
                .createIfAbsent();
        boolean bothEmpty = initializer(properties(true, "", " ", NICKNAME, "와플대학교", "운영팀"))
                .createIfAbsent();
        boolean emailMissing = initializer(properties(true, "", PASSWORD, NICKNAME, "와플대학교", "운영팀"))
                .createIfAbsent();
        boolean passwordMissing = initializer(properties(true, EMAIL, "", NICKNAME, "와플대학교", "운영팀"))
                .createIfAbsent();
        boolean invalidEmail = initializer(properties(true, badEmail, PASSWORD, NICKNAME, "와플대학교", "운영팀"))
                .createIfAbsent();
        boolean invalidPassword = initializer(properties(true, EMAIL, badPassword, NICKNAME, "와플대학교", "운영팀"))
                .createIfAbsent();
        boolean duplicateNickname = initializer(
                properties(true, EMAIL, PASSWORD, OTHER_NICKNAME, "와플대학교", "운영팀")).createIfAbsent();
        boolean missingUniversity = initializer(properties(true, EMAIL, PASSWORD, NICKNAME, "없는대학교", "운영팀"))
                .createIfAbsent();

        // then
        assertThat(List.of(disabled, bothEmpty, emailMissing, passwordMissing, invalidEmail, invalidPassword,
                duplicateNickname, missingUniversity)).containsOnly(false);
        assertThat(userRepository.existsByEmailHashAndDeletedAtIsNull(emailHasher.hash(NORMALIZED_EMAIL))).isFalse();
        assertThat(userRepository.existsByRoleAndDeletedAtIsNull(Role.ADMIN)).isFalse();
        assertThat(output.getAll())
                .doesNotContain(EMAIL)
                .doesNotContain(NORMALIZED_EMAIL)
                .doesNotContain(PASSWORD)
                .doesNotContain(badEmail)
                .doesNotContain(badPassword);
    }

    private AdminAccountInitializer initializer(AdminAccountProperties properties) {
        return new AdminAccountInitializer(properties, userRepository, universityRepository, departmentRepository,
                emailHasher, passwordEncoder, validator, clock);
    }

    private static AdminAccountProperties properties(
            boolean enabled, String email, String password, String nickname,
            String universityName, String departmentName) {
        return new AdminAccountProperties(enabled, email, password, nickname, universityName, departmentName);
    }

    private void insertUser(String email, String nickname, String rawPassword, Role role) {
        long waffleId = universityRepository.findByName("와플대학교").orElseThrow().getId();
        long departmentId = departmentRepository.findByUniversity_IdAndName(waffleId, "운영팀").orElseThrow().getId();
        String normalized = EmailHasher.normalize(email);
        userRepository.saveAndFlush(User.create(
                waffleId,
                departmentId,
                nickname,
                normalized,
                emailHasher.hash(normalized),
                passwordEncoder.encode(rawPassword),
                OffsetDateTime.now(clock),
                role));
    }

    private ResultActions login(String email, String password) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"password\":\"" + password + "\"}"));
    }
}
