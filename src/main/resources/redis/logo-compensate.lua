#!lua
-- KEYS[1] rank:univ:{universityId}:user    KEYS[2] dirty:user   KEYS[3] purchase:{userId}:{idempotencyKey}
-- ARGV[1] userId   ARGV[2] price
-- 로고 아이템 구매 시 기여도 복구
local amount = tonumber(ARGV[2])
redis.call('ZINCRBY', KEYS[1], amount, ARGV[1])
redis.call('SADD', KEYS[2], ARGV[1])
redis.call('DEL', KEYS[3])
