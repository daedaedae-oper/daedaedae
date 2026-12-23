package com.back.nbe1214finalsour.domain.item.service;

import com.back.nbe1214finalsour.domain.item.entity.Item;
import com.back.nbe1214finalsour.domain.item.entity.ItemType;
import com.back.nbe1214finalsour.domain.item.entity.PayType;
import com.back.nbe1214finalsour.domain.university.entity.Department;
import com.back.nbe1214finalsour.domain.university.entity.University;
import com.back.nbe1214finalsour.domain.university.repository.DepartmentRepository;
import com.back.nbe1214finalsour.domain.university.repository.UniversityRepository;
import com.back.nbe1214finalsour.domain.user.entity.User;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.userItem.entity.UserItem;
import com.back.nbe1214finalsour.domain.userItem.repository.UserItemRepository;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.OffsetDateTime;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;

@ExtendWith(MockitoExtension.class)
class LogoPurchaseTxServiceTest {

    @Mock
    private UserItemRepository userItemRepository;

    @Mock
    private DepartmentRepository departmentRepository;

    @Mock
    private UniversityRepository universityRepository;

    @Mock
    private UserRepository userRepository;

    @InjectMocks
    private LogoPurchaseTxService logoPurchaseTxService;

    private static final Long USER_ID = 1L;
    private static final Long UNIVERSITY_ID = 12L;
    private static final Long DEPARTMENT_ID = 34L;
    private static final String LOGO_URL = "https://cdn.devcproject.cloud/custom-logo/1/abc.png";

    private static final Item UNIVERSITY_LOGO =
            new Item(3L, "학교 로고 변경권", "우리 학교 로고 변경", ItemType.LOGO_UNIVERSITY, PayType.CONTRIBUTION, 3900L, null, null);
    private static final Item DEPARTMENT_LOGO =
            new Item(4L, "학과 로고 변경권", "우리 학과 로고 변경", ItemType.LOGO_DEPARTMENT, PayType.CONTRIBUTION, 2900L, null, null);
    private static final Item PROFILE_LOGO =
            new Item(5L, "개인 로고 변경권", "내 프로필 로고 변경", ItemType.LOGO_PROFILE, PayType.CONTRIBUTION, 1900L, null, null);

    @Test
    @DisplayName("학교 로고 변경권이면 구매 이력을 저장하고 토큰의 학교 로고를 새 이미지로 바꾼다")
    void record_universityLogo() {
        // given
        University university = new University("로고테스트대");
        given(this.universityRepository.findById(UNIVERSITY_ID)).willReturn(Optional.of(university));
        UserItem userItem = UserItem.ofLogo(USER_ID, UNIVERSITY_LOGO, LOGO_URL);

        // when
        this.logoPurchaseTxService.recordUserItemAndApplyLogo(userItem, UNIVERSITY_LOGO, UNIVERSITY_ID, DEPARTMENT_ID);

        // then
        then(this.userItemRepository).should().save(userItem);
        assertThat(university.getLogoUrl()).isEqualTo(LOGO_URL);
    }

    @Test
    @DisplayName("학과 로고 변경권이면 구매 이력을 저장하고 토큰의 학과 로고를 새 이미지로 바꾼다")
    void record_departmentLogo() {
        // given
        Department department = new Department(new University("로고테스트대"), "컴퓨터공학과");
        given(this.departmentRepository.findById(DEPARTMENT_ID)).willReturn(Optional.of(department));
        UserItem userItem = UserItem.ofLogo(USER_ID, DEPARTMENT_LOGO, LOGO_URL);

        // when
        this.logoPurchaseTxService.recordUserItemAndApplyLogo(userItem, DEPARTMENT_LOGO, UNIVERSITY_ID, DEPARTMENT_ID);

        // then
        then(this.userItemRepository).should().save(userItem);
        assertThat(department.getLogoUrl()).isEqualTo(LOGO_URL);
    }

    @Test
    @DisplayName("개인 로고 변경권이면 구매 이력을 저장하고 구매자의 프로필 로고를 새 이미지로 바꾼다")
    void record_profileLogo() {
        // given
        User user = User.create(UNIVERSITY_ID, DEPARTMENT_ID, "로고유저", "logo@test.com",
                "a".repeat(64), "encoded", OffsetDateTime.now());
        given(this.userRepository.findById(USER_ID)).willReturn(Optional.of(user));
        UserItem userItem = UserItem.ofLogo(USER_ID, PROFILE_LOGO, LOGO_URL);

        // when
        this.logoPurchaseTxService.recordUserItemAndApplyLogo(userItem, PROFILE_LOGO, UNIVERSITY_ID, DEPARTMENT_ID);

        // then
        then(this.userItemRepository).should().save(userItem);
        assertThat(user.getLogoUrl()).isEqualTo(LOGO_URL);
    }
}