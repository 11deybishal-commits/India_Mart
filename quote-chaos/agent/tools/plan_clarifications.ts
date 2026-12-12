import { defineTool, toolOutput } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { planClarifications } from "../lib/clarification_rank";
import { now } from "../lib/clock";
import { compareSuppliers } from "../lib/comparison_rules";

export default defineTool({
  description: "Rank top decision-changing clarification questions (who to call first and what to ask).",
  inputSchema: z.object({
    supplier: z.string().optional(),
    caseId: z.string().optional(),
  }),
  toModelOutput(output) {
    const o = output as { status?: string; message?: string; display?: string };
    if (o.status === "error") {
      return toolOutput.errorText(o.message ?? "Clarification plan error");
    }
    return toolOutput.text(o.display ?? "");
  },
  async execute({ supplier, caseId }) {
    const active = getActiveCase(caseState.get(), caseId);
    if (!active) {
      return { status: "error" as const, message: "No active buying case." };
    }
    const quotes = Object.values(active.quotes);
    if (quotes.length === 0) {
      return { status: "error" as const, message: "No quotes recorded yet." };
    }

    const comparison = compareSuppliers(active.requirement, quotes, now());
    return planClarifications(active.requirement, comparison, supplier);
  },
});
