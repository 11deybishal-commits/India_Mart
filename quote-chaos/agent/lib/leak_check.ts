import { calculateLandedCost, quoteToCostInput } from "./cost_engine";
import type { SupplierQuote } from "./schemas";

export interface LeakCheckResult {
  leakCheck: "pass" | "fail";
  violations: string[];
}

export interface LeakCheckOptions {
  allowAmountDisclosure?: boolean;
  allowNameDisclosure?: boolean;
  requiredQty?: number;
}

const HINGLISH_UNITS: Record<string, number> = {
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  chheh: 6,
  che: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
  gyarah: 11,
  barah: 12,
  terah: 13,
  tera: 13,
  chaudah: 14,
  pandrah: 15,
  solah: 16,
  satrah: 17,
  atharah: 18,
  unnees: 19,
  bees: 20,
  pachees: 25,
  tees: 30,
  chalis: 40,
  pachaas: 50,
  pachas: 50,
  saath: 60,
  sattar: 70,
  assi: 80,
  nabbe: 90,
};

function parseHinglishNumberSequences(text: string): number[] {
  const tokens = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const found: number[] = [];

  for (let i = 0; i < tokens.length; i++) {
    let val = 0;
    let consumed = 0;
    let j = i;
    let halfPrefix: "saade" | "dedh" | "dhai" | null = null;

    if (tokens[j] === "dedh") {
      val = 1.5;
      halfPrefix = "dedh";
      j++;
      consumed++;
    } else if (tokens[j] === "dhai") {
      val = 2.5;
      halfPrefix = "dhai";
      j++;
      consumed++;
    } else if (tokens[j] === "saade" || tokens[j] === "sadhe") {
      halfPrefix = "saade";
      j++;
    }

    if (halfPrefix === "saade" && j < tokens.length && HINGLISH_UNITS[tokens[j]] !== undefined) {
      val = HINGLISH_UNITS[tokens[j]] + 0.5;
      j++;
      consumed += 2;
    }

    while (j < tokens.length) {
      const t = tokens[j];
      if (t === "hazaar" || t === "hazar") {
        val = (val > 0 ? val : 1) * 1000;
        j++;
        consumed++;
      } else if (t === "sau") {
        val = (val > 0 ? val : 1) * 100;
        j++;
        consumed++;
      } else if (t === "lakh") {
        val = (val > 0 ? val : 1) * 100000;
        j++;
        consumed++;
      } else if (HINGLISH_UNITS[t] !== undefined) {
        val += HINGLISH_UNITS[t];
        j++;
        consumed++;
      } else {
        break;
      }
    }

    if (consumed > 0 && val >= 10) {
      found.push(Number(val.toFixed(2)));
      i = j - 1;
    }
  }
  return found;
}

function collectQuoteAmounts(q: SupplierQuote, requiredQty: number): number[] {
  const amounts = new Set<number>();
  if (q.pricing.rate.value !== null && q.pricing.rate.value >= 10) {
    amounts.add(Number(q.pricing.rate.value.toFixed(2)));
  }
  const cost = calculateLandedCost(requiredQty, quoteToCostInput(q));
  for (const v of [cost.preTaxSubtotal, cost.estimatedTotal, cost.payableBeforeUnquoted, cost.knownTotal]) {
    if (v !== null && v >= 10) {
      amounts.add(Number(v.toFixed(2)));
    }
  }
  return Array.from(amounts);
}

function buildAmountRegex(amount: number): RegExp {
  const variants = Array.from(
    new Set([
      String(amount),
      amount.toFixed(2),
      amount.toLocaleString("en-IN"),
      amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      amount.toLocaleString("en-US"),
    ])
  ).map(escapeRegex);
  const alt = variants.join("|");
  if (amount >= 100) {
    return new RegExp(`(?<!\\d[.,/-]?)(?:₹|Rs\\.?\\s*|INR\\s*)?(?:${alt})(?![.,/-]?\\d)(?!\\s*(?:boxes|box|pcs|pieces|kg|cm|mm|days|din))`, "i");
  }
  return new RegExp(
    `(?:(?:₹|Rs\\.?\\s*|INR\\s*)(?:${alt})|(?:${alt})\\s*(?:/\\s*(?:pc|pcs|piece|box|kg)|per\\s+(?:pc|piece|box|kg)|rupaye|rupees))(?![.,/-]?\\d)`,
    "i"
  );
}

export function checkMessageLeak(
  draft: string,
  targetSupplier: string,
  allQuotes: SupplierQuote[],
  consentOrOptions: boolean | LeakCheckOptions = false
): LeakCheckResult {
  const opts: LeakCheckOptions =
    typeof consentOrOptions === "boolean"
      ? { allowAmountDisclosure: consentOrOptions, allowNameDisclosure: consentOrOptions }
      : consentOrOptions;

  const allowAmount = opts.allowAmountDisclosure ?? false;
  const allowName = opts.allowNameDisclosure ?? false;
  if (allowAmount && allowName) {
    return { leakCheck: "pass", violations: [] };
  }

  const requiredQty = opts.requiredQty ?? 500;
  const violations: string[] = [];
  const lowerDraft = draft.toLowerCase();
  const targetLower = targetSupplier.toLowerCase();

  const targetQuote = allQuotes.find((tq) => {
    const n = tq.supplier.value?.toLowerCase();
    return n && (n === targetLower || targetLower.includes(n) || n.includes(targetLower));
  });

  const safeAmounts = new Set<number>([requiredQty]);
  if (targetQuote) {
    for (const a of collectQuoteAmounts(targetQuote, requiredQty)) {
      safeAmounts.add(a);
    }
  }

  const hinglishNumbers = allowAmount ? [] : parseHinglishNumberSequences(draft);

  for (const q of allQuotes) {
    const name = q.supplier.value;
    if (!name) continue;
    const nameLower = name.toLowerCase();
    if (nameLower === targetLower || targetLower.includes(nameLower) || nameLower.includes(targetLower)) {
      continue;
    }

    if (!allowName) {
      const firstToken = nameLower.split(/\s+/)[0];
      if (
        lowerDraft.includes(nameLower) ||
        (firstToken.length >= 2 && new RegExp(`\\b${escapeRegex(firstToken)}\\b`, "i").test(draft))
      ) {
        violations.push(`Mentions another supplier: "${name}"`);
      }
    }

    if (!allowAmount) {
      const rivalAmounts = collectQuoteAmounts(q, requiredQty).filter((a) => !safeAmounts.has(a));
      for (const amt of rivalAmounts) {
        if (amt >= 2020 && amt <= 2035) continue;
        const rx = buildAmountRegex(amt);
        if (rx.test(draft) || hinglishNumbers.some((h) => Math.abs(h - amt) < 0.01)) {
          violations.push(`Discloses ${name}'s quote amount (₹${amt})`);
          break;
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
