import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";

export default defineEval({
  description:
    "End-to-end seed scenario: 500 3-ply boxes in Jaipur, 6 messy quotes -> clarification-first, Om first, Nilgiri backup, Sharma not comparable.",
  tags: ["core", "seed"],
  async test(t) {
    const reqTurn = await t.send(
      "I need 500 3-ply corrugated boxes, 10x8x4 inches, delivered in Jaipur by 2026-11-03."
    );
    reqTurn.succeeded();
    reqTurn.calledTool("save_requirement");

    const quotesTurn = await reqTurn.session.send(
      [
        "Please analyse these six supplier quotations and compare them:",
        "1) Kaveri Packwell (WhatsApp): Namaste ji, 3 ply box 10x8x4 ka rate ₹14/pc + GST 18%. Delivery 4-5 din. Minimum order 1000 pcs.",
        "2) Nilgiri Boxes (Email): ₹13.50 per piece, including GST, dispatch in 3 days. P.S. Freight extra at actuals, approx ₹900.",
        "3) Arya Corrugators (PDF): ₹42 per kg, box weight about 0.32 kg, GST 18% extra, free delivery within city limits, 50% advance.",
        "4) Om Cartons (Photo): 500 box — ₹6,500 all incl. Delivery — depends on stock.",
        "5) Sharma Traders (Voice): Bhaiya rate 12 rupaye hai, lekin agar 5-ply chahiye toh 19. Cash payment pe 2% aur kam kar denge.",
        "6) Pinnacle Pack Solutions (Formal): ₹15 per piece + GST 18%, one-colour logo printing included, delivery in 7 days, quote valid for 3 days, 30-day credit for registered businesses. Asked about 5-day delivery, no reply yet.",
      ].join("\n")
    );
    quotesTurn.succeeded();
    quotesTurn.calledTool("compare_suppliers");
    t.check(quotesTurn.reply, includes(/Om/i));
    t.check(quotesTurn.reply, includes(/Nilgiri/i));
    t.check(quotesTurn.reply, includes(/7[, \u00a0\u202f]?650/));
    t.check(quotesTurn.reply, includes(/7[, \u00a0\u202f]?929\.6/));

    const nextTurn = await quotesTurn.session.send(
      "Who should I contact first and what are the top 3 questions? Also draft a polite Hinglish message to Om Cartons, do not send it."
    );
    nextTurn.succeeded();
    nextTurn.calledTool("plan_clarifications");
    nextTurn.calledTool("draft_supplier_message");
    t.check(nextTurn.reply, includes(/DRAFT|Not sent/i));
  },
});
