import { describe, it, expect } from "vitest";
import { deliveryState, validityState } from "../agent/lib/deadline";

describe("deadline and validity checks", () => {
  const now = new Date("2026-10-13T10:00:00Z");
  const fiveDaysOut = new Date("2026-10-18T10:00:00Z");
  const twentyDaysOut = new Date("2026-11-02T10:00:00Z");

  it("TIME-01: dispatch in 3 days is never confirmed_in_time", () => {
    const state = deliveryState({
      now,
      deadline: twentyDaysOut,
      kind: "dispatch",
      days: 3,
    });
    expect(state).toBe("possible");
  });

  it("TIME-02: 7-day delivery misses 5-day deadline", () => {
    const state = deliveryState({
      now,
      deadline: fiveDaysOut,
      kind: "arrival",
      days: 7,
    });
    expect(state).toBe("late");
  });

  it("confirmed arrival date before deadline is confirmed_in_time", () => {
    const state = deliveryState({
      now,
      deadline: twentyDaysOut,
      kind: "arrival",
      arrivalDate: new Date("2026-10-25T10:00:00Z"),
    });
    expect(state).toBe("confirmed_in_time");
  });

  it("TIME-03: quote validity tracks valid, expiring, and expired", () => {
    const received = new Date("2026-10-11T10:00:00Z");
    expect(validityState(received, 3, new Date("2026-10-12T10:00:00Z"))).toBe("valid");
    expect(validityState(received, 3, new Date("2026-10-13T18:00:00Z"))).toBe("expiring");
    expect(validityState(received, 3, new Date("2026-10-15T10:00:00Z"))).toBe("expired");
  });
});
