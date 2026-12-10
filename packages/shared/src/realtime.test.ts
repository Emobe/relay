import { describe, expect, test } from "bun:test";
import {
  ORG_CHANNEL_PATTERN,
  orgChannel,
  orgIdFromChannel,
  parseRealtimeMessage,
  SYSTEM_CHANNEL,
} from "./realtime.ts";

const sentAt = "2026-11-30T09:00:00.000Z";
const id = "11111111-1111-4111-8111-111111111111";
const orgId = "22222222-2222-4222-8222-222222222222";

describe("parseRealtimeMessage", () => {
  test("parses a heartbeat", () => {
    const raw = JSON.stringify({ event: "heartbeat", data: { sentAt } });
    expect(parseRealtimeMessage(raw)).toEqual({ event: "heartbeat", data: { sentAt } });
  });

  test("strips fields the schema does not list", () => {
    const raw = JSON.stringify({ event: "heartbeat", data: { sentAt, orgId: "x" }, extra: 1 });
    expect(parseRealtimeMessage(raw)).toEqual({ event: "heartbeat", data: { sentAt } });
  });

  test("parses job changes, keeping only each job's id and status", () => {
    const raw = JSON.stringify({
      event: "jobs",
      data: { simulatedAt: sentAt, orgId, jobs: [{ id, status: "delivered", orgId }] },
    });
    expect(parseRealtimeMessage(raw)).toEqual({
      event: "jobs",
      data: { simulatedAt: sentAt, jobs: [{ id, status: "delivered" }] },
    });
  });

  test("rejects invalid JSON, unknown events and bad data", () => {
    expect(parseRealtimeMessage("not json")).toBeUndefined();
    const other = JSON.stringify({ event: "other", data: { sentAt } });
    expect(parseRealtimeMessage(other)).toBeUndefined();
    expect(
      parseRealtimeMessage(JSON.stringify({ event: "heartbeat", data: { sentAt: "soon" } })),
    ).toBeUndefined();
    const badStatus = { simulatedAt: sentAt, jobs: [{ id, status: "lost" }] };
    expect(
      parseRealtimeMessage(JSON.stringify({ event: "jobs", data: badStatus })),
    ).toBeUndefined();
    const badId = { simulatedAt: sentAt, jobs: [{ id: "1", status: "failed" }] };
    expect(parseRealtimeMessage(JSON.stringify({ event: "jobs", data: badId }))).toBeUndefined();
  });
});

describe("org channels", () => {
  test("carry the org id in the name, and the pattern matches them", () => {
    expect(orgChannel(orgId)).toBe(`relay:org:${orgId}`);
    expect(ORG_CHANNEL_PATTERN).toBe("relay:org:*");
    expect(orgIdFromChannel(orgChannel(orgId))).toBe(orgId);
  });

  test("other channels have no org id", () => {
    expect(orgIdFromChannel(SYSTEM_CHANNEL)).toBeUndefined();
    expect(orgIdFromChannel("relay:org:")).toBeUndefined();
    expect(orgIdFromChannel("other:relay:org:x")).toBeUndefined();
  });
});
