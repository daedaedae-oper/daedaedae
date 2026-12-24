-- 결제와 크레딧을 없앤다. 로고 변경권은 V28부터 기여도로 산다

-- 1. 테이블. credit_history가 payment와 user_item을 참조하므로 먼저 지운다
DROP TABLE credit_history;
DROP TABLE payment;

-- credit_history의 복합 FK만 쓰던 유니크 제약
ALTER TABLE user_item DROP CONSTRAINT uk_user_item_id_user;

-- 2. 회원의 크레딧 잔액
ALTER TABLE users DROP CONSTRAINT ck_users_credit_balance;
ALTER TABLE users DROP COLUMN credit_balance;

-- 3. 구매 수단은 기여도만 남는다
ALTER TABLE item DROP CONSTRAINT ck_item_credit_price;
ALTER TABLE item DROP CONSTRAINT ck_item_pay_type;
ALTER TABLE item ADD CONSTRAINT ck_item_pay_type CHECK (pay_type = 'CONTRIBUTION');

COMMENT ON COLUMN item.pay_type IS '구매 수단 (CONTRIBUTION = 기여도)';
COMMENT ON COLUMN item.price IS '가격 (기여도)';
COMMENT ON TABLE user_item IS '아이템 구매 이력. 구매 1건 = 1행';