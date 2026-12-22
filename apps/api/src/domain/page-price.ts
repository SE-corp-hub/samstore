// A price from SE Corp Hub's own price list (Wholesale, Wholesale discount, Special) on an order from a Page.
//
// It is another price than this store's, so the order's line keeps it as a changed price with a reason, which is also
// what lets a later edit of the order leave it alone. But nobody changed it: the owner set it on the hub's Prices page.
// The reason has one fixed shape, so the screens and the export can tell it from a price a person changed.
// The web app reads the same shape: apps/web/src/lib/page-price.ts.

const LEVEL = /^(Wholesale|Wholesale discount|Special) price \(SE Corp Hub\)$/;

/** The words kept on a line sold at one of the hub's price levels. */
export const pagePriceReason = (level: string) => `${level} price (SE Corp Hub)`;

/** "Wholesale price" when the reason is one of the hub's price levels, else null: a person changed the price. */
export function pagePriceLevel(reason: string | null | undefined): string | null {
  const m = LEVEL.exec(reason ?? "");
  return m ? `${m[1]} price` : null;
}
