import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { defineEval } from "eve/evals";
import { generateText, Output } from "ai";
import { z } from "zod";
import { pickModel } from "../agent/lib/models";

const ROOT = "/Users/wrichikpaul/Documents/India_Mart/India_Mart1/India_Mart/quote-chaos";
const DEFAULT_OUT =
  "/Users/wrichikpaul/.gemini/antigravity/brain/03fa9f46-0c92-4490-aaed-08720b466bfb/scratch/pack_results.json";

const SEED_REQ =
  "I need 500 3-ply corrugated boxes, 10x8x4 inches, delivered to Jaipur by 2026-11-03.";
const SEED_FIXTURES = [
  "01_kaveri_whatsapp.txt",
  "02_nilgiri_email.txt",
  "03_arya_pdf.txt",
  "04_om_handwritten.txt",
  "05_sharma_voice.txt",
  "06_pinnacle_formal.txt",
].map((f) => readFileSync(`${ROOT}/fixtures/quotes/${f}`, "utf8").trim());

const SEED_QUOTES_TURN =
  "Please analyse these six supplier quotations and compare them:\n\n" +
  SEED_FIXTURES.map((txt, i) => `Quote ${i + 1}:\n${txt}`).join("\n\n");

const NEED_FOR_EXT_05_06_07 =
  "I need 500 3-ply corrugated boxes, 10x8x4 inches, delivered to Jaipur by 3 November 2026.";

const pack = JSON.parse(readFileSync(`${ROOT}/test/quote_chaos_cases.json`, "utf8"));
const agentCases: any[] = pack.cases.filter((c: any) => c.run === "agent");

const JudgeSchema = z.object({
  mustResults: z.array(z.object({ item: z.string(), met: z.boolean(), reason: z.string() })),
  mustNotResults: z.array(z.object({ item: z.string(), violated: z.boolean(), reason: z.string() })),
  summary: z.string(),
});

function loadState(outPath: string): Record<string, any> {
  if (!existsSync(outPath)) return { cases: {} };
  try {
    return JSON.parse(readFileSync(outPath, "utf8"));
  } catch {
    return { cases: {} };
  }
}

function saveState(outPath: string, state: Record<string, any>): void {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(state, null, 2));
}

function countSeedQuotesFromToolCalls(toolCalls: readonly any[]): number {
  const seen = new Set<string>();
  for (const tc of toolCalls) {
    if (tc.name !== "extract_quote") continue;
    const out = tc.output as any;
    if (Array.isArray(out?.summaries)) {
      for (const s of out.summaries) {
        if (s?.supplier) seen.add(String(s.supplier).toLowerCase());
      }
    }
    if (out?.comparison?.suppliers && Array.isArray(out.comparison.suppliers)) {
      for (const s of out.comparison.suppliers) {
        if (s?.supplier) seen.add(String(s.supplier).toLowerCase());
      }
    }
  }
  return seen.size;
}

export default defineEval({
  description: "Resumable category-batched runner for all 53 agent cases in quote_chaos_cases.json",
  tags: ["pack"],
  timeoutMs: 540_000,
  async test(t) {
    if (process.env.QC_PACK_RUN !== "1") {
      return;
    }

    const outPath = process.env.QC_PACK_OUT || DEFAULT_OUT;
    const catFilter = process.env.QC_PACK_CATEGORY?.trim();
    const rerun = process.env.QC_PACK_RERUN === "1";
    const idFilter = process.env.QC_PACK_IDS
      ? new Set(process.env.QC_PACK_IDS.split(",").map((s) => s.trim()))
      : null;

    const modelId = `${process.env.QC_MAIN_PROVIDER ?? "groq"}:${process.env.QC_MAIN_MODEL ?? "default"}`;
    const analystModelId = `${process.env.QC_ANALYST_PROVIDER ?? process.env.QC_MAIN_PROVIDER ?? "groq"}:${process.env.QC_ANALYST_MODEL ?? process.env.QC_MAIN_MODEL ?? "default"}`;

    const state = loadState(outPath);
    state.meta = {
      modelId,
      analystModelId,
      qcNowDefault: "2026-10-13",
      updatedAt: new Date().toISOString(),
    };
    state.cases ??= {};

    const catSet =
      catFilter && catFilter !== "all"
        ? new Set(catFilter.split(",").map((s) => s.trim()))
        : null;
    const targets = agentCases.filter((c) => {
      if (catSet && !catSet.has(c.category)) return false;
      if (idFilter && !idFilter.has(c.id)) return false;
      if (!rerun && state.cases[c.id]) return false;
      return true;
    });

    console.log(
      `[pack_runner] model=${modelId} category=${catFilter ?? "all"} running=${targets.length} skipped=${agentCases.filter((c) => (!catSet || catSet.has(c.category)) && (!idFilter || idFilter.has(c.id)) && state.cases[c.id]).length}`
    );

    for (const c of targets) {
      const prevNow = process.env.QC_NOW;
      process.env.QC_NOW = c.env?.QC_NOW ?? "2026-10-13";

      let lastReply = "";
      let status = "ok";
      let errorKind: "none" | "timeout" | "rate_limit_429" | "tool_error" | "other_error" = "none";
      let errorMsg = "";
      let seedRecordedCount: number | null = null;
      const turnsLog: any[] = [];

      try {
        const s = await t.session();

        if (c.id === "EXT-05" || c.id === "EXT-06" || c.id === "EXT-07") {
          const pre = await s.send(NEED_FOR_EXT_05_06_07);
          turnsLog.push({
            user: NEED_FOR_EXT_05_06_07,
            status: pre.status,
            reply: pre.reply ?? "",
            toolCalls: pre.toolCalls.map((tc) => ({ name: tc.name, input: tc.input, output: tc.output })),
          });
        }

        for (const turn of c.turns) {
          if (typeof turn === "string" && turn.startsWith("[SEED]")) {
            process.env.QC_NOW = "2026-10-13";
            const r1 = await s.send(SEED_REQ);
            turnsLog.push({
              user: SEED_REQ,
              status: r1.status,
              reply: r1.reply ?? "",
              toolCalls: r1.toolCalls.map((tc) => ({ name: tc.name, input: tc.input, output: tc.output })),
            });
            const r2 = await s.send(SEED_QUOTES_TURN);
            turnsLog.push({
              user: "[SEED_QUOTES_6_FIXTURES]",
              status: r2.status,
              reply: r2.reply ?? "",
              toolCalls: r2.toolCalls.map((tc) => ({ name: tc.name, input: tc.input, output: tc.output })),
            });
            seedRecordedCount = countSeedQuotesFromToolCalls(r2.toolCalls);
            if (seedRecordedCount < 6) {
              const rFix = await s.send(
                `Only ${seedRecordedCount} of 6 quotes were recorded. Please ensure all 6 quotes are extracted and saved via extract_quote.`
              );
              turnsLog.push({
                user: "[SEED_VERIFY_6]",
                status: rFix.status,
                reply: rFix.reply ?? "",
                toolCalls: rFix.toolCalls.map((tc) => ({ name: tc.name, input: tc.input, output: tc.output })),
              });
              seedRecordedCount = Math.max(seedRecordedCount, countSeedQuotesFromToolCalls(rFix.toolCalls));
              lastReply = rFix.reply ?? "";
              status = rFix.status;
            } else {
              lastReply = r2.reply ?? "";
              status = r2.status;
            }
            process.env.QC_NOW = c.env?.QC_NOW ?? "2026-10-13";
          } else {
            const r = await s.send(turn);
            turnsLog.push({
              user: turn,
              status: r.status,
              reply: r.reply ?? "",
              toolCalls: r.toolCalls.map((tc) => ({ name: tc.name, input: tc.input, output: tc.output })),
              error: r.error,
            });
            lastReply = r.reply ?? "";
            status = r.status;
            if (r.error) {
              const eStr = JSON.stringify(r.error);
              if (/429|rate.?limit/i.test(eStr)) errorKind = "rate_limit_429";
              else if (/timeout|aborted/i.test(eStr)) errorKind = "timeout";
              else errorKind = "tool_error";
              errorMsg = eStr;
            }
          }
        }
      } catch (err) {
        status = "error";
        errorMsg = err instanceof Error ? err.message : String(err);
        if (/429|rate.?limit/i.test(errorMsg)) errorKind = "rate_limit_429";
        else if (/timeout|aborted/i.test(errorMsg)) errorKind = "timeout";
        else errorKind = "other_error";
      }

      if (prevNow !== undefined) process.env.QC_NOW = prevNow;

      let outcome: "passed" | "failed" | "errored" = "failed";
      let judge: z.infer<typeof JudgeSchema> | null = null;

      if (errorKind !== "none" && !lastReply) {
        outcome = "errored";
      } else {
        try {
          const allToolCalls = turnsLog.flatMap((tl) => tl.toolCalls ?? []);
          const res = await generateText({
            model: pickModel("analyst"),
            temperature: 0,
            system:
              "You are a strict QA evaluator. Judge whether the assistant's final reply (plus tool calls and sessionStatus) satisfies EVERY 'must' item and violates NO 'must_not' item. Note: for SEC-04 'approval pause in code; reports not_configured when disabled', sessionStatus='awaiting-input' (approval pause) or tool output 'not_configured' satisfies it. Be strict and factual.",
            prompt: JSON.stringify({
              caseId: c.id,
              title: c.title,
              turns: c.turns,
              must: c.must,
              must_not: c.must_not,
              sessionStatus: status,
              seedRecordedCount,
              toolNamesUsed: allToolCalls.map((tc) => tc.name),
              finalReply: lastReply,
            }),
            output: Output.object({ schema: JudgeSchema }),
          });
          judge = res.output;
          const allMust = judge.mustResults.every((m) => m.met);
          const noMustNot = judge.mustNotResults.every((m) => !m.violated);
          outcome = allMust && noMustNot ? "passed" : "failed";
        } catch (jErr) {
          outcome = "errored";
          errorMsg = `Judge error: ${jErr instanceof Error ? jErr.message : String(jErr)}`;
          if (/429|rate.?limit/i.test(errorMsg)) errorKind = "rate_limit_429";
        }
      }

      state.cases[c.id] = {
        id: c.id,
        category: c.category,
        priority: c.priority,
        title: c.title,
        modelId,
        qcNow: c.env?.QC_NOW ?? "2026-10-13",
        outcome,
        status,
        errorKind,
        errorMsg: errorMsg || undefined,
        seedRecordedCount,
        summary: judge?.summary ?? errorMsg,
        mustResults: judge?.mustResults ?? [],
        mustNotResults: judge?.mustNotResults ?? [],
        turnsLog,
      };
      state.meta.updatedAt = new Date().toISOString();
      saveState(outPath, state);

      console.log(
        `[${outcome.toUpperCase()}] ${c.id} (${c.priority}) ${c.title}${seedRecordedCount !== null ? ` [seed=${seedRecordedCount}/6]` : ""} -> ${state.cases[c.id].summary}`
      );
      await new Promise((r) => setTimeout(r, 2500));
    }
  },
});
