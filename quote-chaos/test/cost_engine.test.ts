import { describe, it, expect } from "vitest";
import { calculateLandedCost as calc } from "../agent/lib/cost_engine";

const none = { amount: null, certainty: "unknown" as const };

describe("cost engine baselines (500 boxes)", () => {
  it("COST-01 Nilgiri: GST included, approx freight", () => {
    const r = calc(500, {
      supplier: "Nilgiri",
      basis: "per_piece",
      rate: 13.5,
      gstRate: null,
      taxIncluded: true,
      moq: null,
      freight: { amount: 900, certainty: "approximate" },
    });
    expect(r.estimatedTotal).toBe(7650);
    expect(r.knownTotal).toBeNull();
    expect(r.taxAmount).toBe(0);
    expect(r.approximateFreight).toBe(900);
    expect(r.completeness).toBe("estimated");
  });

  it("COST-02 Arya: per-kg, GST extra, free delivery", () => {
    const r = calc(500, {
      supplier: "Arya",
      basis: "per_kg",
      rate: 42,
      weightPerBoxKg: 0.32,
      weightApproximate: true,
      gstRate: 0.18,
      taxIncluded: false,
      moq: null,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r.estimatedTotal).toBe(7929.6);
    expect(r.assumptions.join(" ")).toMatch(/approximate/);
  });

  it("COST-03 Kaveri: MOQ doubles outlay", () => {
    const r = calc(500, {
      supplier: "Kaveri",
      basis: "per_piece",
      rate: 14,
      gstRate: 0.18,
      taxIncluded: false,
      moq: 1000,
      freight: none,
    });
    expect(r.orderQty).toBe(1000);
    expect(r.surplusQty).toBe(500);
    expect(r.payableBeforeUnquoted).toBe(16520);
    expect(r.estimatedTotal).toBeNull();
    expect(r.cashOutlayPerRequiredBox).toBe(33.04);
    expect(r.purchaseCostPerBox).toBeNull();
    expect(r.completeness).toBe("partial");
  });

  it("COST-04 Om: lump sum, no extra GST", () => {
    const r = calc(500, {
      supplier: "Om",
      basis: "lump_sum",
      rate: 6500,
      lumpSumQty: 500,
      gstRate: null,
      taxIncluded: true,
      moq: null,
      freight: { amount: 0, certainty: "included" },
    });
    expect(r.knownTotal).toBe(6500);
    expect(r.purchaseCostPerBox).toBe(13);
    expect(r.taxAmount).toBe(0);
  });

  it("COST-05 Sharma: unknown tax/freight is NOT comparable", () => {
    const r = calc(500, {
      supplier: "Sharma",
      basis: "per_piece",
      rate: 12,
      gstRate: null,
      taxIncluded: null,
      moq: null,
      freight: none,
    });
    expect(r.comparable).toBe(false);
    expect(r.estimatedTotal).toBeNull();
    expect(r.preTaxSubtotal).toBe(6000);
    expect(r.blockers.length).toBeGreaterThanOrEqual(2);
  });

  it("Pinnacle: GST extra, freight unquoted", () => {
    const r = calc(500, {
      supplier: "Pinnacle",
      basis: "per_piece",
      rate: 15,
      gstRate: 0.18,
      taxIncluded: false,
      moq: null,
      freight: none,
    });
    expect(r.payableBeforeUnquoted).toBe(8850);
    expect(r.completeness).toBe("partial");
  });
});

describe("edge cases", () => {
  it("COST-06 need 1000 -> Kaveri surplus disappears", () => {
    const r = calc(1000, {
      supplier: "Kaveri",
      basis: "per_piece",
      rate: 14,
      gstRate: 0.18,
      taxIncluded: false,
      moq: 1000,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r.surplusQty).toBe(0);
    expect(r.knownTotal).toBe(16520);
    expect(r.purchaseCostPerBox).toBe(16.52);
    expect(r.cashOutlayPerRequiredBox).toBe(16.52);
  });

  it("COST-08 GST 5% / 12% extra calculates accurately", () => {
    const r5 = calc(500, {
      supplier: "A",
      basis: "per_piece",
      rate: 10,
      gstRate: 0.05,
      taxIncluded: false,
      moq: 500,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r5.taxAmount).toBe(250);
    expect(r5.knownTotal).toBe(5250);

    const r12 = calc(500, {
      supplier: "B",
      basis: "per_piece",
      rate: 10,
      gstRate: 0.12,
      taxIncluded: false,
      moq: 500,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r12.taxAmount).toBe(600);
    expect(r12.knownTotal).toBe(5600);
  });

  it("GST extra without rate -> blocker, no total", () => {
    const r = calc(500, {
      supplier: "X",
      basis: "per_piece",
      rate: 10,
      gstRate: null,
      taxIncluded: false,
      moq: null,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r.estimatedTotal).toBeNull();
    expect(r.blockers.join(" ")).toMatch(/GST/);
  });

  it("per-kg without weight -> no total", () => {
    const r = calc(500, {
      supplier: "X",
      basis: "per_kg",
      rate: 42,
      gstRate: 0.18,
      taxIncluded: false,
      moq: null,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r.preTaxSubtotal).toBeNull();
    expect(r.completeness).toBe("unknown");
  });

  it("lump sum covering different qty is blocked", () => {
    const r = calc(1000, {
      supplier: "Om",
      basis: "lump_sum",
      rate: 6500,
      lumpSumQty: 500,
      gstRate: null,
      taxIncluded: true,
      moq: null,
      freight: { amount: 0, certainty: "included" },
    });
    expect(r.comparable).toBe(false);
  });

  it("rounds half-up to paise", () => {
    const r = calc(3, {
      supplier: "X",
      basis: "per_piece",
      rate: 0.335,
      gstRate: 0,
      taxIncluded: false,
      moq: 3,
      freight: { amount: 0, certainty: "free" },
    });
    expect(r.knownTotal).toBe(1.01);
  });
});
