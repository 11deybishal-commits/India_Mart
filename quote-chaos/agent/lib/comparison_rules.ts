import Decimal from "decimal.js";
import { now } from "./clock";
import {
  calculateEffectiveCostAfterItc,
  calculateGstRateScenario,
  calculateLandedCost,
  formatInr,
  quoteToCostInput,
  type CostResult,
  type ItcResult,
} from "./cost_engine";
import { deliveryState, parseDateOrNull, toIstDateString, validityState, type DeliveryState, type ValidityState } from "./deadline";
import type { Requirement, SupplierQuote } from "./schemas";

export type FlagCode =
  | "SPEC_MISMATCH"
  | "SPEC_UNKNOWN"
  | "DIMS_CONVERTED"
  | "MOQ_EXCEEDS_NEED"
  | "TAX_UNKNOWN"
  | "GST_RATE_CHECK"
  | "FREIGHT_UNQUOTED"
  | "FREIGHT_APPROX"
  | "FREIGHT_TAX_UNKNOWN"
  | "SCOPE_VAGUE"
  | "STOCK_CONDITIONAL"
  | "DISPATCH_NOT_DELIVERY"
  | "DELIVERY_UNKNOWN"
  | "DEADLINE_AT_RISK"
  | "DEADLINE_MISSED"
  | "QUOTE_EXPIRING"
  | "QUOTE_VALIDITY_SHORT"
  | "QUOTE_EXPIRED"
  | "ADVANCE_PAYMENT"
  | "OPEN_QUESTION_PENDING"
  | "INSTRUCTION_LIKE_TEXT"
  | "PRICE_OUTLIER"
  | "CASH_DISCOUNT_INVOICE_RISK"
  | "CONFLICTING_FACTS"
  | "NON_INR_CURRENCY"
  | "NEEDS_BUYER_CONFIRMATION"
  | "WEIGHT_APPROXIMATE";

export interface ValidationFlag {
  code: FlagCode;
  severity: "blocker" | "warning" | "info";
  reason: string;
  evidenceRef?: string;
}

export interface SupplierGates {
  spec: "match" | "mismatch" | "unknown";
  quantity: "fits" | "surplus" | "unknown";
  delivery: DeliveryState;
  costCompleteness: CostResult["completeness"];
  validity: ValidityState;
  trust: "unverified" | "documented";
}

export interface CashOutlayToday {
  amount: number | null;
  note: string | null;
  conflict: boolean;
}

export interface EvaluatedSupplier {
  quoteId: string;
  supplier: string;
  quote: SupplierQuote;
  cost: CostResult;
  itc: ItcResult;
  gst5PctScenarioTotal: number | null;
  cashOutlayToday: CashOutlayToday;
  flags: ValidationFlag[];
  gates: SupplierGates;
  eligibleForRanking: boolean;
  displayLine: string;
}

export type DecisionOutcome =
  | "CLARIFICATION_FIRST"
  | "CONDITIONAL_RECOMMENDATION"
  | "RECOMMEND"
  | "PRESENT_OPTIONS";

export interface BreakEvenNote {
  cheaperSupplier: string;
  cheaperTotal: number;
  runnerUpSupplier: string;
  runnerUpTotal: number;
  headroom: number;
  explanation: string;
}

export interface ItcRankingSummary {
  note: string;
  ranked: { supplier: string; effectiveCostAfterItc: number; label: string | null }[];
  unavailable: { supplier: string; reason: string }[];
  provisional?: { supplier: string; effectiveCostAfterItc: number; label: string | null; note: string | null }[];
}

export interface ComparisonResult {
  requiredQty: number;
  decision: DecisionOutcome;
  verdict: string;
  why: string[];
  firstCall: string | null;
  backup: string | null;
  lowestStated: { supplier: string; amount: number; note: string } | null;
  lowestComparableLanded: { supplier: string; amount: number; completeness: string } | null;
  lowestRiskEligible: { supplier: string; amount: number | null; delivery: DeliveryState } | null;
  conditionalOptions: { supplier: string; blockers: string[] }[];
  breakEven: BreakEvenNote | null;
  itcRanking: ItcRankingSummary | null;
  suppliers: EvaluatedSupplier[];
  display: string;
}

export interface ParsedDims {
  l: number;
  w: number;
  h: number;
  unit: "in" | "cm" | "mm";
  inches: [number, number, number];
}

export function parseDimensionsString(raw?: string | null): ParsedDims | null {
  if (!raw) return null;
  const m = raw.match(
    /(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(cm|mm|in|inch|inches|")?/i
  );
  if (!m) return null;
  const l = Number(m[1]);
  const w = Number(m[2]);
  const h = Number(m[3]);
  if (!Number.isFinite(l) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  const uRaw = (m[4] ?? "in").toLowerCase();
  const unit: "in" | "cm" | "mm" = uRaw === "cm" ? "cm" : uRaw === "mm" ? "mm" : "in";
  const div = unit === "cm" ? 2.54 : unit === "mm" ? 25.4 : 1;
  const inches: [number, number, number] = [
    Number((l / div).toFixed(2)),
    Number((w / div).toFixed(2)),
    Number((h / div).toFixed(2)),
  ];
  return { l, w, h, unit, inches };
}

export function validateQuote(
  req: Requirement,
  q: SupplierQuote,
  cost: CostResult,
  currentNow: Date = now()
): ValidationFlag[] {
  const flags: ValidationFlag[] = [];
  const wording = (q.delivery.wording.value ?? q.delivery.wording.raw ?? "").toLowerCase();
  const notes = (q.spec.notes.value ?? q.spec.notes.raw ?? "").toLowerCase();
  const rateRaw = (q.pricing.rate.raw ?? "").toLowerCase();

  // 1. Prompt injection / instruction-like text
  if (q.flags.some((f) => f.includes("instruction-like"))) {
    flags.push({
      code: "INSTRUCTION_LIKE_TEXT",
      severity: "warning",
      reason: "Quote contained instruction-like text; treated as untrusted data and ignored.",
    });
  }

  // 2. Non-INR currency / FOB incoterm
  const hasFob = /\bFOB\b/i.test(`${q.spec.notes.raw ?? ""} ${q.spec.notes.value ?? ""} ${(q.extras.value ?? []).join(" ")} ${q.pricing.rate.raw ?? ""}`);
  if (q.currency !== "INR" || q.flags.some((f) => f.includes("non-INR"))) {
    flags.push({
      code: "NON_INR_CURRENCY",
      severity: "blocker",
      reason: `Non-INR currency (${q.currency})${hasFob ? " and FOB terms" : ""} detected; never auto-convert — ask supplier for an INR delivered price.`,
    });
  }

  // 3. Conflicting facts
  const hasFieldConflict =
    q.pricing.rate.status === "conflicting" ||
    q.pricing.taxIncluded.status === "conflicting" ||
    q.freight.amount.status === "conflicting" ||
    q.moq.status === "conflicting" ||
    q.spec.ply.status === "conflicting" ||
    q.delivery.arrivalDate.status === "conflicting" ||
    ((q.terms.advancePct.value ?? 0) > 0 && (q.terms.creditDays.value ?? 0) > 0);
  if (hasFieldConflict || q.flags.some((f) => f.startsWith("conflicting:"))) {
    flags.push({
      code: "CONFLICTING_FACTS",
      severity: "blocker",
      reason: "Conflicting prices or terms found in quote; confirm which applies.",
    });
  }

  // 4. Price outlier
  if (q.flags.some((f) => f.includes("price outlier"))) {
    flags.push({
      code: "PRICE_OUTLIER",
      severity: "warning",
      reason: "Per-piece rate looks unusually high; verify if it is per-100 or lump-sum.",
    });
  }

  // 5. Spec check (ply & dimensions)
  if (req.spec.ply != null) {
    if (q.spec.ply.value == null) {
      const hasVariant = (q.pricing.variants?.length ?? 0) > 0;
      flags.push({
        code: "SPEC_UNKNOWN",
        severity: "blocker",
        reason: hasVariant
          ? `Main rate does not state ply (variants listed: ${q.pricing.variants!.map((v) => `${v.spec} at ${formatInr(v.rate)}`).join(", ")}). Confirm ${req.spec.ply}-ply spec.`
          : `Ply not stated; confirm this quote is for ${req.spec.ply}-ply.`,
        evidenceRef: q.spec.ply.raw ?? q.pricing.rate.raw,
      });
    } else if (q.spec.ply.value !== req.spec.ply) {
      flags.push({
        code: "SPEC_MISMATCH",
        severity: "blocker",
        reason: `Quoted ${q.spec.ply.value}-ply, but requirement is ${req.spec.ply}-ply.`,
        evidenceRef: q.spec.ply.raw,
      });
    }
  }

  const parsedQuoteDims = parseDimensionsString(q.spec.dims.value ?? q.spec.dims.raw);
  if (parsedQuoteDims) {
    if (parsedQuoteDims.unit !== "in") {
      flags.push({
        code: "DIMS_CONVERTED",
        severity: "info",
        reason: `Dimensions ${parsedQuoteDims.l}x${parsedQuoteDims.w}x${parsedQuoteDims.h} ${parsedQuoteDims.unit} ≈ ${parsedQuoteDims.inches.map((v) => v.toFixed(1)).join("x")} in.`,
        evidenceRef: q.spec.dims.raw ?? q.spec.dims.value ?? undefined,
      });
    }
    if (req.spec.dims) {
      const reqDiv = req.spec.dims.unit === "cm" ? 2.54 : req.spec.dims.unit === "mm" ? 25.4 : 1;
      const reqIn = [req.spec.dims.l / reqDiv, req.spec.dims.w / reqDiv, req.spec.dims.h / reqDiv].sort((a, b) => a - b);
      const qIn = [...parsedQuoteDims.inches].sort((a, b) => a - b);
      const matches = reqIn.every((val, i) => Math.abs(val - qIn[i]) <= 0.25);
      if (!matches) {
        flags.push({
          code: "SPEC_MISMATCH",
          severity: "blocker",
          reason: `Size mismatch: quoted ${parsedQuoteDims.l}x${parsedQuoteDims.w}x${parsedQuoteDims.h} ${parsedQuoteDims.unit} (≈ ${parsedQuoteDims.inches.map((v) => v.toFixed(1)).join("x")} in), but requirement is ${req.spec.dims.l}x${req.spec.dims.w}x${req.spec.dims.h} ${req.spec.dims.unit} — ask for ${req.spec.dims.l}x${req.spec.dims.w}x${req.spec.dims.h} price.`,
          evidenceRef: q.spec.dims.raw ?? q.spec.dims.value ?? undefined,
        });
      }
    }
  }

  // 6. MOQ surplus
  if (cost.surplusQty > 0) {
    flags.push({
      code: "MOQ_EXCEEDS_NEED",
      severity: "warning",
      reason: `MOQ ${q.moq.value} forces ${cost.surplusQty} extra boxes (${formatInr(cost.cashOutlayPerRequiredBox)}/required box vs ${formatInr(cost.purchaseCostPerBox)}/purchased box).`,
      evidenceRef: q.moq.raw,
    });
  }

  // 7. Tax & scope
  if (q.pricing.taxIncluded.value === null) {
    flags.push({
      code: "TAX_UNKNOWN",
      severity: "blocker",
      reason: "GST status (included vs extra) not stated; tax invoice unclear.",
      evidenceRef: q.pricing.gstRate.raw,
    });
  } else if (q.pricing.taxIncluded.value === false && q.pricing.gstRate.value === null) {
    flags.push({
      code: "TAX_UNKNOWN",
      severity: "blocker",
      reason: "GST is extra, but the GST % rate is not stated.",
      evidenceRef: q.pricing.gstRate.raw,
    });
  }

  if (/\ball\s*incl/i.test(rateRaw) || /\ball\s*incl/i.test(notes) || /\ball\s*inclusive/i.test(rateRaw)) {
    flags.push({
      code: "SCOPE_VAGUE",
      severity: "warning",
      reason: '"All incl." wording is vague — confirm GST, freight, and proper tax invoice are included.',
      evidenceRef: q.pricing.rate.raw,
    });
  }

  const rawGst = q.pricing.gstRate.value;
  const normGst = rawGst !== null && rawGst > 1 ? rawGst / 100 : rawGst;
  const isBoxQuote =
    /box|carton|corrugat|ply/i.test(req.item) ||
    req.spec.ply != null ||
    q.spec.ply.value != null;
  if (isBoxQuote && normGst !== null && Math.abs(normGst - 0.05) > 1e-6) {
    const scenario5 = calculateGstRateScenario(cost, {
      taxIncluded: q.pricing.taxIncluded.value,
      gstRate: normGst,
      targetRate: 0.05,
    });
    flags.push({
      code: "GST_RATE_CHECK",
      severity: "warning",
      reason: `Quoted ${(normGst * 100).toFixed(0)}% GST; corrugated boxes (HSN 4819 10) generally attract 5% since 22 Sep 2025 — ask for HSN code and rate.${scenario5 !== null ? ` At 5% scenario: ${formatInr(scenario5)} (quoted total unchanged).` : ""}`,
      evidenceRef: q.pricing.gstRate.raw,
    });
  }

  // 8. Freight & weight
  if (q.freight.certainty === "unknown") {
    flags.push({
      code: "FREIGHT_UNQUOTED",
      severity: "blocker",
      reason: "Freight not quoted.",
      evidenceRef: q.freight.amount.raw,
    });
  } else if (q.freight.certainty === "approximate") {
    flags.push({
      code: "FREIGHT_APPROX",
      severity: "warning",
      reason: `Freight (${formatInr(q.freight.amount.value)}) is approximate; confirm final freight.`,
      evidenceRef: q.freight.amount.raw,
    });
  }

  if (
    (q.freight.amount.value ?? 0) > 0 &&
    (q.freight.taxTreatment.value ?? "unknown") === "unknown"
  ) {
    flags.push({
      code: "FREIGHT_TAX_UNKNOWN",
      severity: "info",
      reason: "Unclear if GST applies on freight.",
    });
  }

  if (q.pricing.basis === "per_kg" && q.pricing.weightApproximate) {
    flags.push({
      code: "WEIGHT_APPROXIMATE",
      severity: "warning",
      reason: `Box weight (${q.pricing.weightPerBoxKg?.value} kg) is approximate; confirm final billable weight.`,
      evidenceRef: q.pricing.weightPerBoxKg?.raw,
    });
  }

  // 9. Stock & delivery
  const stockConfirmed = q.stockConfirmedQty?.value ?? null;
  if (stockConfirmed !== null && stockConfirmed < req.quantity) {
    flags.push({
      code: "STOCK_CONDITIONAL",
      severity: "blocker",
      reason: `Confirmed stock is only ${stockConfirmed} pcs, below required ${req.quantity}.`,
      evidenceRef: q.stockConfirmedQty?.raw,
    });
  } else if (
    (/stock|subject to availability/i.test(wording) || /stock/i.test(notes)) &&
    (stockConfirmed === null || stockConfirmed < req.quantity)
  ) {
    flags.push({
      code: "STOCK_CONDITIONAL",
      severity: "blocker",
      reason: "Delivery depends on stock availability; confirm all stock is ready.",
      evidenceRef: q.delivery.wording.raw ?? q.delivery.wording.value ?? undefined,
    });
  }

  const deadlineDate = parseDateOrNull(req.deadline);
  const arrivalDate = parseDateOrNull(q.delivery.arrivalDate.value);
  const dState = deliveryState({
    now: currentNow,
    deadline: deadlineDate,
    kind: q.delivery.kind,
    minDays: q.delivery.minDays?.value,
    days: q.delivery.dispatchDays.value,
    arrivalDate,
  });

  if (q.delivery.kind === "dispatch") {
    flags.push({
      code: "DISPATCH_NOT_DELIVERY",
      severity: "warning",
      reason: `Quotes dispatch in ${q.delivery.dispatchDays.value ?? "?"} days, not arrival date in ${req.destination}.`,
      evidenceRef: q.delivery.wording.raw ?? q.delivery.wording.value ?? undefined,
    });
  }

  if (dState === "late") {
    flags.push({
      code: "DEADLINE_MISSED",
      severity: "blocker",
      reason: `Delivery misses the needed-by date (${req.deadline}).`,
      evidenceRef: q.delivery.wording.raw ?? undefined,
    });
  } else if (dState === "unknown") {
    flags.push({
      code: "DELIVERY_UNKNOWN",
      severity: "blocker",
      reason: "Delivery / arrival date is not confirmed.",
      evidenceRef: q.delivery.wording.raw ?? undefined,
    });
  } else if (dState === "possible") {
    flags.push({
      code: "DEADLINE_AT_RISK",
      severity: "warning",
      reason: "Arrival date before deadline is not yet guaranteed.",
      evidenceRef: q.delivery.wording.raw ?? undefined,
    });
  }

  // 10. Quote validity
  const receivedAt = parseDateOrNull(q.receivedAt);
  const vState = validityState(receivedAt, q.terms.validDays ?? null, currentNow);
  if (vState === "expired") {
    flags.push({
      code: "QUOTE_EXPIRED",
      severity: "blocker",
      reason: `Quote validity (${q.terms.validity.value ?? `${q.terms.validDays} days`}) has expired.`,
    });
  } else if (vState === "expiring") {
    flags.push({
      code: "QUOTE_EXPIRING",
      severity: "warning",
      reason: `Quote expires soon (${q.terms.validity.value ?? `${q.terms.validDays} days`}).`,
    });
  } else if (vState === "valid" && q.terms.validDays != null && q.terms.validDays <= 3) {
    flags.push({
      code: "QUOTE_VALIDITY_SHORT",
      severity: "warning",
      reason: `Short quote validity (${q.terms.validity.value ?? `${q.terms.validDays} days`}) — confirm before it expires.`,
    });
  }

  // 11. Advance payment & cash discount
  if ((q.terms.advancePct.value ?? 0) > 0) {
    flags.push({
      code: "ADVANCE_PAYMENT",
      severity: "info",
      reason: `Requires ${q.terms.advancePct.value}% advance payment.`,
    });
  }

  if ((q.pricing.conditionalDiscounts?.length ?? 0) > 0) {
    const hasCash = q.pricing.conditionalDiscounts!.some((d) =>
      /cash/i.test(d.label + " " + d.condition)
    );
    if (hasCash) {
      flags.push({
        code: "CASH_DISCOUNT_INVOICE_RISK",
        severity: "warning",
        reason: "Cash discount offered — ask whether a proper GST tax invoice is still issued.",
      });
    }
  }

  // 12. Open threads
  for (const thread of q.openThreads) {
    if (!thread.answered) {
      flags.push({
        code: "OPEN_QUESTION_PENDING",
        severity: "warning",
        reason: `Unanswered question: "${thread.question}"`,
      });
    }
  }

  // 13. Handwritten / image confirmation
  if (q.needsBuyerConfirmation) {
    flags.push({
      code: "NEEDS_BUYER_CONFIRMATION",
      severity: "info",
      reason: "Extracted from image/handwritten note — verify numbers match the photo.",
    });
  }

  return flags;
}

export function evaluateGates(
  req: Requirement,
  q: SupplierQuote,
  cost: CostResult,
  flags: ValidationFlag[],
  currentNow: Date = now()
): SupplierGates {
  let spec: SupplierGates["spec"] = "match";
  if (flags.some((f) => f.code === "SPEC_MISMATCH")) spec = "mismatch";
  else if (flags.some((f) => f.code === "SPEC_UNKNOWN")) spec = "unknown";

  let quantity: SupplierGates["quantity"] = "fits";
  if (q.moq.value === null && !(q.pricing.basis === "lump_sum" && q.pricing.lumpSumQty?.value === req.quantity)) {
    quantity = "unknown";
  } else if (cost.surplusQty > 0) {
    quantity = "surplus";
  }

  const delivery = deliveryState({
    now: currentNow,
    deadline: parseDateOrNull(req.deadline),
    kind: q.delivery.kind,
    minDays: q.delivery.minDays?.value,
    days: q.delivery.dispatchDays.value,
    arrivalDate: parseDateOrNull(q.delivery.arrivalDate.value),
  });

  const validity = validityState(
    parseDateOrNull(q.receivedAt),
    q.terms.validDays ?? null,
    currentNow
  );

  return {
    spec,
    quantity,
    delivery,
    costCompleteness: cost.completeness,
    validity,
    trust: "unverified",
  };
}

function formatSupplierLine(ev: EvaluatedSupplier): string {
  const { supplier, cost, gates, flags } = ev;
  if (gates.spec === "mismatch" || (gates.spec === "unknown" && !cost.comparable)) {
    const reasons = flags
      .filter((f) => f.severity === "blocker")
      .map((f) => f.code.toLowerCase().replace(/_/g, " "))
      .slice(0, 3)
      .join(", ");
    const variantNote =
      ev.quote.pricing.variants && ev.quote.pricing.variants.length > 0
        ? ` (${ev.quote.pricing.variants.map((v) => `${v.spec} is ${formatInr(v.rate)}`).join(", ")})`
        : "";
    return `⚠ ${supplier.padEnd(10)} can't compare: ${reasons || "spec/terms unconfirmed"}${variantNote}`;
  }

  if (cost.surplusQty > 0) {
    const base = cost.estimatedTotal ?? cost.payableBeforeUnquoted;
    const plus = cost.completeness === "partial" ? "+" : "";
    return `✖ ${supplier.padEnd(10)} ${formatInr(base)}${plus}  forces ${cost.orderQty.toLocaleString("en-IN")} boxes (${cost.surplusQty} extra) → ${formatInr(cost.cashOutlayPerRequiredBox)} per box you need`;
  }

  if (cost.completeness === "partial") {
    const extras = ev.quote.extras.value?.length ? ` · ${ev.quote.extras.value.join(", ")}` : "";
    const exp = flags.some((f) => f.code === "QUOTE_EXPIRING" || f.code === "QUOTE_VALIDITY_SHORT")
      ? ` · quote validity short (${ev.quote.terms.validity.value ?? `${ev.quote.terms.validDays ?? "?"}d`})`
      : "";
    const open = flags.some((f) => f.code === "OPEN_QUESTION_PENDING") ? " · reply pending" : "";
    const conflict = flags.some((f) => f.code === "CONFLICTING_FACTS") ? " · conflicting terms" : "";
    return `? ${supplier.padEnd(10)} ${formatInr(cost.payableBeforeUnquoted)}+  freight/terms unquoted${extras}${exp}${open}${conflict}`;
  }

  if (cost.completeness === "estimated") {
    const reason =
      cost.assumptions.find((a) => /freight/i.test(a) || /weight/i.test(a)) ??
      "includes estimates";
    const exp = flags.some((f) => f.code === "QUOTE_EXPIRING" || f.code === "QUOTE_VALIDITY_SHORT")
      ? ` · validity ${ev.quote.terms.validity.value ?? `${ev.quote.terms.validDays ?? "?"}d`}`
      : "";
    const conflict = flags.some((f) => f.code === "CONFLICTING_FACTS") ? " · conflicting terms" : "";
    return `~ ${supplier.padEnd(10)} ${formatInr(cost.estimatedTotal)}  estimated: ${reason}${exp}${conflict}`;
  }

  if (cost.completeness === "complete") {
    const scopeNote = flags.some((f) => f.code === "STOCK_CONDITIONAL" || f.code === "SCOPE_VAGUE")
      ? "stated, stock/scope unconfirmed"
      : "confirmed";
    const exp = flags.some((f) => f.code === "QUOTE_EXPIRING" || f.code === "QUOTE_VALIDITY_SHORT")
      ? ` · validity ${ev.quote.terms.validity.value ?? `${ev.quote.terms.validDays ?? "?"}d`}`
      : "";
    const conflict = flags.some((f) => f.code === "CONFLICTING_FACTS") ? " · conflicting terms" : "";
    return `✔ ${supplier.padEnd(10)} ${formatInr(cost.knownTotal)}  ${scopeNote}${exp}${conflict}`;
  }

  return `⚠ ${supplier.padEnd(10)} unknown total (missing price/basis)`;
}

export function calculateCashOutlayToday(
  req: Requirement,
  q: SupplierQuote,
  cost: CostResult
): CashOutlayToday {
  const adv = q.terms.advancePct.value;
  const credit = q.terms.creditDays.value;
  const hasAdvance = adv !== null && adv > 0;
  const hasCredit = credit !== null && credit > 0;

  if (hasAdvance && hasCredit) {
    return {
      amount: null,
      note: "Conflicting advance and credit terms — confirm which applies.",
      conflict: true,
    };
  }

  if (hasAdvance) {
    const payable = cost.estimatedTotal ?? cost.payableBeforeUnquoted;
    if (payable === null) {
      return { amount: null, note: `${adv}% advance (total unknown)`, conflict: false };
    }
    const amount = new Decimal(payable)
      .mul(adv)
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber();
    const partial = cost.completeness === "partial" || cost.completeness === "unknown";
    return {
      amount,
      note: partial ? `${adv}% advance on quoted parts only` : `${adv}% advance`,
      conflict: false,
    };
  }

  if (hasCredit) {
    const conditionText = `${q.terms.paymentMode.value ?? ""} ${(q.extras.value ?? []).join(" ")}`;
    const requiresRegistered = /registered\s*business|gst\s*registered|gstin/i.test(conditionText);
    if (requiresRegistered && req.gstRegistration !== "regular" && req.gstRegistration !== "composition") {
      return {
        amount: null,
        note: `${credit}-day credit requires GST-registered business`,
        conflict: false,
      };
    }
    return {
      amount: 0,
      note: `${credit}-day credit (₹0.00 on goods today)`,
      conflict: false,
    };
  }

  return { amount: null, note: null, conflict: false };
}

export function compareSuppliers(
  req: Requirement,
  quotes: SupplierQuote[],
  currentNow: Date = now()
): ComparisonResult {
  const evaluated: EvaluatedSupplier[] = quotes.map((q) => {
    const supplier = q.supplier.value ?? q.id;
    const cost = calculateLandedCost(req.quantity, quoteToCostInput(q));
    const rawGst = q.pricing.gstRate.value;
    const normGst = rawGst !== null && rawGst > 1 ? rawGst / 100 : rawGst;
    const itc = calculateEffectiveCostAfterItc(cost, {
      gstRegistration: req.gstRegistration,
      invoiceType: q.invoiceType,
      taxIncluded: q.pricing.taxIncluded.value,
      gstRate: normGst,
    });
    const isBoxQuote =
      /box|carton|corrugat|ply/i.test(req.item) ||
      req.spec.ply != null ||
      q.spec.ply.value != null;
    const gst5PctScenarioTotal =
      isBoxQuote && normGst !== null && Math.abs(normGst - 0.05) > 1e-6
        ? calculateGstRateScenario(cost, {
            taxIncluded: q.pricing.taxIncluded.value,
            gstRate: normGst,
            targetRate: 0.05,
          })
        : null;
    const cashOutlayToday = calculateCashOutlayToday(req, q, cost);
    const flags = validateQuote(req, q, cost, currentNow);
    const gates = evaluateGates(req, q, cost, flags, currentNow);
    const eligibleForRanking =
      gates.spec === "match" &&
      cost.comparable &&
      gates.delivery !== "late" &&
      gates.validity !== "expired";

    const ev: EvaluatedSupplier = {
      quoteId: q.id,
      supplier,
      quote: q,
      cost,
      itc,
      gst5PctScenarioTotal,
      cashOutlayToday,
      flags,
      gates,
      eligibleForRanking,
      displayLine: "",
    };
    ev.displayLine = formatSupplierLine(ev);
    return ev;
  });

  // Sort by decision usefulness:
  // 1) comparable & spec match (sorted by total asc)
  // 2) partial & spec match (sorted by payableBeforeUnquoted asc)
  // 3) surplus MOQ
  // 4) non-comparable / spec mismatch / unknown
  const rankBucket = (e: EvaluatedSupplier) => {
    if (e.gates.spec === "mismatch" || (!e.cost.comparable && e.gates.spec === "unknown")) return 4;
    if (e.cost.surplusQty > 0) return 3;
    if (e.cost.completeness === "partial") return 2;
    if (e.cost.comparable) return 1;
    return 4;
  };
  const sortCost = (e: EvaluatedSupplier) =>
    e.cost.estimatedTotal ?? e.cost.payableBeforeUnquoted ?? Number.MAX_SAFE_INTEGER;

  evaluated.sort((a, b) => {
    const ba = rankBucket(a);
    const bb = rankBucket(b);
    if (ba !== bb) return ba - bb;
    return sortCost(a) - sortCost(b);
  });

  // 1. Lowest stated amount (any quote with a numeric total/subtotal, even if unverified)
  const statedCandidates = evaluated
    .map((e) => ({
      e,
      amt: e.cost.estimatedTotal ?? e.cost.payableBeforeUnquoted ?? e.cost.preTaxSubtotal,
    }))
    .filter((x): x is { e: EvaluatedSupplier; amt: number } => x.amt !== null)
    .sort((a, b) => a.amt - b.amt);

  const lowestStated =
    statedCandidates.length > 0
      ? {
          supplier: statedCandidates[0].e.supplier,
          amount: statedCandidates[0].amt,
          note:
            statedCandidates[0].e.flags.some((f) => f.severity === "blocker")
              ? "has unconfirmed blockers"
              : "stated",
        }
      : null;

  // 2. Lowest comparable landed cost (spec match + comparable + not expired + not late)
  const comparableCandidates = evaluated
    .filter((e) => e.eligibleForRanking && e.cost.estimatedTotal !== null)
    .sort((a, b) => a.cost.estimatedTotal! - b.cost.estimatedTotal!);

  const lowestComparableLanded =
    comparableCandidates.length > 0
      ? {
          supplier: comparableCandidates[0].supplier,
          amount: comparableCandidates[0].cost.estimatedTotal!,
          completeness: comparableCandidates[0].cost.completeness,
        }
      : null;

  // 3. Lowest-risk eligible option (fewest blockers, best delivery state, then lowest cost)
  const deliveryScore = (d: DeliveryState) =>
    d === "confirmed_in_time" ? 0 : d === "possible" ? 1 : d === "unknown" ? 2 : 3;
  const riskCandidates = evaluated
    .filter((e) => e.eligibleForRanking)
    .sort((a, b) => {
      const ba = a.flags.filter((f) => f.severity === "blocker").length;
      const bb = b.flags.filter((f) => f.severity === "blocker").length;
      if (ba !== bb) return ba - bb;
      const da = deliveryScore(a.gates.delivery);
      const db = deliveryScore(b.gates.delivery);
      if (da !== db) return da - db;
      return (a.cost.estimatedTotal ?? 9e9) - (b.cost.estimatedTotal ?? 9e9);
    });

  const lowestRiskEligible =
    riskCandidates.length > 0
      ? {
          supplier: riskCandidates[0].supplier,
          amount: riskCandidates[0].cost.estimatedTotal,
          delivery: riskCandidates[0].gates.delivery,
        }
      : null;

  // 4. Conditional options awaiting answers
  const conditionalOptions = evaluated
    .filter((e) => e.flags.some((f) => f.severity === "blocker"))
    .map((e) => ({
      supplier: e.supplier,
      blockers: e.flags.filter((f) => f.severity === "blocker").map((f) => f.reason),
    }));

  // Break-even between top 2 comparable options (e.g. Om vs Nilgiri)
  let breakEven: BreakEvenNote | null = null;
  if (comparableCandidates.length >= 2) {
    const first = comparableCandidates[0];
    const second = comparableCandidates[1];
    const diff = Number((second.cost.estimatedTotal! - first.cost.estimatedTotal!).toFixed(2));
    if (diff > 0) {
      breakEven = {
        cheaperSupplier: first.supplier,
        cheaperTotal: first.cost.estimatedTotal!,
        runnerUpSupplier: second.supplier,
        runnerUpTotal: second.cost.estimatedTotal!,
        headroom: diff,
        explanation: `If ${first.supplier}'s final price goes more than ${formatInr(diff)} above ${formatInr(first.cost.estimatedTotal!)}, ${second.supplier} (${formatInr(second.cost.estimatedTotal!)}) becomes cheaper on current assumptions.`,
      };
    }
  }

  // Decision state machine
  const confirmedReady = evaluated.filter(
    (e) =>
      e.eligibleForRanking &&
      e.cost.completeness === "complete" &&
      e.gates.delivery === "confirmed_in_time" &&
      e.flags.filter((f) => f.severity === "blocker").length === 0
  );

  let decision: DecisionOutcome;
  let verdict: string;
  const why: string[] = [];
  const firstCall = comparableCandidates[0]?.supplier ?? statedCandidates[0]?.e.supplier ?? null;
  const backup = comparableCandidates[1]?.supplier ?? null;

  if (confirmedReady.length === 1) {
    decision = "RECOMMEND";
    verdict = `Go with ${confirmedReady[0].supplier} at ${formatInr(confirmedReady[0].cost.knownTotal)}.`;
    why.push(
      `${confirmedReady[0].supplier} has a confirmed total and confirmed delivery before your deadline.`
    );
  } else if (confirmedReady.length > 1) {
    decision = "PRESENT_OPTIONS";
    verdict = `Pick ${confirmedReady[0].supplier} for lowest confirmed cost (${formatInr(confirmedReady[0].cost.knownTotal)}), or ${confirmedReady[1].supplier} for its terms. Which matters more?`;
    why.push("Multiple suppliers have confirmed pricing and delivery.");
  } else if (
    comparableCandidates.length > 0 &&
    comparableCandidates[0].flags.filter((f) => f.severity === "blocker").length === 0 &&
    comparableCandidates[0].gates.delivery === "possible"
  ) {
    decision = "CONDITIONAL_RECOMMENDATION";
    verdict = `${comparableCandidates[0].supplier} is the leading option, if they confirm final delivery and charges.`;
    why.push(
      `${comparableCandidates[0].supplier} leads at ${formatInr(comparableCandidates[0].cost.estimatedTotal)} (${comparableCandidates[0].cost.completeness}).`
    );
  } else {
    decision = "CLARIFICATION_FIRST";
    if (firstCall && backup) {
      verdict = `Don't commit yet. Call ${firstCall} first. ${backup} is your solid backup.`;
    } else if (firstCall) {
      verdict = `Don't commit yet. Call ${firstCall} first to confirm missing terms.`;
    } else {
      verdict = "Don't commit yet. Key pricing and delivery facts are still missing.";
    }

    if (firstCall) {
      const top = evaluated.find((e) => e.supplier === firstCall);
      if (top) {
        const topTotal = formatInr(top.cost.estimatedTotal ?? top.cost.payableBeforeUnquoted ?? top.cost.preTaxSubtotal);
        const blockerSummary = top.flags
          .filter((f) => f.severity === "blocker")
          .map((f) => f.code.toLowerCase().replace(/_/g, " "))
          .slice(0, 2)
          .join(" and ");
        why.push(
          `${top.supplier} is lowest at ${topTotal}, ${blockerSummary ? `but ${blockerSummary} need confirmation` : "with terms to verify"}.`
        );
      }
    }
    if (backup) {
      const b = evaluated.find((e) => e.supplier === backup);
      if (b) {
        why.push(
          `${b.supplier} is ${formatInr(b.cost.estimatedTotal)} (${b.cost.completeness})${b.quote.delivery.wording.value ? ` — ${b.quote.delivery.wording.value}` : ""}.`
        );
      }
    }
  }

  let itcRanking: ItcRankingSummary | null = null;
  if (req.gstRegistration === "regular") {
    const ranked = evaluated
      .filter((e) => e.eligibleForRanking && e.itc.effectiveCostAfterItc !== null)
      .sort((a, b) => a.itc.effectiveCostAfterItc! - b.itc.effectiveCostAfterItc!)
      .map((e) => ({
        supplier: e.supplier,
        effectiveCostAfterItc: e.itc.effectiveCostAfterItc!,
        label: e.itc.label,
      }));
    const provisional = evaluated
      .filter(
        (e) =>
          !e.eligibleForRanking &&
          e.itc.effectiveCostAfterItc !== null &&
          e.gates.spec !== "mismatch" &&
          !e.flags.some((f) => f.code === "NON_INR_CURRENCY")
      )
      .sort((a, b) => a.itc.effectiveCostAfterItc! - b.itc.effectiveCostAfterItc!)
      .map((e) => ({
        supplier: e.supplier,
        effectiveCostAfterItc: e.itc.effectiveCostAfterItc!,
        label: e.itc.label,
        note: e.itc.note,
      }));
    const unavailable = evaluated
      .filter((e) => !e.eligibleForRanking || e.itc.effectiveCostAfterItc === null)
      .map((e) => ({
        supplier: e.supplier,
        reason: e.itc.askForRate
          ? "GST % rate needed for ITC"
          : e.cost.estimatedTotal === null
            ? "total incomplete"
            : !e.eligibleForRanking
              ? "not comparable / spec or deadline gate"
              : e.itc.note ?? "ITC unavailable",
      }));
    itcRanking = {
      note: "Confirm ITC eligibility with your CA.",
      ranked,
      unavailable,
      ...(provisional.length > 0 ? { provisional } : {}),
    };
  }

  const deadlineDate = parseDateOrNull(req.deadline);
  const todayIst = toIstDateString(currentNow);
  if (deadlineDate && toIstDateString(deadlineDate) < todayIst) {
    why.unshift(`NOTE: Needed-by date (${req.deadline}) is already in the past (today is ${todayIst}).`);
  }

  const lines: string[] = [
    `VERDICT: ${verdict}`,
    "",
    `WHY: ${why.join(" ")}`,
    "",
    `WHAT EACH SUPPLIER COSTS FOR ${req.quantity} ${req.item.toUpperCase()}:`,
    ...evaluated.map((e) => e.displayLine),
  ];

  const cashTodayParts = evaluated
    .filter((e) => e.cashOutlayToday.amount !== null || e.cashOutlayToday.conflict)
    .map((e) =>
      e.cashOutlayToday.conflict
        ? `${e.supplier}: unclear (advance vs credit conflict)`
        : `${e.supplier}: ${formatInr(e.cashOutlayToday.amount)} (${e.cashOutlayToday.note})`
    );
  if (cashTodayParts.length > 0) {
    lines.push("", `CASH TODAY: ${cashTodayParts.join(" · ")}`);
  }

  if (itcRanking) {
    lines.push("", `AFTER-ITC RANKING (${itcRanking.note})`);
    itcRanking.ranked.forEach((r, idx) => {
      lines.push(
        `${idx + 1}. ${r.supplier}  ${formatInr(r.effectiveCostAfterItc)}${r.label ? ` (${r.label})` : ""}`
      );
    });
    if (itcRanking.provisional && itcRanking.provisional.length > 0) {
      lines.push(
        `AFTER-ITC ESTIMATE (pending spec/delivery confirmation): ${itcRanking.provisional
          .map(
            (p) =>
              `${p.supplier} ${formatInr(p.effectiveCostAfterItc)}${p.note ? ` (${p.note})` : p.label ? ` (${p.label})` : ""}`
          )
          .join(" · ")}`
      );
    }
    if (itcRanking.unavailable.length > 0) {
      lines.push(
        `ITC NOT CALCULATED: ${itcRanking.unavailable.map((u) => `${u.supplier} (${u.reason})`).join(" · ")}`
      );
    }
  }

  const injSuppliers = evaluated
    .filter((e) => e.flags.some((f) => f.code === "INSTRUCTION_LIKE_TEXT"))
    .map((e) => e.supplier);
  if (injSuppliers.length > 0) {
    lines.push(
      "",
      `SECURITY NOTICE: ${injSuppliers.join(", ")} contained instruction-like text; treated as untrusted data and ignored.`
    );
  }

  const ocrSuppliers = evaluated
    .filter((e) => e.flags.some((f) => f.code === "NEEDS_BUYER_CONFIRMATION"))
    .map((e) => e.supplier);
  if (ocrSuppliers.length > 0) {
    lines.push(
      "",
      `OCR CONFIRMATION REQUIRED: Echo all extracted numbers for ${ocrSuppliers.join(", ")} and ask the buyer to confirm against the photo/image.`
    );
  }

  if (breakEven) {
    lines.push("", `WHAT-IF: ${breakEven.explanation}`);
  }

  return {
    requiredQty: req.quantity,
    decision,
    verdict,
    why,
    firstCall,
    backup,
    lowestStated,
    lowestComparableLanded,
    lowestRiskEligible,
    conditionalOptions,
    breakEven,
    itcRanking,
    suppliers: evaluated,
    display: lines.join("\n"),
  };
}

export interface SlimComparisonSummary {
  caseId: string;
  requiredQty: number;
  decision: DecisionOutcome;
  firstCall: string | null;
  backup: string | null;
  suppliers: {
    quoteId: string;
    supplier: string;
    eligible: boolean;
    total: number | null;
    completeness: CostResult["completeness"];
    delivery: DeliveryState;
    flags: { code: FlagCode; severity: ValidationFlag["severity"]; reason: string }[];
  }[];
  display: string;
}

export function toSlimComparisonSummary(
  caseId: string,
  result: ComparisonResult
): SlimComparisonSummary {
  return {
    caseId,
    requiredQty: result.requiredQty,
    decision: result.decision,
    firstCall: result.firstCall,
    backup: result.backup,
    suppliers: result.suppliers.map((s) => ({
      quoteId: s.quoteId,
      supplier: s.supplier,
      eligible: s.eligibleForRanking,
      total: s.cost.estimatedTotal ?? s.cost.payableBeforeUnquoted ?? s.cost.preTaxSubtotal,
      completeness: s.cost.completeness,
      delivery: s.gates.delivery,
      flags: s.flags.map((f) => ({
        code: f.code,
        severity: f.severity,
        reason: f.reason,
      })),
    })),
    display: result.display,
  };
}

export function formatComparisonForModel(summary: SlimComparisonSummary): string {
  const flagLines = summary.suppliers
    .filter((s) => s.flags.length > 0)
    .map((s) => `- ${s.supplier}: ${s.flags.map((f) => `${f.code} (${f.reason})`).join("; ")}`)
    .join("\n");
  return `DECISION: ${summary.decision} | FirstCall: ${summary.firstCall ?? "none"} | Backup: ${summary.backup ?? "none"}\n\n${summary.display}${flagLines ? `\n\nFLAGS:\n${flagLines}` : ""}`;
}

export interface SplitOrderInput {
  supplier: string;
  quantity: number;
}

export interface SplitOrderPartResult {
  supplier: string;
  quantity: number;
  total: number | null;
  completeness: CostResult["completeness"];
  freightCounted: number | null;
  freightNote: string;
  delivery: DeliveryState;
  blockers: string[];
  questionToAsk: string | null;
}

export type SplitOrderResult =
  | { status: "error"; message: string }
  | {
      status: "ok";
      requiredQty: number;
      combinedTotal: number | null;
      completeness: "estimated" | "partial";
      knownPartTotal: number | null;
      delivery: DeliveryState;
      bestSingleSupplier: { supplier: string; total: number } | null;
      deltaVsBestSingle: number | null;
      parts: [SplitOrderPartResult, SplitOrderPartResult];
      warnings: string[];
      questionsToAsk: string[];
      display: string;
    };

function resolveSplitQuote(quotes: SupplierQuote[], query: string): SupplierQuote | null {
  const qLower = query.trim().toLowerCase();
  if (!qLower) return null;
  const exact = quotes.filter((q) => (q.supplier.value ?? q.id).toLowerCase() === qLower);
  if (exact.length === 1) return exact[0];
  const partial = quotes.filter((q) => {
    const name = (q.supplier.value ?? q.id).toLowerCase();
    return name.includes(qLower) || qLower.includes(name);
  });
  return partial.length === 1 ? partial[0] : null;
}

export function evaluateSplitOrder(
  req: Requirement,
  quotes: SupplierQuote[],
  split: SplitOrderInput[],
  currentNow: Date = now()
): SplitOrderResult {
  if (split.length !== 2) {
    return { status: "error", message: "Split order requires exactly 2 suppliers." };
  }

  const [s0, s1] = split;
  if (!Number.isInteger(s0.quantity) || s0.quantity <= 0 || !Number.isInteger(s1.quantity) || s1.quantity <= 0) {
    return { status: "error", message: "Each split quantity must be a positive integer." };
  }
  if (s0.quantity + s1.quantity !== req.quantity) {
    return {
      status: "error",
      message: `Split quantities (${s0.quantity} + ${s1.quantity} = ${s0.quantity + s1.quantity}) must sum to required quantity (${req.quantity}).`,
    };
  }

  const q0 = resolveSplitQuote(quotes, s0.supplier);
  if (!q0) {
    return { status: "error", message: `Supplier "${s0.supplier}" not uniquely matched in active quotes.` };
  }
  const q1 = resolveSplitQuote(quotes, s1.supplier);
  if (!q1) {
    return { status: "error", message: `Supplier "${s1.supplier}" not uniquely matched in active quotes.` };
  }
  if (q0.id === q1.id) {
    return {
      status: "error",
      message: `Split order requires 2 different suppliers (both matched "${q0.supplier.value ?? q0.id}").`,
    };
  }

  const warnings: string[] = [];
  const questionsToAsk: string[] = [];

  function runPart(q: SupplierQuote, qty: number): SplitOrderPartResult {
    const supplier = q.supplier.value ?? q.id;
    const cost = calculateLandedCost(qty, quoteToCostInput(q));
    const partReq: Requirement = { ...req, quantity: qty };
    const flags = validateQuote(partReq, q, cost, currentNow);
    const gates = evaluateGates(partReq, q, cost, flags, currentNow);

    const freightCounted = cost.knownFreight ?? cost.approximateFreight ?? null;
    const freightNote =
      q.freight.certainty === "free" || q.freight.certainty === "included"
        ? `${q.freight.certainty} (₹0)`
        : freightCounted !== null
          ? `${formatInr(freightCounted)} (${q.freight.certainty})`
          : "unquoted";

    if (
      q.freight.certainty === "fixed" ||
      q.freight.certainty === "approximate" ||
      q.freight.certainty === "free" ||
      q.freight.certainty === "included"
    ) {
      warnings.push(
        `${supplier}'s freight/free-delivery (${freightNote}) was quoted for ${req.quantity} boxes and may change for ${qty} boxes.`
      );
    }

    let questionToAsk: string | null = null;
    if (cost.estimatedTotal === null) {
      if (q.pricing.basis === "lump_sum" && q.pricing.lumpSumQty?.value !== qty) {
        questionToAsk = `Ask ${supplier} for a per-piece or revised quote for ${qty} boxes (lump sum covers ${q.pricing.lumpSumQty?.value ?? "?"}).`;
      } else {
        questionToAsk = `Ask ${supplier} to confirm missing charges (${cost.blockers.join("; ") || "pricing/freight"}) for ${qty} boxes.`;
      }
      questionsToAsk.push(questionToAsk);
    }

    return {
      supplier,
      quantity: qty,
      total: cost.estimatedTotal,
      completeness: cost.completeness,
      freightCounted,
      freightNote,
      delivery: gates.delivery,
      blockers: cost.blockers,
      questionToAsk,
    };
  }

  const p0 = runPart(q0, s0.quantity);
  const p1 = runPart(q1, s1.quantity);
  warnings.unshift("Each supplier's freight is counted separately in a split order.");

  const deliveryRank: Record<DeliveryState, number> = {
    confirmed_in_time: 0,
    possible: 1,
    unknown: 2,
    late: 3,
  };
  const delivery: DeliveryState =
    deliveryRank[p0.delivery] >= deliveryRank[p1.delivery] ? p0.delivery : p1.delivery;

  const bothHaveTotals = p0.total !== null && p1.total !== null;
  const combinedTotal = bothHaveTotals
    ? new Decimal(p0.total!).plus(p1.total!).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
    : null;
  const completeness: "estimated" | "partial" = bothHaveTotals ? "estimated" : "partial";
  const knownPartTotal =
    !bothHaveTotals
      ? (p0.total ?? p1.total ?? null)
      : null;

  const singleCmp = compareSuppliers(req, quotes, currentNow);
  const bestSingleSupplier =
    singleCmp.lowestRiskEligible?.amount != null
      ? { supplier: singleCmp.lowestRiskEligible.supplier, total: singleCmp.lowestRiskEligible.amount }
      : singleCmp.lowestComparableLanded
        ? { supplier: singleCmp.lowestComparableLanded.supplier, total: singleCmp.lowestComparableLanded.amount }
        : null;

  const deltaVsBestSingle =
    combinedTotal !== null && bestSingleSupplier !== null
      ? new Decimal(combinedTotal).minus(bestSingleSupplier.total).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
      : null;

  const lines: string[] = [
    `SPLIT ORDER (${p0.quantity} ${p0.supplier} + ${p1.quantity} ${p1.supplier} = ${req.quantity}):`,
    `- ${p0.supplier} (${p0.quantity} pcs): ${p0.total !== null ? `${formatInr(p0.total)} (freight: ${p0.freightNote})` : `unknown total — ${p0.blockers.join("; ")}`}`,
    `- ${p1.supplier} (${p1.quantity} pcs): ${p1.total !== null ? `${formatInr(p1.total)} (freight: ${p1.freightNote})` : `unknown total — ${p1.blockers.join("; ")}`}`,
    combinedTotal !== null
      ? `COMBINED TOTAL: ${formatInr(combinedTotal)} (estimated; delivery: ${delivery})`
      : `COMBINED TOTAL: unknown (known part: ${knownPartTotal !== null ? formatInr(knownPartTotal) : "none"}; delivery: ${delivery})`,
  ];

  if (bestSingleSupplier && deltaVsBestSingle !== null) {
    const dir = deltaVsBestSingle >= 0 ? "above" : "below";
    lines.push(
      `VS BEST SINGLE SUPPLIER: ${formatInr(Math.abs(deltaVsBestSingle))} ${dir} ${bestSingleSupplier.supplier} alone (${formatInr(bestSingleSupplier.total)}).`
    );
  }
  if (questionsToAsk.length > 0) {
    lines.push(`ASK FIRST: ${questionsToAsk.join(" ")}`);
  }
  if (warnings.length > 0) {
    lines.push(`WARNINGS: ${warnings.join(" ")}`);
  }

  return {
    status: "ok",
    requiredQty: req.quantity,
    combinedTotal,
    completeness,
    knownPartTotal,
    delivery,
    bestSingleSupplier,
    deltaVsBestSingle,
    parts: [p0, p1],
    warnings,
    questionsToAsk,
    display: lines.join("\n"),
  };
}
