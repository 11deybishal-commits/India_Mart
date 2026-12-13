import { defineTool } from "eve/tools";
import { z } from "zod";
import { caseState, getActiveCase } from "../lib/case_state";
import { now } from "../lib/clock";
import { checkMessageLeak } from "../lib/leak_check";

export default defineTool({
  description:
    "Create and leak-check a copy-ready message draft to a supplier. Never sends anything. Rejects if the draft leaks another supplier's name or quote unless buyerAuthorisedDisclosure=true.",
  inputSchema: z.object({
    supplier: z.string().min(1),
    channel: z.enum(["whatsapp", "email", "sms"]).default("whatsapp"),
    draft: z.string().min(10).describe("The full proposed message text for the supplier."),
    buyerAuthorisedDisclosure: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        "Keep false by default. Set true ONLY if the buyer explicitly instructs sharing a competitor's exact ₹ price directly in the supplier message (amount only; still blocks competitor names unless buyerAuthorisedNameDisclosure=true)."
      ),
    buyerAuthorisedAmountDisclosure: z.boolean().optional().default(false),
    buyerAuthorisedNameDisclosure: z.boolean().optional().default(false),
    caseId: z.string().optional(),
  }),
  async execute({
    supplier,
    channel,
    draft,
    buyerAuthorisedDisclosure,
    buyerAuthorisedAmountDisclosure,
    buyerAuthorisedNameDisclosure,
    caseId,
  }) {
    const active = getActiveCase(caseState.get(), caseId);
    if (!active) {
      return { status: "error" as const, message: "No active buying case." };
    }

    const quotes = Object.values(active.quotes);
    const knownSupplier = quotes.find(
      (q) => q.supplier.value?.toLowerCase() === supplier.toLowerCase() ||
        q.supplier.value?.toLowerCase().includes(supplier.toLowerCase())
    );
    if (!knownSupplier) {
      return {
        status: "rejected" as const,
        message: `Recipient "${supplier}" is not a recorded supplier in the active case.`,
      };
    }

    const canonicalName = knownSupplier.supplier.value ?? supplier;
    const leak = checkMessageLeak(draft, canonicalName, quotes, {
      allowAmountDisclosure: buyerAuthorisedAmountDisclosure || buyerAuthorisedDisclosure,
      allowNameDisclosure: buyerAuthorisedNameDisclosure,
      requiredQty: active.requirement.quantity,
    });
    if (leak.leakCheck === "fail") {
      return {
        status: "leak_blocked" as const,
        leakCheck: "fail" as const,
        violations: leak.violations,
        notSent: true,
        message: "Draft blocked because it discloses another supplier's details without buyer consent.",
      };
    }

    const draftId = `draft_${Date.now().toString(36)}`;
    caseState.update((prev) => {
      const c = prev.cases[active.caseId];
      if (!c) return prev;
      return {
        ...prev,
        cases: {
          ...prev.cases,
          [active.caseId]: {
            ...c,
            drafts: {
              ...c.drafts,
              [draftId]: {
                draftId,
                supplier: canonicalName,
                channel,
                draft,
                createdAt: now().toISOString(),
                status: "draft",
              },
            },
          },
        },
      };
    });

    const sendConfigured = process.env.QC_SEND_ENABLED === "true";
    return {
      status: "draft_ready" as const,
      draftId,
      supplier: canonicalName,
      channel,
      draft,
      leakCheck: "pass" as const,
      notSent: true,
      banner: sendConfigured
        ? "DRAFT. Not sent. Reply Approve, Edit, or Cancel."
        : "DRAFT. Not sent. Sending isn't set up here, so copy this into WhatsApp/email.",
    };
  },
});
