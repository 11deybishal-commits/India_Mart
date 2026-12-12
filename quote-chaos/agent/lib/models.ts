import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryDelayMs(res: Response, bodyText: string): number {
  const header = res.headers.get("retry-after");
  if (header) {
    const sec = Number(header);
    if (!Number.isNaN(sec) && sec > 0) return Math.ceil(sec * 1000) + 500;
  }
  const match = bodyText.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
  if (match) {
    return Math.ceil(Number(match[1]) * 1000) + 500;
  }
  return 10_000;
}

const GROQ_FALLBACK_ORDER = [
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
];

const groqSafeFetch: typeof fetch = async (input, init) => {
  let parsedBody: Record<string, unknown> | null = null;
  if (typeof init?.body === "string") {
    try {
      parsedBody = JSON.parse(init.body) as Record<string, unknown>;
      if (typeof parsedBody.max_tokens === "number" && parsedBody.max_tokens > 8192) {
        parsedBody.max_tokens = 8192;
      }
      if (Array.isArray(parsedBody.messages)) {
        for (const msg of parsedBody.messages) {
          if (msg && typeof msg === "object" && "reasoning_content" in msg) {
            delete (msg as Record<string, unknown>).reasoning_content;
          }
        }
      }
    } catch {
      parsedBody = null;
    }
  }

  const makeInit = (): RequestInit | undefined =>
    parsedBody ? { ...init, body: JSON.stringify(parsedBody) } : init;

  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(input, makeInit());
      if (res.status !== 429 || attempt === 4) {
        return res;
      }

      const text = await res.clone().text().catch(() => "");
      const isDailyLimit = /tokens per day|TPD/i.test(text);
      const waitMs = parseRetryDelayMs(res, text);

      // If daily limit (TPD) is hit or wait > 55s, rotate to next available Groq model
      if ((isDailyLimit || waitMs > 55_000) && parsedBody && typeof parsedBody.model === "string") {
        const currentModel = parsedBody.model;
        const nextModel = GROQ_FALLBACK_ORDER.find((m) => m !== currentModel);
        if (nextModel) {
          parsedBody.model = nextModel;
          continue;
        }
      }

      await sleep(Math.min(waitMs, 45_000));
    } catch (err) {
      lastErr = err;
      if (attempt === 4) throw err;
      await sleep(1500 * (attempt + 1));
    }
  }

  throw lastErr ?? new Error("Fetch retry exhausted");
};

function getGroq() {
  return createOpenAICompatible({
    name: "groq",
    baseURL: "https://api.groq.com/openai/v1",
    apiKey: process.env.GROQ_API_KEY,
    supportsStructuredOutputs: true,
    fetch: groqSafeFetch,
  });
}

function getHf() {
  return createOpenAICompatible({
    name: "huggingface",
    baseURL: "https://router.huggingface.co/v1",
    apiKey: process.env.HF_TOKEN,
    supportsStructuredOutputs: true,
    fetch: groqSafeFetch,
  });
}

export function pickModel(role: "main" | "analyst"): LanguageModel {
  const upper = role.toUpperCase();
  const provider =
    process.env[`QC_${upper}_PROVIDER`] ?? process.env.QC_MAIN_PROVIDER ?? "groq";
  const id = process.env[`QC_${upper}_MODEL`] ?? process.env.QC_MAIN_MODEL;

  if (!id) {
    return "openai/gpt-6-luna-fast";
  }

  return (provider === "hf" ? getHf() : getGroq())(id);
}

export function pickVisionModel(): LanguageModel {
  const provider = process.env.QC_VISION_PROVIDER ?? process.env.QC_ANALYST_PROVIDER ?? "groq";
  const id = process.env.QC_VISION_MODEL ?? process.env.QC_ANALYST_MODEL ?? process.env.QC_MAIN_MODEL;
  if (!id) {
    return "openai/gpt-6-luna-fast";
  }
  return (provider === "hf" ? getHf() : getGroq())(id);
}
