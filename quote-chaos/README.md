# Quote Chaos

**Turn messy supplier quotes into a buying decision a small business owner can trust — telling her who to call, what to ask, and what to say, without ever sending anything without her approval.**

---

## Who It's For

**Meena**, a small sweet-shop owner in Jaipur preparing for Diwali (3 weeks away). She needs 500 3-ply corrugated gift-pack boxes (`10 × 8 × 4 in`) and receives scattered quotes via WhatsApp, email, PDF, handwritten photo, voice transcript, and formal quotation. She lives in WhatsApp, mixes English and Hinglish, has no procurement team, and wants **"who do I call, and what do I say?"** rather than a spreadsheet wall.

---

## What the Agent Does

1. **Requirement Intake (`save_requirement`)**: Captures item, spec (ply, dimensions), quantity, destination, and needed-by date; supports opening a second buying need in the same session without losing the first.
2. **Quarantined Extraction (`extract_quote` + `subagents/quote_analyst`)**: Extracts commercial facts into a strict Zod schema with `quoted` / `calculated` / `unknown` / `conflicting` status and raw evidence excerpts. Treats all supplier text as untrusted data and flags prompt-injection attempts.
3. **Deterministic Landed-Cost Engine (`calculate_landed_cost`)**: Uses `Decimal.js` for all INR maths — per-piece, per-kg, lump-sum, GST included vs extra, MOQ surplus cash outlay (`₹33.04/required box` vs `₹16.52/purchased box`), and approximate vs confirmed totals.
4. **Validation & Hard Gates (`validate_quote`, `compare_suppliers`)**: Checks spec match (never mixes 5-ply with 3-ply), MOQ surplus, delivery vs dispatch-only wording, quote validity, and vague scope (`"all incl."`, `"depends on stock"`). Outputs four separate views (lowest stated, lowest comparable landed, lowest-risk eligible, conditional options) plus break-even what-if headroom.
5. **Decision-Impact Clarification & Negotiation (`plan_clarifications`, `what_if`, `draft_supplier_message`)**: Ranks the top 3 decision-changing questions, recomputes scenarios (e.g. 500 → 1,000 boxes, cash discount caveat), and drafts leak-checked Hinglish/English messages (`DRAFT. Not sent.`).
6. **Human-in-the-Loop Gate (`send_supplier_message`)**: Configured with `approval: always()` in code and `QC_SEND_ENABLED=false` by default so nothing is ever sent silently.

---

## Eve Features Used & Why

| Eve Feature | Path | Why It's Used |
|---|---|---|
| **Instructions** | `agent/instructions.md` | Enforces evidence discipline, no-guessing rules, Hinglish/English matching, and Decision Card output. |
| **Typed Tools** | `agent/tools/*.ts` | Keeps all arithmetic, gating, clarification ranking, and leak checking deterministic in TypeScript. |
| **Skills** | `agent/skills/*.md` | On-demand playbooks (`procurement_decisions`, `packaging_specifications`, `negotiation_playbook`, `hinglish_style`) loaded only when relevant. |
| **Subagent** | `agent/subagents/quote_analyst/` | Tool-less (`defaultTools: false`, `tool: false`) isolated analyst for untrusted supplier prose. |
| **Session State** | `agent/lib/case_state.ts` (`defineState`) | Persists multi-case requirements, quotes, superseded quote history, drafts, and audit entries per session. |
| **Human-in-the-Loop** | `agent/tools/send_supplier_message.ts` | Runtime `always()` approval gate on outgoing supplier communication. |
| **Hook** | `agent/hooks/decision_audit.ts` | Records `call.settled` and `interaction.settled` audit events without logging secrets. |
| **Evals** | `evals/*.eval.ts` | End-to-end session assertions for seed comparison, prompt injection, HITL approval pause, leak checks, and Hinglish/what-if handling. |

---

## Architecture

```mermaid
flowchart TD
    B[Buyer: terminal / HTTP chat] --> R[Root Agent: Quote Chaos Orchestrator]
    R -->|untrusted quote text| QA[Quarantined Extraction: extract_quote / quote_analyst]
    QA -->|Zod validated SupplierQuote + flags| S[(Session State: caseState)]
    S --> CE[calculate_landed_cost - Decimal.js]
    S --> VQ[validate_quote - Spec/Tax/Freight/Delivery Gates]
    CE --> CMP[compare_suppliers - 4 Views + Break-even]
    VQ --> CMP
    CMP --> PC[plan_clarifications - Top 3 Questions]
    PC --> DM[draft_supplier_message - Leak-checked Draft]
    DM --> H{{Human Approval Gate}}
    H -->|Approve| SEND[send_supplier_message - approval: always, disabled by default]
    HOOK[hooks/decision_audit.ts] -. observes .-> R
```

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
- `QC_MAIN_MODEL` — Model ID for the root orchestrator (e.g. `llama-3.3-70b-versatile`)
- `QC_ANALYST_PROVIDER` — `groq` or `hf`
- `QC_ANALYST_MODEL` — Model ID for `extract_quote` / `quote_analyst`
- `QC_VISION_MODEL` — Optional vision model ID for handwritten/image quotes
- `QC_STT_MODEL` — Optional speech-to-text model ID for voice notes
- `QC_NOW` — Optional ISO-8601 timestamp to freeze the clock for deterministic deadline/validity checks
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

- **Deterministic Unit Tests (`npm test`)**: 4 test files (`cost_engine.test.ts`, `deadline.test.ts`, `comparison_rules.test.ts`, `sanity_and_leak.test.ts`), **22/22 tests passing** covering all 6 synthetic baseline calculations, MOQ 500 vs 1,000, GST 5%/12%/18%, paise half-up rounding, dispatch vs arrival, quote expiry, prompt-injection detection, non-INR detection, and cross-supplier leak blocking.
- **Typecheck (`npm run typecheck`)**: Passes with 0 errors.
- **Production Build (`npx eve build`)**: Succeeds and bundles `.output`.
- **Live LLM Evals (`evals/*.eval.ts`)**: Defined for `seed_comparison`, `security_and_hitl`, and `change_and_hinglish` (requires live `GROQ_API_KEY` or `HF_TOKEN` to execute model turns).

---

## Known Limitations

- **Synthetic Fixtures**: All six supplier quotes in `fixtures/quotes/` are synthetic test data from the challenge brief.
- **Image / Voice**: Handwritten image OCR and voice-note transcription require configuring `QC_VISION_MODEL` / `QC_STT_MODEL`; text transcripts are used in the core fixtures.
- **External Sending Disabled**: `send_supplier_message` is approval-gated and returns `not_configured` unless a real transport is wired and `QC_SEND_ENABLED=true`.
