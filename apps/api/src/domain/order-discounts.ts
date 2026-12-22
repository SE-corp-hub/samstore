// The named parts of an order's discount: which promo took off how many pesos (Order.discountParts).
//
// An order's discount was one number, so nobody could tell a promo code from the bulk discount, a suki reward or
// points. Each part now has a kind (for the reports), a name (for the screens and the receipt) and its pesos. The parts
// always add up to the order's discountMinor. Orders from before have none, and still show one plain "Discount".
// The web app reads the same shape: apps/web/src/lib/order-discounts.ts.

/** Every kind of discount. The first six come from SE Corp Hub with a Page order; the rest are Sam Store's own. */
export const HUB_DISCOUNT_KINDS = ["code", "bulk", "new", "suki", "friend", "other"] as const;
export const DISCOUNT_KINDS = [...HUB_DISCOUNT_KINDS, "voucher", "points", "senior", "pwd"] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

export interface DiscountPart {
  kind: DiscountKind;
  /** What the customer and the staff read, e.g. "Promo RICE50". */
  name: string;
  amountMinor: number;
}

/** A discount nobody named. */
export const PLAIN_DISCOUNT = "Discount";

/** The parts kept on an order; anything that is not a part is left out. */
export function readDiscountParts(v: unknown): DiscountPart[] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (p): p is DiscountPart =>
      !!p && typeof p === "object" && (DISCOUNT_KINDS as readonly unknown[]).includes((p as DiscountPart).kind) &&
      typeof (p as DiscountPart).name === "string" && Number.isSafeInteger((p as DiscountPart).amountMinor) && (p as DiscountPart).amountMinor > 0,
  );
}

/**
 * The parts so that they add up to exactly `totalMinor`: what goes past it is cut from the last ones, and what no part
 * names is a plain "Discount". Nothing off = no parts.
 */
export function fitDiscountParts(parts: DiscountPart[], totalMinor: number): DiscountPart[] {
  const out: DiscountPart[] = [];
  let left = Math.max(0, totalMinor);
  for (const p of parts) {
    const amountMinor = Math.min(p.amountMinor, left);
    if (amountMinor > 0) out.push({ kind: p.kind, name: p.name, amountMinor });
    left -= Math.max(0, amountMinor);
  }
  if (left > 0) out.push({ kind: "other", name: PLAIN_DISCOUNT, amountMinor: left });
  return out;
}

/** An order's discount by name, whatever is kept on it: always adds up to the order's own discount. */
export const discountPartsOf = (o: { discountMinor: number; discountParts?: unknown }): DiscountPart[] =>
  fitDiscountParts(readDiscountParts(o.discountParts), o.discountMinor);

export const sumParts = (parts: DiscountPart[]): number => parts.reduce((t, p) => t + p.amountMinor, 0);

/** `amountMinor` of these parts, each by its size (rice returned from a sale takes its share of the discount along). */
export function shareOfParts(parts: DiscountPart[], amountMinor: number): DiscountPart[] {
  const all = sumParts(parts);
  const share = Math.min(amountMinor, all);
  if (share <= 0) return [];
  let seen = 0;
  return parts
    .map((p) => {
      const from = Math.round((share * seen) / all);
      seen += p.amountMinor;
      return { ...p, amountMinor: Math.round((share * seen) / all) - from };
    })
    .filter((p) => p.amountMinor > 0);
}
