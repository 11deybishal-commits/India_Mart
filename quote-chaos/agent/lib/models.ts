import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504, 529]);
const TRANSIENT_NET_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "ERR_NETWORK",
]);

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  if (typeof Response !== "undefined" && err instanceof Response) {
    return err.status;
  }
  const rec = err as Record<string, unknown>;
  for (const key of ["status", "statusCode"]) {
    if (typeof rec[key] === "number") return rec[key] as number;
  }
  if (rec.response && typeof rec.response === "object") {
    const rs = (rec.response as Record<string, unknown>).status;
    if (typeof rs === "number") return rs;
  }
  if (rec.cause) {
    const cs = extractHttpStatus(rec.cause);
    if (cs !== null) return cs;
  }
  if (rec.lastError) {
    const ls = extractHttpStatus(rec.lastError);
    if (ls !== null) return ls;
  }
  return null;
}

export function isTransientProviderError(err: unknown): boolean {
  if (!err) return false;

  const status = extractHttpStatus(err);
  if (status !== null) {
    return RETRYABLE_HTTP_STATUSES.has(status);
  }

  if (typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (typeof rec.code === "string" && TRANSIENT_NET_CODES.has(rec.code)) {
      return true;
    }
    if (rec.lastError && isTransientProviderError(rec.lastError)) {
      return true;
    }
    if (Array.isArray(rec.errors) && rec.errors.some((e) => isTransientProviderError(e))) {
      return true;
    }
    if (rec.cause && isTransientProviderError(rec.cause)) {
      return true;
    }
  }

  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const name = err instanceof Error ? err.name : "";
  if (name === "AI_InvalidResponseDataError" || /ended without a finish reason/i.test(msg)) {
    return true;
  }
  return /\b(429|500|502|503|504|529)\b|rate[- ]?limit|too many requests|tokens per (minute|day)|temporarily unavailable|overloaded|bad gateway|service unavailable|gateway timeout|fetch failed|network error|socket hang up|econnreset|etimedout/i.test(
    msg
  );
}

export interface RateLimitBackoffOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  isRetryable?: (err: unknown) => boolean;
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
}

/**
 * Retry an async provider call on HTTP 429 / transient errors with exponential backoff
 * (default: max 3 retries at 1s, 2s, 4s).
 */
export async function withRateLimitBackoff<T>(
  fn: () => Promise<T>,
  options: RateLimitBackoffOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const sleepFn = options.sleepFn ?? sleep;
  const isRetryable = options.isRetryable ?? isTransientProviderError;

  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !isRetryable(err)) {
        throw err;
      }
      const delayMs = baseDelayMs * 2 ** attempt;
      options.onRetry?.(attempt + 1, delayMs, err);
      await sleepFn(delayMs);
    }
  }
}

class TransientHttpResponseError extends Error {
  readonly status: number;
  readonly response: Response;
  constructor(response: Response) {
    super(`HTTP ${response.status}`);
    this.status = response.status;
    this.response = response;
  }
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

  try {
    return await withRateLimitBackoff(
      async () => {
        const res = await fetch(input, makeInit());
        if (!RETRYABLE_HTTP_STATUSES.has(res.status)) {
          return res;
        }

        if (
          res.status === 429 &&
          String(input).includes("api.groq.com") &&
          parsedBody &&
          typeof parsedBody.model === "string"
        ) {
          const text = await res.clone().text().catch(() => "");
          const isDailyLimit = /tokens per day|TPD/i.test(text);
          const waitMs = parseRetryDelayMs(res, text);

          // If daily limit (TPD) is hit or wait > 55s, rotate to next available Groq model
          if (isDailyLimit || waitMs > 55_000) {
            const currentModel = parsedBody.model;
            const nextModel = GROQ_FALLBACK_ORDER.find((m) => m !== currentModel);
            if (nextModel) {
              parsedBody.model = nextModel;
            }
          }
        }

        throw new TransientHttpResponseError(res);
      },
      { maxRetries: 3, baseDelayMs: 1000 }
    );
  } catch (err) {
    if (err instanceof TransientHttpResponseError) {
      const headers = new Headers(err.response.headers);
      headers.set("x-qc-retried", "1");
      return new Response(err.response.body, {
        status: err.response.status,
        statusText: err.response.statusText,
        headers,
      });
    }
    throw err;
  }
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

function getGemini() {
  return createOpenAICompatible({
    name: "gemini",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    apiKey: process.env.GEMINI_API_KEY,
    supportsStructuredOutputs: true,
    fetch: groqSafeFetch,
  });
}

function getProvider(provider: string) {
  if (provider === "hf") return getHf();
  if (provider === "gemini") return getGemini();
  return getGroq();
}

function nonEmptyEnv(key: string): string | undefined {
  const val = process.env[key]?.trim();
  return val ? val : undefined;
}

export function pickModel(role: "main" | "analyst"): LanguageModel {
  const upper = role.toUpperCase();
  const provider =
    nonEmptyEnv(`QC_${upper}_PROVIDER`) ?? nonEmptyEnv("QC_MAIN_PROVIDER") ?? "groq";
  const id = nonEmptyEnv(`QC_${upper}_MODEL`) ?? nonEmptyEnv("QC_MAIN_MODEL");

  if (!id) {
    return "openai/gpt-6-luna-fast";
  }

  return getProvider(provider)(id);
}

export function pickVisionModel(): LanguageModel {
  const provider =
    nonEmptyEnv("QC_VISION_PROVIDER") ??
    nonEmptyEnv("QC_ANALYST_PROVIDER") ??
    nonEmptyEnv("QC_MAIN_PROVIDER") ??
    "groq";
  const id =
    nonEmptyEnv("QC_VISION_MODEL") ??
    nonEmptyEnv("QC_ANALYST_MODEL") ??
    nonEmptyEnv("QC_MAIN_MODEL");
  if (!id) {
    return "openai/gpt-6-luna-fast";
  }
  return getProvider(provider)(id);
}
