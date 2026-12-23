import type { Menu } from "./types.js";

export interface ExtractionScore {
  /** Fraction of extracted items that exist in the golden menu. */
  precision: number;
  /** Fraction of golden items that were extracted. */
  recall: number;
  f1: number;
  /** Among matched items, fraction with exactly the same priceCents. */
  priceAccuracy: number;
  /** Fraction of golden categories present in the extraction. */
  categoryRecall: number;
  matchedItems: number;
  expectedItems: number;
  actualItems: number;
  missingItems: string[];
  extraItems: string[];
}

function fold(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function flatten(menu: Menu): Map<string, { name: string; priceCents: number | null }> {
  const map = new Map<string, { name: string; priceCents: number | null }>();
  for (const cat of menu.categories) {
    for (const item of cat.items) map.set(fold(item.name), { name: item.name, priceCents: item.priceCents });
  }
  return map;
}

/**
 * Score an extraction against a golden (human-verified) menu, so you can
 * measure provider/model/prompt changes instead of eyeballing them.
 */
export function scoreExtraction(expected: Menu, actual: Menu): ExtractionScore {
  const exp = flatten(expected);
  const act = flatten(actual);
  const missing: string[] = [];
  const extra: string[] = [];
  let matched = 0;
  let priceOk = 0;

  for (const [key, item] of exp) {
    const found = act.get(key);
    if (!found) missing.push(item.name);
    else {
      matched++;
      if (found.priceCents === item.priceCents) priceOk++;
    }
  }
  for (const [key, item] of act) if (!exp.has(key)) extra.push(item.name);

  const precision = act.size ? matched / act.size : 0;
  const recall = exp.size ? matched / exp.size : 0;
  const expCats = new Set(expected.categories.map((c) => fold(c.name)));
  const actCats = new Set(actual.categories.map((c) => fold(c.name)));
  const catsHit = [...expCats].filter((c) => actCats.has(c)).length;

  return {
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    priceAccuracy: matched ? priceOk / matched : 0,
    categoryRecall: expCats.size ? catsHit / expCats.size : 0,
    matchedItems: matched,
    expectedItems: exp.size,
    actualItems: act.size,
    missingItems: missing,
    extraItems: extra,
  };
}
