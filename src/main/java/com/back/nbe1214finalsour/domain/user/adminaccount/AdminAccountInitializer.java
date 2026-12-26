package com.back.nbe1214finalsour.domain.user.adminaccount;

import com.back.nbe1214finalsour.domain.university.entity.Department;
import com.back.nbe1214finalsour.domain.university.entity.University;
import com.back.nbe1214finalsour.domain.university.repository.DepartmentRepository;
import com.back.nbe1214finalsour.domain.university.repository.UniversityRepository;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.user.validation.Nickname;
import com.back.nbe1214finalsour.domain.user.validation.Password;
import com.back.nbe1214finalsour.global.crypto.EmailHasher;
import com.back.nbe1214finalsour.global.security.Role;
import jakarta.validation.Validator;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotNull;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/**
 * 앱이 시작될 때 탈퇴하지 않은 관리자가 없으면 {@code ADMIN_ACCOUNT_*} 설정으로 첫 관리자를 만든다.
 * 설정이 비어 있거나 잘못돼도 서버 시작은 막지 않는다.
 */
@Slf4j
@Component
@RequiredArgsConstructor
@EnableConfigurationProperties(AdminAccountProperties.class)
public class AdminAccountInitializer implements ApplicationRunner {

    private final AdminAccountProperties properties;
    private final UserRepository userRepository;
    private final UniversityRepository universityRepository;
    private final DepartmentRepository departmentRepository;
    private final EmailHasher emailHasher;
    private final PasswordEncoder passwordEncoder;
    private final Validator validator;
    private final Clock clock;

    @Override
    public void run(ApplicationArguments args) {
        createIfAbsent();
    }

    /** @return 이번에 만들었으면 true */
    public boolean createIfAbsent() {
        if (!properties.enabled()) {
            log.info("[AdminAccount] admin-account.enabled=false라 첫 관리자 계정을 만들지 않습니다");
            return false;
        }
        if (userRepository.existsByRoleAndDeletedAtIsNull(Role.ADMIN)) {
            log.info("[AdminAccount] 탈퇴하지 않은 관리자가 이미 있어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }

        boolean hasEmail = properties.hasEmail();
        boolean hasPassword = properties.hasPassword();
        if (!hasEmail && !hasPassword) {
            log.info("[AdminAccount] ADMIN_ACCOUNT_EMAIL과 ADMIN_ACCOUNT_PASSWORD가 모두 비어 있어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }
        if (!hasEmail) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_EMAIL이 비어 있어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }
        if (!hasPassword) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_PASSWORD가 비어 있어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }

        String email = EmailHasher.normalize(properties.email());
        if (!validator.validate(new EmailRule(email)).isEmpty()) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_EMAIL이 이메일 형식에 맞지 않아 첫 관리자 계정을 만들지 않습니다");
            return false;
        }
        if (!validator.validate(new PasswordRule(properties.password())).isEmpty()) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_PASSWORD가 비밀번호 규칙에 맞지 않아 첫 관리자 계정을 만들지 않습니다");
            return false;
        }
        if (!validator.validate(new NicknameRule(properties.nickname())).isEmpty()) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_NICKNAME이 닉네임 규칙에 맞지 않아 첫 관리자 계정을 만들지 않습니다");
            return false;
        }

        String emailHash = emailHasher.hash(email);
        if (userRepository.existsByEmailHashAndDeletedAtIsNull(emailHash)) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_EMAIL과 같은 이메일의 회원이 이미 있어 권한을 올리지 않고 건너뜁니다");
            return false;
        }
        if (userRepository.existsActiveNicknameIgnoreCase(properties.nickname())) {
            log.error("[AdminAccount] ADMIN_ACCOUNT_NICKNAME을 다른 회원이 쓰고 있어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }

        Optional<University> university = properties.universityName() == null || properties.universityName().isBlank()
                ? Optional.empty()
                : universityRepository.findByName(properties.universityName());
        if (university.isEmpty()) {
            log.error("[AdminAccount] admin-account.university-name 학교가 DB에 없어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }
        Optional<Department> department = properties.departmentName() == null || properties.departmentName().isBlank()
                ? Optional.empty()
                : departmentRepository.findByUniversity_IdAndName(university.get().getId(), properties.departmentName());
        if (department.isEmpty()) {
            log.error("[AdminAccount] admin-account.department-name 학과가 DB에 없어 첫 관리자 계정을 만들지 않습니다");
            return false;
        }

        try {
            User user = userRepository.saveAndFlush(User.create(
                    university.get().getId(),
                    department.get().getId(),
                    properties.nickname(),
                    email,
                    emailHash,
                    passwordEncoder.encode(properties.password()),
                    OffsetDateTime.now(clock),
                    Role.ADMIN));
            log.info("[AdminAccount] 첫 관리자 계정을 만들었습니다: userId={}", user.getId());
            return true;
        } catch (DataIntegrityViolationException e) {
            if (userRepository.existsByEmailHashAndDeletedAtIsNull(emailHash)) {
                log.info("[AdminAccount] 다른 서버가 먼저 첫 관리자 계정을 만들었습니다");
                return false;
            }
            log.error("[AdminAccount] 무결성 제약 위반으로 첫 관리자 계정을 저장하지 못했습니다");
            return false;
        }
    }

    /** 회원가입과 같은 이메일 형식({@link Email})으로 검사한다 */
    private record EmailRule(@Email String email) {
    }

    /** 회원가입과 같은 비밀번호 규칙({@link Password})으로 검사한다 */
    private record PasswordRule(@Password String password) {
    }

    /** 회원가입과 같은 닉네임 규칙({@link Nickname})으로 검사한다 */
    private record NicknameRule(@NotNull @Nickname String nickname) {
    }
}
