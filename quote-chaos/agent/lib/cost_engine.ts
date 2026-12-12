import Decimal from "decimal.js";
import type {
  FreightCertainty,
  GstRegistration,
  InvoiceType,
  PricingBasis,
  SupplierQuote,
} from "./schemas";

export type Basis = PricingBasis;
export type Completeness = "complete" | "estimated" | "partial" | "unknown";

export interface CostInput {
  supplier: string;
  basis: Basis;
  rate: number | null; // per piece, per kg, or lump-sum total
  lumpSumQty?: number | null; // qty the lump sum covers
  weightPerBoxKg?: number | null;
  weightApproximate?: boolean;
  gstRate: number | null; // e.g. 0.18
  taxIncluded: boolean | null; // null = unknown
  moq: number | null;
  freight: {
    amount: number | null;
    certainty: FreightCertainty;
    taxTreatment?: "included" | "extra" | "unknown";
  };
}

export interface CostResult {
  supplier: string;
  requiredQty: number;
  orderQty: number;
  surplusQty: number;
  preTaxSubtotal: number | null;
  taxAmount: number | null;
  knownFreight: number | null;
  approximateFreight: number | null;
  payableBeforeUnquoted: number | null; // best known cash figure, excluding unquoted components
  knownTotal: number | null; // only when fully confirmed
  estimatedTotal: number | null; // includes approximations
  purchaseCostPerBox: number | null; // total / orderQty
  cashOutlayPerRequiredBox: number | null; // total / requiredQty (exposes MOQ surplus)
  completeness: Completeness;
  comparable: boolean; // complete | estimated
  assumptions: string[];
  blockers: string[];
  warnings: string[];
}

Decimal.set({ precision: 40 });
const D = (n: number) => new Decimal(n);
const r2 = (d: Decimal | null) =>
  d === null ? null : d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();

export function calculateLandedCost(requiredQty: number, q: CostInput): CostResult {
  const assumptions: string[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  let approx = false;

  // ---- order quantity -------------------------------------------------
  let orderQty = requiredQty;
  if (q.moq != null) {
    orderQty = Math.max(requiredQty, q.moq);
    if (q.moq > requiredQty) {
      warnings.push(`MOQ ${q.moq} exceeds need ${requiredQty}: ${q.moq - requiredQty} surplus units.`);
    }
  } else if (!(q.basis === "lump_sum" && q.lumpSumQty === requiredQty)) {
    assumptions.push(`MOQ not stated; assumed an order of ${requiredQty} is accepted.`);
    approx = true;
  }

  // ---- subtotal -------------------------------------------------------
  let subtotal: Decimal | null = null;
  if (q.rate == null) {
    blockers.push("Price not stated.");
  } else if (q.basis === "per_piece") {
    subtotal = D(q.rate).mul(orderQty);
  } else if (q.basis === "per_kg") {
    if (q.weightPerBoxKg == null) {
      blockers.push("Box weight not stated, so per-kg price cannot be converted.");
    } else {
      subtotal = D(q.rate).mul(D(q.weightPerBoxKg)).mul(orderQty);
      if (q.weightApproximate) {
        approx = true;
        assumptions.push(
          `Box weight ${q.weightPerBoxKg} kg is approximate; final billable weight must be confirmed.`
        );
      }
    }
  } else if (q.basis === "lump_sum") {
    if (q.lumpSumQty == null) {
      blockers.push("Quantity covered by the lump-sum price not stated.");
    } else if (q.lumpSumQty !== orderQty) {
      blockers.push(`Lump sum covers ${q.lumpSumQty} units but order quantity is ${orderQty}.`);
    } else {
      subtotal = D(q.rate);
    }
  } else {
    blockers.push("Pricing basis unclear (per piece / per kg / total).");
  }

  // ---- tax ------------------------------------------------------------
  let tax: Decimal | null = null;
  if (subtotal) {
    if (q.taxIncluded === true) {
      tax = D(0); // already embedded; never add again
    } else if (q.taxIncluded === false) {
      if (q.gstRate == null) blockers.push("GST is extra but the rate is not stated.");
      else tax = subtotal.mul(D(q.gstRate));
    } else {
      blockers.push("Unclear whether GST is included.");
    }
  }

  // ---- freight --------------------------------------------------------
  let freight: Decimal | null = null;
  let freightResolved = false;
  let approxFreight: Decimal | null = null;
  const f = q.freight;
  if (f.certainty === "free" || f.certainty === "included") {
    freight = D(0);
    freightResolved = true;
  } else if (f.certainty === "fixed" && f.amount != null) {
    freight = D(f.amount);
    freightResolved = true;
  } else if (f.certainty === "approximate" && f.amount != null) {
    freight = D(f.amount);
    approxFreight = freight;
    freightResolved = true;
    approx = true;
    assumptions.push(`Freight ₹${f.amount} is approximate.`);
  } else {
    blockers.push("Freight not quoted.");
  }
  if (freight && freight.gt(0) && (f.taxTreatment ?? "unknown") === "unknown") {
    warnings.push("Whether GST applies to freight is not stated; freight added at the quoted amount.");
  }

  // ---- totals ---------------------------------------------------------
  const taxResolved = subtotal !== null && tax !== null;
  const payable = taxResolved ? subtotal!.add(tax!).add(freightResolved ? freight! : D(0)) : null;

  let completeness: Completeness;
  if (!subtotal) completeness = "unknown";
  else if (!taxResolved || !freightResolved) completeness = "partial";
  else completeness = approx ? "estimated" : "complete";

  const total = completeness === "complete" || completeness === "estimated" ? payable : null;
  const cashBasis = total ?? payable;

  return {
    supplier: q.supplier,
    requiredQty,
    orderQty,
    surplusQty: orderQty - requiredQty,
    preTaxSubtotal: r2(subtotal),
    taxAmount: r2(tax),
    knownFreight:
      f.certainty === "fixed"
        ? r2(freight)
        : f.certainty === "free" || f.certainty === "included"
          ? 0
          : null,
    approximateFreight: r2(approxFreight),
    payableBeforeUnquoted: r2(payable),
    knownTotal: completeness === "complete" ? r2(total) : null,
    estimatedTotal: total ? r2(total) : null,
    purchaseCostPerBox: total ? r2(total.div(orderQty)) : null,
    cashOutlayPerRequiredBox: cashBasis ? r2(cashBasis.div(requiredQty)) : null,
    completeness,
    comparable: completeness === "complete" || completeness === "estimated",
    assumptions,
    blockers,
    warnings,
  };
}

export function quoteToCostInput(q: SupplierQuote): CostInput {
  let gstRate = q.pricing.gstRate.value;
  if (gstRate !== null && gstRate > 1) {
    gstRate = gstRate / 100;
  }
  return {
    supplier: q.supplier.value ?? q.id,
    basis: q.pricing.basis,
    rate: q.pricing.rate.value,
    lumpSumQty: q.pricing.lumpSumQty?.value ?? null,
    weightPerBoxKg: q.pricing.weightPerBoxKg?.value ?? null,
    weightApproximate: q.pricing.weightApproximate ?? false,
    gstRate,
    taxIncluded: q.pricing.taxIncluded.value,
    moq: q.moq.value,
    freight: {
      amount: q.freight.amount.value,
      certainty: q.freight.certainty,
      taxTreatment: q.freight.taxTreatment.value ?? "unknown",
    },
  };
}

export function formatInr(amount: number | null): string {
  if (amount === null) return "unknown";
  const hasPaise = Math.round(amount * 100) % 100 !== 0;
  return (
    "₹" +
    amount.toLocaleString("en-IN", {
      minimumFractionDigits: hasPaise ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}

export interface ItcInput {
  gstRegistration?: GstRegistration;
  invoiceType?: InvoiceType;
  taxIncluded: boolean | null;
  gstRate: number | null;
}

export interface ItcResult {
  effectiveCostAfterItc: number | null;
  itcAmount: number | null;
  label: string | null;
  askForRate: boolean;
  note: string | null;
}

export function calculateEffectiveCostAfterItc(
  cost: CostResult,
  input: ItcInput
): ItcResult {
  if (input.gstRegistration !== "regular" || cost.estimatedTotal === null) {
    return {
      effectiveCostAfterItc: null,
      itcAmount: null,
      label: null,
      askForRate: false,
      note: null,
    };
  }

  const invoiceType = input.invoiceType ?? "unknown";
  if (invoiceType === "bill_of_supply" || invoiceType === "no_bill") {
    return {
      effectiveCostAfterItc: cost.estimatedTotal,
      itcAmount: 0,
      label: null,
      askForRate: false,
      note: `No ITC on ${invoiceType.replace(/_/g, " ")}.`,
    };
  }

  let gstRate = input.gstRate;
  if (gstRate !== null && gstRate > 1) {
    gstRate = gstRate / 100;
  }

  let itc: Decimal;
  if (input.taxIncluded === false) {
    itc = D(cost.taxAmount ?? 0);
  } else if (input.taxIncluded === true) {
    if (gstRate === null) {
      return {
        effectiveCostAfterItc: null,
        itcAmount: null,
        label: null,
        askForRate: true,
        note: "Ask supplier for GST % rate on the tax invoice to calculate ITC.",
      };
    }
    if (cost.preTaxSubtotal === null) {
      return {
        effectiveCostAfterItc: null,
        itcAmount: null,
        label: null,
        askForRate: false,
        note: null,
      };
    }
    const gross = D(cost.preTaxSubtotal);
    itc = gross.minus(gross.div(D(1).plus(D(gstRate))));
  } else {
    return {
      effectiveCostAfterItc: null,
      itcAmount: null,
      label: null,
      askForRate: false,
      note: null,
    };
  }

  const effective = D(cost.estimatedTotal).minus(itc);
  const label = invoiceType === "unknown" ? "only with a valid tax invoice" : null;
  return {
    effectiveCostAfterItc: r2(effective),
    itcAmount: r2(itc),
    label,
    askForRate: false,
    note: label,
  };
}

export function calculateGstRateScenario(
  cost: CostResult,
  input: { taxIncluded: boolean | null; gstRate: number | null; targetRate?: number }
): number | null {
  const targetRate = input.targetRate ?? 0.05;
  if (cost.preTaxSubtotal === null || input.gstRate === null) return null;
  let gstRate = input.gstRate;
  if (gstRate > 1) gstRate = gstRate / 100;
  const freight = D(cost.knownFreight ?? cost.approximateFreight ?? 0);
  const base =
    input.taxIncluded === true
      ? D(cost.preTaxSubtotal).div(D(1).plus(D(gstRate)))
      : D(cost.preTaxSubtotal);
  return r2(base.mul(D(1).plus(D(targetRate))).plus(freight));
}
