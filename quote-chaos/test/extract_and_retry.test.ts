import { beforeEach, describe, expect, it } from "vitest";
import { isTransientProviderError, pickVisionModel, withRateLimitBackoff } from "../agent/lib/models";
import type { ExtractedQuoteCandidate } from "../agent/lib/schemas";
import {
  clearExtractionCache,
  computeQuoteCacheKey,
  detectIntraQuoteRateConflict,
  extractQuotesBatch,
  getExtractionCacheSize,
  isNoPriceQuote,
  normalizeCandidatePostExtract,
  normalizeQuoteInputs,
} from "../agent/tools/extract_quote";
import { candidateToSupplierQuote } from "../agent/lib/schemas";

function makeCandidate(overrides: Partial<ExtractedQuoteCandidate> = {}): ExtractedQuoteCandidate {
  return {
    supplierName: "Test Supplier",
    supplierRaw: "Test Supplier",
    currency: "INR",
    ply: 3,
    plyRaw: "3-ply",
    dims: "10x8x4",
    dimsRaw: "10x8x4",
    material: null,
    specNotes: null,
    pricingBasis: "per_piece",
    rate: 14,
    rateRaw: "₹14/pc",
    lumpSumQty: null,
    weightPerBoxKg: null,
    weightPerBoxRaw: null,
    weightApproximate: null,
    gstRate: 0.18,
    gstRaw: "+ GST 18%",
    taxIncluded: false,
    variants: [],
    conditionalDiscounts: [],
    moq: null,
    moqRaw: null,
    freightAmount: 0,
    freightRaw: "free",
    freightCertainty: "free",
    freightCondition: null,
    freightTaxTreatment: "unknown",
    deliveryKind: "arrival",
    deliveryDaysLower: null,
    deliveryDaysUpper: 4,
    arrivalDateIso: null,
    deliveryWording: "4 days",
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
    ...overrides,
  };
}

describe("rate-limit exponential backoff", () => {
  it("retries 429/transient errors with 1s, 2s, 4s exponential backoff and succeeds", async () => {
    const delays: number[] = [];
    let calls = 0;

    const result = await withRateLimitBackoff(
      async () => {
        calls++;
        if (calls < 4) {
          throw Object.assign(new Error("429 Too Many Requests"), { status: 429 });
        }
        return "ok";
      },
      {
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      }
    );

    expect(result).toBe("ok");
    expect(calls).toBe(4);
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it("stops after max 3 retries when transient errors persist", async () => {
    const delays: number[] = [];
    let calls = 0;

    await expect(
      withRateLimitBackoff(
        async () => {
          calls++;
          throw Object.assign(new Error("503 Service Unavailable"), { statusCode: 503 });
        },
        {
          sleepFn: async (ms) => {
            delays.push(ms);
          },
        }
      )
    ).rejects.toThrow(/503/);

    expect(calls).toBe(4); // 1 initial + 3 retries
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it("fails fast without retrying on non-transient 4xx errors", async () => {
    const delays: number[] = [];
    let calls = 0;

    await expect(
      withRateLimitBackoff(
        async () => {
          calls++;
          throw Object.assign(new Error("400 Bad Request"), { status: 400 });
        },
        {
          sleepFn: async (ms) => {
            delays.push(ms);
          },
        }
      )
    ).rejects.toThrow(/400/);

    expect(calls).toBe(1);
    expect(delays).toEqual([]);
  });

  it("classifies transient vs non-transient provider errors accurately", () => {
    expect(isTransientProviderError({ status: 429 })).toBe(true);
    expect(isTransientProviderError({ statusCode: 502 })).toBe(true);
    expect(isTransientProviderError({ code: "ECONNRESET" })).toBe(true);
    expect(isTransientProviderError(new Error("Rate limit exceeded"))).toBe(true);

    expect(isTransientProviderError({ status: 401 })).toBe(false);
    expect(isTransientProviderError({ statusCode: 400 })).toBe(false);
    expect(isTransientProviderError(new Error("Invalid JSON schema"))).toBe(false);
  });
});

describe("extract_quote batching, concurrency, and SHA-256 cache", () => {
  beforeEach(() => {
    clearExtractionCache();
  });

  it("normalizes single quote, flat fields, and array inputs", () => {
    expect(
      normalizeQuoteInputs({
        rawText: "₹14/pc + GST",
        channel: "whatsapp",
        supplierHint: "Kaveri",
      })
    ).toHaveLength(1);

    expect(
      normalizeQuoteInputs({
        quote: { rawText: "₹13.50/pc incl GST", channel: "email" },
      })
    ).toHaveLength(1);

    expect(
      normalizeQuoteInputs({
        quotes: { rawText: "₹6,500 all incl", channel: "image" },
      })
    ).toHaveLength(1);

    expect(
      normalizeQuoteInputs({
        quotes: [
          { rawText: "Quote 1", channel: "whatsapp" },
          { rawText: "Quote 2", channel: "email" },
        ],
      })
    ).toHaveLength(2);
  });

  it("keys SHA-256 cache on (channel + rawText) and avoids duplicate LLM calls", async () => {
    const keyWa = computeQuoteCacheKey("whatsapp", "3 ply ₹14/pc + GST");
    const keyEmail = computeQuoteCacheKey("email", "3 ply ₹14/pc + GST");
    expect(keyWa).toHaveLength(64);
    expect(keyWa).not.toBe(keyEmail);

    let llmCalls = 0;
    const generateCandidate = async () => {
      llmCalls++;
      return makeCandidate({ supplierName: null });
    };

    const first = await extractQuotesBatch(
      [{ channel: "whatsapp", rawText: "3 ply ₹14/pc + GST", supplierHint: "Supplier A" }],
      { generateCandidate }
    );
    expect(llmCalls).toBe(1);
    expect(first.cacheHits).toBe(0);
    expect(first.extractedQuotes[0].supplier.value).toBe("Supplier A");
    expect(getExtractionCacheSize()).toBe(1);

    // Same channel + rawText with a different hint hits cache and preserves hint isolation
    const second = await extractQuotesBatch(
      [{ channel: "whatsapp", rawText: "3 ply ₹14/pc + GST", supplierHint: "Supplier B" }],
      { generateCandidate }
    );
    expect(llmCalls).toBe(1);
    expect(second.cacheHits).toBe(1);
    expect(second.extractedQuotes[0].supplier.value).toBe("Supplier B");

    // Different channel triggers a fresh extraction
    const third = await extractQuotesBatch(
      [{ channel: "email", rawText: "3 ply ₹14/pc + GST", supplierHint: "Supplier C" }],
      { generateCandidate }
    );
    expect(llmCalls).toBe(2);
    expect(third.cacheHits).toBe(0);
    expect(getExtractionCacheSize()).toBe(2);
  });

  it("caps concurrent extractions at 2 and preserves order", async () => {
    let active = 0;
    let maxActive = 0;

    const batch = Array.from({ length: 5 }, (_, idx) => ({
      channel: "text" as const,
      rawText: `Quote text #${idx + 1}: ₹${10 + idx}/pc`,
      supplierHint: `Supplier ${idx + 1}`,
    }));

    const res = await extractQuotesBatch(batch, {
      generateCandidate: async (_prompt, _attempt, q) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return makeCandidate({ supplierName: q.supplierHint ?? "Unknown" });
      },
    });

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(maxActive).toBe(2);
    expect(res.extractedQuotes.map((q) => q.supplier.value)).toEqual([
      "Supplier 1",
      "Supplier 2",
      "Supplier 3",
      "Supplier 4",
      "Supplier 5",
    ]);
  });

  it("deduplicates identical quotes within the same batch and retries transient 429s", async () => {
    const delays: number[] = [];
    let llmCalls = 0;

    const res = await extractQuotesBatch(
      [
        { channel: "whatsapp", rawText: "Same quote text", supplierHint: "First" },
        { channel: "whatsapp", rawText: "Same quote text", supplierHint: "Second" },
      ],
      {
        sleepFn: async (ms) => {
          delays.push(ms);
        },
        generateCandidate: async () => {
          llmCalls++;
          if (llmCalls === 1) {
            throw Object.assign(new Error("429 rate limit"), { status: 429 });
          }
          await new Promise((r) => setTimeout(r, 10));
          return makeCandidate({ supplierName: null });
        },
      }
    );

    expect(delays).toEqual([1000]);
    expect(llmCalls).toBe(2); // 1 initial 429 + 1 retry success; shared across both items
    expect(res.cacheHits).toBe(1);
    expect(res.extractedQuotes.map((q) => q.supplier.value)).toEqual(["First", "Second"]);
  });

  it("carries minDays when delivery range is stated and leaves it unset otherwise", async () => {
    const res = await extractQuotesBatch(
      [
        { channel: "whatsapp", rawText: "Delivery 4-5 din", supplierHint: "Range Co" },
        { channel: "email", rawText: "Delivery 3 days", supplierHint: "Exact Co" },
      ],
      {
        generateCandidate: async (_prompt, _attempt, q) =>
          q.supplierHint === "Range Co"
            ? makeCandidate({ deliveryKind: "arrival", deliveryDaysLower: 4, deliveryDaysUpper: 5 })
            : makeCandidate({ deliveryKind: "arrival", deliveryDaysLower: null, deliveryDaysUpper: 3 }),
      }
    );

    expect(res.extractedQuotes[0].delivery.minDays?.value).toBe(4);
    expect(res.extractedQuotes[0].delivery.dispatchDays.value).toBe(5);
    expect(res.extractedQuotes[1].delivery.minDays).toBeUndefined();
    expect(res.extractedQuotes[1].delivery.dispatchDays.value).toBe(3);
  });

  it("normalizes per-unit rates like ₹45/roll and detects intra-quote rate conflicts", async () => {
    const tapeCandidate = normalizeCandidatePostExtract(
      makeCandidate({
        pricingBasis: "unknown",
        rate: 45,
        rateRaw: "₹45/roll",
      }),
      "TapeMart quoted ₹45/roll + 18% GST"
    );
    expect(tapeCandidate.pricingBasis).toBe("per_piece");

    const vagueCandidate = normalizeCandidatePostExtract(
      makeCandidate({
        pricingBasis: "unknown",
        rate: 12,
        rateRaw: "12 rupaye",
      }),
      "Sharma: Bhaiya rate 12 rupaye hai, lekin agar 5-ply chahiye toh 19."
    );
    expect(vagueCandidate.pricingBasis).toBe("unknown");
    expect(vagueCandidate.conflictingFacts).toEqual([]);

    const conflictText =
      "Message 1 (Monday): 3-ply box rate ₹13/pc + 18% GST. Message 2 (Tuesday): Revised rate ₹14.50/pc + 18% GST.";
    expect(detectIntraQuoteRateConflict(conflictText)).toContain("₹13 vs ₹14.5");

    const res = await extractQuotesBatch(
      [{ channel: "text", rawText: conflictText, supplierHint: "Metro Boxes" }],
      {
        generateCandidate: async () =>
          makeCandidate({ supplierName: "Metro Boxes", rate: 14.5, rateRaw: "₹14.50/pc" }),
      }
    );
    expect(res.extractedQuotes[0].pricing.rate.status).toBe("conflicting");
    expect(res.extractedQuotes[0].flags.some((f) => f.startsWith("conflicting:"))).toBe(true);
  });

  it("validates image payloads, marks image quotes for buyer confirmation, and falls back on empty vision env", async () => {
    const prevVis = process.env.QC_VISION_MODEL;
    const prevAnalyst = process.env.QC_ANALYST_MODEL;
    const prevProv = process.env.QC_VISION_PROVIDER;
    try {
      process.env.QC_VISION_MODEL = "";
      process.env.QC_VISION_PROVIDER = "";
      process.env.QC_ANALYST_MODEL = "gemini-2.5-flash";
      const model = pickVisionModel();
      expect(typeof model === "object" && model !== null).toBe(true);
    } finally {
      if (prevVis === undefined) delete process.env.QC_VISION_MODEL;
      else process.env.QC_VISION_MODEL = prevVis;
      if (prevAnalyst === undefined) delete process.env.QC_ANALYST_MODEL;
      else process.env.QC_ANALYST_MODEL = prevAnalyst;
      if (prevProv === undefined) delete process.env.QC_VISION_PROVIDER;
      else process.env.QC_VISION_PROVIDER = prevProv;
    }

    expect(
      isTransientProviderError(
        Object.assign(new Error("Response stream ended without a finish reason."), {
          name: "AI_InvalidResponseDataError",
        })
      )
    ).toBe(true);

    // 1x1 valid PNG base64
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const imgRes = await extractQuotesBatch(
      [{ channel: "image", imageBase64: tinyPngBase64, supplierHint: "Slip Co" }],
      {
        generateCandidate: async () => makeCandidate({ supplierName: "Slip Co", rate: 14 }),
      }
    );
    expect(imgRes.extractedQuotes[0].channel).toBe("image");
    expect(imgRes.extractedQuotes[0].needsBuyerConfirmation).toBe(true);

    await expect(
      extractQuotesBatch([{ channel: "image", imageBase64: "bm90LWFuLWltYWdl" }])
    ).rejects.toThrow(/Unsupported image format/i);
  });

  it("STEP3: normalizes per-100/1000 rates, separates self-correction from live conflict, and detects no-price noise", () => {
    const per1000 = normalizeCandidatePostExtract(
      makeCandidate({ pricingBasis: "unknown", rate: 14500, rateRaw: "INR 14500 per 1000 boxes" }),
      "INR 14500 per 1000 boxes"
    );
    expect(per1000.pricingBasis).toBe("per_piece");
    expect(per1000.rate).toBe(14.5);
    expect(per1000.rateRaw).toBe("INR 14500 per 1000 boxes");

    const selfCorrected = normalizeCandidatePostExtract(
      makeCandidate({ rate: 15.8, rateRaw: "15.80", conflictingFacts: ["rate: 15 vs 15.80"] }),
      "rate 15... nahi nahi, 15 purana tha, ab 15.80 hai"
    );
    expect(selfCorrected.rate).toBe(15.8);
    expect(selfCorrected.conflictingFacts).toEqual([]);
    expect(selfCorrected.specNotes).toContain("15");

    const twoLive = detectIntraQuoteRateConflict("3 ply 16 rupaye. Note: box rate Rs 17.50/pc");
    expect(twoLive).toContain("₹16");
    expect(twoLive).toContain("₹17.5");

    const noiseQuote = candidateToSupplierQuote(
      makeCandidate({
        supplierName: null,
        pricingBasis: "unknown",
        rate: null,
        rateRaw: null,
        ply: null,
        plyRaw: null,
        dims: null,
        dimsRaw: null,
        freightCertainty: "unknown",
        freightAmount: null,
        freightRaw: null,
      }),
      { id: "q_noise", channel: "text" }
    );
    expect(isNoPriceQuote(noiseQuote)).toBe(true);
  });
});
