"use client";

// SE Corp Hub's price list in the sale (POS and Pre-order): which price this sale gets, and how many more sacks the
// next one takes. Only a price that is near is worth saying, so a small sale is not told about the 50-sack price.

import type { levelSale, nextLevel } from "../../lib/price-levels";

const NEAR_SACKS = 10;

export default function PriceLevelNote({ sale, next }: { sale: ReturnType<typeof levelSale> | null; next: ReturnType<typeof nextLevel> }) {
  if (!sale) return null;
  return (
    <span role="status" className="d-inline-flex flex-wrap align-items-center gap-2">
      {sale.each.some((p) => p !== null) && <span className="badge text-bg-success">{sale.level} price</span>}
      {next && next.more <= NEAR_SACKS && <span className="text-muted fw-normal small">{next.more} more {next.more === 1 ? "sack" : "sacks"} for {next.level}</span>}
    </span>
  );
}

/** " · Suki" after a customer's name in the lists, where the hub's prices are used. */
export const tagWords = (c: { hubTag?: string | null }, used: boolean) => (used && c.hubTag ? ` · ${c.hubTag}` : "");
