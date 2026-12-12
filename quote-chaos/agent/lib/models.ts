import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

function getGroq() {
  return createOpenAICompatible({
    name: "groq",
    baseURL: "https://api.groq.com/openai/v1",
    apiKey: process.env.GROQ_API_KEY,
  });
}

function getHf() {
  return createOpenAICompatible({
    name: "huggingface",
    baseURL: "https://router.huggingface.co/v1",
    apiKey: process.env.HF_TOKEN,
  });
}

export function pickModel(role: "main" | "analyst"): LanguageModel {
  const upper = role.toUpperCase();
  const provider =
    process.env[`QC_${upper}_PROVIDER`] ?? process.env.QC_MAIN_PROVIDER ?? "groq";
  const id = process.env[`QC_${upper}_MODEL`] ?? process.env.QC_MAIN_MODEL;

  if (!id) {
    // Fallback to Eve's default AI Gateway model if Groq/HF model env vars aren't configured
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
