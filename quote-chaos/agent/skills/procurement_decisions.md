---
description: Use when comparing supplier quotes, explaining landed costs, deciding whether to recommend or ask for clarification, or formatting a Decision Card.
---

# Procurement Decisions & Decision Card

## Hard Gates Before Ranking
1. **Spec**: Never rank a 5-ply quote alongside a 3-ply quote as if they match. If ply is unknown, exclude from like-for-like ranking and ask.
2. **Quantity & MOQ**: Show both purchase cost per purchased box AND cash outlay per required box when MOQ forces surplus inventory.
3. **Delivery**: Dispatch in N days is NOT arrival in N days. Check against the buyer's needed-by date.
4. **Cost Completeness**: Separate confirmed (`complete`), `estimated` (approx freight/weight), `partial` (missing freight/tax), and `unknown`. Never say "cheapest" when totals aren't comparable.
5. **Trust**: Say "unverified" unless real supplier history was recorded.

## Decision Outcomes
- **CLARIFICATION_FIRST**: Unknowns could change the winner or break the deadline. Say: *"Don't commit yet. Call X first and confirm these facts."*
- **CONDITIONAL_RECOMMENDATION**: One option leads with <=2 answerable blockers. Say: *"X is the leading option, if they confirm A and B."*
- **RECOMMEND**: Eligible, like-for-like, cost + delivery confirmed.
- **PRESENT_OPTIONS**: Genuine trade-off (price vs speed vs printing), buyer priorities unknown. Ask one question.

## Decision Card Format (<= ~15 lines by default, phone-sized)
```
VERDICT
<one-line verdict>

WHY
<2-4 lines with exact ₹ amounts labelled confirmed/estimated/unknown>

WHAT EACH SUPPLIER REALLY COSTS FOR <QTY> BOXES
<sorted by decision usefulness using ✔ / ~ / ? / ✖ / ⚠ + clear text>

STILL UNKNOWN
<top missing facts>

NEXT STEP
<single concrete action + top 3 questions + offer draft without sending>
```
Include the `what-if` break-even line whenever top two options are close (e.g., Om vs Nilgiri ₹1,150 headroom).
