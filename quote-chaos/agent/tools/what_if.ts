import { defineTool, toolOutput } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import { compareSuppliers, evaluateSplitOrder } from "../lib/comparison_rules";
import { formatInr } from "../lib/cost_engine";
import type { SupplierQuote } from "../lib/schemas";

export default defineTool({
  description:
    "Recompute comparison for a scenario (new quantity, deadline, cash_discount, or split order across 2 suppliers) without saving.",
  inputSchema: z.object({
    quantity: z.number().int().positive().optional(),
    deadline: z.string().optional(),
    apply: z.enum(["cash_discount"]).optional(),
    supplier: z.string().optional(),
    split: z
      .array(
        z.object({
          supplier: z.string().min(1),
          quantity: z.number().int().positive(),
        })
      )
      .optional(),
    caseId: z.string().optional(),
  }),
  toModelOutput(output) {
    const o = output as { status?: string; message?: string; display?: string; notes?: string[] };
    if (o.status === "error") {
      return toolOutput.errorText(o.message ?? "What-if error");
    }
    return toolOutput.text(`${o.display ?? ""}${o.notes?.length ? `\n\nNOTES:\n- ${o.notes.join("\n- ")}` : ""}`);
  },
  async execute({ quantity, deadline, apply, supplier, split, caseId }) {
    const active = getActiveCase(caseState.get(), caseId);
    if (!active) {
      return { status: "error" as const, message: "No active buying case." };
    }

    if (split !== undefined) {
      return evaluateSplitOrder(
        {
          ...active.requirement,
          ...(quantity !== undefined ? { quantity } : {}),
          ...(deadline !== undefined ? { deadline } : {}),
        },
        Object.values(active.quotes),
        split,
        now()
      );
    }

    const scenarioReq = {
      ...active.requirement,
      ...(quantity !== undefined ? { quantity } : {}),
      ...(deadline !== undefined ? { deadline } : {}),
    };

    const quotes: SupplierQuote[] = Object.values(active.quotes).map((q) => {
      if (
        apply === "cash_discount" &&
        q.pricing.conditionalDiscounts?.length &&
        (!supplier || q.supplier.value?.toLowerCase().includes(supplier.toLowerCase())) &&
        q.pricing.rate.value !== null
      ) {
        const disc = q.pricing.conditionalDiscounts[0];
        const discountedRate = Number((q.pricing.rate.value * (1 - disc.pct / 100)).toFixed(4));
        return {
          ...q,
          pricing: {
            ...q.pricing,
            rate: {
              ...q.pricing.rate,
              value: discountedRate,
              note: `Scenario: ${disc.pct}% ${disc.label} applied (${disc.condition})`,
            },
          },
        };
      }
      return q;
    });

    const res = compareSuppliers(scenarioReq, quotes, now());
    const notes: string[] = [];
    if (apply === "cash_discount") {
      notes.push(
        "Cash discount scenario applied — verify whether a proper GST tax invoice is still issued."
      );
    }
    if (quantity && quantity !== active.requirement.quantity) {
      notes.push(
        `Quantity changed from ${active.requirement.quantity} to ${quantity}. Note: lump-sum quotes for ${active.requirement.quantity} (e.g. Om) cannot be assumed valid for ${quantity} without re-quoting.`
      );
    }

    return {
      scenario: {
        quantity: scenarioReq.quantity,
        deadline: scenarioReq.deadline,
        apply,
      },
      decision: res.decision,
      verdict: res.verdict,
      breakEven: res.breakEven,
      notes,
      suppliers: res.suppliers.map((s) => ({
        supplier: s.supplier,
        total: formatInr(s.cost.estimatedTotal ?? s.cost.payableBeforeUnquoted),
        surplusQty: s.cost.surplusQty,
        comparable: s.cost.comparable,
        displayLine: s.displayLine,
      })),
      display: res.display,
    };
  },
});
