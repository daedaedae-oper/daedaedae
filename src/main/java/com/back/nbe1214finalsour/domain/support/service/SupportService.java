package com.back.nbe1214finalsour.domain.support.service;

import com.back.nbe1214finalsour.domain.support.dto.GuestSupportCreateRequest;
import com.back.nbe1214finalsour.domain.support.dto.SupportCreateRequest;
import com.back.nbe1214finalsour.domain.support.dto.SupportCreateResponse;
import com.back.nbe1214finalsour.domain.support.dto.SupportDetailResponse;
import com.back.nbe1214finalsour.domain.support.dto.SupportListResponse;
import com.back.nbe1214finalsour.domain.support.entity.CustomerSupport;
import com.back.nbe1214finalsour.domain.support.repository.CustomerSupportRepository;
import com.back.nbe1214finalsour.domain.support.validation.SupportAttachmentUrlPolicy;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import lombok.RequiredArgsConstructor;
import org.jspecify.annotations.Nullable;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 회원·비회원 고객 문의 (추가 명세 §3-8) */
@Service
@RequiredArgsConstructor
public class SupportService {

    private final CustomerSupportRepository repository;
    private final SupportAttachmentUrlPolicy attachmentUrlPolicy;
    private final SupportRateLimiter rateLimiter;
    private final SupportBotCheck botCheck;

    /**
     * 회원 문의를 접수한다. 첨부 검사 → 횟수 한도 → 저장 순서다. 첨부가 틀리면 한도를 쓰지 않는다 (계획 Q8).
     *
     * <p>정지·차단 회원도 등록할 수 있다. 이용 제한에 대한 문의가 이 경로로 들어오기 때문이다.
     *
     * @throws BusinessException 400 {@code FILE_INVALID_URL} 허용되지 않은 첨부 주소,
     *                           429 {@code COMMON_TOO_MANY_REQUESTS} 한도 초과
     */
    @Transactional
    public SupportCreateResponse createMember(Long userId, SupportCreateRequest request) {
        String attachFileUrl = request.attachFileUrl();
        if (attachFileUrl != null && !attachmentUrlPolicy.isAllowed(attachFileUrl, userId)) {
            throw new BusinessException(ErrorCode.FILE_INVALID_URL, "문의 첨부 주소 규칙 위반 userId=" + userId);
        }
        rateLimiter.checkMember(userId);
        return save(userId, request.recipientEmail(), request.title(), request.content(), attachFileUrl);
    }

    /**
     * 비회원 문의를 접수한다. 봇 확인 → 횟수 한도 → 저장 순서다. 봇 확인에 걸린 요청은 한도를 쓰지 않는다 (SCRUM-119).
     *
     * @throws BusinessException 403 {@code ABUSE_VERIFICATION_REQUIRED}·{@code ABUSE_VERIFICATION_FAILED}
     *                           비회원 봇 확인, 429 {@code COMMON_TOO_MANY_REQUESTS} 한도 초과
     */
    @Transactional
    public SupportCreateResponse createGuest(String clientIp, GuestSupportCreateRequest request) {
        botCheck.checkGuest(clientIp, request.turnstileToken());
        rateLimiter.checkGuest(clientIp);
        return save(null, request.recipientEmail(), request.title(), request.content(), null);
    }

    private SupportCreateResponse save(
            @Nullable Long userId,
            String recipientEmail,
            String title,
            String content,
            @Nullable String attachFileUrl) {
        CustomerSupport support = repository.save(CustomerSupport.receive(
                userId, recipientEmail, title, content, attachFileUrl));
        return new SupportCreateResponse(support.getId(), support.getStatus());
    }

    /** 내 문의 목록. 최신순 (계획 D5) */
    @Transactional(readOnly = true)
    public SupportListResponse getMine(Long userId, int page, int size) {
        return SupportListResponse.from(repository.findListByUserId(userId, PageRequest.of(page, size)));
    }

    /**
     * 내 문의 상세. 비회원 문의는 주인이 없으므로 누구에게도 보이지 않는다 (답변은 메일로만 받는다).
     *
     * @throws BusinessException 404 {@code SUPPORT_NOT_FOUND}, 403 {@code SUPPORT_NOT_OWNER}
     */
    @Transactional(readOnly = true)
    public SupportDetailResponse getDetail(Long userId, Long supportId) {
        CustomerSupport support = repository.findById(supportId)
                .orElseThrow(() -> new BusinessException(ErrorCode.SUPPORT_NOT_FOUND, "supportId=" + supportId));
        if (!userId.equals(support.getUserId())) {
            throw new BusinessException(ErrorCode.SUPPORT_NOT_OWNER,
                    "supportId=" + supportId + " userId=" + userId);
        }
        return SupportDetailResponse.from(support);
    }
}
