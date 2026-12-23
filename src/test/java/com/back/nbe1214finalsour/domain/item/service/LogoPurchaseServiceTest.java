package com.back.nbe1214finalsour.domain.item.service;

import com.back.nbe1214finalsour.domain.item.entity.Item;
import com.back.nbe1214finalsour.domain.item.entity.ItemType;
import com.back.nbe1214finalsour.domain.item.entity.PayType;
import com.back.nbe1214finalsour.domain.item.repository.RedisLogoPurchaser;
import com.back.nbe1214finalsour.domain.userItem.entity.UserItem;
import com.back.nbe1214finalsour.global.exception.BusinessException;
import com.back.nbe1214finalsour.global.exception.ErrorCode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.RedisSystemException;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.BDDMockito.willAnswer;
import static org.mockito.BDDMockito.willThrow;

@ExtendWith(MockitoExtension.class)
class LogoPurchaseServiceTest {

    @Mock
    private RedisLogoPurchaser redisLogoPurchaser;

    @Mock
    private LogoPurchaseTxService logoPurchaseTxService;

    @InjectMocks
    private LogoPurchaseService logoPurchaseService;

    private static final Long USER_ID = 1L;
    private static final Long UNIVERSITY_ID = 12L;
    private static final Long DEPARTMENT_ID = 34L;
    private static final long PRICE = 3900L;
    private static final UUID KEY = UUID.fromString("123e4567-e89b-12d3-a456-426614174000");
    private static final String LOGO_URL = "https://cdn.devcproject.cloud/custom-logo/1/abc.png";

    private static final Item UNIVERSITY_LOGO =
            new Item(3L, "학교 로고 변경권", "우리 학교 로고 변경", ItemType.LOGO_UNIVERSITY, PayType.CONTRIBUTION, PRICE, null, null);

    private ItemPurchaseResult purchase(String logoImageUrl) {
        return this.logoPurchaseService.purchase(USER_ID, UNIVERSITY_ID, DEPARTMENT_ID, UNIVERSITY_LOGO, logoImageUrl, KEY);
    }

    // DB 저장·로고 적용이 이 예외로 실패
    private void givenTxFails(RuntimeException failure) {
        willThrow(failure).given(this.logoPurchaseTxService)
                .recordUserItemAndApplyLogo(any(), eq(UNIVERSITY_LOGO), eq(UNIVERSITY_ID), eq(DEPARTMENT_ID));
    }

    @Test
    @DisplayName("로고 이미지 주소가 없으면 ITEM_LOGO_IMAGE_REQUIRED, 기여도를 차감하지 않는다")
    void purchase_logoImageRequired() {
        // when
        Throwable thrown = catchThrowable(() -> purchase(null));

        // then
        assertThat(thrown)
                .isInstanceOf(BusinessException.class)
                .extracting("errorCode")
                .isEqualTo(ErrorCode.ITEM_LOGO_IMAGE_REQUIRED);
        then(this.redisLogoPurchaser).shouldHaveNoInteractions();
    }

    @Test
    @DisplayName("기여도가 부족하면 ITEM_NOT_ENOUGH_SCORE, 구매 이력 저장과 로고 적용을 하지 않는다")
    void purchase_notEnoughScore() {
        // given
        given(this.redisLogoPurchaser.purchase(USER_ID, UNIVERSITY_ID, PRICE, KEY)).willReturn(-1L);

        // when
        Throwable thrown = catchThrowable(() -> purchase(LOGO_URL));

        // then
        assertThat(thrown)
                .isInstanceOf(BusinessException.class)
                .extracting("errorCode")
                .isEqualTo(ErrorCode.ITEM_NOT_ENOUGH_SCORE);
        then(this.logoPurchaseTxService).shouldHaveNoInteractions();
    }

    @Test
    @DisplayName("같은 멱등 키로 이미 산 요청이면 ITEM_DUPLICATE_PURCHASE, 구매 이력 저장과 로고 적용을 하지 않는다")
    void purchase_duplicateKey() {
        // given
        given(this.redisLogoPurchaser.purchase(USER_ID, UNIVERSITY_ID, PRICE, KEY)).willReturn(-2L);

        // when
        Throwable thrown = catchThrowable(() -> purchase(LOGO_URL));

        // then
        assertThat(thrown)
                .isInstanceOf(BusinessException.class)
                .extracting("errorCode")
                .isEqualTo(ErrorCode.ITEM_DUPLICATE_PURCHASE);
        then(this.logoPurchaseTxService).shouldHaveNoInteractions();
    }

    @Test
    @DisplayName("DB 저장이 실패하면 차감한 기여도를 복구하고 원래 예외를 다시 던진다")
    void purchase_compensatesWhenTxFails() {
        // given
        given(this.redisLogoPurchaser.purchase(USER_ID, UNIVERSITY_ID, PRICE, KEY)).willReturn(1100L);
        DataIntegrityViolationException failure = new DataIntegrityViolationException("user_item 저장 실패");
        givenTxFails(failure);

        // when
        Throwable thrown = catchThrowable(() -> purchase(LOGO_URL));

        // then
        assertThat(thrown).isSameAs(failure);
        then(this.redisLogoPurchaser).should().compensate(USER_ID, UNIVERSITY_ID, PRICE, KEY);
    }

    @Test
    @DisplayName("복구까지 실패해도 던지는 예외는 원래 저장 실패 예외이고, 복구 예외는 suppressed로 남긴다")
    void purchase_compensateAlsoFails_keepsOriginalFailure() {
        // given
        given(this.redisLogoPurchaser.purchase(USER_ID, UNIVERSITY_ID, PRICE, KEY)).willReturn(1100L);
        DataIntegrityViolationException failure = new DataIntegrityViolationException("user_item 저장 실패");
        givenTxFails(failure);
        RedisSystemException compensateFailure = new RedisSystemException("복구 Lua 실패", new RuntimeException("Redis 연결 끊김"));
        willThrow(compensateFailure).given(this.redisLogoPurchaser).compensate(USER_ID, UNIVERSITY_ID, PRICE, KEY);

        // when
        Throwable thrown = catchThrowable(() -> purchase(LOGO_URL));

        // then
        assertThat(thrown).isSameAs(failure);
        assertThat(thrown.getSuppressed()).containsExactly(compensateFailure);
    }

    @Test
    @DisplayName("로고 구매 결과로 구매 이력 ID·아이템·가격·차감 후 기여도를 반환하고, 영구라 만료 시각은 없다")
    void purchase_returnsResult() {
        // given
        given(this.redisLogoPurchaser.purchase(USER_ID, UNIVERSITY_ID, PRICE, KEY)).willReturn(1100L);
        // IDENTITY 저장 시 DB가 같은 객체에 id를 채워 주는 것을 흉내
        willAnswer(invocation -> {
            UserItem userItem = invocation.getArgument(0);
            ReflectionTestUtils.setField(userItem, "id", 7001L);
            return null;
        }).given(this.logoPurchaseTxService)
                .recordUserItemAndApplyLogo(any(), eq(UNIVERSITY_LOGO), eq(UNIVERSITY_ID), eq(DEPARTMENT_ID));

        // when
        ItemPurchaseResult result = purchase(LOGO_URL);

        // then
        assertThat(result.userItemId()).isEqualTo(7001L);
        assertThat(result.item()).isSameAs(UNIVERSITY_LOGO);
        assertThat(result.price()).isEqualTo(PRICE);
        assertThat(result.expiredAt()).isNull();
        assertThat(result.myContribScore()).isEqualTo(1100L);
    }
}