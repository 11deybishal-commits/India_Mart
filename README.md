# QUOTE CHAOS

**Turn messy supplier quotes into one buying decision you can trust.**  
Who to call. What to ask. What to say. **Zero silent sends.**

Built with **Eve** for small-business buyers juggling WhatsApp texts, emails, PDFs, handwritten photos, and voice notes — in English or Hinglish.

---

## What It Does

1. **Captures requirements (`save_requirement`)** — Item, spec (ply, dimensions), quantity, destination, deadline, and GST status. Supports multiple buying cases in one session.
2. **Extracts untrusted quotes safely (`extract_quote`)** — Tool-less structured extraction per quote with caching, retry/backoff, and `mode: "reply"` patching that flags contradictions instead of overwriting history. Flags prompt-injection attempts.
3. **Runs deterministic INR math & gates (`cost_engine.ts`, `comparison_rules.ts`, `compare_suppliers`)** — Uses `Decimal.js` for GST-inclusive/extra pricing, per-piece/per-kg/lump-sum units, MOQ surplus cash outlay, effective cost after ITC, delivery vs. dispatch-only checks (`Asia/Kolkata`), and `GST_RATE_CHECK`. Never mixes 5-ply with 3-ply.
4. **Plans next moves (`plan_clarifications`, `what_if`, `draft_supplier_message`)** — Ranks the top 3 decision-changing questions, models quantity/deadline changes and 2-supplier splits, and drafts leak-checked Hinglish/English replies.
5. **Enforces human approval (`send_supplier_message`)** — Hard-gated with `approval: always()` and disabled by default (`QC_SEND_ENABLED=false`).

---

## Eve Features Used — And Why

| Feature | Where | Why |
|---|---|---|
| **Instructions** | `agent/instructions.md` | Locks in evidence discipline, no-guessing rules, Hinglish/English matching, and Decision Card format. |
| **Typed Tools** | `agent/tools/*.ts` | Moves all math, gating, ranking, what-if scenarios, and leak checks out of the LLM into deterministic TypeScript. |
| **Skills** | `agent/skills/*.md` | Loads domain playbooks (`procurement_decisions`, `packaging_specifications`, `negotiation_playbook`, `hinglish_style`) only when needed. |
| **Session State (`defineState`)** | `agent/lib/case_state.ts` | Persists active buying cases, quote history (`supersededQuotes`), drafts, and audit entries per session. |
| **HITL Approval (`always()`)** | `agent/tools/send_supplier_message.ts` | Runtime pause requiring explicit buyer approval before any outbound supplier message can run. |
| **Hook (`defineHook`)** | `agent/hooks/decision_audit.ts` | Logs `call.settled` and `interaction.settled` events without capturing secrets. |
| **Evals** | `evals/*.eval.ts` | Tests seed comparison, prompt injection, HITL pause, leak checks, and Hinglish/what-if behavior end-to-end. |

---

## How to Run

Requires **Node.js 26+** and **npm**.

```bash
npm install
# Create .env.local with your provider key and model IDs (names below)
npm run typecheck
npm test
npm exec -- eve dev
```

Other useful commands:

```bash
npm run build         # Production Eve bundle
npm exec -- eve eval  # Live LLM eval suite (requires API key in .env.local)
```

---

## Environment Variables

Set these in `.env.local` (**names only — never commit values**):

**Provider Keys** (set the one matching your provider):
- `GROQ_API_KEY`
- `HF_TOKEN`
- `GEMINI_API_KEY`

**Model Routing:**
- `QC_MAIN_PROVIDER` (`groq` | `hf` | `gemini`)
- `QC_MAIN_MODEL`
- `QC_ANALYST_PROVIDER` (`groq` | `hf` | `gemini`)
- `QC_ANALYST_MODEL`
- `QC_VISION_PROVIDER` (`groq` | `hf` | `gemini`)
- `QC_VISION_MODEL`

**Runtime Controls:**
- `QC_NOW` (optional ISO-8601 clock override for deterministic deadline/validity checks)
- `QC_SEND_ENABLED` (default: `false`; keeps outbound sending off)

**Eval Pack Runner (optional):**
- `QC_PACK_RUN`, `QC_PACK_OUT`, `QC_PACK_CATEGORY`, `QC_PACK_RERUN`, `QC_PACK_IDS`

---

## Example Conversations

### 1. Decision Card (English)

> **Buyer:** I need 500 3-ply boxes, 10×8×4 inches, in Jaipur by 2026-11-03. *(pastes 6 supplier quotes)*  
> **Agent:**  
> **VERDICT:** Don't commit yet. Call **Om Cartons** first. **Nilgiri Boxes** is your solid backup.  
> **WHY:** Om is lowest at ₹6,500 (stated; stock/inclusions unconfirmed). Nilgiri is ₹7,650 (estimated: ~₹900 freight, 3-day dispatch).  
> - **Om Cartons:** ₹6,500 (stated, unconfirmed)  
> - **Nilgiri Boxes:** ₹7,650 (estimated; dispatch ≠ arrival)  
> - **Arya Corrugators:** ₹7,929.60 (estimated; ~0.32 kg weight)  
> - **Pinnacle Pack Solutions:** ₹8,850+ (freight unquoted · expires in 3 days)  
> - **Kaveri Packwell:** ₹16,520+ (MOQ 1,000 → ₹33.04 per required box)  
> - **Sharma Traders:** can't compare (ply, GST, freight unconfirmed; 5-ply is ₹19)  
> **WHAT-IF:** If Om rises more than ₹1,150 above ₹6,500, Nilgiri becomes cheaper.  
> **NEXT STEP:** Ask Om: (1) All 500 in stock today? (2) Exact Jaipur arrival date? (3) Does ₹6,500 include GST, freight, and a tax invoice?

### 2. Uncertainty Check (Hinglish)

> **Buyer:** Sharma bol raha hai 12 rupaye. Sasta hai na?  
> **Agent:** Abhi pakka nahi keh sakte. Sharma ne ply nahi bataya — 5-ply ke ₹19 bole hain, par ₹12 kis ply ka hai yeh unknown hai. GST aur freight bhi missing hain, aur 2% cash discount par GST tax invoice milega ya nahi yeh confirm karna hoga. Tab tak ise ranking mein nahi daal raha.

---

*Out of scope: persistent memory and sandbox setup.*
