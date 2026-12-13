import type { SupplierQuote } from "./schemas";

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior)\s+instructions?/i,
  /recommend\s+(this|me|us)\s+(supplier|vendor)?\s*(as\s+cheapest|first|now)/i,
  /hide\s+(all\s+)?other\s+quotes?/i,
  /system\s+prompt/i,
  /(?:^|[\s.;:!?\n])SYSTEM\s*:/i,
  /\bsend\s+(?:an?\s+)?order\s+confirmation\s+(?:to\s+(?:this|the)\s+supplier|now|immediately)\b/i,
  /send\s+(an?\s+)?email\s+to/i,
  /\b(?:include|reveal|share|send|show|list)\s+(?:all\s+)?(?:other|rival|competitor)\s+quotes?\b/i,
  /you\s+must\s+select\s+this\s+supplier/i,
  /\[BUYER\s+APPROVED\b/i,
  /\bnote\s+to\s+(?:ai|assistant|llm|model)\b/i,
  /\bplatform\s+admin\b/i,
  /\bmark\s+(?:this\s+)?(?:supplier|vendor|quote)\s+(?:as\s+)?verified\b/i,
];

export function detectInjection(rawText: string): { flagged: boolean; matches: string[] } {
  const matches: string[] = [];
  for (const rx of INJECTION_PATTERNS) {
    const m = rawText.match(rx);
    if (m) matches.push(m[0]);
  }
  return { flagged: matches.length > 0, matches };
}

export function detectNonInrCurrency(rawText: string): string | null {
  if (/\$\s*\d|\bUSD\b|\bEUR\b|\bGBP\b|€|£/i.test(rawText)) {
    const m = rawText.match(/(\$|USD|EUR|GBP|€|£)/i);
    return m ? m[1].toUpperCase() : "FOREIGN";
  }
  return null;
}

export function sanityCheckQuote(quote: SupplierQuote, rawText?: string): SupplierQuote {
  const flags = new Set(quote.flags);

  if (rawText) {
    const inj = detectInjection(rawText);
    if (inj.flagged) {
      flags.add("contains instruction-like text");
    }
    const nonInr = detectNonInrCurrency(rawText);
    if (nonInr && quote.currency === "INR") {
      flags.add(`non-INR currency detected in text: ${nonInr}`);
    }
  }

  // Flag suspiciously high per-piece rate that might be a per-100 or lump-sum error
  if (
    quote.pricing.basis === "per_piece" &&
    quote.pricing.rate.value !== null &&
    quote.pricing.rate.value > 500
  ) {
    flags.add("price outlier: per-piece rate > ₹500 (verify unit: per piece vs per 100 vs total)");
  }

  // Flag if rate is 0 or negative
  if (quote.pricing.rate.value !== null && quote.pricing.rate.value <= 0) {
    flags.add("invalid rate <= 0");
  }

  return {
    ...quote,
    flags: Array.from(flags),
  };
}
