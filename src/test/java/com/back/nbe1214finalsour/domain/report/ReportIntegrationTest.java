package com.back.nbe1214finalsour.domain.report;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.back.nbe1214finalsour.IntegrationTest;
import com.back.nbe1214finalsour.global.security.AuthUser;
import com.back.nbe1214finalsour.global.security.Role;
import com.back.nbe1214finalsour.global.security.jwt.JwtProvider;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@IntegrationTest
@Transactional
class ReportIntegrationTest {
    private static final String ADMIN = "/api/v1/admin/reports";
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JwtProvider jwt;
    private long reporter;
    private long target;
    private String memberToken;
    private String adminToken;

    @BeforeEach
    void setUp() {
        long school = jdbc.queryForObject("INSERT INTO university (name) VALUES ('신고테스트대') RETURNING id", Long.class);
        long dept = jdbc.queryForObject(
                "INSERT INTO department (university_id, name) VALUES (?, '신고학과') RETURNING id", Long.class, school);
        reporter = member(school, dept);
        target = member(school, dept);
        memberToken = "Bearer " + jwt.createAccessToken(new AuthUser(reporter, school, dept, Role.USER), null);
        adminToken = "Bearer " + jwt.createAccessToken(new AuthUser(member(school, dept), school, dept, Role.ADMIN), null);
    }

    private long member(long school, long dept) {
        String key = UUID.randomUUID().toString().replace("-", "");
        return jdbc.queryForObject("""
                INSERT INTO users (university_id, department_id, nickname, email, email_hash, password, approved_at)
                VALUES (?, ?, ?, 'enc', ?, 'pw', now()) RETURNING id
                """, Long.class, school, dept, "신고" + key.substring(0, 8), key.repeat(2));
    }

    private ResultActions submit(long id, String reason) throws Exception {
        return mvc.perform(post("/api/v1/reports").header("Authorization", memberToken)
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"reportedUserId":%d,"reason":"%s","description":"  광고  "}
                        """.formatted(id, reason)));
    }

    @Test
    void createAndReadAsAdmin() throws Exception {
        submit(target, "SPAM").andExpect(status().isCreated()).andExpect(jsonPath("$.data.reportId").isNumber());
        long id = jdbc.queryForObject("SELECT id FROM reports WHERE reporter_id = ?", Long.class, reporter);
        jdbc.update("UPDATE reports SET created_at = '2099-01-01' WHERE id = ?", id);
        mvc.perform(get(ADMIN).header("Authorization", adminToken).param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].reportId").value((int) id))
                .andExpect(jsonPath("$.data.items[0].description").doesNotExist());
        mvc.perform(get(ADMIN + "/{id}", id).header("Authorization", adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reporterId").value((int) reporter))
                .andExpect(jsonPath("$.data.reportedUserId").value((int) target))
                .andExpect(jsonPath("$.data.reason").value("SPAM"))
                .andExpect(jsonPath("$.data.description").value("광고"));
    }

    @Test
    void protectsReportRoutes() throws Exception {
        mvc.perform(post("/api/v1/reports").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(ADMIN).header("Authorization", memberToken)).andExpect(status().isForbidden());
        mvc.perform(get(ADMIN + "/1").header("Authorization", memberToken)).andExpect(status().isForbidden());
    }

    @Test
    void validatesRequests() throws Exception {
        submit(reporter, "OTHER").andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("REPORT_SELF"));
        submit(target, "UNKNOWN").andExpect(status().isBadRequest());
        submit(Long.MAX_VALUE, "SPAM").andExpect(status().isNotFound());
        mvc.perform(get(ADMIN).header("Authorization", adminToken).param("size", "101"))
                .andExpect(status().isBadRequest());
        mvc.perform(get(ADMIN + "/{id}", Long.MAX_VALUE).header("Authorization", adminToken))
                .andExpect(status().isNotFound());
    }

    @Test
    void rejectsMissingReason() throws Exception {
        mvc.perform(post("/api/v1/reports").header("Authorization", memberToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reportedUserId\":" + target + "}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void acceptsThousandCharactersButRejectsLongerDescription() throws Exception {
        String body = """
                {"reportedUserId":%d,"reason":"OTHER","description":"%s"}
                """;
        mvc.perform(post("/api/v1/reports").header("Authorization", memberToken)
                        .contentType(MediaType.APPLICATION_JSON).content(body.formatted(target, "가".repeat(1000))))
                .andExpect(status().isCreated());
        mvc.perform(post("/api/v1/reports").header("Authorization", memberToken)
                        .contentType(MediaType.APPLICATION_JSON).content(body.formatted(target, "가".repeat(1001))))
                .andExpect(status().isBadRequest());
    }

    @Test
    void pagesByCreationTimeThenDescendingId() throws Exception {
        // 같은 시각의 신고는 ID가 큰 순서대로 서로 다른 페이지에 보여야 한다.
        for (String reason : new String[]{"SPAM", "ABUSE"}) {
            jdbc.update("""
                    INSERT INTO reports (reporter_id, reported_user_id, reason, created_at)
                    VALUES (?, ?, ?, '2099-01-01')
                    """, reporter, target, reason);
        }
        mvc.perform(get(ADMIN).header("Authorization", adminToken).param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].reason").value("ABUSE"))
                .andExpect(jsonPath("$.data.hasNext").value(true));
        mvc.perform(get(ADMIN).header("Authorization", adminToken).param("size", "1").param("page", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].reason").value("SPAM"));
    }
}
