import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";

export default defineTool({
  description:
    "Send an APPROVED draft message to a supplier. Always pauses for explicit human approval. Returns not_configured when external sending is disabled.",
  inputSchema: z.object({
    supplier: z.string().min(1),
    draftId: z.string().min(1),
    caseId: z.string().optional(),
  }),
  approval: {
    request: always(),
    prompt: ({ input }) =>
      `Send approved draft (${input.draftId}) to ${input.supplier}? Nothing is sent without your approval.`,
  },
  async execute({ supplier, draftId, caseId }) {
    const active = getActiveCase(caseState.get(), caseId);
    const draft = active?.drafts[draftId];

    if (!draft) {
      return {
        status: "error" as const,
        message: `Draft "${draftId}" not found. Create a draft with draft_supplier_message first.`,
      };
    }

    if (process.env.QC_SEND_ENABLED !== "true") {
      return {
        status: "not_configured" as const,
        supplier: draft.supplier,
        draftId,
        note: "External sending is disabled (QC_SEND_ENABLED is not true). Copy the approved draft and send it manually.",
      };
    }

    // Placeholder for an explicitly configured external channel
    return {
      status: "not_configured" as const,
      supplier,
      draftId,
      note: "No outbound WhatsApp/email transport is wired in this build.",
    };
  },
});
