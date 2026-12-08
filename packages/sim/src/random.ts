// A seeded random number generator, so the seed and the simulation give the
// same data every time (invariant 5). Not for anything secret: tracking tokens
// and ids come from crypto instead.

// The fixed seed every stream starts from. Public on purpose: it only makes
// fake data reproducible.
export const SEED = "northline-couriers";

export interface Random {
  // A number in [0, 1).
  next(): number;
  // An integer from min to max, both included.
  int(min: number, max: number): number;
  // true with the given probability.
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
}

// FNV-1a: a 32-bit hash of the key, to start the generator.
function hash(key: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    value ^= key.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

// Mulberry32: small, fast and well spread, which is all fake data needs. Each
// key is its own stream, so one day's data does not shift when another's does.
export function createRandom(key: string): Random {
  let state = hash(key);
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (probability) => next() < probability,
    pick<T>(items: readonly T[]): T {
      const item = items[int(0, items.length - 1)];
      if (item === undefined) throw new RangeError("pick needs at least one item");
      return item;
    },
  };
}
