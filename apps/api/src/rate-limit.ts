// A fixed-window counter per key, in this process's memory (ADR 0003). One
// hosted container runs the API, so one process sees every request; a second
// instance would need a shared store and an ADR.

export interface Limit {
  max: number;
  windowMs: number;
}

interface Window {
  count: number;
  resetAt: number;
}

// Past this many keys, expired windows are swept on the next hit, so memory
// stays bounded by the traffic of one window.
const SWEEP_AT = 1000;

export function createLimiter({ max, windowMs }: Limit, now: () => number = Date.now) {
  const windows = new Map<string, Window>();

  function sweep(at: number) {
    for (const [key, window] of windows) if (window.resetAt <= at) windows.delete(key);
  }

  return {
    // Counts one attempt for key. Returns undefined while it is within the
    // limit, or the whole seconds until the window resets once it is over.
    hit(key: string): number | undefined {
      const at = now();
      if (windows.size >= SWEEP_AT) sweep(at);
      const current = windows.get(key);
      if (current === undefined || current.resetAt <= at) {
        windows.set(key, { count: 1, resetAt: at + windowMs });
        return undefined;
      }
      current.count += 1;
      if (current.count <= max) return undefined;
      return Math.ceil((current.resetAt - at) / 1000);
    },
  };
}

export type Limiter = ReturnType<typeof createLimiter>;
