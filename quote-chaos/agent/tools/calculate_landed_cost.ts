import { defineTool } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { calculateLandedCost, formatInr, quoteToCostInput } from "../lib/cost_engine";

export default defineTool({
  description:
    "Deterministically calculate landed cost, GST, freight, and MOQ surplus for a recorded quote using Decimal arithmetic.",
  inputSchema: z.object({
    quoteId: z.string(),
    caseId: z.string().optional(),
    requiredQtyOverride: z.number().int().positive().optional(),
  }),
  async execute({ quoteId, caseId, requiredQtyOverride }) {
    const active = getActiveCase(caseState.get(), caseId);
    if (!active) {
      return { status: "error" as const, message: "No active buying case." };
    }
    const q = active.quotes[quoteId];
    if (!q) {
      return { status: "error" as const, message: `Quote "${quoteId}" not found in case.` };
    }

    const qty = requiredQtyOverride ?? active.requirement.quantity;
    const result = calculateLandedCost(qty, quoteToCostInput(q));
    const displayTotal = result.estimatedTotal ?? result.payableBeforeUnquoted;
    const display = `${result.supplier}: ${formatInr(displayTotal)} (${result.completeness})${
      result.surplusQty > 0
        ? ` · MOQ ${result.orderQty} → ${formatInr(result.cashOutlayPerRequiredBox)}/required box`
        : ""
    }`;

    return {
      ...result,
      display,
    };
  },
});
