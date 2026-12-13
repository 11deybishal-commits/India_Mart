import { now } from "./clock";
import {
  compareSuppliers,
  toSlimComparisonSummary,
  type DecisionOutcome,
  type SlimComparisonSummary,
} from "./comparison_rules";
import { detectInjection } from "./sanity";
import type { ExtractedReplyPatch, Field, Requirement, SupplierQuote } from "./schemas";

export type SupplierMatchResult =
  | { status: "matched"; quote: SupplierQuote }
  | { status: "missing_supplier" }
  | { status: "not_found"; availableSuppliers: string[] }
  | { status: "ambiguous"; matches: string[] };

export function matchExistingSupplierQuote(
  quotes: Record<string, SupplierQuote>,
  supplierQuery?: string | null
): SupplierMatchResult {
  const all = Object.values(quotes);
  const query = supplierQuery?.trim().toLowerCase();
  if (!query) {
    return { status: "missing_supplier" };
  }

  const exact = all.filter((q) => (q.supplier.value ?? q.id).toLowerCase() === query);
  if (exact.length === 1) {
    return { status: "matched", quote: exact[0] };
  }
  if (exact.length > 1) {
    return { status: "ambiguous", matches: exact.map((q) => q.supplier.value ?? q.id) };
  }

  const partial = all.filter((q) => {
    const name = (q.supplier.value ?? q.id).toLowerCase();
    return name.includes(query) || query.includes(name);
  });
  if (partial.length === 1) {
    return { status: "matched", quote: partial[0] };
  }
  if (partial.length > 1) {
    return { status: "ambiguous", matches: partial.map((q) => q.supplier.value ?? q.id) };
  }

  return {
    status: "not_found",
    availableSuppliers: all.map((q) => q.supplier.value ?? q.id),
  };
}

export interface ApplySupplierReplyParams {
  caseId: string;
  requirement: Requirement;
  quotes: Record<string, SupplierQuote>;
  targetQuoteId: string;
  patch: ExtractedReplyPatch;
  rawReplyText?: string;
  buyerConfirmedRevision?: boolean;
  currentNow?: Date;
}

export interface ReplyPatchResult {
  status: "patched" | "conflict_detected" | "no_change";
  supplier: string;
  quoteId: string;
  previousQuote: SupplierQuote;
  updatedQuote: SupplierQuote;
  fieldsChanged: string[];
  conflicts: string[];
  blockersCleared: string[];
  blockersLeft: string[];
  decisionBefore: DecisionOutcome;
  decisionAfter: DecisionOutcome;
  comparisonAfter: SlimComparisonSummary;
}

const TENTATIVE_DELIVERY_RX =
  /(?<!\p{L})(?:will\s+try|try\s+to|should\s+reach|might|maybe|koshish|probably|tentative|shayad|शायद|confirm\s+nahi|p(?:a|u)kka\s+nahi|dekh\s+lenge|lagbhag)(?!\p{L})/iu;

const NON_DELIVERY_CLAUSE_RX = /\b(?:freight|bhada|weight|wajan|rate|price|gst|tax|advance|credit)\b/i;
const DELIVERY_CLAUSE_RX = /\b(?:deliver|delivery|dispatch|reach|arrival|pahunch|tak|ready|days?|din|oct|nov|dec|jan|feb|mar|apr|may|jun|jul|aug|sep)\b/i;

function hasTentativeDeliveryClause(deliveryWording?: string | null, rawReplyText?: string | null): boolean {
  if (deliveryWording && TENTATIVE_DELIVERY_RX.test(deliveryWording)) {
    return true;
  }
  if (!rawReplyText) return false;
  const clauses = rawReplyText.split(/[,;\n.]+/).map((c) => c.trim()).filter(Boolean);
  for (const clause of clauses) {
    if (!TENTATIVE_DELIVERY_RX.test(clause)) continue;
    // Apply only to delivery clauses (skip purely freight/weight/price clauses)
    if (NON_DELIVERY_CLAUSE_RX.test(clause) && !DELIVERY_CLAUSE_RX.test(clause)) {
      continue;
    }
    return true;
  }
  return false;
}

function clearConflictFlag(flags: string[], prefix: string): string[] {
  return flags.filter((f) => !f.startsWith(`conflicting: ${prefix}`));
}

export function applySupplierReply(params: ApplySupplierReplyParams): ReplyPatchResult {
  const {
    caseId,
    requirement,
    quotes,
    targetQuoteId,
    patch,
    rawReplyText,
    buyerConfirmedRevision = false,
    currentNow = now(),
  } = params;

  const previousQuote = quotes[targetQuoteId];
  if (!previousQuote) {
    throw new Error(`Quote "${targetQuoteId}" not found.`);
  }

  const updated = structuredClone(previousQuote);
  const supplier = updated.supplier.value ?? updated.id;
  const fieldsChanged: string[] = [];
  const conflicts: string[] = [];

  const beforeComparison = compareSuppliers(requirement, Object.values(quotes), currentNow);
  const beforeEval = beforeComparison.suppliers.find((s) => s.quoteId === targetQuoteId);
  const blockersBefore = beforeEval
    ? beforeEval.flags.filter((f) => f.severity === "blocker").map((f) => f.code)
    : [];

  if (patch.instructionLikeTextDetected || (rawReplyText && detectInjection(rawReplyText).flagged)) {
    if (!updated.flags.includes("contains instruction-like text")) {
      updated.flags.push("contains instruction-like text");
    }
  }

  for (const cf of patch.conflictingFacts) {
    const tag = `conflicting: ${cf}`;
    if (!updated.flags.includes(tag)) updated.flags.push(tag);
    conflicts.push(cf);
  }

  function mergeField<T>(
    label: string,
    field: Field<T>,
    nextVal: T | null | undefined,
    raw?: string | null,
    equalFn: (a: T, b: T) => boolean = (a, b) => a === b
  ): Field<T> {
    if (nextVal === null || nextVal === undefined) return field;
    if (field.status === "unknown" || field.value === null) {
      fieldsChanged.push(label);
      return {
        value: nextVal,
        status: "quoted",
        ...(raw ? { raw } : {}),
      };
    }
    if (equalFn(field.value, nextVal)) {
      return field;
    }
    if (buyerConfirmedRevision) {
      fieldsChanged.push(label);
      updated.flags = clearConflictFlag(updated.flags, label);
      return {
        value: nextVal,
        status: "quoted",
        ...(raw ? { raw } : {}),
      };
    }
    conflicts.push(`${label} (was ${String(field.value)}, reply says ${String(nextVal)})`);
    updated.flags.push(`conflicting: ${label} (was ${String(field.value)}, reply says ${String(nextVal)})`);
    return {
      ...field,
      status: "conflicting",
      note: `Reply states ${String(nextVal)} (contradicts quoted ${String(field.value)}).`,
    };
  }

  updated.spec.ply = mergeField("ply", updated.spec.ply, patch.ply);
  updated.spec.dims = mergeField("dims", updated.spec.dims, patch.dims);

  if (patch.pricingBasis !== null && patch.pricingBasis !== undefined) {
    if (updated.pricing.basis === "unknown") {
      updated.pricing.basis = patch.pricingBasis;
      fieldsChanged.push("pricing.basis");
    } else if (updated.pricing.basis !== patch.pricingBasis) {
      if (buyerConfirmedRevision) {
        updated.pricing.basis = patch.pricingBasis;
        updated.flags = clearConflictFlag(updated.flags, "pricing.basis");
        fieldsChanged.push("pricing.basis");
      } else {
        const msg = `pricing.basis (was ${updated.pricing.basis}, reply says ${patch.pricingBasis})`;
        conflicts.push(msg);
        updated.flags.push(`conflicting: ${msg}`);
      }
    }
  }

  updated.pricing.rate = mergeField("rate", updated.pricing.rate, patch.rate, patch.rateRaw);
  if (patch.lumpSumQty !== null && patch.lumpSumQty !== undefined) {
    const cur = updated.pricing.lumpSumQty ?? { value: null, status: "unknown" as const };
    updated.pricing.lumpSumQty = mergeField("lumpSumQty", cur, patch.lumpSumQty);
  }
  if (patch.weightPerBoxKg !== null && patch.weightPerBoxKg !== undefined) {
    const cur = updated.pricing.weightPerBoxKg ?? { value: null, status: "unknown" as const };
    updated.pricing.weightPerBoxKg = mergeField("weightPerBoxKg", cur, patch.weightPerBoxKg);
    if (patch.weightApproximate !== null && patch.weightApproximate !== undefined) {
      updated.pricing.weightApproximate = patch.weightApproximate;
    }
  }

  let normGst = patch.gstRate;
  if (normGst !== null && normGst > 1) normGst = normGst / 100;
  updated.pricing.gstRate = mergeField(
    "gstRate",
    updated.pricing.gstRate,
    normGst,
    patch.gstRaw,
    (a, b) => Math.abs(a - b) < 1e-6
  );
  updated.pricing.taxIncluded = mergeField(
    "taxIncluded",
    updated.pricing.taxIncluded,
    patch.taxIncluded,
    patch.gstRaw
  );
  updated.moq = mergeField("moq", updated.moq, patch.moq);

  // Freight merge (checks both certainty and amount)
  if (patch.freightCertainty !== null && patch.freightCertainty !== undefined) {
    const prevCert = updated.freight.certainty;
    const prevAmt = updated.freight.amount.value;
    if (prevCert === "unknown") {
      updated.freight.certainty = patch.freightCertainty;
      const nextAmt =
        patch.freightCertainty === "free" || patch.freightCertainty === "included"
          ? 0
          : patch.freightAmount;
      if (nextAmt !== null && nextAmt !== undefined) {
        updated.freight.amount = {
          value: nextAmt,
          status: "quoted",
          ...(patch.freightRaw ? { raw: patch.freightRaw } : {}),
        };
      }
      fieldsChanged.push("freight");
    } else if (
      prevCert === patch.freightCertainty &&
      (patch.freightAmount === null || patch.freightAmount === prevAmt)
    ) {
      // Reiterates existing freight certainty/amount
    } else if (buyerConfirmedRevision) {
      updated.freight.certainty = patch.freightCertainty;
      const nextAmt =
        patch.freightCertainty === "free" || patch.freightCertainty === "included"
          ? 0
          : patch.freightAmount;
      updated.freight.amount =
        nextAmt !== null && nextAmt !== undefined
          ? { value: nextAmt, status: "quoted", ...(patch.freightRaw ? { raw: patch.freightRaw } : {}) }
          : { value: null, status: "unknown" };
      updated.flags = clearConflictFlag(updated.flags, "freight");
      fieldsChanged.push("freight");
    } else {
      const msg = `freight (was ${prevCert}${prevAmt !== null ? ` ₹${prevAmt}` : ""}, reply says ${patch.freightCertainty}${patch.freightAmount !== null && patch.freightAmount !== undefined ? ` ₹${patch.freightAmount}` : ""})`;
      conflicts.push(msg);
      updated.flags.push(`conflicting: ${msg}`);
      updated.freight.amount = {
        ...updated.freight.amount,
        status: "conflicting",
        note: `Reply states ${patch.freightCertainty} (contradicts prior ${prevCert}).`,
      };
    }
  } else if (patch.freightAmount !== null && patch.freightAmount !== undefined) {
    updated.freight.amount = mergeField(
      "freight.amount",
      updated.freight.amount,
      patch.freightAmount,
      patch.freightRaw
    );
  }

  if (patch.freightTaxTreatment !== null && patch.freightTaxTreatment !== undefined) {
    updated.freight.taxTreatment = mergeField(
      "freight.taxTreatment",
      updated.freight.taxTreatment,
      patch.freightTaxTreatment
    );
  }

  // Stock confirmed qty
  if (patch.stockConfirmedQty !== null && patch.stockConfirmedQty !== undefined) {
    const curStock = updated.stockConfirmedQty ?? { value: null, status: "unknown" as const };
    updated.stockConfirmedQty = mergeField(
      "stockConfirmedQty",
      curStock,
      patch.stockConfirmedQty,
      patch.stockRaw
    );
  }

  // Delivery merge (tentative wording never counts as confirmation)
  const isTentative =
    patch.deliveryTentative ||
    hasTentativeDeliveryClause(patch.deliveryWording, rawReplyText);

  if (isTentative) {
    if (patch.deliveryWording && updated.delivery.wording.status === "unknown") {
      updated.delivery.wording = {
        value: patch.deliveryWording,
        status: "quoted",
        raw: patch.deliveryWording,
        note: "Tentative wording; not confirmed.",
      };
      fieldsChanged.push("delivery.wording");
    }
  } else {
    if (patch.deliveryKind !== null && patch.deliveryKind !== undefined) {
      if (updated.delivery.kind === "unknown" || updated.delivery.kind === "unclear") {
        updated.delivery.kind = patch.deliveryKind;
        fieldsChanged.push("delivery.kind");
      } else if (updated.delivery.kind !== patch.deliveryKind && buyerConfirmedRevision) {
        updated.delivery.kind = patch.deliveryKind;
        fieldsChanged.push("delivery.kind");
      }
    }
    if (patch.arrivalDateIso !== null && patch.arrivalDateIso !== undefined) {
      updated.delivery.arrivalDate = mergeField(
        "delivery.arrivalDate",
        updated.delivery.arrivalDate,
        patch.arrivalDateIso,
        patch.deliveryWording
      );
    }
    if (patch.deliveryDaysUpper !== null && patch.deliveryDaysUpper !== undefined) {
      updated.delivery.dispatchDays = mergeField(
        "delivery.days",
        updated.delivery.dispatchDays,
        patch.deliveryDaysUpper,
        patch.deliveryWording
      );
    }
    if (patch.deliveryDaysLower !== null && patch.deliveryDaysLower !== undefined) {
      const curMin = updated.delivery.minDays ?? { value: null, status: "unknown" as const };
      updated.delivery.minDays = mergeField(
        "delivery.minDays",
        curMin,
        patch.deliveryDaysLower,
        patch.deliveryWording
      );
    }
    if (patch.deliveryWording && updated.delivery.wording.status === "unknown") {
      updated.delivery.wording = {
        value: patch.deliveryWording,
        status: "quoted",
        raw: patch.deliveryWording,
      };
      fieldsChanged.push("delivery.wording");
    }
  }

  // Terms (never reset receivedAt or validDays!)
  updated.terms.advancePct = mergeField("advancePct", updated.terms.advancePct, patch.advancePct);
  updated.terms.creditDays = mergeField("creditDays", updated.terms.creditDays, patch.creditDays);
  updated.terms.paymentMode = mergeField("paymentMode", updated.terms.paymentMode, patch.paymentMode);
  if (patch.taxInvoiceStated !== null && patch.taxInvoiceStated !== undefined) {
    if (updated.terms.taxInvoiceStated == null) {
      updated.terms.taxInvoiceStated = patch.taxInvoiceStated;
      fieldsChanged.push("taxInvoiceStated");
    }
  }
  if (patch.invoiceType !== null && patch.invoiceType !== undefined) {
    const curInv = updated.invoiceType ?? "unknown";
    if (curInv === "unknown") {
      updated.invoiceType = patch.invoiceType;
      fieldsChanged.push("invoiceType");
    } else if (curInv !== patch.invoiceType) {
      if (buyerConfirmedRevision) {
        updated.invoiceType = patch.invoiceType;
        updated.flags = clearConflictFlag(updated.flags, "invoiceType");
        fieldsChanged.push("invoiceType");
      } else {
        const msg = `invoiceType (was ${curInv}, reply says ${patch.invoiceType})`;
        conflicts.push(msg);
        updated.flags.push(`conflicting: ${msg}`);
      }
    }
  }

  // Mark answered open thread if applicable
  if (patch.answeredQuestion) {
    for (const thread of updated.openThreads) {
      if (!thread.answered) {
        thread.answered = true;
        fieldsChanged.push("openThreads");
      }
    }
  }

  // Explicitly preserve quote validity anchor
  updated.receivedAt = previousQuote.receivedAt;
  updated.terms.validDays = previousQuote.terms.validDays;
  updated.terms.validity = previousQuote.terms.validity;

  const nextQuotes: Record<string, SupplierQuote> = {
    ...quotes,
    [targetQuoteId]: updated,
  };
  const afterComparison = compareSuppliers(requirement, Object.values(nextQuotes), currentNow);
  const afterEval = afterComparison.suppliers.find((s) => s.quoteId === targetQuoteId);
  const blockersLeft = afterEval
    ? afterEval.flags.filter((f) => f.severity === "blocker").map((f) => f.code)
    : [];
  const blockersCleared = blockersBefore.filter((code) => !blockersLeft.includes(code));

  const status: ReplyPatchResult["status"] =
    conflicts.length > 0 && fieldsChanged.length === 0
      ? "conflict_detected"
      : fieldsChanged.length > 0 || conflicts.length > 0
        ? "patched"
        : "no_change";

  return {
    status,
    supplier,
    quoteId: targetQuoteId,
    previousQuote,
    updatedQuote: updated,
    fieldsChanged,
    conflicts,
    blockersCleared,
    blockersLeft,
    decisionBefore: beforeComparison.decision,
    decisionAfter: afterComparison.decision,
    comparisonAfter: toSlimComparisonSummary(caseId, afterComparison),
  };
}
