// An order's discount by name (Order.discountParts): the server keeps the parts, this reads them for the screens and the
// receipt. Orders from before 22 Dec 2026 have no parts and show one plain "Discount".
// The server's side of the same shape: apps/api/src/domain/order-discounts.ts.

export interface DiscountPart { kind: string; name: string; amountMinor: number }

/** Whose senior citizen or PWD discount an order has: "Senior ID", "OSCA-0412 Maria Santos"; null = nobody's. */
export function statutoryHolder(o: { statutoryType?: string | null; statutoryId?: string | null; statutoryName?: string | null }): { label: string; value: string } | null {
  return o.statutoryType ? { label: o.statutoryType === "senior" ? "Senior ID" : "PWD ID", value: [o.statutoryId, o.statutoryName].filter(Boolean).join(" ") } : null;
}

/** The rows to show, always adding up to the order's own discount. */
export function discountRows(o: { discountMinor?: number | null; discountParts?: unknown }): DiscountPart[] {
  const total = Math.max(0, o.discountMinor ?? 0);
  const out: DiscountPart[] = [];
  let left = total;
  for (const p of Array.isArray(o.discountParts) ? (o.discountParts as Partial<DiscountPart>[]) : []) {
    if (!p || typeof p.name !== "string" || typeof p.amountMinor !== "number") continue;
    const amountMinor = Math.min(p.amountMinor, left);
    if (amountMinor <= 0) continue;
    out.push({ kind: String(p.kind ?? ""), name: p.name, amountMinor });
    left -= amountMinor;
  }
  if (left > 0) out.push({ kind: "other", name: "Discount", amountMinor: left });
  return out;
}

/** What a changed Facebook order costs now and what it should cost (apps/api/src/integrations/hub-promo-check.ts). */
export interface PromoCheck {
  /** "differs": the amounts should change. "unknown": SE Corp Hub could not say, so a person checks by hand. */
  state: "differs" | "unknown";
  level: string;
  why: string[];
  lines: { productId: string; name: string; quantity: number; unitPriceMinor: number; nowMinor: number }[];
  was: { discounts: DiscountPart[]; totalMinor: number };
  now: { discounts: DiscountPart[]; totalMinor: number };
}

export interface ChangeRow { name: string; wasMinor: number; nowMinor: number; off: boolean }

/** What changes, one row each: the price of an item, then each discount. What stays the same is left out. */
export function changeRows(c: PromoCheck): ChangeRow[] {
  const prices = c.lines.filter((l) => l.nowMinor !== l.unitPriceMinor).map((l) => ({ name: `${l.name}, price each`, wasMinor: l.unitPriceMinor, nowMinor: l.nowMinor, off: false }));
  const kinds = [...new Set([...c.was.discounts, ...c.now.discounts].map((d) => d.kind))];
  const off = kinds.map((kind) => {
    const [was, now] = [c.was.discounts.filter((d) => d.kind === kind), c.now.discounts.filter((d) => d.kind === kind)];
    const sum = (list: DiscountPart[]) => list.reduce((t, d) => t + d.amountMinor, 0);
    return { name: (now[0] ?? was[0])!.name, wasMinor: sum(was), nowMinor: sum(now), off: true };
  });
  return [...prices, ...off.filter((r) => r.wasMinor !== r.nowMinor)];
}
