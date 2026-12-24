package com.back.nbe1214finalsour.domain.user.adminaccount;

import java.io.IOException;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.bind.PropertySourcesPlaceholdersResolver;
import org.springframework.boot.context.properties.source.ConfigurationPropertySources;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.PropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 배포 설정 파일의 첫 관리자 계정 기본값. 환경 변수 없이 파일만 읽어 확인한다.
 */
class AdminAccountPropertiesProfileTest {

    @Test
    @DisplayName("기본 프로필은 켜져 있고 와플대학교 운영팀 소속이며 이메일·비밀번호 기본값이 없다")
    void defaultProfile() throws IOException {
        // given
        String config = "application.yaml";

        // when
        AdminAccountProperties properties = bind(config);

        // then
        assertThat(properties.enabled()).isTrue();
        assertThat(properties.hasEmail()).isFalse();
        assertThat(properties.hasPassword()).isFalse();
        assertThat(properties.nickname()).isEqualTo("와플관리자");
        assertThat(properties.universityName()).isEqualTo("와플대학교");
        assertThat(properties.departmentName()).isEqualTo("운영팀");
    }

    @Test
    @DisplayName("prod 프로필은 켜져 있고 이메일·비밀번호 기본값이 없다")
    void prodProfile() throws IOException {
        // given
        String[] configs = {"application-prod.yaml", "application.yaml"};

        // when
        AdminAccountProperties properties = bind(configs);

        // then
        assertThat(properties.enabled()).isTrue();
        assertThat(properties.hasEmail()).isFalse();
        assertThat(properties.hasPassword()).isFalse();
        assertThat(properties.nickname()).isEqualTo("와플관리자");
        assertThat(properties.universityName()).isEqualTo("와플대학교");
        assertThat(properties.departmentName()).isEqualTo("운영팀");
    }

    @Test
    @DisplayName("toString을 호출하면 이메일과 비밀번호 원문을 숨긴다")
    void toStringMasksSecrets() {
        // given
        AdminAccountProperties properties = new AdminAccountProperties(
                true, "secret@example.com", "Secret!123", "와플관리자", "와플대학교", "운영팀");

        // when
        String text = properties.toString();

        // then
        assertThat(text)
                .contains("email=***")
                .contains("password=***")
                .doesNotContain("secret@example.com")
                .doesNotContain("Secret!123");
    }

    /** 앞에 둔 파일이 우선한다 (Spring이 프로필 파일을 기본 파일 위에 얹는 순서와 같다) */
    private static AdminAccountProperties bind(String... files) throws IOException {
        StandardEnvironment environment = new StandardEnvironment();
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        environment.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        YamlPropertySourceLoader loader = new YamlPropertySourceLoader();
        for (String file : files) {
            List<PropertySource<?>> sources = loader.load(file, new ClassPathResource(file));
            sources.forEach(environment.getPropertySources()::addLast);
        }
        Binder binder = new Binder(ConfigurationPropertySources.from(environment.getPropertySources()),
                new PropertySourcesPlaceholdersResolver(environment));
        return binder.bind("admin-account", AdminAccountProperties.class).get();
    }
}
