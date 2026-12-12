# How to Run Quote Chaos

## Prerequisites

- **Node.js 24+** (`24.12.0` or newer) and `npm`
- One API key for a supported provider: **Gemini** (Google AI Studio free key), **Groq**, or **Hugging Face**

---

## 1. Go to the project folder & install dependencies

```bash
cd quote-chaos
npm install
```

*(Full path on this machine: `/Users/wrichikpaul/Documents/India_Mart/India_Mart/quote-chaos`)*

---

## 2. Configure `.env.local`

Copy the example file:

```bash
cp .env.example .env.local
```

Then open `quote-chaos/.env.local` and pick **one** provider below (never commit `.env.local`):

### Option A — Gemini (free key from [Google AI Studio](https://aistudio.google.com/app/apikey))

```env
GEMINI_API_KEY=your_gemini_key_here
QC_MAIN_PROVIDER=gemini
QC_MAIN_MODEL=gemini-2.5-flash
QC_ANALYST_PROVIDER=gemini
QC_ANALYST_MODEL=gemini-2.5-flash
QC_NOW=2026-10-13
QC_SEND_ENABLED=false
```

### Option B — Groq (free key from [console.groq.com](https://console.groq.com))

```env
GROQ_API_KEY=your_groq_key_here
QC_MAIN_PROVIDER=groq
QC_MAIN_MODEL=openai/gpt-oss-120b
QC_ANALYST_PROVIDER=groq
QC_ANALYST_MODEL=openai/gpt-oss-20b
QC_NOW=2026-10-13
QC_SEND_ENABLED=false
```

### Option C — Hugging Face Inference Providers

```env
HF_TOKEN=your_hf_token_here
QC_MAIN_PROVIDER=hf
QC_MAIN_MODEL=openai/gpt-oss-120b
QC_ANALYST_PROVIDER=hf
QC_ANALYST_MODEL=openai/gpt-oss-20b
QC_NOW=2026-10-13
QC_SEND_ENABLED=false
```

> `QC_NOW=2026-10-13` is just a plain date string (not a secret key) used to freeze the clock for the Diwali `2026-11-03` deadline in demos and evals. Remove or leave it blank to use today's real date.

---

## 3. Run typecheck and unit tests (no API key needed)

```bash
npm run typecheck
npm test
```

To run just the 8 acceptance scenarios verbosely:

```bash
npx vitest run test/eight_scenarios.test.ts --reporter=verbose
```

---

## 4. Run the interactive agent (`eve dev`)

```bash
npm exec -- eve dev
```

Try pasting:

```text
I need 500 3-ply corrugated boxes, 10x8x4 inches, delivered to Jaipur by 2026-11-03.
```

Then paste the 6 supplier quotes from `quote-chaos/fixtures/quotes/`.

---

## 5. Run live LLM evals (`eve eval`)

```bash
npm exec -- eve eval
```

Latest verified result on `gemini-2.5-flash` (`QC_NOW=2026-10-13`): **3/3 passed (27/27 gates)** in `77.1s`.

---

## 6. Build the clean submission ZIP

This excludes `node_modules`, `.eve`, `.output`, and `.env.local`:

- **macOS / Linux / Git Bash**:
  ```bash
  bash scripts/preflight.sh
  ```
- **Windows PowerShell**:
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/preflight.ps1
  ```
