import type { ComparisonResult, EvaluatedSupplier } from "./comparison_rules";
import { formatInr } from "./cost_engine";
import type { Requirement } from "./schemas";

export interface ClarificationQuestion {
  supplier: string;
  question: string;
  whyItMatters: string;
  impactScore: number; // transparent heuristic: eligibility(3) + rank(2) + deadline(2) + speed(1)
  resolvesFast: string;
}

export interface ClarificationPlan {
  firstCall: string | null;
  topQuestions: ClarificationQuestion[];
  bySupplier: Record<string, ClarificationQuestion[]>;
  display: string;
}

function buildQuestionsForSupplier(req: Requirement, ev: EvaluatedSupplier): ClarificationQuestion[] {
  const qs: ClarificationQuestion[] = [];
  const hasDeadline = Boolean(req.deadline);
  const s = ev.supplier;
  const isTopContender =
    ev.cost.comparable &&
    (ev.cost.estimatedTotal ?? 9e9) <= 8500;

  const codes = new Set(ev.flags.map((f) => f.code));

  if (codes.has("STOCK_CONDITIONAL") || codes.has("DELIVERY_UNKNOWN")) {
    qs.push({
      supplier: s,
      question: `Is all ${req.quantity}-piece stock ready today, and what exact date will it arrive in ${req.destination}?`,
      whyItMatters: isTopContender
        ? `${s} has the lowest stated cost; stock and arrival date decide whether it is even usable before your deadline.`
        : `Confirms whether ${s} can meet your deadline.`,
      impactScore: 3 + (isTopContender ? 2 : 0) + (hasDeadline ? 2 : 1) + 1,
      resolvesFast: "1 phone call (2 mins)",
    });
  }

  if (codes.has("SCOPE_VAGUE") || codes.has("TAX_UNKNOWN")) {
    const stated = formatInr(ev.cost.estimatedTotal ?? ev.cost.preTaxSubtotal);
    qs.push({
      supplier: s,
      question:
        codes.has("SCOPE_VAGUE")
          ? `Does ${stated} include GST, freight to ${req.destination}, and a proper GST tax invoice?`
          : `What is the exact GST % and will you issue a proper GST tax invoice?`,
      whyItMatters: "Unconfirmed tax or freight can add 18%+ or ₹1,000+ and flip the cheapest supplier.",
      impactScore: 3 + (isTopContender ? 2 : 1) + 1,
      resolvesFast: "WhatsApp / call",
    });
  }

  if (codes.has("SPEC_UNKNOWN") || codes.has("SPEC_MISMATCH")) {
    qs.push({
      supplier: s,
      question: `Please confirm the exact rate for ${req.spec.ply ?? 3}-ply ${req.spec.dims ? `${req.spec.dims.l}x${req.spec.dims.w}x${req.spec.dims.h} ${req.spec.dims.unit}` : ""} boxes, with GST and freight.`,
      whyItMatters: "Cannot compare against 3-ply quotes until specification and tax/freight are confirmed.",
      impactScore: 3 + 2 + 1,
      resolvesFast: "WhatsApp / call",
    });
  }

  if (codes.has("DISPATCH_NOT_DELIVERY")) {
    qs.push({
      supplier: s,
      question: `After dispatch, what is the exact arrival date in ${req.destination}?`,
      whyItMatters: "Dispatch time is not delivery time — transit days could affect your festival deadline.",
      impactScore: 2 + (hasDeadline ? 2 : 1) + 1,
      resolvesFast: "Email / WhatsApp",
    });
  }

  if (codes.has("FREIGHT_APPROX") || codes.has("FREIGHT_UNQUOTED")) {
    qs.push({
      supplier: s,
      question:
        codes.has("FREIGHT_APPROX")
          ? `Is ${formatInr(ev.quote.freight.amount.value)} freight fixed/final, and is GST charged on freight?`
          : `What is the exact freight charge to ${req.destination}?`,
      whyItMatters: "Locks in the true landed total so there are no surprises on the bill.",
      impactScore: (codes.has("FREIGHT_UNQUOTED") ? 3 : 2) + (isTopContender ? 2 : 1),
      resolvesFast: "Email / WhatsApp",
    });
  }

  if (codes.has("WEIGHT_APPROXIMATE")) {
    qs.push({
      supplier: s,
      question: `Is ${ev.quote.pricing.weightPerBoxKg?.value} kg the final billable weight, and does free delivery cover your ${req.destination} address?`,
      whyItMatters: `Validates the ${formatInr(ev.cost.estimatedTotal)} estimate.`,
      impactScore: 2 + 1 + 1,
      resolvesFast: "Phone / email",
    });
  }

  if (codes.has("MOQ_EXCEEDS_NEED")) {
    qs.push({
      supplier: s,
      question: `Can you supply ${req.quantity} boxes instead of MOQ ${ev.quote.moq.value}, and what is the freight?`,
      whyItMatters: `Avoids paying for ${ev.cost.surplusQty} extra boxes (${formatInr(ev.cost.cashOutlayPerRequiredBox)}/required box).`,
      impactScore: 3 + 1,
      resolvesFast: "WhatsApp",
    });
  }

  if (codes.has("OPEN_QUESTION_PENDING") || codes.has("QUOTE_EXPIRING")) {
    qs.push({
      supplier: s,
      question: `Can you confirm delivery within your requested timeline, and extend the quote validity?`,
      whyItMatters: "Keeps your backup option with logo printing and credit alive before expiry.",
      impactScore: 2 + (hasDeadline ? 2 : 1),
      resolvesFast: "Phone / WhatsApp",
    });
  }

  if (codes.has("CONFLICTING_FACTS")) {
    qs.push({
      supplier: s,
      question: `Your quote has conflicting terms — please confirm the exact final price, freight, and payment terms in writing.`,
      whyItMatters: "Conflicting terms block comparison until you confirm which figure applies.",
      impactScore: 3 + (isTopContender ? 2 : 1) + 1,
      resolvesFast: "Phone / WhatsApp",
    });
  }

  if (codes.has("GST_RATE_CHECK")) {
    qs.push({
      supplier: s,
      question: `Please confirm the HSN code (4819 10) and applicable GST % rate for these corrugated boxes.`,
      whyItMatters: "Corrugated boxes generally attract 5% GST since 22 Sep 2025; confirming HSN/rate avoids overpaying tax.",
      impactScore: 2 + (isTopContender ? 1 : 0),
      resolvesFast: "WhatsApp / email",
    });
  }

  if (ev.itc?.askForRate) {
    qs.push({
      supplier: s,
      question: `Will you issue a valid GST tax invoice, and what GST % is included in your price?`,
      whyItMatters: "Required to calculate your Input Tax Credit (ITC) after-tax cost.",
      impactScore: 2 + (isTopContender ? 1 : 0),
      resolvesFast: "WhatsApp / email",
    });
  }

  if (codes.has("CASH_DISCOUNT_INVOICE_RISK")) {
    qs.push({
      supplier: s,
      question: `If paying cash for the 2% discount, will you still issue a proper GST tax invoice?`,
      whyItMatters: "A cash discount without a GST invoice can lose input tax credit.",
      impactScore: 2,
      resolvesFast: "Phone",
    });
  }

  return qs;
}

export function planClarifications(
  req: Requirement,
  comparison: ComparisonResult,
  supplierFilter?: string
): ClarificationPlan {
  const bySupplier: Record<string, ClarificationQuestion[]> = {};
  const all: ClarificationQuestion[] = [];

  for (const ev of comparison.suppliers) {
    if (supplierFilter && !ev.supplier.toLowerCase().includes(supplierFilter.toLowerCase())) {
      continue;
    }
    const qs = buildQuestionsForSupplier(req, ev).sort((a, b) => b.impactScore - a.impactScore);
    if (qs.length > 0) {
      bySupplier[ev.supplier] = qs;
      all.push(...qs);
    }
  }

  all.sort((a, b) => b.impactScore - a.impactScore);
  const topQuestions = all.slice(0, 3);
  const firstCall = topQuestions[0]?.supplier ?? comparison.firstCall;

  const lines: string[] = [];
  if (firstCall) {
    lines.push(`CALL FIRST: ${firstCall}`);
  }
  lines.push("TOP QUESTIONS (ranked by decision impact):");
  topQuestions.forEach((q, idx) => {
    lines.push(`${idx + 1}. [${q.supplier}] ${q.question} — ${q.whyItMatters}`);
  });

  return {
    firstCall,
    topQuestions,
    bySupplier,
    display: lines.join("\n"),
  };
}
