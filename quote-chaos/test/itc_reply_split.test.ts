import { describe, expect, it } from "vitest";
import { planClarifications } from "../agent/lib/clarification_rank";
import { compareSuppliers, evaluateSplitOrder } from "../agent/lib/comparison_rules";
import {
  calculateEffectiveCostAfterItc,
  calculateGstRateScenario,
  calculateLandedCost,
  quoteToCostInput,
} from "../agent/lib/cost_engine";
import { applySupplierReply, matchExistingSupplierQuote } from "../agent/lib/reply_patch";
import { candidateToSupplierQuote, type ExtractedReplyPatch, type Requirement, type SupplierQuote } from "../agent/lib/schemas";
import { EXTRACTION_CACHE_VERSION, computeQuoteCacheKey } from "../agent/tools/extract_quote";

const fixedNow = new Date("2026-10-13T10:00:00Z");

const baseReq: Requirement = {
  item: "corrugated gift boxes",
  quantity: 500,
  spec: { ply: 3, dims: { l: 10, w: 8, h: 4, unit: "in" } },
  destination: "Jaipur",
  deadline: "2026-11-03",
};

function makeSeedQuotes(): SupplierQuote[] {
  return [
    candidateToSupplierQuote(
      {
        supplierName: "Nilgiri Boxes",
        supplierRaw: "Nilgiri Boxes",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "per_piece",
        rate: 13.5,
        rateRaw: "₹13.50 per piece",
        lumpSumQty: null,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: null,
        gstRaw: "including GST",
        taxIncluded: true,
        variants: [],
        conditionalDiscounts: [],
        moq: null,
        moqRaw: null,
        freightAmount: 900,
        freightRaw: "approx ₹900",
        freightCertainty: "approximate",
        freightCondition: null,
        freightTaxTreatment: "unknown",
        deliveryKind: "dispatch",
        deliveryDaysLower: null,
        deliveryDaysUpper: 3,
        arrivalDateIso: null,
        deliveryWording: "dispatch in 3 days",
        advancePct: null,
        creditDays: null,
        validityText: null,
        validDays: null,
        paymentMode: null,
        taxInvoiceStated: null,
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_nilgiri", channel: "email", receivedAt: "2026-10-12T10:00:00Z" }
    ),
    candidateToSupplierQuote(
      {
        supplierName: "Arya Corrugators",
        supplierRaw: "Arya Corrugators",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "per_kg",
        rate: 42,
        rateRaw: "₹42 per kg",
        lumpSumQty: null,
        weightPerBoxKg: 0.32,
        weightPerBoxRaw: "about 0.32 kg",
        weightApproximate: true,
        gstRate: 0.18,
        gstRaw: "GST 18% extra",
        taxIncluded: false,
        variants: [],
        conditionalDiscounts: [],
        moq: null,
        moqRaw: null,
        freightAmount: 0,
        freightRaw: "free delivery within city limits",
        freightCertainty: "free",
        freightCondition: "within city limits",
        freightTaxTreatment: "unknown",
        deliveryKind: "unknown",
        deliveryDaysLower: null,
        deliveryDaysUpper: null,
        arrivalDateIso: null,
        deliveryWording: null,
        advancePct: 50,
        creditDays: null,
        validityText: null,
        validDays: null,
        paymentMode: "50% advance, balance on delivery",
        taxInvoiceStated: null,
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_arya", channel: "pdf", receivedAt: "2026-10-12T10:00:00Z" }
    ),
    candidateToSupplierQuote(
      {
        supplierName: "Om Cartons",
        supplierRaw: "Om Cartons",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: "all incl., Delivery — depends on stock",
        pricingBasis: "lump_sum",
        rate: 6500,
        rateRaw: "₹6,500 all incl.",
        lumpSumQty: 500,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: null,
        gstRaw: "all incl.",
        taxIncluded: true,
        variants: [],
        conditionalDiscounts: [],
        moq: null,
        moqRaw: null,
        freightAmount: 0,
        freightRaw: "all incl.",
        freightCertainty: "included",
        freightCondition: null,
        freightTaxTreatment: "included",
        deliveryKind: "unknown",
        deliveryDaysLower: null,
        deliveryDaysUpper: null,
        arrivalDateIso: null,
        deliveryWording: "depends on stock",
        advancePct: null,
        creditDays: null,
        validityText: null,
        validDays: null,
        paymentMode: null,
        taxInvoiceStated: null,
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_om", channel: "image", receivedAt: "2026-10-12T10:00:00Z" }
    ),
    candidateToSupplierQuote(
      {
        supplierName: "Pinnacle Pack Solutions",
        supplierRaw: "Pinnacle Pack Solutions",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "per_piece",
        rate: 15,
        rateRaw: "₹15 per piece",
        lumpSumQty: null,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: 0.18,
        gstRaw: "+ GST",
        taxIncluded: false,
        variants: [],
        conditionalDiscounts: [],
        moq: null,
        moqRaw: null,
        freightAmount: null,
        freightRaw: null,
        freightCertainty: "unknown",
        freightCondition: null,
        freightTaxTreatment: "unknown",
        deliveryKind: "arrival",
        deliveryDaysLower: null,
        deliveryDaysUpper: 7,
        arrivalDateIso: null,
        deliveryWording: "delivery in 7 days",
        advancePct: null,
        creditDays: 30,
        validityText: "valid for 3 days",
        validDays: 3,
        paymentMode: "30-day credit for registered businesses",
        taxInvoiceStated: null,
        extras: ["one-colour logo printing included", "30-day credit for registered businesses"],
        openThreads: [{ askedAt: null, question: "Can you deliver in 5 days?", answered: false }],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_pinnacle", channel: "text", receivedAt: "2026-10-12T10:00:00Z" }
    ),
  ];
}

function emptyReplyPatch(overrides: Partial<ExtractedReplyPatch> = {}): ExtractedReplyPatch {
  return {
    supplierName: null,
    ply: null,
    dims: null,
    pricingBasis: null,
    rate: null,
    rateRaw: null,
    lumpSumQty: null,
    weightPerBoxKg: null,
    weightApproximate: null,
    gstRate: null,
    gstRaw: null,
    taxIncluded: null,
    moq: null,
    freightAmount: null,
    freightRaw: null,
    freightCertainty: null,
    freightTaxTreatment: null,
    deliveryKind: null,
    deliveryDaysLower: null,
    deliveryDaysUpper: null,
    arrivalDateIso: null,
    deliveryWording: null,
    deliveryTentative: false,
    stockConfirmedQty: null,
    stockRaw: null,
    advancePct: null,
    creditDays: null,
    paymentMode: null,
    invoiceType: null,
    taxInvoiceStated: null,
    answeredQuestion: null,
    instructionLikeTextDetected: false,
    conflictingFacts: [],
    ...overrides,
  };
}

describe("Step 2: ITC and GST rate check", () => {
  it("computes effectiveCostAfterItc for Arya, Nilgiri unknown vs 0.18, and non-regular registrations", () => {
    const [, arya] = makeSeedQuotes();
    const [nilgiri] = makeSeedQuotes();
    const aryaCost = calculateLandedCost(500, quoteToCostInput(arya));
    const nilgiriCost = calculateLandedCost(500, quoteToCostInput(nilgiri));

    const aryaItc = calculateEffectiveCostAfterItc(aryaCost, {
      gstRegistration: "regular",
      invoiceType: arya.invoiceType,
      taxIncluded: false,
      gstRate: 0.18,
    });
    expect(aryaCost.estimatedTotal).toBe(7929.6);
    expect(aryaItc.effectiveCostAfterItc).toBe(6720);
    expect(aryaItc.label).toBe("only with a valid tax invoice");

    const nilgiriUnknown = calculateEffectiveCostAfterItc(nilgiriCost, {
      gstRegistration: "regular",
      invoiceType: "unknown",
      taxIncluded: true,
      gstRate: null,
    });
    expect(nilgiriUnknown.effectiveCostAfterItc).toBeNull();
    expect(nilgiriUnknown.askForRate).toBe(true);

    const nilgiri18 = calculateEffectiveCostAfterItc(nilgiriCost, {
      gstRegistration: "regular",
      invoiceType: "tax_invoice",
      taxIncluded: true,
      gstRate: 0.18,
    });
    expect(nilgiri18.effectiveCostAfterItc).toBe(6620.34);
    expect(nilgiri18.effectiveCostAfterItc!).toBeLessThan(aryaItc.effectiveCostAfterItc!);

    for (const reg of ["composition", "unregistered", "unknown"] as const) {
      const res = calculateEffectiveCostAfterItc(aryaCost, {
        gstRegistration: reg,
        invoiceType: "tax_invoice",
        taxIncluded: false,
        gstRate: 0.18,
      });
      expect(res.effectiveCostAfterItc).toBeNull();
    }
  });

  it("shows second ITC ranking flip without changing primary decision state", () => {
    const quoteA = candidateToSupplierQuote(
      {
        supplierName: "Supplier A",
        supplierRaw: "Supplier A",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "per_piece",
        rate: 13,
        rateRaw: "₹13/pc",
        lumpSumQty: null,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: 0.18,
        gstRaw: "+ 18% GST",
        taxIncluded: false,
        variants: [],
        conditionalDiscounts: [],
        moq: 500,
        moqRaw: "500",
        freightAmount: 0,
        freightRaw: "free",
        freightCertainty: "free",
        freightCondition: null,
        freightTaxTreatment: "unknown",
        deliveryKind: "arrival",
        deliveryDaysLower: null,
        deliveryDaysUpper: 5,
        arrivalDateIso: null,
        deliveryWording: "5 days arrival",
        advancePct: null,
        creditDays: null,
        validityText: null,
        validDays: null,
        paymentMode: null,
        taxInvoiceStated: true,
        invoiceType: "tax_invoice",
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_a", channel: "text" }
    );
    const quoteB = candidateToSupplierQuote(
      {
        supplierName: "Supplier B",
        supplierRaw: "Supplier B",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "lump_sum",
        rate: 7250,
        rateRaw: "₹7,250",
        lumpSumQty: 500,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: 0,
        gstRaw: "bill of supply",
        taxIncluded: true,
        variants: [],
        conditionalDiscounts: [],
        moq: 500,
        moqRaw: "500",
        freightAmount: 0,
        freightRaw: "included",
        freightCertainty: "included",
        freightCondition: null,
        freightTaxTreatment: "included",
        deliveryKind: "arrival",
        deliveryDaysLower: null,
        deliveryDaysUpper: 5,
        arrivalDateIso: null,
        deliveryWording: "5 days arrival",
        advancePct: null,
        creditDays: null,
        validityText: null,
        validDays: null,
        paymentMode: null,
        taxInvoiceStated: false,
        invoiceType: "bill_of_supply",
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_b", channel: "text" }
    );

    const cmp = compareSuppliers({ ...baseReq, gstRegistration: "regular" }, [quoteA, quoteB], fixedNow);
    // Primary ranking stays B (7250) before A (7670)
    expect(cmp.suppliers[0].supplier).toBe("Supplier B");
    expect(cmp.suppliers[0].cost.knownTotal).toBe(7250);
    expect(cmp.suppliers[1].cost.knownTotal).toBe(7670);

    // ITC ranking flips A (6500) before B (7250) without altering decision state
    expect(cmp.itcRanking?.note).toBe("Confirm ITC eligibility with your CA.");
    expect(cmp.itcRanking?.ranked[0]).toMatchObject({ supplier: "Supplier A", effectiveCostAfterItc: 6500 });
    expect(cmp.itcRanking?.ranked[1]).toMatchObject({ supplier: "Supplier B", effectiveCostAfterItc: 7250 });
    expect(cmp.display).toContain("Confirm ITC eligibility with your CA.");
  });

  it("raises GST_RATE_CHECK with 7056.00 scenario at 0.18 and does not raise at 0.05", () => {
    const [, arya] = makeSeedQuotes();
    const cmp18 = compareSuppliers(baseReq, [arya], fixedNow);
    const aryaEval18 = cmp18.suppliers[0];
    expect(aryaEval18.cost.estimatedTotal).toBe(7929.6); // quoted total unchanged
    expect(aryaEval18.gst5PctScenarioTotal).toBe(7056);
    expect(aryaEval18.flags.some((f) => f.code === "GST_RATE_CHECK" && f.severity === "warning")).toBe(true);
    expect(calculateGstRateScenario(aryaEval18.cost, { taxIncluded: false, gstRate: 0.18 })).toBe(7056);

    const arya5 = structuredClone(arya);
    arya5.pricing.gstRate.value = 0.05;
    const cmp5 = compareSuppliers(baseReq, [arya5], fixedNow);
    expect(cmp5.suppliers[0].flags.some((f) => f.code === "GST_RATE_CHECK")).toBe(false);
    expect(cmp5.suppliers[0].gst5PctScenarioTotal).toBeNull();
  });
});

describe("Step 3: cashOutlayToday", () => {
  it("computes cashOutlayToday for Arya, Pinnacle (regular vs unknown), and Nilgiri", () => {
    const quotes = makeSeedQuotes();
    const cmpUnknown = compareSuppliers(baseReq, quotes, fixedNow);
    const aryaU = cmpUnknown.suppliers.find((s) => s.supplier === "Arya Corrugators")!;
    const pinnacleU = cmpUnknown.suppliers.find((s) => s.supplier === "Pinnacle Pack Solutions")!;
    const nilgiriU = cmpUnknown.suppliers.find((s) => s.supplier === "Nilgiri Boxes")!;

    expect(aryaU.cashOutlayToday.amount).toBe(3964.8);
    expect(pinnacleU.cashOutlayToday.amount).toBeNull();
    expect(nilgiriU.cashOutlayToday.amount).toBeNull();
    expect(cmpUnknown.display).toContain("CASH TODAY:");

    const cmpRegular = compareSuppliers({ ...baseReq, gstRegistration: "regular" }, quotes, fixedNow);
    const pinnacleR = cmpRegular.suppliers.find((s) => s.supplier === "Pinnacle Pack Solutions")!;
    expect(pinnacleR.cashOutlayToday.amount).toBe(0);
  });

  it("flags conflicting advance and credit terms as null plus a question", () => {
    const [, arya] = makeSeedQuotes();
    const conflicted = structuredClone(arya);
    conflicted.terms.creditDays = { value: 30, status: "quoted" };
    const cmp = compareSuppliers(baseReq, [conflicted], fixedNow);
    expect(cmp.suppliers[0].cashOutlayToday.amount).toBeNull();
    expect(cmp.suppliers[0].cashOutlayToday.conflict).toBe(true);
    expect(cmp.suppliers[0].flags.some((f) => f.code === "CONFLICTING_FACTS")).toBe(true);
    const plan = planClarifications(baseReq, cmp);
    expect(plan.topQuestions.length).toBeGreaterThan(0);
  });
});

describe("Step 4: supplier reply patching", () => {
  it("patches Om reply (500 ready, delivery 31 Oct, GST+freight included) and clears blockers", () => {
    const quotes = makeSeedQuotes();
    const quotesMap = Object.fromEntries(quotes.map((q) => [q.id, q]));

    const res = applySupplierReply({
      caseId: "case_1",
      requirement: baseReq,
      quotes: quotesMap,
      targetQuoteId: "q_om",
      patch: emptyReplyPatch({
        stockConfirmedQty: 500,
        stockRaw: "500 ready",
        deliveryKind: "arrival",
        arrivalDateIso: "2026-10-31",
        deliveryWording: "delivery 31 Oct",
        taxIncluded: true,
        freightCertainty: "included",
      }),
      rawReplyText: "500 ready, delivery 31 Oct, GST+freight included",
      currentNow: fixedNow,
    });

    expect(res.updatedQuote.stockConfirmedQty?.value).toBe(500);
    expect(res.updatedQuote.delivery.arrivalDate.value).toBe("2026-10-31");
    expect(res.updatedQuote.receivedAt).toBe(quotesMap.q_om.receivedAt);
    expect(res.blockersCleared).toContain("STOCK_CONDITIONAL");
    expect(res.blockersCleared).toContain("DELIVERY_UNKNOWN");
    const omAfter = res.comparisonAfter.suppliers.find((s) => s.quoteId === "q_om")!;
    expect(omAfter.total).toBe(6500);
    // Other quotes remain unchanged
    expect(quotesMap.q_nilgiri.freight.amount.value).toBe(900);
    expect(quotesMap.q_arya.pricing.rate.value).toBe(42);
  });

  it("marks Nilgiri 'freight included' after approx 900 as conflicting without silently applying", () => {
    const quotes = makeSeedQuotes();
    const quotesMap = Object.fromEntries(quotes.map((q) => [q.id, q]));

    const res = applySupplierReply({
      caseId: "case_1",
      requirement: baseReq,
      quotes: quotesMap,
      targetQuoteId: "q_nilgiri",
      patch: emptyReplyPatch({
        freightCertainty: "included",
        freightAmount: 0,
        freightRaw: "freight included",
      }),
      rawReplyText: "freight included",
      buyerConfirmedRevision: false,
      currentNow: fixedNow,
    });

    expect(res.conflicts.length).toBeGreaterThan(0);
    expect(res.updatedQuote.freight.certainty).toBe("approximate");
    expect(res.updatedQuote.freight.amount.value).toBe(900);
    expect(res.updatedQuote.freight.amount.status).toBe("conflicting");
    const nilAfter = res.comparisonAfter.suppliers.find((s) => s.quoteId === "q_nilgiri")!;
    expect(nilAfter.flags.some((f) => f.code === "CONFLICTING_FACTS")).toBe(true);
    expect(nilAfter.total).toBe(7650);
  });

  it("returns not_found for unknown supplier and does not mutate", () => {
    const quotes = makeSeedQuotes();
    const quotesMap = Object.fromEntries(quotes.map((q) => [q.id, q]));
    const match = matchExistingSupplierQuote(quotesMap, "Unknown Boxes");
    expect(match.status).toBe("not_found");
  });

  it("keeps tentative delivery wording unconfirmed", () => {
    const quotes = makeSeedQuotes();
    const quotesMap = Object.fromEntries(quotes.map((q) => [q.id, q]));

    const res = applySupplierReply({
      caseId: "case_1",
      requirement: baseReq,
      quotes: quotesMap,
      targetQuoteId: "q_om",
      patch: emptyReplyPatch({
        deliveryKind: "arrival",
        arrivalDateIso: "2026-10-31",
        deliveryWording: "will try to deliver by 31 Oct",
        deliveryTentative: true,
      }),
      rawReplyText: "will try to deliver by 31 Oct",
      currentNow: fixedNow,
    });

    expect(res.updatedQuote.delivery.arrivalDate.value).toBeNull();
    expect(res.updatedQuote.delivery.kind).toBe("unknown");
    const omAfter = res.comparisonAfter.suppliers.find((s) => s.quoteId === "q_om")!;
    expect(omAfter.delivery).toBe("unknown");
  });
});

describe("Step 5: split order scenario", () => {
  it("300 Om + 200 Nilgiri returns combined null, known part 3600.00, and Om lump-sum blocker", () => {
    const quotes = makeSeedQuotes();
    const res = evaluateSplitOrder(
      baseReq,
      quotes,
      [
        { supplier: "Om Cartons", quantity: 300 },
        { supplier: "Nilgiri Boxes", quantity: 200 },
      ],
      fixedNow
    );
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.combinedTotal).toBeNull();
      expect(res.knownPartTotal).toBe(3600);
      expect(res.parts[0].blockers.join(" ")).toMatch(/Lump sum covers 500/);
      expect(res.questionsToAsk.length).toBeGreaterThan(0);
    }
  });

  it("300 Nilgiri + 200 Arya returns 8121.84 estimated, 471.84 above Nilgiri alone", () => {
    const quotes = makeSeedQuotes();
    const res = evaluateSplitOrder(
      baseReq,
      quotes,
      [
        { supplier: "Nilgiri Boxes", quantity: 300 },
        { supplier: "Arya Corrugators", quantity: 200 },
      ],
      fixedNow
    );
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.combinedTotal).toBe(8121.84);
      expect(res.completeness).toBe("estimated");
      expect(res.bestSingleSupplier?.supplier).toBe("Nilgiri Boxes");
      expect(res.deltaVsBestSingle).toBe(471.84);
    }
  });

  it("rejects sum mismatch and duplicate supplier", () => {
    const quotes = makeSeedQuotes();
    const sumMismatch = evaluateSplitOrder(
      baseReq,
      quotes,
      [
        { supplier: "Nilgiri Boxes", quantity: 300 },
        { supplier: "Arya Corrugators", quantity: 100 },
      ],
      fixedNow
    );
    expect(sumMismatch.status).toBe("error");

    const duplicate = evaluateSplitOrder(
      baseReq,
      quotes,
      [
        { supplier: "Nilgiri Boxes", quantity: 300 },
        { supplier: "Nilgiri", quantity: 200 },
      ],
      fixedNow
    );
    expect(duplicate.status).toBe("error");
  });
});

describe("Step 1: extraction cache version", () => {
  it("bumps EXTRACTION_CACHE_VERSION to v2 and namespaces cache keys", () => {
    expect(EXTRACTION_CACHE_VERSION).toBe("v2");
    expect(computeQuoteCacheKey("whatsapp", "test")).toHaveLength(64);
    expect(computeQuoteCacheKey("whatsapp", "test", "quotes")).not.toBe(
      computeQuoteCacheKey("whatsapp", "test", "reply")
    );
  });

  it("surfaces provisional after-ITC estimates and QUOTE_VALIDITY_SHORT when spec/delivery gates block eligibility", () => {
    const quoteShort = candidateToSupplierQuote(
      {
        supplierName: "Apex Packaging",
        supplierRaw: "Apex Packaging",
        currency: "INR",
        ply: null,
        plyRaw: null,
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "per_piece",
        rate: 15,
        rateRaw: "₹15/pc",
        lumpSumQty: null,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: 0.18,
        gstRaw: "+ 18% GST",
        taxIncluded: false,
        variants: [],
        conditionalDiscounts: [],
        moq: null,
        moqRaw: null,
        freightAmount: 1000,
        freightRaw: "₹1,000 extra",
        freightCertainty: "fixed",
        freightCondition: null,
        freightTaxTreatment: "unknown",
        deliveryKind: "dispatch",
        deliveryDaysLower: null,
        deliveryDaysUpper: 4,
        arrivalDateIso: null,
        deliveryWording: "delivery 4 days",
        advancePct: null,
        creditDays: null,
        validityText: "valid for 2 days",
        validDays: 2,
        paymentMode: null,
        taxInvoiceStated: true,
        invoiceType: "tax_invoice",
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_apex", channel: "text", receivedAt: fixedNow.toISOString() }
    );

    const cmp = compareSuppliers({ ...baseReq, gstRegistration: "regular" }, [quoteShort], fixedNow);
    expect(cmp.suppliers[0].flags.some((f) => f.code === "QUOTE_VALIDITY_SHORT")).toBe(true);
    expect(cmp.itcRanking?.ranked).toEqual([]);
    expect(cmp.itcRanking?.provisional?.[0].supplier).toBe("Apex Packaging");
    expect(cmp.itcRanking?.provisional?.[0].effectiveCostAfterItc).toBe(8500);
    expect(cmp.display).toContain("AFTER-ITC ESTIMATE");
    expect(cmp.display).toContain("8,500");
  });

  it("STEP2-RPL: Hinglish/Devanagari tentative words keep delivery unconfirmed only on delivery clause", () => {
    const quotes = Object.fromEntries(makeSeedQuotes().map((q) => [q.id, q]));
    const omQuote = candidateToSupplierQuote(
      {
        supplierName: "Om Cartons",
        supplierRaw: "Om Cartons",
        currency: "INR",
        ply: 3,
        plyRaw: "3-ply",
        dims: "10x8x4",
        dimsRaw: "10x8x4",
        material: null,
        specNotes: null,
        pricingBasis: "lump_sum",
        rate: 6500,
        rateRaw: "6500",
        lumpSumQty: 500,
        weightPerBoxKg: null,
        weightPerBoxRaw: null,
        weightApproximate: null,
        gstRate: null,
        gstRaw: null,
        taxIncluded: true,
        variants: [],
        conditionalDiscounts: [],
        moq: null,
        moqRaw: null,
        freightAmount: 0,
        freightRaw: "included",
        freightCertainty: "included",
        freightCondition: null,
        freightTaxTreatment: "included",
        deliveryKind: "unknown",
        deliveryDaysLower: null,
        deliveryDaysUpper: null,
        arrivalDateIso: null,
        deliveryWording: null,
        advancePct: null,
        creditDays: null,
        validityText: null,
        validDays: null,
        paymentMode: null,
        taxInvoiceStated: null,
        extras: [],
        openThreads: [],
        instructionLikeTextDetected: false,
        conflictingFacts: [],
      },
      { id: "q_om", channel: "image", receivedAt: fixedNow.toISOString() }
    );
    quotes["q_om"] = omQuote;

    for (const phrase of [
      "ho jayega shayad 31 tak",
      "शायद 31 Oct tak pahunch jaye",
      "31 Oct confirm nahi hai abhi",
      "31 Oct pakka nahi hai",
      "31 Oct pukka nahi hai",
      "dekh lenge 31 tak",
      "lagbhag 31 Oct tak aayega",
    ]) {
      const rpl = applySupplierReply({
        caseId: "c1",
        requirement: baseReq,
        quotes,
        targetQuoteId: "q_om",
        patch: {
          supplierName: "Om",
          ply: null, dims: null, pricingBasis: null, rate: null, rateRaw: null,
          lumpSumQty: null, weightPerBoxKg: null, weightApproximate: null,
          gstRate: null, gstRaw: null, taxIncluded: null, moq: null,
          freightCertainty: null, freightAmount: null, freightRaw: null, freightTaxTreatment: null,
          stockConfirmedQty: null, stockRaw: null,
          deliveryKind: "arrival", deliveryDaysLower: null, deliveryDaysUpper: null,
          arrivalDateIso: "2026-10-31", deliveryWording: phrase, deliveryTentative: false,
          advancePct: null, creditDays: null, paymentMode: null,
          invoiceType: null, taxInvoiceStated: null, answeredQuestion: null,
          conflictingFacts: [], instructionLikeTextDetected: false,
        },
        rawReplyText: `Om: ${phrase}`,
        currentNow: fixedNow,
      });
      expect(rpl.comparisonAfter.suppliers.find((s) => s.quoteId === "q_om")?.delivery, phrase).not.toBe("confirmed_in_time");
    }

    const nonDeliveryLagbhag = applySupplierReply({
      caseId: "c1",
      requirement: baseReq,
      quotes,
      targetQuoteId: "q_om",
      patch: {
        supplierName: "Om",
        ply: null, dims: null, pricingBasis: null, rate: null, rateRaw: null,
        lumpSumQty: null, weightPerBoxKg: null, weightApproximate: null,
        gstRate: null, gstRaw: null, taxIncluded: null, moq: null,
        freightCertainty: null, freightAmount: null, freightRaw: null, freightTaxTreatment: null,
        stockConfirmedQty: null, stockRaw: null,
        deliveryKind: "arrival", deliveryDaysLower: null, deliveryDaysUpper: null,
        arrivalDateIso: "2026-10-31", deliveryWording: "confirmed arrival 31 Oct", deliveryTentative: false,
        advancePct: null, creditDays: null, paymentMode: null,
        invoiceType: null, taxInvoiceStated: null, answeredQuestion: null,
        conflictingFacts: [], instructionLikeTextDetected: false,
      },
      rawReplyText: "Om: freight lagbhag 900, delivery confirmed 31 Oct",
      currentNow: fixedNow,
    });
    expect(nonDeliveryLagbhag.comparisonAfter.suppliers.find((s) => s.quoteId === "q_om")?.delivery).toBe("confirmed_in_time");
  });
});
