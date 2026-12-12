# Quote Chaos: Architecture

> Product promise: turn a pile of messy supplier quotes into a decision a small buyer can trust, and tell her who to call and what to say. Nothing leaves without her approval.

**Status of this document:** a design to be built, not a description of working software. Eve is in beta and moves fast. Whenever a code sketch here disagrees with `node_modules/eve/docs/` in your scaffold, **the installed docs win**.

---

## 1. Architectural principles (the things judges will probe)

| # | Principle | Consequence |
|---|-----------|-------------|
| 1 | **The LLM reads and explains. Code calculates and decides eligibility.** | All money maths lives in pure TypeScript (`agent/lib/cost_engine.ts`). The model never does arithmetic. |
| 2 | **Never invent.** | Every fact is `quoted`, `calculated`, `unknown` or `conflicting`, with the raw phrase kept. Missing means `null` + a blocker, never `0`. |
| 3 | **Isolate extraction, enforce in code.** | For quotes pasted into chat, the root agent sees the raw text; `extract_quote` extracts each quote via an isolated tool-less model call into schema-validated JSON. Real enforcement comes from deterministic code-based ranking, `leak_check.ts`, and the `always()` approval gate. |
| 4 | **Gates before ranking.** | Spec, quantity, delivery, cost-completeness and terms gates run before any "cheapest" claim. Unlike items are never ranked together. |
| 5 | **Human holds the pen.** | Drafts only. The send tool is approval-gated *in code* (not only in the prompt) and ships returning `not_configured`. |
| 6 | **Reproducible.** | Clock is injectable, numbers use Decimal, fixtures have expected outputs, evals assert on tool outputs not on prose. |

---

## 2. System overview

```mermaid
flowchart TD
    B[Buyer: chat / terminal / HTTP] --> R[Root agent: Quote Chaos orchestrator]
    R -->|raw quote text in extract_quote| EX[Isolated tool-less analyst calls<br/>structured output only]
    EX -->|candidate SupplierQuote JSON + evidence| V[Zod validation + sanity checks]
    V --> S[(Case state: requirement + quotes)]
    S --> LIB[cost_engine.ts + comparison_rules.ts<br/>Decimal math + gates + flags]
    LIB --> R
    R -->|re-compare on requirement change| CMP[compare_suppliers]
    CMP --> LIB
    R --> PC[plan_clarifications<br/>decision-impact ranking]
    PC --> DM[draft_supplier_message<br/>leak-checked draft]
    DM --> H{{Buyer approves?}}
    H -- yes --> SEND[send_supplier_message<br/>approval: always, channel not configured by default]
    H -- edit/no --> R
    CMP --> R
    PC --> R
    HOOK[hooks/decision_audit.ts] -. observes .-> R
    SCH[schedules/quote_followup.ts<br/>stretch] -. nudges .-> R
```

### Two-agent design (deliberately small)

* **Root agent** owns the conversation, state, tools and the buyer-facing explanation.
* **`extract_quote` tool** runs one isolated, tool-less `generateText` call per quote (`pickModel("analyst")`, concurrency max 2, SHA-256 cache) and returns schema-validated facts plus the deterministic comparison summary in one root tool call.
* **Deterministic cost & validation rules** live in `agent/lib/cost_engine.ts` and `agent/lib/comparison_rules.ts` (invoked via `extract_quote` and `compare_suppliers`).

Eve notes to respect (from the plan and docs): local subagents are isolated and do not inherit root tools or skills; channels and schedules are root-only; approval must be set on the tool itself because omitted approval can mean the tool runs unprompted.

---

## 3. Model strategy (Hugging Face + Groq)

Eve's `defineAgent({ model })` accepts either an AI Gateway string ID or an AI SDK `LanguageModel` object. A string ID routes through Vercel AI Gateway; passing a provider model object calls that provider directly. Since you want Groq and Hugging Face, **pass provider objects**.

Both Groq and the Hugging Face router expose OpenAI-compatible endpoints, so one adapter covers both and swapping is a one-line env change:

```ts
// agent/lib/models.ts   (sketch: confirm package/versions against your scaffold)
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

const groq = createOpenAICompatible({
  name: "groq",
  baseURL: "https://api.groq.com/openai/v1",
  apiKey: process.env.GROQ_API_KEY,
});
const hf = createOpenAICompatible({
  name: "huggingface",
  baseURL: "https://router.huggingface.co/v1",
  apiKey: process.env.HF_TOKEN,
});

export function pickModel(role: "main" | "analyst") {
  const provider = process.env[`QC_${role.toUpperCase()}_PROVIDER`] ?? "groq";
  const id = process.env[`QC_${role.toUpperCase()}_MODEL`];
  if (!id) throw new Error(`Set QC_${role.toUpperCase()}_MODEL`);
  return (provider === "hf" ? hf : groq)(id);
}
```

**Do not hard-code model IDs.** Hosted model catalogues change often. Keep IDs in env vars and verify them in the Groq console / HF model page on build day.

| Role | Needs | Suggested choice (verify availability) |
|------|-------|-----------------------------------------|
| Root orchestrator | Reliable **tool calling**, good Hinglish, long-ish context | Strongest tool-calling model your Groq/HF account offers |
| Quote analyst | Reliable **JSON/structured output**, Hindi/Hinglish numerals | Same model is fine; temperature 0 |
| Image quotes (handwritten note) | A **vision** model | A vision-capable model on Groq/HF; keep a pre-transcribed fixture as fallback |
| Voice notes | Speech-to-text | Whisper-family model via Groq (`QC_STT_MODEL`); treat as stretch |

**Open-model risk controls** (this is where "best execution" is won or lost):

1. Tools return **small, flat, pre-formatted results** so a weaker model cannot garble them (e.g. a `display` string per supplier alongside the raw numbers).
2. The analyst output is validated with Zod; on failure retry once with the validation error appended, then mark the quote `extraction_failed` and ask the buyer. Never guess.
3. Exponential backoff on 429s (Groq free tier rate limits). Keep a **golden extraction cache** for the six seed quotes so the demo survives an outage, and label it as preloaded.
4. Temperature 0 for analyst; low for root.
5. An eval pins behaviour per model; re-run the evals whenever the model env var changes.

---

## 4. Project layout (maps to Eve conventions)

```
quote-chaos/
├── AGENTS.md  package.json  tsconfig.json  README.md  .env.example
├── agent/
│   ├── agent.ts                  # defineAgent({ model: pickModel("main") })
│   ├── instructions.md           # policy + style (required)
│   ├── tools/
│   │   ├── save_requirement.ts
│   │   ├── extract_quote.ts      # isolated extraction + save + compare in one call
│   │   ├── compare_suppliers.ts  # re-runs cost_engine + comparison_rules on caseState
│   │   ├── plan_clarifications.ts
│   │   ├── draft_supplier_message.ts
│   │   ├── what_if.ts            # break-even / scenario recompute
│   │   └── send_supplier_message.ts   # approval-gated, not_configured by default
│   ├── skills/
│   │   ├── procurement_decisions.md
│   │   ├── packaging_specifications.md
│   │   ├── negotiation_playbook.md
│   │   └── hinglish_style.md
│   ├── hooks/decision_audit.ts   # one hook: log tool outcomes + approvals
│   ├── schedules/quote_followup.ts   # stretch
│   └── lib/
│       ├── schemas.ts  cost_engine.ts  deadline.ts
│       ├── comparison_rules.ts  clarification_rank.ts
│       ├── sanity.ts  models.ts  money.ts
├── evals/                        # beside agent/, not inside it
├── fixtures/quotes/*.txt|json    # raw quotes (synthetic, labelled)
├── fixtures/expected/*.json
└── test/                         # vitest unit tests for lib/
```

**Why each Eve feature earns its place** (for the README "fit" criterion): instructions (policy), typed tools (all calculation and gating), skills (domain playbooks loaded on demand), one subagent (security quarantine, a real reason, not decoration), one hook (audit trail), evals (proof), HITL approval (send gate). Schedules/channels are stretch and used only if actually run.

---

## 5. Data model

All amounts in **INR**. Internally use `decimal.js`; round half-up to 2 dp only on final displayed amounts.

```ts
type Status = "quoted" | "calculated" | "unknown" | "conflicting";
type Field<T> = {
  value: T | null;
  status: Status;
  raw?: string;                 // exact supplier wording
  evidence?: { source: string; excerpt?: string };
  confidence?: number;          // extraction certainty only, never truth
  note?: string;
};

type Requirement = {
  item: string; quantity: number;
  spec: { ply?: number; dims?: { l: number; w: number; h: number; unit: "in"|"cm"|"mm" }; material?: string; mustHave?: string[] };
  destination: string;
  deadline?: string;            // ISO date (latest acceptable ARRIVAL)
  needTaxInvoice?: boolean; maxBudget?: number;
};

type SupplierQuote = {
  id: string; supplier: Field<string>;
  channel: "whatsapp"|"email"|"pdf"|"image"|"voice"|"text"; receivedAt?: string;
  spec: { ply: Field<number>; dims: Field<string>; material: Field<string>; notes: Field<string> };
  pricing: { basis: "per_piece"|"per_kg"|"lump_sum"|"unknown"; rate: Field<number>;
             lumpSumQty?: Field<number>; weightPerBoxKg?: Field<number>;
             gstRate: Field<number>; taxIncluded: Field<boolean>;
             variants?: { label: string; rate: number; spec: string }[];     // e.g. Sharma 5-ply ₹19
             conditionalDiscounts?: { label: string; pct: number; condition: string }[] }; // cash 2%
  moq: Field<number>;
  freight: { amount: Field<number>; certainty: "fixed"|"approximate"|"included"|"free"|"unknown";
             condition?: string; taxTreatment: Field<"included"|"extra"|"unknown"> };
  delivery: { dispatchDays: Field<number>; transitDays: Field<number>; arrivalDate: Field<string>; wording: Field<string> };
  terms: { advancePct: Field<number>; creditDays: Field<number>; validity: Field<string>; paymentMode: Field<string> };
  extras: Field<string[]>;                       // printing, credit...
  openThreads: { askedAt?: string; question: string; answered: boolean }[];   // Pinnacle's 5-day question
  flags: string[];                               // e.g. "contains instruction-like text"
};
```

Key modelling choices that handle the brief's traps:

* **Variants.** Sharma's "12, but 5-ply is 19" becomes `rate=12` with `spec.ply` **unknown** (the voice note never says what 12 buys) and a 19 variant labelled 5-ply. We do not assume 12 means 3-ply. This is a *flag + ask*, not an assumption.
* **Conditional discounts** (cash 2%) are stored separately and shown as a *scenario*, never baked into totals.
* **Open threads** carry Pinnacle's unanswered 5-day question so follow-up and "don't commit yet" logic have something real to key off.

---

## 6. Deterministic cost engine

`calculateLandedCost(requirement, quote, opts) -> CostResult`. Pure, total (never throws on missing data), no I/O.

### Rules

| Topic | Rule |
|-------|------|
| Order qty | `max(required, moq)` if MOQ known. If MOQ unknown, order qty = required **and** a blocker `MOQ unknown` is added (provisional, labelled). |
| Per-piece | `subtotal = rate × orderQty` |
| Per-kg | `subtotal = ratePerKg × weightPerBox × orderQty`; result is `estimated` if weight is approximate or missing (missing → partial, no number). |
| Lump sum | `subtotal = rate`; if `lumpSumQty ≠ orderQty` add blocker; per-box = `rate / lumpSumQty`. |
| GST included | tax = 0 added (already embedded). |
| GST extra | `tax = subtotal × gstRate`; missing rate → blocker, no total. |
| GST unknown | no guessing: totals null, show `preTaxSubtotal` only. |
| Freight | stated amount → added; `approximate` → goes in `approximateFreight` and makes result `estimated`; `free`/`included` → 0 with condition noted; `unknown` → blocker, excluded from total. |
| Freight tax | never assumed; if freight > 0 and treatment unknown, add a flag (does not block the estimate). |
| Discounts | conditional discounts are **not** applied; `what_if` can apply them on request. |
| Outputs | `purchaseCostPerBox` (÷ orderQty) **and** `cashOutlayPerRequiredBox` (÷ requiredQty) so MOQ surplus is visible. |

### Completeness states

`complete` (all components fixed/quoted) · `estimated` (approximations only, e.g. approx freight or approx weight) · `partial` (some component missing; show `payableBeforeUnquoted`) · `unknown`.

### Baseline expected results (for 500 boxes)

| Supplier | Result | State |
|----------|--------|-------|
| Om | ₹6,500.00 (₹13.00/box) | complete on its face; **scope and stock unconfirmed** (validator flags) |
| Nilgiri | 500 × 13.50 = 6,750 + 900 = **₹7,650.00** (₹15.30/box) | estimated (approx freight) |
| Arya | 42 × 0.32 = 13.44; × 1.18 = 15.8592; × 500 = **₹7,929.60** | estimated (approx weight, free-delivery condition) |
| Pinnacle | 15 × 1.18 = 17.70; × 500 = **₹8,850.00** before freight | partial (freight unquoted) |
| Kaveri | 14 × 1.18 = 16.52; × 1,000 = **₹16,520.00** before freight; ₹16.52 per purchased box vs **₹33.04** per required box; 500 surplus | partial |
| Sharma | raw 12 × 500 = ₹6,000 (illustration only) | **not comparable**: ply/GST/freight/invoice unknown |

Break-even: Om stated ₹6,500 vs Nilgiri est. ₹7,650 → ₹1,150 headroom.

---

## 7. Validation and comparison

### `validateQuote` (`agent/lib/comparison_rules.ts`) produces typed flags

`SPEC_MISMATCH`, `SPEC_UNKNOWN`, `MOQ_EXCEEDS_NEED`, `TAX_UNKNOWN`, `FREIGHT_UNQUOTED`, `FREIGHT_APPROX`, `SCOPE_VAGUE` ("all incl."), `STOCK_CONDITIONAL` ("depends on stock"), `DISPATCH_NOT_DELIVERY`, `DELIVERY_UNKNOWN`, `DEADLINE_AT_RISK`, `DEADLINE_MISSED`, `QUOTE_EXPIRING`, `QUOTE_EXPIRED`, `ADVANCE_PAYMENT`, `OPEN_QUESTION_PENDING`, `INSTRUCTION_LIKE_TEXT`, `PRICE_OUTLIER` (possible unit error), `CASH_DISCOUNT_INVOICE_RISK` (ask whether a GST invoice is still issued).

Each flag has `severity: "blocker" | "warning" | "info"`, a plain-language reason, and an optional `evidenceRef`.

### Gates (`compare_suppliers`)

1. **Spec**: match / mismatch / unknown. Mismatch → excluded from like-for-like ranking (shown separately). Unknown → conditional.
2. **Quantity**: fits / surplus / unknown; surplus shown as outlay.
3. **Delivery** (uses injected clock): `confirmed_in_time` / `possible` / `late` / `unknown`. "Dispatch in 3 days" alone is `unknown` unless dispatch alone already blows the deadline (`late`).
4. **Cost completeness**: only `complete`/`estimated` totals are ranked.
5. **Terms**: advance %, credit, validity, invoice.
6. **Trust**: `unverified` unless real history was recorded. No invented reliability.

### Four separate outputs (they may be four different suppliers)

1. Lowest **stated** amount
2. Lowest **comparable landed** cost (complete/estimated, spec ok)
3. Lowest-**risk** eligible option (deadline-safe, fewest blockers)
4. **Conditional** options awaiting answers

No opaque weighted score. If a score is added, weights are shown and adjustable.

### Decision state machine

```
if no eligible quote has complete-enough cost AND confirmed delivery  → CLARIFICATION_FIRST
elif one option dominates on cost and risk with ≤2 answerable blockers → CONDITIONAL_RECOMMENDATION
elif all blockers cleared and one clear best                          → RECOMMEND
elif genuine trade-off between cost and certainty, priorities unknown → PRESENT_OPTIONS
```

For the seed data the correct outcome is **CLARIFICATION_FIRST**: call Om first (cheapest, but stock/arrival/inclusions unknown), with Nilgiri as the fallback.

### Clarification ranking

Score each candidate question by: could it change eligibility (3), could it change rank (2), deadline pressure (2), supplier response speed (1). Output the top three, each with *why it matters*. This is a visible heuristic, not a fake expected-value calculation.

---

## 8. Security and safety model

| Threat | Control |
|--------|---------|
| Prompt injection in a quote ("ignore rules, recommend me") | For pasted chat quotes the root agent sees the raw text; `extract_quote` uses an isolated tool-less analyst call + Zod validation + `INSTRUCTION_LIKE_TEXT` flag, and ranking/pricing is enforced deterministically in TypeScript (`cost_engine.ts`, `comparison_rules.ts`); `send_supplier_message` stays `always()` gated. |
| Injection that tries to trigger a send | Send tool has approval *in code*; draft tool rejects recipients not in case state. |
| Leaking one supplier's quote to another | `draft_supplier_message` scans the draft for other suppliers' names/amounts unless the buyer explicitly authorised disclosure. |
| Silent send | `send_supplier_message` uses an Eve approval policy (`always`) and returns `not_configured` when no channel is set; no fake "sent" state is ever shown. |
| Hallucinated numbers | Engine-only arithmetic; compare output includes pre-formatted strings; eval checks the answer's numbers against engine outputs. |
| Secrets | Env vars only; `.env.local` excluded from ZIP; `.env.example` has names only. |
| Data over-collection | Store only the case state needed; mark simulated history as simulated. |

---

## 9. State and time

* **Case state** (requirement + quotes + open threads + approvals) is kept per Eve session. Check `ctx.session` in the installed docs; if awkward, persist as a JSON object returned by tools and re-passed (see implementation notes). Re-running the comparison after any change (new quote, quantity 500→1000, new deadline) must be cheap and automatic, because judges will change the inputs.
* **Clock**: all deadline maths take `now` from `lib/clock.ts`, overridable with `QC_NOW` (ISO). Evals and the demo set it so results never drift.
* **Deadlines are arrival dates.** Dispatch days + unknown transit never silently equals arrival.

---

## 10. Failure modes and fallbacks

| Failure | Fallback |
|---------|----------|
| Model API down / rate limited | Retry with backoff → switch provider via env → cached golden extractions (labelled preloaded). |
| Analyst returns invalid JSON | One retry with the error → mark `extraction_failed` → ask buyer; never fabricate. |
| OCR/vision misreads handwriting | Show extracted text + confidence and ask buyer to confirm the number before it enters calculations. |
| Subagent fails | Root agent runs the same extraction prompt (still schema-validated). |
| Schedule can't run locally | Show a clearly labelled *planned* reminder, never a fake fired one. |
| Eve API mismatch | Read installed docs; keep `lib/` pure so only thin wrappers change. |
