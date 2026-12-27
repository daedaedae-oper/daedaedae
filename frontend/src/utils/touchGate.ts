export const TOUCH_CLICK_DELAY_MS = 700;

/** Fingers that may tap at once. ClickActionGuard accepts the same number of simultaneous clicks. */
export const MAX_TOUCHES = 3;

/** Tracks accepted contacts separately from ignored contacts; an ignored fourth contact never starts a tap. */
export function createTouchGate() {
  const active = new Set<number>();
  let lastTouch = -Infinity;
  return {
    down(pointerId: number, now: number): boolean {
      lastTouch = now;
      if (active.has(pointerId) || active.size >= MAX_TOUCHES) return false;
      active.add(pointerId);
      return true;
    },
    release(pointerId: number) { active.delete(pointerId); },
    clear() { active.clear(); },
    shouldClick(pointerType: string | undefined, now: number): boolean {
      if (pointerType === 'touch') return false;
      if (pointerType) return true;
      return now - lastTouch >= TOUCH_CLICK_DELAY_MS;
    },
  };
}
