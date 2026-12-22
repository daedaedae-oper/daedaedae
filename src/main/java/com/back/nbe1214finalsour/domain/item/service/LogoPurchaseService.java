package com.back.nbe1214finalsour.domain.item.service;

import com.back.nbe1214finalsour.domain.item.entity.Item;
import com.back.nbe1214finalsour.domain.item.repository.RedisLogoPurchaser;
import com.back.nbe1214finalsour.domain.userItem.entity.UserItem;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class LogoPurchaseService {

    private final RedisLogoPurchaser redisLogoPurchaser;
    private final LogoPurchaseTxService logoPurchaseTxService;

    public ItemPurchaseResult purchase(Long userId, Long universityId, Long departmentId, Item item, String logoImageUrl, UUID idempotencyKey){
        if (logoImageUrl == null || logoImageUrl.isBlank()) {
            throw new BusinessException(ErrorCode.ITEM_LOGO_IMAGE_REQUIRED);
        }

        // Redis 기여도 차감
        Long outcome = this.redisLogoPurchaser.purchase(userId, universityId, item.getPrice(), idempotencyKey);
        if (outcome == -1){
            throw new BusinessException(ErrorCode.ITEM_NOT_ENOUGH_SCORE); // 잔여 기여도가 부족하다면 차감없이 400
        }
        if (outcome == -2) {
            throw new BusinessException(ErrorCode.ITEM_DUPLICATE_PURCHASE); // 같은 멱등 키가 이미 있다면 409
        }

        UserItem userItem = UserItem.ofLogo(userId, item, logoImageUrl);

        // 아이템 구매 기록 저장 및 로고 변경 적용
        try {
            this.logoPurchaseTxService.recordUserItemAndApplyLogo(userItem, item, universityId, departmentId);
        } catch (RuntimeException e){
            try{
                this.redisLogoPurchaser.compensate(
                        userId, universityId, item.getPrice()
                );
            } catch (RuntimeException compensateFailure){
                e.addSuppressed(compensateFailure);
                log.error("로고 구매 보상 실패: userId={}, universityId={}, price={}, idempotencyKey={}",
                        userId, universityId, item.getPrice(), idempotencyKey, compensateFailure);
            }
            throw e;
        }

        return new ItemPurchaseResult(
                userItem.getId(),
                item,
                userItem.getPrice(),
                userItem.getExpiredAt(),
                outcome,
                0
        );
    }
}
