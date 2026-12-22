-- 로고 변경권을 크레딧이 아니라 기여도로 산다
-- 기존 마이그레이션은 수정하지 않는다 (위키: Flyway 마이그레이션 규칙)

-- 1. "기여도로 사는 건 물약뿐" 제약(V5)을 없앤다. 남아 있으면 아래 UPDATE가 실패한다
ALTER TABLE item DROP CONSTRAINT ck_item_type_pay_type;

-- 2. 결제 수단과 가격 변경. 로고는 종류별로 하나씩만 있다 (uk_item_logo_type)
UPDATE item SET pay_type = 'CONTRIBUTION', price = 100000 WHERE type = 'LOGO_PROFILE';
UPDATE item SET pay_type = 'CONTRIBUTION', price = 300000 WHERE type = 'LOGO_DEPARTMENT';
UPDATE item SET pay_type = 'CONTRIBUTION', price = 1000000 WHERE type = 'LOGO_UNIVERSITY';