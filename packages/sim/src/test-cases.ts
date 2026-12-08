import { SEED } from "./random.ts";
import { vanPace } from "./van-day.ts";

// A registration the seed makes slow (or on time) on the given day, so tests
// name the case they need rather than a magic value.
export function registration(isSlow: boolean, day: string): string {
  for (let index = 0; ; index += 1) {
    const candidate = `VAN-${String(index)}`;
    if (vanPace(SEED, candidate, day) > 1 === isSlow) return candidate;
  }
}
