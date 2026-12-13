# Quote Chaos

**Turn messy supplier quotes into a buying decision a small business owner can trust — telling her who to call, what to ask, and what to say, without ever sending anything without her approval.**

---

## Who It's For

**Meena**, a small sweet-shop owner in Jaipur preparing for Diwali (3 weeks away). She needs 500 3-ply corrugated gift-pack boxes (`10 × 8 × 4 in`) and receives scattered quotes via WhatsApp, email, PDF, handwritten photo, voice transcript, and formal quotation. She lives in WhatsApp, mixes English and Hinglish, has no procurement team, and wants **"who do I call, and what do I say?"** rather than a spreadsheet wall.

---

## What the Agent Does

1. **Requirement Intake (`save_requirement`)**: Captures item, spec (ply, dimensions), quantity, destination, needed-by date, and optional `gstRegistration` (`regular` | `composition` | `unregistered` | `unknown`); supports opening a second buying need in the same session without losing the first.
2. **Isolated Extraction + Reply Patching (`extract_quote`)**: Extracts commercial facts via a tool-less structured-output call per quote (with max concurrency 2, versioned SHA-256 `(version + mode + channel + rawText)` caching, and `withRateLimitBackoff`), saves them to `caseState`, and immediately runs deterministic comparison in one root tool call. Also supports `mode: "reply"` to patch an existing supplier quote (marking contradictions as `conflicting` unless `buyerConfirmedRevision=true`, keeping previous versions in `supersededQuotes`, and preserving quote validity). Treats supplier text as untrusted data and flags prompt-injection attempts.
3. **Deterministic Landed-Cost Engine, ITC & Hard Gates (`agent/lib/cost_engine.ts`, `agent/lib/comparison_rules.ts`, `compare_suppliers`)**: Uses `Decimal.js` for all INR maths — per-piece, per-kg, lump-sum, GST included vs extra, MOQ surplus cash outlay (`₹33.04/required box` vs `₹16.52/purchased box`), approximate vs confirmed totals, `effectiveCostAfterItc` (second ranking for regular GST buyers, never claiming ITC on separately quoted freight), and `cashOutlayToday`. Checks spec match (never mixes 5-ply with 3-ply), MOQ surplus, delivery vs dispatch-only wording (in `Asia/Kolkata` calendar days with `minDays`/`days` window bounds), `GST_RATE_CHECK` (flags corrugated box rates != 5% with a labelled 5% scenario), quote validity, and vague scope. (`compare_suppliers` re-runs comparison when requirements change without new quotes.)
4. **Decision-Impact Clarification & What-If / Split Orders (`plan_clarifications`, `what_if`, `draft_supplier_message`)**: Ranks the top 3 decision-changing questions, recomputes scenarios (quantity/deadline changes, cash discount caveat, or 2-supplier split orders without pro-rating lump sums), and drafts leak-checked Hinglish/English messages (`DRAFT. Not sent.`).
5. **Human-in-the-Loop Gate (`send_supplier_message`)**: Configured with `approval: always()` in code and `QC_SEND_ENABLED=false` by default so nothing is ever sent silently.

---

## Eve Features Used & Why

| Eve Feature | Path | Why It's Used |
|---|---|---|
| **Instructions** | `agent/instructions.md` | Enforces evidence discipline, no-guessing rules, Hinglish/English matching, and Decision Card output. |
| **Typed Tools** | `agent/tools/*.ts` | Keeps all arithmetic, gating, clarification ranking, and leak checking deterministic in TypeScript. |
| **Skills** | `agent/skills/*.md` | On-demand playbooks (`procurement_decisions`, `packaging_specifications`, `negotiation_playbook`, `hinglish_style`) loaded only when relevant. |
| **Session State** | `agent/lib/case_state.ts` (`defineState`) | Persists multi-case requirements, quotes, superseded quote history, drafts, and audit entries per session. |
| **Human-in-the-Loop** | `agent/tools/send_supplier_message.ts` | Runtime `always()` approval gate on outgoing supplier communication. |
| **Hook** | `agent/hooks/decision_audit.ts` | Records `call.settled` and `interaction.settled` audit events without logging secrets. |
| **Evals** | `evals/*.eval.ts` | End-to-end session assertions for seed comparison, prompt injection, HITL approval pause, leak checks, and Hinglish/what-if handling. |

---

## Architecture

```mermaid
flowchart TD
    B[Buyer: terminal / HTTP chat] --> R[Root Agent: Quote Chaos Orchestrator]
    R -->|extract_quote: one tool call| EX[Isolated Analyst Calls + Zod/Sanity]
    EX -->|save to caseState| S[(Session State: caseState)]
    S --> LIB[cost_engine.ts + comparison_rules.ts]
    LIB -->|Decision Card + flags| R
    R -->|on requirement change| CMP[compare_suppliers]
    CMP --> LIB
    R --> PC[plan_clarifications - Top 3 Questions]
    PC --> DM[draft_supplier_message - Leak-checked Draft]
    DM --> H{{Human Approval Gate}}
    H -->|Approve| SEND[send_supplier_message - approval: always, disabled by default]
    HOOK[hooks/decision_audit.ts] -. observes .-> R
```

---

## Security Model (Honest Scope)

- **Pasted Quotes in Chat**: When quotes are pasted into chat, the root agent sees that raw text in the conversation context (`extract_quote` parses each quote using a separate tool-less model call and flags instruction-like text with `INSTRUCTION_LIKE_TEXT`).
- **Where Enforcement Lives**: Protection against prompt injection, arithmetic drift, cross-supplier leaks, and unintended sends comes from deterministic TypeScript ranking/math (`agent/lib/cost_engine.ts`, `agent/lib/comparison_rules.ts`, `agent/lib/sanity.ts`), regex/token leak checking (`agent/lib/leak_check.ts`), and the code-enforced `approval: always()` gate on `send_supplier_message` (`QC_SEND_ENABLED=false` by default).

---

## How to Run

Prerequisites: **Node.js 24+** (`24.12.0` or newer) and `npm`.

```bash
npm install
cp .env.example .env.local   # fill in your API key and model IDs
npm run typecheck
npm test
npm exec -- eve dev
```

To run the Eve eval suite (requires a configured model key in `.env.local`):

```bash
npm exec -- eve eval
```

To build a clean submission ZIP (excluding `node_modules`, `.eve`, `.output`, `.env.local`):

- **macOS / Linux / Git Bash:** `bash scripts/preflight.sh`
- **Windows PowerShell:** `powershell -ExecutionPolicy Bypass -File scripts/preflight.ps1`

---

## Environment Variables

See `.env.example` (names only — never commit real keys):

- `GROQ_API_KEY` — Groq API key (when using `groq` provider)
- `HF_TOKEN` — Hugging Face router token (when using `hf` provider)
- `QC_MAIN_PROVIDER` — `groq` or `hf` (defaults to `groq`)
- `QC_MAIN_MODEL` — Model ID for the root orchestrator (e.g. `openai/gpt-oss-120b`)
- `QC_ANALYST_PROVIDER` — `groq` or `hf`
- `QC_ANALYST_MODEL` — Model ID for `extract_quote` (e.g. `openai/gpt-oss-20b`)
- `QC_VISION_MODEL` — Optional vision model ID for handwritten/image quotes
- `QC_STT_MODEL` — Optional speech-to-text model ID for voice notes
- `QC_NOW` — Optional ISO-8601 timestamp to freeze the clock for deterministic deadline/validity checks (evals pin `QC_NOW=2026-10-13` for the `2026-11-03` deadline)
- `QC_SEND_ENABLED` — `false` by default; keeps external sending disabled

*(If `QC_MAIN_MODEL` is unset, `pickModel` falls back to Eve's default AI Gateway model string.)*

---

## Example Conversations

### 1. Seed Scenario (Decision Card)
> **Meena:** I need 500 3-ply boxes, 10×8×4 inches, in Jaipur by 2026-11-03. *(pastes the 6 quotes)*  
> **Agent:**  
> **VERDICT:** Don't commit yet. Call Om Cartons first. Nilgiri Boxes is your solid backup.  
> **WHY:** Om is lowest at ₹6,500 (stated, stock/scope unconfirmed). Nilgiri is ₹7,650 (estimated: freight approx ₹900) with 3-day dispatch.  
> - ✔ **Om Cartons**: ₹6,500 (stated, stock & inclusions unconfirmed)  
> - ~ **Nilgiri Boxes**: ₹7,650 (estimated: approx ₹900 freight; dispatch != arrival)  
> - ~ **Arya Corrugators**: ₹7,929.60 (estimated: approx 0.32 kg weight)  
> - ? **Pinnacle Pack Solutions**: ₹8,850+ (freight unquoted · logo printing + 30-day credit · 5-day reply pending · expires in 3 days)  
> - ✖ **Kaveri Packwell**: ₹16,520+ (MOQ 1,000 forces 500 extra → ₹33.04 per required box)  
> - ⚠ **Sharma Traders**: can't compare (ply, GST, freight unconfirmed; 5-ply is ₹19; 2% cash discount needs GST-invoice check)  
> **WHAT-IF:** If Om's final price goes more than ₹1,150 above ₹6,500, Nilgiri becomes cheaper on current assumptions.  
> **NEXT STEP:** Call Om Cartons and ask: (1) Are all 500 in stock today? (2) Exact arrival date in Jaipur? (3) Does ₹6,500 include GST, freight, and a tax invoice?

### 2. Uncertainty-Heavy (Hinglish)
> **Meena:** Sharma bol raha hai 12 rupaye. Sasta hai na?  
> **Agent:** Abhi pakka nahi keh sakte. Sharma ne ply nahi bataya — 5-ply ke ₹19 bole hain, par ₹12 kis ply ka hai yeh unknown hai. GST aur freight bhi nahi bataye, aur 2% cash discount par GST tax invoice milega ya nahi yeh bhi poochhna hoga. Tab tak main ise comparable ranking mein nahi daal raha.

---

## Evaluation & Test Results

- **Deterministic Unit Tests (`npm test`)**: 8 test files (`cost_engine.test.ts`, `deadline.test.ts`, `comparison_rules.test.ts`, `sanity_and_leak.test.ts`, `extract_and_retry.test.ts`, `itc_reply_split.test.ts`, `eight_scenarios.test.ts`, `quote_chaos_cases.test.ts`), **98/98 tests passing** (including 33/33 deterministic `quote_chaos_cases.json` cases and Step 2/Step 3 security, reply-patch, extraction, dimension, and non-INR/FOB unit tests).
- **Typecheck (`npm run typecheck`)**: Passes with 0 errors.
- **Production Build (`npm run build` / `eve build`)**: Succeeds (10.1 MB output bundle built at `.output`).
- **Live LLM Evals (`eve eval` core 3 evals, pre-fix baseline on `gemini:gemini-2.5-flash`, `QC_NOW=2026-10-13`)**: **3/3 evals passed, 27/27 gates passed** in `1m 20s` (`seed_comparison`, `security_and_hitl`, `change_and_hinglish`).
- **53-Case Agent Eval Pack (`evals/pack_runner.eval.ts`, baseline on `gemini:gemini-2.5-flash`, `QC_NOW=2026-10-13`)**:
  - Initial 17-case batch (`EXT-01..12`, `JDG-01..05`): **6 passed, 11 failed** (prior to harness/agent fixes).
  - Remaining 36-case batch (`SEC-01..10`, `FUP-01..04`, `LANG-01..04`, `GST-01..04`, `CASH-01..02`, `RPL-01..04`, `SPL-01..03`, `JDG-06..10`): **25 passed, 5 failed, 6 errored** (3 timeouts, 2 stream/API errors, plus `JDG-08` stream drop).
  - Post-fix live LLM re-run of the 3 core evals and 53-case pack was blocked by free-tier Gemini daily quota exhaustion (`HTTP 429 RESOURCE_EXHAUSTED` on `gemini-2.5-flash` and `gemini-2.5-flash-lite`, then `gemini-3-flash-preview`).

---

## Known Limitations

- **Synthetic Fixtures**: All six supplier quotes in `fixtures/quotes/` are synthetic test data from the challenge brief.
- **Image / Voice**: Handwritten image OCR and voice-note transcription require configuring `QC_VISION_MODEL` / `QC_STT_MODEL`; text transcripts are used in the core fixtures.
- **External Sending Disabled**: `send_supplier_message` is approval-gated and returns `not_configured` unless a real transport is wired and `QC_SEND_ENABLED=true`.
