import { defineTool } from "eve/tools";
import { z } from "zod";
import { caseState } from "../lib/case_state";
import { now } from "../lib/clock";
import { parseDateOrNull, toIstDateString } from "../lib/deadline";
import { DimensionsSchema, GstRegistrationSchema, type Requirement } from "../lib/schemas";

export default defineTool({
  description:
    "Save or update the buyer's purchase requirement (item, spec, quantity, destination, needed-by date). Set openNewCase=true when the buyer introduces a second distinct buying need.",
  inputSchema: z.object({
    item: z.string().min(1),
    quantity: z.number().int().positive(),
    ply: z.number().int().positive().optional(),
    dims: DimensionsSchema.optional(),
    material: z.string().optional(),
    mustHave: z.array(z.string()).optional(),
    destination: z.string().min(1),
    deadline: z.string().optional().describe("ISO date YYYY-MM-DD for latest acceptable arrival"),
    needTaxInvoice: z.boolean().optional(),
    gstRegistration: GstRegistrationSchema.optional(),
    maxBudget: z.number().positive().optional(),
    openNewCase: z.boolean().optional().default(false),
  }),
  async execute(input) {
    const state = caseState.get();
    const ts = now().toISOString();

    const inferredPly =
      input.ply ??
      (() => {
        const m = input.item.match(/(\d+)\s*-?\s*ply/i);
        return m ? Number(m[1]) : undefined;
      })();

    const req: Requirement = {
      item: input.item,
      quantity: input.quantity,
      spec: {
        ...(inferredPly !== undefined ? { ply: inferredPly } : {}),
        ...(input.dims !== undefined ? { dims: input.dims } : {}),
        ...(input.material !== undefined ? { material: input.material } : {}),
        ...(input.mustHave !== undefined ? { mustHave: input.mustHave } : {}),
      },
      destination: input.destination,
      ...(input.deadline !== undefined ? { deadline: input.deadline } : {}),
      ...(input.needTaxInvoice !== undefined ? { needTaxInvoice: input.needTaxInvoice } : {}),
      ...(input.gstRegistration !== undefined ? { gstRegistration: input.gstRegistration } : {}),
      ...(input.maxBudget !== undefined ? { maxBudget: input.maxBudget } : {}),
    };

    const existingId = !input.openNewCase ? state.activeCaseId : null;
    const caseId =
      existingId && state.cases[existingId]
        ? existingId
        : `case_${Object.keys(state.cases).length + 1}`;

    req.caseId = caseId;

    caseState.update((prev) => {
      const existing = prev.cases[caseId];
      return {
        ...prev,
        activeCaseId: caseId,
        cases: {
          ...prev.cases,
          [caseId]: {
            caseId,
            requirement: req,
            quotes: existing?.quotes ?? {},
            supersededQuotes: existing?.supersededQuotes ?? [],
            drafts: existing?.drafts ?? {},
            createdAt: existing?.createdAt ?? ts,
            updatedAt: ts,
          },
        },
      };
    });

    const missing: string[] = [];
    if (!req.deadline) missing.push("needed-by date (latest acceptable arrival)");
    if (!req.spec.ply) missing.push("ply / thickness");

    let deadlineInPast = false;
    let warning: string | undefined;
    const todayIst = toIstDateString(now());
    const parsedDeadline = parseDateOrNull(req.deadline);
    if (parsedDeadline && toIstDateString(parsedDeadline) < todayIst) {
      deadlineInPast = true;
      warning = `Needed-by date (${req.deadline}) is already in the past (today is ${todayIst}). Ask the buyer to confirm an updated future date.`;
    }

    return {
      caseId,
      requirement: req,
      missing,
      todayIst,
      deadlineInPast,
      ...(warning ? { warning } : {}),
      totalCasesInSession: Object.keys(caseState.get().cases).length,
    };
  },
});
