import { defineTool } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import { validateQuote } from "../lib/comparison_rules";
import { calculateLandedCost, quoteToCostInput } from "../lib/cost_engine";

export default defineTool({
  description:
    "Run deterministic validation flags (spec mismatch, MOQ, tax/freight unknown, stock conditional, dispatch vs delivery, validity, injection) on one recorded quote.",
  inputSchema: z.object({
    quoteId: z.string(),
    caseId: z.string().optional(),
  }),
  async execute({ quoteId, caseId }) {
    const active = getActiveCase(caseState.get(), caseId);
    if (!active) {
      return { status: "error" as const, message: "No active buying case." };
    }
    const q = active.quotes[quoteId];
    if (!q) {
      return { status: "error" as const, message: `Quote "${quoteId}" not found.` };
    }

    const cost = calculateLandedCost(active.requirement.quantity, quoteToCostInput(q));
    const flags = validateQuote(active.requirement, q, cost, now());

    return {
      quoteId,
      supplier: q.supplier.value ?? quoteId,
      flags,
    };
  },
});
