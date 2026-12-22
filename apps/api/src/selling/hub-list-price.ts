// A counter sale or a pre-order whose lines came with a price from SE Corp Hub's list (2026-12-22, pure).
//
// The tablet picks the price by itself, also with no internet, and sends it like any changed price, with the level as
// the reason. The server never takes the tablet's word for it: it works the sale out again with its own copy of the
// list. The same price is the owner's own, so it needs no lowest-price check. Another price means the list changed
// since the tablet read it: the sale is checked again, unless it already happened with no internet.

import { levelSale, type LevelRules } from "../domain/price-levels.js";
import type { LevelPrices } from "../domain/price-levels.js";
import { pagePriceLevel, pagePriceReason } from "../domain/page-price.js";

export interface ListedLine {
  name: string;
  loose: boolean;
  gramsPerUnit: number | null;
  /** Sacks or pieces; loose rice in grams. */
  quantity: number;
  prices: LevelPrices | undefined;
  /** The price without the hub's list. */
  usualMinor: number;
  unitPriceMinor: number;
  overridden: boolean;
  reason: string | null;
  /** A variant has its own price: the list never touches it. */
  variant?: boolean;
  /** The price this line already had on the order that is being changed. */
  keptMinor?: number;
}

/** Shown to the person selling; the tablet reads its price list again when it sees these words (BentaPanel, PreOrdersPanel). */
export const PRICES_CHANGED = "The prices changed. Check it again.";

/**
 * `reasons`: the reason to keep on each line, in the server's own words. `ours`: the lines whose price is the hub's
 * own, so nobody "changed" it. `older`: what a sale that already happened sold at another price than the list has now.
 */
export function checkListPrices(
  list: LevelRules | null,
  lines: ListedLine[],
  special: boolean,
  happened: boolean,
): { refusal: string | null; reasons: (string | null)[]; ours: boolean[]; older: string[] } {
  const asked = lines.map((l) => l.overridden && !l.variant && pagePriceLevel(l.reason) !== null);
  const reasons = lines.map((l) => l.reason);
  const older: string[] = [];
  if (!asked.includes(true)) return { refusal: null, reasons, ours: asked, older };
  const sale = list ? levelSale(list, lines.map((l, i) => ({ ...l, fixed: !!l.variant || (l.overridden && !asked[i]) })), special) : null;
  for (const [i, l] of lines.entries()) {
    if (!asked[i] || l.unitPriceMinor === l.keptMinor) continue;
    if (sale && sale.each[i] === l.unitPriceMinor) reasons[i] = pagePriceReason(sale.level);
    else if (happened) older.push(l.name);
    else return { refusal: PRICES_CHANGED, reasons, ours: asked, older };
  }
  return { refusal: null, reasons, ours: asked, older };
}
