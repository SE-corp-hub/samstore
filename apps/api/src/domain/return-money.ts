// The money of a sale that is taken back, whole or in part (full store day test, 23 Dec 2026, pure).
//
//   * Rice brought back gives back what was PAID for it, not its price before the discount. A promo code, a suki reward
//     or any other discount comes off the whole sale, so each peso of rice carries its share of it.
//   * Several returns of one sale never add up to more than was paid; when all of it is back, to exactly that.
//   * The money goes back the way it was paid, cash first, so the drawer and the reports see it leave.

import { refundValue } from "./utang.js";

export interface SoldLine {
  productId: string | null;
  soldBy: string | null;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
  giftNote: string | null;
}
/** Rice brought back: pieces, or grams for loose rice. `givenMinor`: what the customer got for it. */
export interface Returned { productId: string; units: number; givenMinor: number }

/** What `units` of one product were sold for. The paid lines count first: a free item gives nothing back. */
function soldFor(items: SoldLine[], productId: string, units: number): number {
  let left = units;
  let sum = 0;
  for (const line of items.filter((i) => i.productId === productId).sort((a, b) => Number(!!a.giftNote) - Number(!!b.giftNote))) {
    sum += refundValue(line, left);
    left -= Math.min(left, line.quantity);
  }
  return sum;
}

/**
 * The money for `now`, after what already came back: `goodsMinor` = its price on the sale, `backMinor` = what the
 * customer gets, its share of the discount taken off.
 */
export function returnMoney(
  sale: { discountMinor: number; items: SoldLine[] },
  before: Returned[],
  now: { productId: string; units: number },
): { goodsMinor: number; backMinor: number } {
  const goods = sale.items.reduce((s, i) => s + i.lineTotalMinor, 0);
  const off = Math.min(Math.max(0, sale.discountMinor), goods);
  /** What was paid for goods of this price. */
  const paid = (price: number) => (goods > 0 ? price - Math.round((off * price) / goods) : 0);
  const units = new Map<string, number>();
  for (const b of before) units.set(b.productId, (units.get(b.productId) ?? 0) + b.units);
  const priceOf = () => [...units].reduce((s, [id, n]) => s + soldFor(sale.items, id, n), 0);
  const was = priceOf();
  units.set(now.productId, (units.get(now.productId) ?? 0) + now.units);
  const is = priceOf();
  const given = before.reduce((s, b) => s + b.givenMinor, 0);
  const goodsMinor = is - was;
  // An earlier return may have given too much: the rest is then less.
  const backMinor = Math.max(0, Math.min(paid(is) - paid(was), goods - off - given));
  return { goodsMinor, backMinor };
}

export interface MoneyPart { method: string; amountMinor: number }

/** Takes `amountMinor` out of what is held, cash first, then the biggest. Never more than is held. */
export function takeFromHeld(held: Map<string, number>, amountMinor: number): MoneyPart[] {
  let left = amountMinor;
  const out: MoneyPart[] = [];
  for (const [method, has] of [...held].sort(([a, x], [b, y]) => Number(b === "cash") - Number(a === "cash") || y - x)) {
    const take = Math.min(left, has);
    if (take <= 0) continue;
    out.push({ method, amountMinor: take });
    left -= take;
  }
  return out;
}

/**
 * What is still held of a sale, by the way it was paid (credit is not money in hand). Money given back under a way
 * nothing was paid with ("split" or "cod", as returns were written before) comes off the rest, cash first.
 * `overMinor`: money given back that no payment of this sale covers (a credit sale whose credit was already paid).
 */
export function heldOfSale(payments: { type: string; method: string; amountMinor: number }[]): { held: Map<string, number>; overMinor: number } {
  const held = new Map<string, number>();
  for (const p of payments) {
    if (p.method === "credit") continue;
    if (p.type === "payment" && p.amountMinor > 0) held.set(p.method, (held.get(p.method) ?? 0) + p.amountMinor);
    else if (p.type === "refund") held.set(p.method, (held.get(p.method) ?? 0) - Math.abs(p.amountMinor));
  }
  let over = 0;
  for (const [method, has] of held) {
    if (has > 0) continue;
    over -= has;
    held.delete(method);
  }
  for (const p of takeFromHeld(held, over)) {
    held.set(p.method, held.get(p.method)! - p.amountMinor);
    over -= p.amountMinor;
  }
  return { held, overMinor: over };
}

/** What a decided return keeps about its money (ApprovalRequest.detail). None = decided before 23 Dec 2026. */
export interface ReturnMoneyNote { goodsMinor: number; refundMinor: number; refundParts: MoneyPart[] }

export function readReturnMoney(detail: unknown): ReturnMoneyNote | null {
  const d = (detail ?? {}) as Record<string, unknown>;
  if (!Number.isSafeInteger(d.goodsMinor) || !Number.isSafeInteger(d.refundMinor)) return null;
  return { goodsMinor: d.goodsMinor as number, refundMinor: d.refundMinor as number, refundParts: Array.isArray(d.refundParts) ? (d.refundParts as MoneyPart[]) : [] };
}
