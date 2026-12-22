// SE Corp Hub's suki card at the counter (Sam Store gap plan, step 5, link version 7, 2026-12-22).
//
// The card lives in the hub: every finished purchase the hub already hears of (hub-buys.ts) is a stamp there, at most
// one a day, and a full card is money off. So one card counts Page orders and counter purchases together.
//   sukiCard    a customer picked at the counter: ask the hub how their card stands.
//   takeReward  a sale that uses a full card: ask the hub to give the reward to this sale's key. The hub says yes
//               once for each full card, so it cannot be used here and on the Page too.
//   giveBack    the sale was refused after that: the customer has their reward again.
//   hubRewards  later the hub asks what became of the sales that took a reward (a sale can be taken back).
// The hub being down never stops a sale: it is only made without the reward.

import type { PrismaClient } from "@prisma/client";
import { type DiscountPart, readDiscountParts } from "../domain/order-discounts.js";

export interface HubCardAsk {
  store: string;
  /** The code of the location ("S1"): it sells for one business in the hub. */
  location: string;
  /** This store's id for the customer (StoreCustomer.id), the same id the customer copy sends. */
  id: string;
  /** Take the reward for the sale with this key. */
  use?: string;
  /** That sale was not made: give the reward back. */
  back?: string;
}
/** A customer's card as the hub answers it. */
export interface SukiCard {
  have: number;
  every: number;
  offMinor: number;
  /** The card is full: the reward can come off this sale. */
  ready: boolean;
  /** The smallest purchase that earns a stamp. */
  minMinor: number;
  /** They already earned today's stamp here. */
  today: boolean;
}
export type HubCardAnswer = { card: SukiCard | null } | { error: string };
/** Asks the hub; null when the link is off, the hub does not answer, or it is an older hub. */
export type AskHubCard = (ask: HubCardAsk) => Promise<HubCardAnswer | null>;

/** What became of a sale that took a reward. none = there is no such sale here. */
export interface HubRewardNews {
  key: string;
  state: "sold" | "cancelled" | "none";
  orderNumber?: string;
}

const MAX_OFF_MINOR = 10_000_000;
const whole = (v: unknown, max: number): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max;

/** The hub's answer to a card, or null when it is not one. */
export function readHubCard(v: unknown): HubCardAnswer | null {
  const a = v as { card?: unknown; error?: unknown } | null;
  if (!a || typeof a !== "object") return null;
  if (typeof a.error === "string" && a.error.trim()) return { error: a.error.trim().slice(0, 200) };
  if (a.card === null) return { card: null };
  const c = a.card as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object" || !whole(c.have, 1000) || !whole(c.every, 1000) || !whole(c.offMinor, MAX_OFF_MINOR) || !whole(c.minMinor, 1_000_000_000)) return null;
  if (c.every < 1 || c.offMinor < 1) return null;
  return { card: { have: Math.min(c.have, c.every), every: c.every, offMinor: c.offMinor, ready: c.ready === true, minMinor: c.minMinor, today: c.today === true } };
}

/** How the reward shows on the order, the receipt and in Reports: the name a Page order's reward has too. */
export const sukiPart = (amountMinor: number): DiscountPart => ({ kind: "suki", name: "Suki card reward", amountMinor });

/** Did this sale take the reward (or a promo code)? One rung up again without it has the same key, and its customer still has it. */
const tookReward = (o: { discountParts: unknown }, kind: "suki" | "code" = "suki"): boolean => readDiscountParts(o.discountParts).some((p) => p.kind === kind);

/** The question about a customer of this store at one of its locations; null when either is not this store's. */
async function askFor(prisma: PrismaClient, storeId: string, locationId: string, storeCustomerId: string): Promise<HubCardAsk | null> {
  const [store, loc, sc] = await Promise.all([
    prisma.store.findUnique({ where: { id: storeId }, select: { slug: true } }),
    prisma.warehouse.findFirst({ where: { storeId, id: locationId }, select: { code: true } }),
    prisma.storeCustomer.findFirst({ where: { storeId, id: storeCustomerId }, select: { id: true } }),
  ]);
  return store && loc && sc ? { store: store.slug, location: loc.code ?? "", id: sc.id } : null;
}

const quiet = async (ask: AskHubCard, q: HubCardAsk): Promise<HubCardAnswer | null> => {
  try {
    return await ask(q);
  } catch (e) {
    console.warn(`[sam-store] suki card: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
};

/** The card to show at the counter; null = none (no suki card, the link is off, or the hub did not answer). */
export async function sukiCard(prisma: PrismaClient, ask: AskHubCard, storeId: string, locationId: string, storeCustomerId: string): Promise<SukiCard | null> {
  const q = await askFor(prisma, storeId, locationId, storeCustomerId);
  const got = q && (await quiet(ask, q));
  return got && "card" in got ? got.card : null;
}

/** Takes the reward for the sale with this key. The words of a refusal are for the staff at the counter. */
export async function takeReward(
  prisma: PrismaClient, ask: AskHubCard, storeId: string, sale: { locationId: string; storeCustomerId: string; key: string; offMinor: number },
): Promise<{ ok: true } | { ok: false; why: string }> {
  const q = await askFor(prisma, storeId, sale.locationId, sale.storeCustomerId);
  const got = q && (await quiet(ask, { ...q, use: sale.key }));
  if (!got) return { ok: false, why: "SE Corp Hub did not answer, so the suki reward can't be used now. Try again, or take it off this sale." };
  if ("error" in got) return { ok: false, why: got.error };
  if (got.card?.ready && got.card.offMinor === sale.offMinor) return { ok: true };
  // The owner changed the reward since the tablet asked: nothing is taken at a price the customer was not told.
  if (got.card) await giveBack(prisma, ask, storeId, sale);
  return { ok: false, why: "The suki reward changed." };
}

/** Gives the reward back when its sale was not made. A lost message is fine: the hub asks what became of the sale. */
export async function giveBack(prisma: PrismaClient, ask: AskHubCard, storeId: string, sale: { locationId: string; storeCustomerId: string; key: string }): Promise<void> {
  // The same sale sent twice: the other one may have been made, and that one keeps the reward.
  const made = await prisma.order.findFirst({ where: { storeId, idempotencyKey: sale.key }, select: { discountParts: true } });
  if (made && tookReward(made)) return;
  const q = await askFor(prisma, storeId, sale.locationId, sale.storeCustomerId);
  if (q) await quiet(ask, { ...q, back: sale.key });
}

/** The answer to the hub's `rewardsAsked`, or `codesAsked` for "code" (hub-code.ts), for the stores it is linked to. */
export function hubRewards(prisma: PrismaClient, kind: "suki" | "code" = "suki"): (keys: string[], stores: string[]) => Promise<HubRewardNews[]> {
  return async (keys, stores) => {
    if (!keys.length || !stores.length) return [];
    const orders = await prisma.order.findMany({
      where: { idempotencyKey: { in: keys }, store: { slug: { in: stores } } },
      select: { idempotencyKey: true, orderNumber: true, status: true, discountParts: true },
    });
    const by = new Map(orders.map((o) => [o.idempotencyKey, o]));
    return keys.map((key): HubRewardNews => {
      const o = by.get(key);
      if (!o || !tookReward(o, kind)) return { key, state: "none" };
      return { key, state: o.status === "CANCELLED" ? "cancelled" : "sold", orderNumber: o.orderNumber };
    });
  };
}
