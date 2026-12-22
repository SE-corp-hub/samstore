// A Page order that is changed here (Orders → Change items) keeps the discount and the wholesale price it came with. Cut
// 10 sacks down to 2 and the customer still pays the price of 10. The owner's decision (22 Dec 2026): Sam Store WARNS
// staff and shows what the prices and each discount should be now, and the owner or a manager decides. Nothing is
// changed by itself, and the order can go on meanwhile.
//
// The rules live in SE Corp Hub (its Prices and Promos pages), so the hub is asked right after the change is saved. When
// it cannot answer, the order says "check by hand" instead of saying nothing.
//
//   checkPromos    ask, compare, and keep what differs on the order (Order.promoCheck); null when all is as it should be
//   decidePromos   "apply" = the new amounts, "keep" = the old ones; a line in the order's history says who

import { Prisma, type PrismaClient } from "@prisma/client";
import type { ApiError } from "@sam-store/contracts";
import type { OrderEditLine } from "../admin/order-admin.service.js";
import { pagePriceLevel, pagePriceReason } from "../domain/page-price.js";
import { type DiscountPart, discountPartsOf, readDiscountParts, sumParts } from "../domain/order-discounts.js";
import { hubPriceReason } from "./hub-extras.js";

/** What Sam Store asks the hub: this order, with these lines now. */
export interface HubCheckAsk {
  store: string;
  orderNumber: string;
  items: {
    sku: string;
    name: string;
    quantity: number;
    unitPriceMinor: number;
    /** Where the price came from: a person ("typed", so it stays), the Page, or this store's own list. */
    from: "typed" | "page" | "store";
    /** Weighed rice: how many kilos. Then `quantity` is 1 and the price is the whole line's. */
    kilos?: number;
  }[];
}
/** The hub's answer: the price each and the discounts by its own rules now, and why they differ, in short sentences. */
export interface HubCheckAnswer {
  /** The price level the order gets now, e.g. "Wholesale"; "Retail" = this store's own price. */
  level: string;
  items: { sku: string; name: string; unitPriceMinor: number }[];
  discounts: DiscountPart[];
  why: string[];
}
/** Asks the hub; null when it could not answer (out of reach, an older hub, an order it does not know). */
export type AskHub = (ask: HubCheckAsk) => Promise<HubCheckAnswer | null>;

export interface PromoCheckLine { productId: string; name: string; quantity: number; unitPriceMinor: number; nowMinor: number }
/** What is kept on the order until someone decides. */
export interface PromoCheck {
  /** "differs": the amounts should change. "unknown": the hub could not say, so a person checks by hand. */
  state: "differs" | "unknown";
  at: string;
  level: string;
  why: string[];
  /** The lines this was worked out for: another change since then makes it out of date. */
  lines: PromoCheckLine[];
  was: { discounts: DiscountPart[]; totalMinor: number };
  now: { discounts: DiscountPart[]; totalMinor: number };
}

/** The check kept on an order, or null when there is none (or it cannot be read). */
export function readPromoCheck(v: unknown): PromoCheck | null {
  const c = v as Partial<PromoCheck> | null;
  return c && typeof c === "object" && (c.state === "differs" || c.state === "unknown") && Array.isArray(c.lines) && !!c.was && !!c.now ? (c as PromoCheck) : null;
}

interface Line { productId: string | null; productName: string; sku: string; quantity: number; grams: number | null; unitPriceMinor: number; lineTotalMinor: number; soldBy: string | null; priceOverridden: boolean; priceOverrideReason: string | null; giftNote: string | null }

/** The words the hub's own "changed since" price carries when nobody typed one (hub-extras.ts). */
const pageGiven = hubPriceReason(undefined, undefined);
/** Weighed rice: its amount is its own (price x kilos), and the hub never prices it. */
const weighed = (l: Line) => l.soldBy === "KILO" || l.soldBy === "PESO";
const priceFrom = (l: Line) => (!l.priceOverridden ? "store" : pagePriceLevel(l.priceOverrideReason) || l.priceOverrideReason === pageGiven ? "page" : "typed");
const byKind = (parts: DiscountPart[]) => {
  const m = new Map<string, number>();
  for (const p of parts) m.set(p.kind, (m.get(p.kind) ?? 0) + p.amountMinor);
  return m;
};
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The answer against the order: null when the prices and every discount are already what they should be. */
export function compare(order: { discountMinor: number; discountParts?: unknown; deliveryFeeMinor: number; totalMinor: number }, lines: Line[], got: HubCheckAnswer): PromoCheck | null {
  const paid = lines.filter((l) => l.productId && !l.giftNote);
  const now = paid.map((l): PromoCheckLine => {
    const item = weighed(l) ? undefined : got.items.find((i) => norm(i.sku) === norm(l.sku)) ?? got.items.find((i) => norm(i.name) === norm(l.productName));
    return { productId: l.productId!, name: l.productName, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, nowMinor: item?.unitPriceMinor ?? l.unitPriceMinor };
  });
  const was = discountPartsOf(order);
  const [a, b] = [byKind(was), byKind(got.discounts)];
  const sameOff = [...new Set([...a.keys(), ...b.keys()])].every((k) => (a.get(k) ?? 0) === (b.get(k) ?? 0));
  if (sameOff && now.every((l) => l.nowMinor === l.unitPriceMinor)) return null;
  const items = paid.reduce((t, l, i) => t + (now[i]!.nowMinor === l.unitPriceMinor ? l.lineTotalMinor : now[i]!.nowMinor * l.quantity), 0);
  return {
    state: "differs",
    at: new Date().toISOString(),
    level: got.level,
    why: got.why.slice(0, 6),
    lines: now,
    was: { discounts: was, totalMinor: order.totalMinor },
    now: { discounts: got.discounts, totalMinor: Math.max(0, items + order.deliveryFeeMinor - sumParts(got.discounts)) },
  };
}

const orderSelect = {
  id: true, orderNumber: true, status: true, source: true, discountMinor: true, discountParts: true, deliveryFeeMinor: true, totalMinor: true, promoCheck: true,
  store: { select: { slug: true } },
  items: { orderBy: { id: "asc" }, select: { productId: true, productName: true, sku: true, quantity: true, grams: true, unitPriceMinor: true, lineTotalMinor: true, soldBy: true, priceOverridden: true, priceOverrideReason: true, giftNote: true } },
} as const;

/**
 * Works out what a changed hub order should cost now and keeps it on the order when it differs. An order that is not
 * the hub's is left alone. Never throws: the change itself is already saved.
 */
export async function checkPromos(prisma: PrismaClient, ask: AskHub, storeId: string, orderId: string): Promise<PromoCheck | null> {
  const order = await prisma.order.findFirst({ where: { id: orderId, storeId, source: "hub" }, select: orderSelect });
  if (!order) return null;
  const paid = order.items.filter((l) => !l.giftNote);
  const got = await ask({
    store: order.store.slug,
    orderNumber: order.orderNumber,
    items: paid.map((l) =>
      weighed(l)
        ? { sku: l.sku, name: l.productName, quantity: 1, unitPriceMinor: l.lineTotalMinor, from: "typed" as const, kilos: (l.grams ?? l.quantity) / 1000 }
        : { sku: l.sku, name: l.productName, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, from: priceFrom(l) },
    ),
  }).catch(() => null);
  let check: PromoCheck | null;
  if (got) check = compare(order, order.items, got);
  // Nothing on the order depends on how much was bought: no answer is no worry.
  else if (order.discountMinor <= 0 && !paid.some((l) => pagePriceLevel(l.priceOverrideReason))) check = null;
  else {
    const same = { discounts: discountPartsOf(order), totalMinor: order.totalMinor };
    check = {
      state: "unknown", at: new Date().toISOString(), level: "", why: [], was: same, now: same,
      lines: paid.filter((l) => l.productId).map((l) => ({ productId: l.productId!, name: l.productName, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, nowMinor: l.unitPriceMinor })),
    };
  }
  await prisma.order.updateMany({ where: { id: orderId, storeId }, data: { promoCheck: check ? (check as unknown as Prisma.InputJsonValue) : Prisma.DbNull } });
  return check;
}

/** Changes the order's lines and its discounts together (OrderAdminService.replaceOrderItems). */
export type ReplaceWithDiscounts = (
  storeId: string, orderId: string, items: OrderEditLine[], actorId: string | null, role: string | undefined, opts: { discounts: DiscountPart[]; why: string },
) => Promise<{ ok: true; value: { totalMinor: number } } | { ok: false; error: ApiError }>;

/** The owner's or a manager's decision on a changed order. The door checks who may decide. */
export async function decidePromos(
  prisma: PrismaClient, replace: ReplaceWithDiscounts, storeId: string, orderId: string, action: "apply" | "keep", actor: { id: string; role: string },
): Promise<{ ok: true; value: { totalMinor: number } } | { ok: false; error: ApiError }> {
  const order = await prisma.order.findFirst({ where: { id: orderId, storeId }, select: orderSelect });
  if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
  const check = readPromoCheck(order.promoCheck);
  if (!check) return { ok: false, error: { type: "conflict", message: "This was already decided. Open the order again." } };
  if (action === "keep") {
    const [done] = await prisma.$transaction([
      prisma.order.updateMany({ where: { id: orderId, storeId, NOT: { promoCheck: { equals: Prisma.DbNull } } }, data: { promoCheck: Prisma.DbNull } }),
      prisma.orderStatusHistory.create({ data: { orderId, storeId, fromStatus: order.status, toStatus: order.status, reason: "kept the old prices and discounts", actorType: "admin", actorId: actor.id } }),
    ]);
    return done.count ? { ok: true, value: { totalMinor: order.totalMinor } } : { ok: false, error: { type: "conflict", message: "This was already decided. Open the order again." } };
  }
  const paid = order.items.filter((l) => l.productId && !l.giftNote);
  const at = new Map(check.lines.map((l) => [l.productId, l]));
  const stale = check.state !== "differs" || paid.length !== check.lines.length || paid.some((l) => at.get(l.productId!)?.quantity !== l.quantity || at.get(l.productId!)?.unitPriceMinor !== l.unitPriceMinor);
  if (stale) return { ok: false, error: { type: "conflict", message: "The order was changed again. Tap Check again first." } };
  const lines = paid.map((l): OrderEditLine => {
    const now = at.get(l.productId!)!.nowMinor;
    // A price that stays keeps its reason; a new one carries the name of its level, or that it is the Page's price.
    const reason = now === l.unitPriceMinor ? (l.priceOverridden && l.priceOverrideReason) || pageGiven : check.level && check.level !== "Retail" ? pagePriceReason(check.level) : pageGiven;
    return { productId: l.productId!, quantity: l.quantity, unitPriceMinorOverride: now, priceOverrideReason: reason };
  });
  return replace(storeId, orderId, lines, actor.id, actor.role, { discounts: readDiscountParts(check.now.discounts), why: "prices and discounts updated for the changed order" });
}
