import { defineTool, toolOutput } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import { compareSuppliers } from "../lib/comparison_rules";

export default defineTool({
  description: "Calculate landed costs, gates, break-even, and decision across all recorded quotes.",
  inputSchema: z.object({
    caseId: z.string().optional(),
  }),
  toModelOutput(output) {
    const o = output as {
      status?: string;
      message?: string;
      decision: string;
      firstCall: string | null;
      backup: string | null;
      display: string;
      suppliers: { supplier: string; flags: { code: string; reason: string }[] }[];
    };
    if (o.status === "error") {
      return toolOutput.errorText(o.message ?? "Comparison error");
    }
    const flagLines = o.suppliers
      .filter((s) => s.flags.length > 0)
      .map((s) => `- ${s.supplier}: ${s.flags.map((f) => `${f.code} (${f.reason})`).join("; ")}`)
      .join("\n");
    return toolOutput.text(
      `DECISION: ${o.decision} | FirstCall: ${o.firstCall ?? "none"} | Backup: ${o.backup ?? "none"}\n\n${o.display}${flagLines ? `\n\nFLAGS:\n${flagLines}` : ""}`
    );
  },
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
