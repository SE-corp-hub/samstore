// The price list of SE Corp Hub at the counter (2026-12-22, pure): Wholesale, Wholesale discount and Special, which
// the owner sets on the hub's Prices page, and which of them a sale or a pre-order gets.
//
//   * Retail is this store's own price. The hub's prices never make anyone pay more than it.
//   * All sacks in the sale count together, in 25 kg sacks: a 50 kg sack is two, five 5 kg packs are one.
//     An item with no weight counts as one a piece. A line with a typed price counts too, but keeps its price.
//   * Enough sacks = Wholesale, more = Wholesale discount. An item with no price at a level gets the next one up.
//   * A customer tagged Reseller or Suki in the hub gets Special, on one sack too.
//
// The hub works out its Page orders the same way with its own code (its src/sales/pricing.ts); the sample sales in
// docs/hub-link/samples.json ("counter") keep the two alike. The server and the tablet share this file: the tablet's
// copy, apps/web/src/lib/price-levels.ts, is the same text (a test there checks it), so it works with no internet.

export type PriceLevel = "Retail" | "Wholesale" | "Wholesale discount" | "Special";

/** What the hub has for one item. A level it has no price for is left out. Integer centavos. */
export interface LevelPrices {
  wholesaleMinor?: number;
  discountMinor?: number;
  specialMinor?: number;
}

/** From how many sacks in one sale the levels start (null = off), and whose list it is. */
export interface LevelRules {
  page: string;
  wholesaleFrom: number | null;
  discountFrom: number | null;
}

export interface LevelLine {
  name: string;
  /** Loose rice, sold by the kilo: it counts toward the sacks, but has only this store's own price. */
  loose: boolean;
  /** Grams in one sack or pack, when this store knows it. */
  gramsPerUnit: number | null;
  /** Sacks or pieces. Loose rice: grams. */
  quantity: number;
  /** The price without the hub's list: this store's, or the customer's own when that is lower. */
  usualMinor: number;
  prices: LevelPrices | null | undefined;
  /** Someone typed a price, or it is a variant with its own: the line only counts. */
  fixed?: boolean;
}

const SACK_GRAMS = 25_000;

/** The kilos in an item's name ("Samrice Dinorado 25kg"), in grams. Null when the name has none. */
export function gramsInName(name: string): number | null {
  const kilos = Number(/(\d+(?:\.\d+)?)\s*(?:kgs?|kilos?)\b/i.exec(name)?.[1] ?? 0);
  return kilos > 0 && kilos <= 1000 ? Math.round(kilos * 1000) : null;
}

/** The 25 kg sacks in a sale, all items together. The kilos in the name count first, then the size this store has. */
export function saleSacks(lines: Pick<LevelLine, "name" | "loose" | "gramsPerUnit" | "quantity">[]): number {
  const grams = lines.reduce((sum, l) => sum + Math.max(0, l.quantity) * (l.loose ? 1 : gramsInName(l.name) ?? l.gramsPerUnit ?? SACK_GRAMS), 0);
  return grams / SACK_GRAMS;
}

export function levelFor(rules: LevelRules, sacks: number, special: boolean): PriceLevel {
  if (special) return "Special";
  if (rules.discountFrom && sacks >= rules.discountFrom) return "Wholesale discount";
  if (rules.wholesaleFrom && sacks >= rules.wholesaleFrom) return "Wholesale";
  return "Retail";
}

/** An item's price at a level: never above its usual price, and never above what a smaller order pays. */
export function priceAtLevel(usualMinor: number, prices: LevelPrices | null | undefined, level: PriceLevel): number {
  if (!prices || level === "Retail") return usualMinor;
  if (level === "Special" && prices.specialMinor) return Math.min(prices.specialMinor, usualMinor);
  const upTo = level === "Wholesale" ? [prices.wholesaleMinor] : [prices.wholesaleMinor, prices.discountMinor];
  return Math.min(usualMinor, ...upTo.filter((p): p is number => !!p));
}

/** A whole sale by the hub's list. `each`: the line's price from the list, or null when it keeps the price it has. */
export function levelSale(rules: LevelRules, lines: LevelLine[], special: boolean): { level: PriceLevel; sacks: number; each: (number | null)[] } {
  const sacks = saleSacks(lines);
  const level = levelFor(rules, sacks, special);
  const each = lines.map((l) => {
    if (l.fixed || l.loose) return null;
    const price = priceAtLevel(l.usualMinor, l.prices, level);
    return price < l.usualMinor ? price : null;
  });
  return { level, sacks, each };
}

/** The next price down and how many more sacks it takes, or null when more sacks change nothing in this sale. */
export function nextLevel(rules: LevelRules, lines: LevelLine[], special: boolean): { level: PriceLevel; more: number } | null {
  if (special) return null;
  const now = levelSale(rules, lines, false);
  const steps: [PriceLevel, number | null][] = [["Wholesale", rules.wholesaleFrom], ["Wholesale discount", rules.discountFrom]];
  for (const [level, from] of steps) {
    if (!from || now.sacks >= from) continue;
    const lower = lines.some((l) => !l.fixed && !l.loose && priceAtLevel(l.usualMinor, l.prices, level) < priceAtLevel(l.usualMinor, l.prices, now.level));
    if (lower) return { level, more: Math.ceil(from - now.sacks) };
  }
  return null;
}
