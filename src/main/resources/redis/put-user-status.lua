-- 회원 상태 캐시를 저장한다. 이미 더 새로운 버전이 있으면 덮지 않는다.
-- KEYS[1] 상태, KEYS[2] 상태 버전 / ARGV[1] 상태, ARGV[2] 버전, ARGV[3] TTL(ms)
-- 반환: 저장 뒤 캐시에 있는 상태
local current = redis.call('GET', KEYS[2])
if current and tonumber(current) > tonumber(ARGV[2]) then
  return redis.call('GET', KEYS[1])
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[3])
redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3])
return ARGV[1]
