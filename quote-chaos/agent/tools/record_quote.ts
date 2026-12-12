import { defineTool } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import { sanityCheckQuote } from "../lib/sanity";
import { SupplierQuoteSchema } from "../lib/schemas";

export default defineTool({
  description:
    "Validate and store an extracted SupplierQuote in the active buying case. Supersedes any earlier quote from the same supplier while keeping history.",
  inputSchema: z.object({
    quote: SupplierQuoteSchema,
    caseId: z.string().optional(),
  }),
  async execute({ quote, caseId }) {
    const state = caseState.get();
    const active = getActiveCase(state, caseId);
    if (!active) {
      return {
        status: "error" as const,
        message: "No active purchase requirement found. Call save_requirement first.",
      };
    }

    const checked = sanityCheckQuote(quote);
    const supplierName = (checked.supplier.value ?? checked.id).toLowerCase();

    let supersededId: string | undefined;
    for (const [existingId, existingQ] of Object.entries(active.quotes)) {
      if ((existingQ.supplier.value ?? existingId).toLowerCase() === supplierName) {
        supersededId = existingId;
        break;
      }
    }

    caseState.update((prev) => {
      const c = prev.cases[active.caseId];
      if (!c) return prev;
      const nextQuotes = { ...c.quotes };
      const nextSuperseded = [...c.supersededQuotes];
      if (supersededId && nextQuotes[supersededId]) {
        nextSuperseded.push(nextQuotes[supersededId]);
        delete nextQuotes[supersededId];
      }
      nextQuotes[checked.id] = checked;

      return {
        ...prev,
        cases: {
          ...prev.cases,
          [active.caseId]: {
            ...c,
            quotes: nextQuotes,
            supersededQuotes: nextSuperseded,
            updatedAt: now().toISOString(),
          },
        },
      };
    });

    return {
      status: "recorded" as const,
      caseId: active.caseId,
      quoteId: checked.id,
      supplier: checked.supplier.value ?? checked.id,
      ...(supersededId ? { superseded: supersededId } : {}),
      flags: checked.flags,
      totalQuotesInCase: Object.keys(caseState.get().cases[active.caseId]?.quotes ?? {}).length,
    };
  },
});
