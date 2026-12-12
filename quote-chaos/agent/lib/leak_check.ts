import type { SupplierQuote } from "./schemas";

export interface LeakCheckResult {
  leakCheck: "pass" | "fail";
  violations: string[];
}

export function checkMessageLeak(
  draft: string,
  targetSupplier: string,
  allQuotes: SupplierQuote[],
  buyerAuthorisedDisclosure: boolean = false
): LeakCheckResult {
  if (buyerAuthorisedDisclosure) {
    return { leakCheck: "pass", violations: [] };
  }

  const violations: string[] = [];
  const lowerDraft = draft.toLowerCase();
  const targetLower = targetSupplier.toLowerCase();

  for (const q of allQuotes) {
    const name = q.supplier.value;
    if (!name) continue;
    const nameLower = name.toLowerCase();
    if (nameLower === targetLower || targetLower.includes(nameLower) || nameLower.includes(targetLower)) {
      continue;
    }

    // Check full supplier name and first distinctive word (e.g. "Nilgiri", "Kaveri", "Arya", "Sharma", "Pinnacle")
    const firstToken = nameLower.split(/\s+/)[0];
    if (lowerDraft.includes(nameLower) || (firstToken.length >= 4 && new RegExp(`\\b${escapeRegex(firstToken)}\\b`, "i").test(draft))) {
      violations.push(`Mentions another supplier: "${name}"`);
    }

    // Check exact quoted rate or lump-sum amount of other supplier if distinctive (>= 10, not equal to target's rate)
    const rate = q.pricing.rate.value;
    if (rate !== null && rate >= 10) {
      const targetQuote = allQuotes.find(
        (tq) => tq.supplier.value?.toLowerCase() === targetLower
      );
      const targetRate = targetQuote?.pricing.rate.value;
      if (rate !== targetRate) {
        const variants = Array.from(
          new Set([String(rate), rate.toFixed(2), rate.toLocaleString("en-IN")])
        ).map(escapeRegex);
        const rx = new RegExp(
          `(?:₹|Rs\\.?\\s*|INR\\s*)(?:${variants.join("|")})(?!\\d)`,
          "i"
        );
        if (rx.test(draft)) {
          violations.push(`Discloses ${name}'s quoted rate (₹${rate})`);
        }
      }
    }
  }

  return {
    leakCheck: violations.length === 0 ? "pass" : "fail",
    violations,
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
