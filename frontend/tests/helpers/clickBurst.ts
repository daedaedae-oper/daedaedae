// clickBatcher groups clicks by when they happened: only those within 1s of the first share a request. On a busy
// machine a loop of 25 rendered clicks can take longer than that, so the batch splits (e.g. 24 + 1) and the test fails
// although the app is right. A burst freezes Date.now so its clicks share one instant however slowly they run.
// Import this before mounting: the batcher keeps the Date.now it finds when it is created.
const realNow = Date.now;
let frozenAt: number | null = null;
Date.now = () => frozenAt ?? realNow();

/** Runs `click` `count` times at one instant. It is synchronous: timers and the clock go on as usual afterwards. */
export function clickBurst(count: number, click: () => void): void {
  frozenAt = realNow();
  try {
    for (let i = 0; i < count; i++) click();
  } finally {
    frozenAt = null;
  }
}
