package com.back.nbe1214finalsour.domain.item.service;

import com.back.nbe1214finalsour.domain.item.entity.Item;
import com.back.nbe1214finalsour.domain.university.repository.DepartmentRepository;
import com.back.nbe1214finalsour.domain.university.repository.UniversityRepository;
import com.back.nbe1214finalsour.domain.user.repository.UserRepository;
import com.back.nbe1214finalsour.domain.userItem.entity.UserItem;
import com.back.nbe1214finalsour.domain.userItem.repository.UserItemRepository;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class LogoPurchaseTxService {
    private final UserItemRepository userItemRepository;
    private final DepartmentRepository departmentRepository;
    private final UniversityRepository universityRepository;
    private final UserRepository userRepository;

    @Transactional
    void recordUserItemAndApplyLogo(UserItem userItem, Item item, Long universityId, Long departmentId){
        // 구매 이력 저장
        this.userItemRepository.save(userItem);

        // 로고 적용: 아이템 종류에 따라 학교·학과·개인 로고를 덮어씀 (마지막 구매 기준, 커밋 시 변경 감지로 UPDATE)
        switch (item.getType()) {
            case LOGO_UNIVERSITY -> this.universityRepository.findById(universityId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.UNIV_NOT_FOUND))
                    .changeLogoUrl(userItem.getLogoImageUrl());
            case LOGO_DEPARTMENT -> this.departmentRepository.findById(departmentId)
                    .orElseThrow(() -> new BusinessException(ErrorCode.UNIV_DEPARTMENT_NOT_FOUND))
                    .changeLogoUrl(userItem.getLogoImageUrl());
            case LOGO_PROFILE -> this.userRepository.findById(userItem.getUserId())
                    .orElseThrow(() -> new BusinessException(ErrorCode.USER_NOT_FOUND))
                    .changeProfileImageUrl(userItem.getLogoImageUrl());
            default -> throw new IllegalStateException("로고 아이템이 아님: " + item.getType());
        }
    }
}
