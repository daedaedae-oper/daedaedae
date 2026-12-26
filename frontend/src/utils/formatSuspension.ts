const format = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const MINUTE = 60_000;

/** When a suspension ends, in Korean time. Rounded up to the minute, so login already works at the time shown. */
export function formatSuspendedUntil(iso: string): string {
  return format.format(new Date(Math.ceil(Date.parse(iso) / MINUTE) * MINUTE));
}
