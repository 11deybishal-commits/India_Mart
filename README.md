# Quote Chaos Agent

An **Eve (`^1.11.0`)** procurement decision agent that turns messy, multi-channel B2B supplier quotes (WhatsApp, email, PDF, handwritten photo, voice transcript, formal quotation) into a clear, verifiable buying decision — telling a small business owner **who to call, what to ask, and what to say**, without ever sending anything without approval.

> The runnable project lives in [`quote-chaos/`](./quote-chaos/).

## What It Does

- **Requirement Intake (`save_requirement`)** — Captures item, spec (ply, dimensions), quantity, destination, needed-by date, and optional GST registration; supports multiple buying needs in one session.
- **Batched Extraction & Reply Patching (`extract_quote`)** — Extracts structured facts via isolated tool-less model calls (max concurrency 2, versioned SHA-256 cache, `1s/2s/4s` rate-limit backoff), saves them, and immediately runs deterministic comparison. Also supports `mode: "reply"` to patch follow-up replies and flag contradictions without resetting quote validity.
- **Deterministic Cost, ITC & Gates (`cost_engine.ts`, `comparison_rules.ts`)** — Exact `Decimal.js` INR maths for per-piece, per-kg, lump-sum, GST included vs extra, MOQ surplus outlay, `effectiveCostAfterItc` (second ranking for regular GST buyers), `cashOutlayToday`, `GST_RATE_CHECK` (HSN 4819 10 / 5% scenario), and `Asia/Kolkata` calendar-day deadline checks (`minDays`/`days` ranges).
- **Clarification, What-If & Split Orders (`plan_clarifications`, `what_if`)** — Ranks the top 3 decision-changing questions and recomputes quantity jumps, cash discount caveats, and 2-supplier split orders (never pro-rating lump sums).
- **Drafts & HITL Safety (`draft_supplier_message`, `send_supplier_message`)** — Leak-checks outgoing drafts (`leak_check.ts`) with a `DRAFT. Not sent.` banner; sending is code-gated with `approval: always()` and `QC_SEND_ENABLED=false` by default.

## Verification Snapshot

- **Typecheck**: `npm run typecheck` — passes (0 errors)
- **Unit & Acceptance Tests**: `npm test` — **57/57 passing** across 7 test files
- **Live LLM Evals**: `npm exec -- eve eval` — **3/3 passed (27/27 gates)** in `77.1s` on `gemini-2.5-flash` (`QC_NOW=2026-10-13`)
- **Production Build**: `npx eve build` — succeeds

## Quick Links

- **Step-by-step run guide**: [HOW_TO_RUN.md](./HOW_TO_RUN.md)
- **Full project README**: [quote-chaos/README.md](./quote-chaos/README.md)
- **Architecture**: [quote-chaos/architecture.md](./quote-chaos/architecture.md)
