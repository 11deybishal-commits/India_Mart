import { now } from "./clock";
import { calculateLandedCost, formatInr, quoteToCostInput, type CostResult } from "./cost_engine";
import { deliveryState, parseDateOrNull, validityState, type DeliveryState, type ValidityState } from "./deadline";
import type { Requirement, SupplierQuote } from "./schemas";

export type FlagCode =
  | "SPEC_MISMATCH"
  | "SPEC_UNKNOWN"
  | "MOQ_EXCEEDS_NEED"
  | "TAX_UNKNOWN"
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

export interface EvaluatedSupplier {
  quoteId: string;
  supplier: string;
  quote: SupplierQuote;
  cost: CostResult;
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
  suppliers: EvaluatedSupplier[];
  display: string;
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

  // 2. Non-INR currency
  if (q.currency !== "INR" || q.flags.some((f) => f.includes("non-INR"))) {
    flags.push({
      code: "NON_INR_CURRENCY",
      severity: "blocker",
      reason: `Non-INR currency (${q.currency}) detected; not converted automatically.`,
    });
  }

  // 3. Conflicting facts
  if (
    q.pricing.rate.status === "conflicting" ||
    q.flags.some((f) => f.startsWith("conflicting:"))
  ) {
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

  // 5. Spec check (ply)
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
  if (/stock|subject to availability/i.test(wording) || /stock/i.test(notes)) {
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
  } else if (dState === "unknown" && !flags.some((f) => f.code === "STOCK_CONDITIONAL")) {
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
    const exp = flags.some((f) => f.code === "QUOTE_EXPIRING") ? " · quote expiring soon" : "";
    const open = flags.some((f) => f.code === "OPEN_QUESTION_PENDING") ? " · reply pending" : "";
    return `? ${supplier.padEnd(10)} ${formatInr(cost.payableBeforeUnquoted)}+  freight/terms unquoted${extras}${exp}${open}`;
  }

  if (cost.completeness === "estimated") {
    const reason =
      cost.assumptions.find((a) => /freight/i.test(a) || /weight/i.test(a)) ??
      "includes estimates";
    return `~ ${supplier.padEnd(10)} ${formatInr(cost.estimatedTotal)}  estimated: ${reason}`;
  }

  if (cost.completeness === "complete") {
    const scopeNote = flags.some((f) => f.code === "STOCK_CONDITIONAL" || f.code === "SCOPE_VAGUE")
      ? "stated, stock/scope unconfirmed"
      : "confirmed";
    return `✔ ${supplier.padEnd(10)} ${formatInr(cost.knownTotal)}  ${scopeNote}`;
  }

  return `⚠ ${supplier.padEnd(10)} unknown total (missing price/basis)`;
}

export function compareSuppliers(
  req: Requirement,
  quotes: SupplierQuote[],
  currentNow: Date = now()
): ComparisonResult {
  const evaluated: EvaluatedSupplier[] = quotes.map((q) => {
    const supplier = q.supplier.value ?? q.id;
    const cost = calculateLandedCost(req.quantity, quoteToCostInput(q));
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

  const lines: string[] = [
    `VERDICT: ${verdict}`,
    "",
    `WHY: ${why.join(" ")}`,
    "",
    `WHAT EACH SUPPLIER COSTS FOR ${req.quantity} ${req.item.toUpperCase()}:`,
    ...evaluated.map((e) => e.displayLine),
  ];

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
    suppliers: evaluated,
    display: lines.join("\n"),
  };
}
