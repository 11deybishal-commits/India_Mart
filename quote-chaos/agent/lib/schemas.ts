import { z } from "zod";

export const EvidenceStatusSchema = z.enum(["quoted", "calculated", "unknown", "conflicting"]);
export type EvidenceStatus = z.infer<typeof EvidenceStatusSchema>;

export const EvidenceSourceSchema = z.object({
  source: z.string(),
  excerpt: z.string().optional(),
});

export function FieldSchema<T extends z.ZodTypeAny>(valueSchema: T) {
  return z.object({
    value: valueSchema.nullable(),
    status: EvidenceStatusSchema,
    raw: z.string().optional(),
    evidence: EvidenceSourceSchema.optional(),
    confidence: z.number().min(0).max(1).optional(),
    note: z.string().optional(),
  });
}

export type Field<T> = {
  value: T | null;
  status: EvidenceStatus;
  raw?: string;
  evidence?: { source: string; excerpt?: string };
  confidence?: number;
  note?: string;
};

export function unknownField<T>(note?: string): Field<T> {
  return note ? { value: null, status: "unknown", note } : { value: null, status: "unknown" };
}

export function quotedField<T>(value: T, raw?: string, source?: string): Field<T> {
  return {
    value,
    status: "quoted",
    ...(raw !== undefined ? { raw } : {}),
    ...(source ? { evidence: { source, excerpt: raw } } : {}),
  };
}

export const DimensionsSchema = z.object({
  l: z.number().positive(),
  w: z.number().positive(),
  h: z.number().positive(),
  unit: z.enum(["in", "cm", "mm"]).default("in"),
});
export type Dimensions = z.infer<typeof DimensionsSchema>;

export const GstRegistrationSchema = z.enum(["regular", "composition", "unregistered", "unknown"]);
export type GstRegistration = z.infer<typeof GstRegistrationSchema>;

export const InvoiceTypeSchema = z.enum(["tax_invoice", "bill_of_supply", "no_bill", "unknown"]);
export type InvoiceType = z.infer<typeof InvoiceTypeSchema>;

export const RequirementSchema = z.object({
  caseId: z.string().optional(),
  item: z.string().min(1),
  quantity: z.number().int().positive(),
  spec: z
    .object({
      ply: z.number().int().positive().optional(),
      dims: DimensionsSchema.optional(),
      material: z.string().optional(),
      mustHave: z.array(z.string()).optional(),
    })
    .default({}),
  destination: z.string().min(1),
  deadline: z.string().optional(),
  needTaxInvoice: z.boolean().optional(),
  gstRegistration: GstRegistrationSchema.optional(),
  maxBudget: z.number().positive().optional(),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const FreightCertaintySchema = z.enum(["fixed", "approximate", "included", "free", "unknown"]);
export type FreightCertainty = z.infer<typeof FreightCertaintySchema>;

export const PricingBasisSchema = z.enum(["per_piece", "per_kg", "lump_sum", "unknown"]);
export type PricingBasis = z.infer<typeof PricingBasisSchema>;

export const DeliveryKindSchema = z.enum(["arrival", "dispatch", "unclear", "unknown"]);
export type DeliveryKind = z.infer<typeof DeliveryKindSchema>;

export const VariantSchema = z.object({
  label: z.string(),
  rate: z.number(),
  spec: z.string(),
});

export const ConditionalDiscountSchema = z.object({
  label: z.string(),
  pct: z.number(),
  condition: z.string(),
});

export const OpenThreadSchema = z.object({
  askedAt: z.string().optional(),
  question: z.string(),
  answered: z.boolean(),
});

export const CandidateOpenThreadSchema = z.object({
  askedAt: z.string().nullable(),
  question: z.string(),
  answered: z.boolean(),
});

export const SupplierQuoteSchema = z.object({
  id: z.string(),
  supplier: FieldSchema(z.string()),
  channel: z.enum(["whatsapp", "email", "pdf", "image", "voice", "text"]),
  receivedAt: z.string().optional(),
  currency: z.string().default("INR"),
  spec: z.object({
    ply: FieldSchema(z.number()),
    dims: FieldSchema(z.string()),
    material: FieldSchema(z.string()),
    notes: FieldSchema(z.string()),
  }),
  pricing: z.object({
    basis: PricingBasisSchema,
    rate: FieldSchema(z.number()),
    lumpSumQty: FieldSchema(z.number()).optional(),
    weightPerBoxKg: FieldSchema(z.number()).optional(),
    weightApproximate: z.boolean().optional(),
    gstRate: FieldSchema(z.number()),
    taxIncluded: FieldSchema(z.boolean()),
    variants: z.array(VariantSchema).optional(),
    conditionalDiscounts: z.array(ConditionalDiscountSchema).optional(),
  }),
  moq: FieldSchema(z.number()),
  freight: z.object({
    amount: FieldSchema(z.number()),
    certainty: FreightCertaintySchema,
    condition: z.string().optional(),
    taxTreatment: FieldSchema(z.enum(["included", "extra", "unknown"])),
  }),
  delivery: z.object({
    kind: DeliveryKindSchema.default("unknown"),
    dispatchDays: FieldSchema(z.number()),
    minDays: FieldSchema(z.number()).optional(),
    transitDays: FieldSchema(z.number()),
    arrivalDate: FieldSchema(z.string()),
    wording: FieldSchema(z.string()),
  }),
  terms: z.object({
    advancePct: FieldSchema(z.number()),
    creditDays: FieldSchema(z.number()),
    validity: FieldSchema(z.string()),
    validDays: z.number().nullable().optional(),
    paymentMode: FieldSchema(z.string()),
    taxInvoiceStated: z.boolean().nullable().optional(),
  }),
  invoiceType: InvoiceTypeSchema.optional(),
  stockConfirmedQty: FieldSchema(z.number()).optional(),
  extras: FieldSchema(z.array(z.string())),
  openThreads: z.array(OpenThreadSchema).default([]),
  flags: z.array(z.string()).default([]),
  needsBuyerConfirmation: z.boolean().optional(),
});
export type SupplierQuote = z.infer<typeof SupplierQuoteSchema>;

/**
 * Lightweight schema for LLM structured extraction (no .default() traps for open models).
 */
export const ExtractedQuoteCandidateSchema = z.object({
  supplierName: z.string().nullable(),
  supplierRaw: z.string().nullable(),
  currency: z.string().nullable(),
  ply: z.number().nullable(),
  plyRaw: z.string().nullable(),
  dims: z.string().nullable(),
  dimsRaw: z.string().nullable(),
  material: z.string().nullable(),
  specNotes: z.string().nullable(),
  pricingBasis: PricingBasisSchema,
  rate: z.number().nullable(),
  rateRaw: z.string().nullable(),
  lumpSumQty: z.number().nullable(),
  weightPerBoxKg: z.number().nullable(),
  weightPerBoxRaw: z.string().nullable(),
  weightApproximate: z.boolean().nullable(),
  gstRate: z.number().nullable(),
  gstRaw: z.string().nullable(),
  taxIncluded: z.boolean().nullable(),
  variants: z.array(VariantSchema),
  conditionalDiscounts: z.array(ConditionalDiscountSchema),
  moq: z.number().nullable(),
  moqRaw: z.string().nullable(),
  freightAmount: z.number().nullable(),
  freightRaw: z.string().nullable(),
  freightCertainty: FreightCertaintySchema,
  freightCondition: z.string().nullable(),
  freightTaxTreatment: z.enum(["included", "extra", "unknown"]),
  deliveryKind: DeliveryKindSchema,
  deliveryDaysLower: z.number().nullable(),
  deliveryDaysUpper: z.number().nullable(),
  arrivalDateIso: z.string().nullable(),
  deliveryWording: z.string().nullable(),
  advancePct: z.number().nullable(),
  creditDays: z.number().nullable(),
  validityText: z.string().nullable(),
  validDays: z.number().nullable(),
  paymentMode: z.string().nullable(),
  taxInvoiceStated: z.boolean().nullable(),
  invoiceType: InvoiceTypeSchema.optional(),
  stockConfirmedQty: z.number().nullable().optional(),
  extras: z.array(z.string()),
  openThreads: z.array(CandidateOpenThreadSchema),
  instructionLikeTextDetected: z.boolean(),
  conflictingFacts: z.array(z.string()),
});
export type ExtractedQuoteCandidate = z.infer<typeof ExtractedQuoteCandidateSchema>;

export const ExtractedReplyPatchSchema = z.object({
  supplierName: z.string().nullable(),
  ply: z.number().nullable(),
  dims: z.string().nullable(),
  pricingBasis: PricingBasisSchema.nullable(),
  rate: z.number().nullable(),
  rateRaw: z.string().nullable(),
  lumpSumQty: z.number().nullable(),
  weightPerBoxKg: z.number().nullable(),
  weightApproximate: z.boolean().nullable(),
  gstRate: z.number().nullable(),
  gstRaw: z.string().nullable(),
  taxIncluded: z.boolean().nullable(),
  moq: z.number().nullable(),
  freightAmount: z.number().nullable(),
  freightRaw: z.string().nullable(),
  freightCertainty: FreightCertaintySchema.nullable(),
  freightTaxTreatment: z.enum(["included", "extra", "unknown"]).nullable(),
  deliveryKind: DeliveryKindSchema.nullable(),
  deliveryDaysLower: z.number().nullable(),
  deliveryDaysUpper: z.number().nullable(),
  arrivalDateIso: z.string().nullable(),
  deliveryWording: z.string().nullable(),
  deliveryTentative: z.boolean(),
  stockConfirmedQty: z.number().nullable(),
  stockRaw: z.string().nullable(),
  advancePct: z.number().nullable(),
  creditDays: z.number().nullable(),
  paymentMode: z.string().nullable(),
  invoiceType: InvoiceTypeSchema.nullable(),
  taxInvoiceStated: z.boolean().nullable(),
  answeredQuestion: z.string().nullable(),
  instructionLikeTextDetected: z.boolean(),
  conflictingFacts: z.array(z.string()),
});
export type ExtractedReplyPatch = z.infer<typeof ExtractedReplyPatchSchema>;

export function candidateToSupplierQuote(
  c: ExtractedQuoteCandidate,
  opts: { id: string; channel: SupplierQuote["channel"]; receivedAt?: string; sourceLabel?: string }
): SupplierQuote {
  const src = opts.sourceLabel ?? opts.channel;
  const f = <T>(val: T | null | undefined, raw?: string | null): Field<T> =>
    val !== null && val !== undefined
      ? {
          value: val,
          status: "quoted",
          ...(raw ? { raw, evidence: { source: src, excerpt: raw } } : {}),
        }
      : {
          value: null,
          status: "unknown",
          ...(raw ? { raw, evidence: { source: src, excerpt: raw } } : {}),
        };

  let normalizedGst: number | null = c.gstRate;
  if (normalizedGst !== null && normalizedGst > 1) {
    normalizedGst = normalizedGst / 100;
  }

  const flags: string[] = [];
  if (c.instructionLikeTextDetected) {
    flags.push("contains instruction-like text");
  }
  if (c.currency && c.currency.toUpperCase() !== "INR") {
    flags.push(`non-INR currency: ${c.currency}`);
  }
  for (const cf of c.conflictingFacts) {
    flags.push(`conflicting: ${cf}`);
  }

  return {
    id: opts.id,
    supplier: f(c.supplierName, c.supplierRaw ?? c.supplierName),
    channel: opts.channel,
    ...(opts.receivedAt ? { receivedAt: opts.receivedAt } : {}),
    currency: c.currency?.toUpperCase() || "INR",
    spec: {
      ply: f(c.ply, c.plyRaw),
      dims: f(c.dims, c.dimsRaw),
      material: f(c.material, c.material),
      notes: f(c.specNotes, c.specNotes),
    },
    pricing: {
      basis: c.pricingBasis,
      rate:
        c.conflictingFacts.length > 0 && c.rate !== null
          ? { value: c.rate, status: "conflicting", ...(c.rateRaw ? { raw: c.rateRaw } : {}) }
          : f(c.rate, c.rateRaw),
      lumpSumQty: f(c.lumpSumQty, c.lumpSumQty ? String(c.lumpSumQty) : null),
      weightPerBoxKg: f(c.weightPerBoxKg, c.weightPerBoxRaw),
      weightApproximate: c.weightApproximate ?? undefined,
      gstRate: f(normalizedGst, c.gstRaw),
      taxIncluded: f(c.taxIncluded, c.gstRaw),
      variants: c.variants,
      conditionalDiscounts: c.conditionalDiscounts,
    },
    moq: f(c.moq, c.moqRaw),
    freight: {
      amount: f(c.freightAmount, c.freightRaw),
      certainty: c.freightCertainty,
      ...(c.freightCondition ? { condition: c.freightCondition } : {}),
      taxTreatment: {
        value: c.freightTaxTreatment,
        status: c.freightTaxTreatment === "unknown" ? "unknown" : "quoted",
      },
    },
    delivery: {
      kind: c.deliveryKind,
      dispatchDays:
        c.deliveryKind === "dispatch" ||
        c.deliveryKind === "unclear" ||
        (c.deliveryKind === "arrival" && c.deliveryDaysUpper !== null && !c.arrivalDateIso)
          ? f(c.deliveryDaysUpper, c.deliveryWording)
          : unknownField<number>(),
      ...(c.deliveryDaysLower !== null && c.deliveryKind !== "unknown"
        ? { minDays: f(c.deliveryDaysLower, c.deliveryWording) }
        : {}),
      transitDays: unknownField<number>(),
      arrivalDate: f(c.arrivalDateIso, c.deliveryWording),
      wording: f(c.deliveryWording, c.deliveryWording),
    },
    terms: {
      advancePct: f(c.advancePct, c.advancePct !== null ? `${c.advancePct}%` : null),
      creditDays: f(c.creditDays, c.creditDays !== null ? `${c.creditDays} days` : null),
      validity: f(c.validityText, c.validityText),
      validDays: c.validDays,
      paymentMode: f(c.paymentMode, c.paymentMode),
      taxInvoiceStated: c.taxInvoiceStated,
    },
    invoiceType: c.invoiceType ?? "unknown",
    ...(c.stockConfirmedQty !== null && c.stockConfirmedQty !== undefined
      ? { stockConfirmedQty: f(c.stockConfirmedQty, `${c.stockConfirmedQty}`) }
      : {}),
    extras:
      c.extras.length > 0
        ? { value: c.extras, status: "quoted" }
        : { value: null, status: "unknown" },
    openThreads: c.openThreads.map((t) => ({
      ...(t.askedAt ? { askedAt: t.askedAt } : {}),
      question: t.question,
      answered: t.answered,
    })),
    flags,
    needsBuyerConfirmation: opts.channel === "image",
  };
}
