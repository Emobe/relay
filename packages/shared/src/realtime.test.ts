import { describe, expect, test } from "bun:test";
import { parseRealtimeMessage } from "./realtime.ts";

const sentAt = "2026-11-30T09:00:00.000Z";

describe("parseRealtimeMessage", () => {
  test("parses a heartbeat", () => {
    const raw = JSON.stringify({ event: "heartbeat", data: { sentAt } });
    expect(parseRealtimeMessage(raw)).toEqual({ event: "heartbeat", data: { sentAt } });
  });

  test("strips fields the schema does not list", () => {
    const raw = JSON.stringify({ event: "heartbeat", data: { sentAt, orgId: "x" }, extra: 1 });
    expect(parseRealtimeMessage(raw)).toEqual({ event: "heartbeat", data: { sentAt } });
  });

  test("rejects invalid JSON, unknown events and bad data", () => {
    expect(parseRealtimeMessage("not json")).toBeUndefined();
    const other = JSON.stringify({ event: "other", data: { sentAt } });
    expect(parseRealtimeMessage(other)).toBeUndefined();
    expect(
      parseRealtimeMessage(JSON.stringify({ event: "heartbeat", data: { sentAt: "soon" } })),
    ).toBeUndefined();
  });
});
