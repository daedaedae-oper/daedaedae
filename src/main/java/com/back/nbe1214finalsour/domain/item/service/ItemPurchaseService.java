package com.back.nbe1214finalsour.domain.item.service;

import com.back.nbe1214finalsour.domain.item.entity.Item;
import com.back.nbe1214finalsour.domain.item.entity.ItemType;
import com.back.nbe1214finalsour.domain.item.image.*;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.UUID;

// 아이템 구매 진입점: 아이템 종류에 맞는 서비스로 위임
// 트랜잭션이 없다: 로고 이미지 업로드를 DB 트랜잭션 밖에서 구매보다 먼저 하기 위해서 (업로드 동안 DB 커넥션을 잡지 않음)
@Slf4j
@Service
@RequiredArgsConstructor
public class ItemPurchaseService {

    private static final String LOGO_KEY_PREFIX = "custom-logo/";

    private final ItemService itemService;
    private final LogoPurchaseService logoPurchaseService;
    private final ContributionPurchaseService contributionPurchaseService;
    private final LogoImageValidator logoImageValidator;
    private final ImageStorage imageStorage;
    private final LogoImageCompressor logoImageCompressor;

    // 아이템 구매
    public ItemPurchaseResult purchase(Long userId, Long universityId, Long departmentId, Long itemId, MultipartFile logoImage, UUID idempotencyKey) {

        // 캐시에서 아이템 목록
        List<Item> items = this.itemService.getItems();

        // 목록에 해당 Id의 아이템이 있는 지 확인 후 반환
        Item item = items.stream()
                .filter(itemInService -> itemInService.getId().equals(itemId))
                .findFirst()
                .orElseThrow(() -> new BusinessException(ErrorCode.ITEM_NOT_FOUND));    // 아이템이 리스트에 없으면 404

        // 물약
        if (item.getType() == ItemType.MULTIPLIER) {
            return this.contributionPurchaseService.purchase(userId, universityId, item, idempotencyKey);
        }

        // 로고 변경권 (학교·학과·개인)
        return purchaseLogo(userId, universityId, departmentId, item, logoImage, idempotencyKey);
    }

    // 검증 → 압축 → 업로드 → 기여도로 로고 구매. 구매가 실패하면(커밋 실패 포함) 올린 이미지를 지운다
    private ItemPurchaseResult purchaseLogo(Long userId, Long universityId, Long departmentId, Item item, MultipartFile logoImage, UUID idempotencyKey) {
        ImageType type = this.logoImageValidator.validate(logoImage);
        LogoImage image = logoImageCompressor.compress(logoImage, type);

        String key = LOGO_KEY_PREFIX + userId + "/" + UUID.randomUUID() + "." + image.type().getExtension();
        String logoImageUrl = this.imageStorage.upload(key, image.bytes(), image.type());

        try {
            return this.logoPurchaseService.purchase(userId, universityId, departmentId, item, logoImageUrl, idempotencyKey);
        } catch (RuntimeException e) {
            // S3는 DB 롤백에 묶이지 않으므로 직접 되돌린다
            deleteUploadedLogo(key, e);
            throw e;
        }
    }

    // 삭제까지 실패해도 원래 구매 실패 원인(예: 기여도 부족)을 덮지 않는다. 이 경우 S3에 파일만 남는다
    private void deleteUploadedLogo(String key, RuntimeException purchaseFailure) {
        try {
            this.imageStorage.delete(key);
        } catch (RuntimeException deleteFailure) {
            purchaseFailure.addSuppressed(deleteFailure);
            log.warn("로고 구매 실패 후 업로드한 이미지 삭제 실패: key={}", key, deleteFailure);
        }
    }
}