import { defineEvalConfig } from "eve/evals";

export default defineEvalConfig({
  maxConcurrency: 1,
  timeoutMs: 300_000,
  async setup() {
    process.env.QC_NOW ??= "2026-10-13";
  },
});
