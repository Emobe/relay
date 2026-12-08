// An organisation's simulated clock (ADR 0005, C1). The clock is anchored at a
// simulated instant taken at a wall instant, and runs at a whole-number speed
// from there. Everything that asks "what time is it" for an org asks this, so
// the worker, a catch-up and every screen agree on the time.

export const MIN_SPEED = 1;
export const MAX_SPEED = 60;

export interface ClockAnchor {
  anchorSimAt: Date;
  anchorWallAt: Date;
  speed: number;
}

// Simulated now = anchor + (wall now - anchor wall time) x speed.
export function simulatedAt(clock: ClockAnchor, wallNow: Date): Date {
  const elapsed = wallNow.getTime() - clock.anchorWallAt.getTime();
  return new Date(clock.anchorSimAt.getTime() + elapsed * clock.speed);
}
