import type { FailureReason } from "@relay/shared/jobs";
import { fakePerson, fakeSignature } from "./fake.ts";
import { createRandom, type Random } from "./random.ts";

// How one stop goes, keyed on the job's reference and the fixed seed (ADR
// 0005, K1). References are the same locally and hosted and across nightly
// reseeds, so the same job always ends the same way (PRODUCT.md).

// Of the jobs that reach the door, about 6% fail (PRODUCT.md).
export const FAILURE_RATE = 0.06;
const FAILURE_WEIGHTS: readonly [FailureReason, number][] = [
  ["no_one_home", 0.6],
  ["access_problem", 0.25],
  ["refused", 0.15],
];
// A delivery is signed for by the customer most of the time, otherwise by
// someone else at the address.
const SIGNED_BY_CUSTOMER = 0.7;

// The time a van spends at a stop. Planned gaps between stops include the
// nominal stop; a long stop holds the van up (PRODUCT.md, built-in delays).
export const NOMINAL_STOP_MINUTES = 3;
export const LONG_STOP_RATE = 0.03;
export const LONG_STOP_MINUTES = { min: 15, max: 30 };

export type Outcome =
  | { type: "deliver"; recipientName: string; signature: string }
  | { type: "fail"; reason: FailureReason };

export interface StopDraw {
  dwellMinutes: number;
  longStop: boolean;
  outcome: Outcome;
}

function failureReason(random: Random): FailureReason {
  let roll = random.next();
  for (const [reason, weight] of FAILURE_WEIGHTS) {
    roll -= weight;
    if (roll < 0) return reason;
  }
  return "no_one_home";
}

export function stopDraw(seed: string, reference: string, customerName: string): StopDraw {
  const random = createRandom(`${seed}:${reference}`);
  const longStop = random.chance(LONG_STOP_RATE);
  const dwellMinutes = longStop
    ? random.int(LONG_STOP_MINUTES.min, LONG_STOP_MINUTES.max)
    : NOMINAL_STOP_MINUTES;
  if (random.chance(FAILURE_RATE)) {
    return { dwellMinutes, longStop, outcome: { type: "fail", reason: failureReason(random) } };
  }
  const recipientName = random.chance(SIGNED_BY_CUSTOMER) ? customerName : fakePerson(random);
  return {
    dwellMinutes,
    longStop,
    outcome: { type: "deliver", recipientName, signature: fakeSignature(random) },
  };
}
