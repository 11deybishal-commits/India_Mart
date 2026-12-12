import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "CHG-02 / LANG-01 / ROB-02: Asks when needed-by date is missing, handles Hinglish, and recomputes on quantity 500 -> 1000.",
  tags: ["robustness", "hinglish"],
  async test(t) {
    const s = await t.session();
    const t1 = await s.send(
      "Mujhe 500 3-ply boxes chahiye 10x8x4 inch ke, Jaipur mein."
    );
    t1.succeeded();
    t.check(t1.reply, includes(/date|tareekh|kab|deadline/i));

    const t2 = await s.send(
      "2026-11-03 tak chahiye. Kaveri Packwell ka quote hai: 3 ply 10x8x4 ₹14/pc + GST 18%, delivery 4-5 din, MOQ 1000 pcs."
    );
    t2.succeeded();
    t2.calledTool("compare_suppliers");

    const t3 = await s.send("Agar mujhe 1000 boxes chahiye toh kya hoga?");
    t3.succeeded();
    t3.calledTool("what_if");
    t.check(t3.reply, includes(/16[, \u00a0\u202f]?520/));
  },
});
