import { defineTool, toolOutput } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import {
  compareSuppliers,
  formatComparisonForModel,
  toSlimComparisonSummary,
  type SlimComparisonSummary,
} from "../lib/comparison_rules";

export default defineTool({
  description: "Recompute landed costs, gates, break-even, and decision across all recorded quotes.",
  inputSchema: z.object({
    caseId: z.string().optional(),
  }),
  toModelOutput(output) {
    const o = output as
      | { status: "error"; message?: string }
      | (SlimComparisonSummary & { status?: undefined });
    if (o.status === "error") {
      return toolOutput.errorText(o.message ?? "Comparison error");
    }
    return toolOutput.text(formatComparisonForModel(o));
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
    return toSlimComparisonSummary(active.caseId, result);
  },
});
