import { defineTool } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import { compareSuppliers } from "../lib/comparison_rules";

export default defineTool({
  description:
    "Run deterministic cost calculations, validation gates, 4-output ranking, break-even analysis, and decision outcome across all quotes in the active case.",
  inputSchema: z.object({
    caseId: z.string().optional(),
  }),
  async execute({ caseId }) {
    const active = getActiveCase(caseState.get(), caseId);
    if (!active) {
      return { status: "error" as const, message: "No active buying case. Save a requirement first." };
    }
    const quotes = Object.values(active.quotes);
    if (quotes.length === 0) {
      return { status: "error" as const, message: "No quotes recorded yet." };
    }

    const result = compareSuppliers(active.requirement, quotes, now());
    return {
      caseId: active.caseId,
      requiredQty: result.requiredQty,
      decision: result.decision,
      verdict: result.verdict,
      why: result.why,
      firstCall: result.firstCall,
      backup: result.backup,
      lowestStated: result.lowestStated,
      lowestComparableLanded: result.lowestComparableLanded,
      lowestRiskEligible: result.lowestRiskEligible,
      conditionalOptions: result.conditionalOptions,
      breakEven: result.breakEven,
      suppliers: result.suppliers.map((s) => ({
        quoteId: s.quoteId,
        supplier: s.supplier,
        eligibleForRanking: s.eligibleForRanking,
        gates: s.gates,
        cost: s.cost,
        flags: s.flags,
        displayLine: s.displayLine,
      })),
      display: result.display,
    };
  },
});
