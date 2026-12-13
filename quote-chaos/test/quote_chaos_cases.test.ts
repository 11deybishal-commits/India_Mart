import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { calculateLandedCost } from "../agent/lib/cost_engine";
import { deliveryState, validityState } from "../agent/lib/deadline";

const { cases: c } = JSON.parse(readFileSync(new URL("./quote_chaos_cases.json", import.meta.url), "utf8"));
const d = (s: string | null) => (s ? new Date(s) : null);

describe("eval pack: deterministic cases", () => {
  for (const t of c.filter((x: any) => x.run !== "agent")) {
    it(`${t.id} ${t.title}`, () => {
      const i = t.input;
      if (t.run === "engine") expect(calculateLandedCost(i.requiredQty, i.quote)).toMatchObject(t.expect);
      else if (t.run === "validity") expect(validityState(d(i.receivedAt), i.validDays, d(i.now)!)).toBe(t.expect);
      else expect(deliveryState({ now: d(i.now)!, deadline: d(i.deadline), kind: i.kind, days: i.days,
        minDays: i.minDays ?? undefined, arrivalDate: d(i.arrivalDate) })).toBe(t.expect);
    });
  }
});
