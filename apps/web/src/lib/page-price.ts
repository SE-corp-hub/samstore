// A price from SE Corp Hub's own price list, on an order from a Page or at the counter: the owner set it there, so
// nobody "changed" it. The reason has one fixed shape, the same as the server's (apps/api/src/domain/page-price.ts).

const LEVEL = /^(Wholesale|Wholesale discount|Special) price \(SE Corp Hub\)$/;

/** The words kept on a line sold at one of the hub's price levels. */
export const pagePriceReason = (level: string) => `${level} price (SE Corp Hub)`;

/** "Wholesale price" when the reason is one of the hub's price levels, else null: a person changed the price. */
export function pagePriceLevel(reason: string | null | undefined): string | null {
  const m = LEVEL.exec(reason ?? "");
  return m ? `${m[1]} price` : null;
}
