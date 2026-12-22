#!lua
-- KEYS[1] rank:univ:{universityId}:user    KEY[2] dirty:user
-- ARGV[1] userId   ARGV[2] price
-- 반환: 로고 아이템 기여도 복구 후 잔액
local amount = tonumber(ARGV[2])
local remaining = redis.call('ZINCRBY', KEYS[1], amount, ARGV[1])
redis.call('SADD', KEYS[2], ARGV[1])
return tonumber(remaining)