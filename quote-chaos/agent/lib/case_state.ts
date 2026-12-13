import { defineState } from "eve/context";
import type { Requirement, SupplierQuote } from "./schemas";

export interface DraftRecord {
  draftId: string;
  supplier: string;
  channel: string;
  draft: string;
  createdAt: string;
  status: "draft" | "approved" | "sent" | "not_configured";
}

export interface BuyingCase {
  caseId: string;
  requirement: Requirement;
  quotes: Record<string, SupplierQuote>; // keyed by quoteId
  supersededQuotes: SupplierQuote[];
  drafts: Record<string, DraftRecord>;
  buyerAssumptions?: Record<string, string[]>;
  createdAt: string;
  updatedAt: string;
}

export interface AuditEntry {
  time: string;
  tool: string;
  status: string;
  detail?: string;
}

export interface SessionCaseState {
  activeCaseId: string | null;
  cases: Record<string, BuyingCase>;
  auditLog: AuditEntry[];
}

export const caseState = defineState<SessionCaseState>("quote-chaos.cases", () => ({
  activeCaseId: null,
  cases: {},
  auditLog: [],
}));

export function getActiveCase(state: SessionCaseState, caseId?: string): BuyingCase | null {
  const id = caseId ?? state.activeCaseId;
  if (!id) return null;
  return state.cases[id] ?? null;
}
