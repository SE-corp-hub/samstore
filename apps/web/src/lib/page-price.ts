// A price from SE Corp Hub's own price list on an order from a Page: the owner set it there, so nobody "changed" it.
// The server writes the reason in one fixed shape (apps/api/src/domain/page-price.ts); this reads it back.

const LEVEL = /^(Wholesale|Wholesale discount|Special) price \(SE Corp Hub\)$/;

/** "Wholesale price" when the reason is one of the hub's price levels, else null: a person changed the price. */
export function pagePriceLevel(reason: string | null | undefined): string | null {
  const m = LEVEL.exec(reason ?? "");
  return m ? `${m[1]} price` : null;
}
