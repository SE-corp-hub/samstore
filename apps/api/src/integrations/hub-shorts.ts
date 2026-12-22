// A delivery paid short, from SE Corp Hub. The hub's delivery person types the cash they were handed at Delivered;
// when it is less than the order, the hub's owner or a Business lead decides who owes the rest. When that is the
// customer ("pays part now, the rest later"), the hub offers the unpaid part on our usual beat
// (integrations/hub-orders.service.ts) and it goes on the customer's credit (utang) here, under the order. So the
// customer shows on the Credit list and the rest is paid at any counter with Pay credit, into that store's drawer.
//
// Nothing else changes: the order stays delivered and the cash that was collected stays that day's cash. The credit
// limit is not asked, because the rice is already with the customer. Each short is taken once: an order has one
// such credit line, and a short offered again is left alone.

import type { PrismaClient } from "@prisma/client";
import { pesoText } from "../domain/utang.js";
import { cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { txOptions } from "../persistence/tx-options.js";

/** One short as the hub offers it. `id` is the hub's own id for it, `by` the hub login that decided. */
export interface HubShort {
  id: number;
  orderNumber: string;
  shortMinor: number;
  by?: string;
}

/** done: it is on the customer's credit (now or before). later: the order is not delivered here yet, ask again. */
export type HubShortAnswer = "done" | "later" | { error: string };

/** Puts one short on the customer's credit in a store. */
export type HubShortApplier = (storeId: string, short: HubShort) => Promise<HubShortAnswer>;

/** How the note of the credit line starts. One order has one such line. */
export const SHORT_NOTE = "Paid short on delivery";

/** A short as the hub sent it, checked: the store's slug and the short, or null when it can't be read. */
export function readShort(raw: unknown): { store: string; short: HubShort } | null {
  const x = (raw ?? {}) as Record<string, unknown>;
  if (typeof x.id !== "number" || !Number.isSafeInteger(x.id) || x.id <= 0) return null;
  if (typeof x.store !== "string" || !x.store.trim() || typeof x.orderNumber !== "string" || !x.orderNumber.trim()) return null;
  if (typeof x.shortMinor !== "number" || !Number.isSafeInteger(x.shortMinor) || x.shortMinor <= 0 || x.shortMinor > 100_000_000) return null;
  return {
    store: x.store.trim().slice(0, 120),
    short: {
      id: x.id,
      orderNumber: x.orderNumber.trim().slice(0, 64),
      shortMinor: x.shortMinor,
      ...(typeof x.by === "string" && x.by.trim() ? { by: x.by.trim().slice(0, 60) } : {}),
    },
  };
}

/** Steps an order is in before it is handed over: the Delivered tap may still be on its way here. */
const ON_ITS_WAY = new Set(["RECEIVED", "CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY"]);

/** Puts a short on the customer's credit, against the real database. */
export function hubShortApplier(db: PrismaClient): HubShortApplier {
  return async (storeId, short) => {
    const answer = await db.$transaction(async (tx): Promise<HubShortAnswer> => {
      const order = await tx.order.findFirst({
        where: { storeId, orderNumber: short.orderNumber, source: "hub" },
        select: { id: true, status: true, totalMinor: true, paymentMethod: true, storeCustomerId: true, occurredAt: true },
      });
      if (!order) return { error: "Sam Store has no hub order with this number" };
      if (ON_ITS_WAY.has(order.status)) return "later";
      if (order.status !== "DELIVERED" && order.status !== "COMPLETED") return { error: `This order is ${order.status.toLowerCase().replaceAll("_", " ")} in Sam Store` };
      // Done before? The hub offers a short again until it hears our answer.
      if (await tx.creditEntry.findFirst({ where: { storeId, orderId: order.id, type: "purchase" }, select: { id: true } })) return "done";
      if (order.paymentMethod !== "cod") return { error: "This order was not cash on delivery in Sam Store" };
      if (!order.storeCustomerId) return { error: "This order has no customer in Sam Store to put the credit under" };
      // What Sam Store itself has as paid on the order: the short can never be more than what is still unpaid here.
      const paid = await tx.payment.aggregate({ where: { storeId, orderId: order.id, type: "payment", status: "paid" }, _sum: { amountMinor: true } });
      const unpaid = order.totalMinor - (paid._sum.amountMinor ?? 0);
      if (unpaid <= 0) return { error: "Sam Store has this order as paid in full" };
      if (short.shortMinor > unpaid) return { error: `Sam Store has only ${pesoText(unpaid)} unpaid on this order, not ${pesoText(short.shortMinor)}` };

      const settings = await tx.storeSettings.findUnique({ where: { storeId }, select: { creditTermDays: true } });
      const start = order.occurredAt ?? new Date();
      const who = short.by ? `, decided in the hub by ${short.by}` : ", decided in the hub";
      await tx.storeCustomer.update({ where: { id: order.storeCustomerId }, data: { creditBalanceMinor: { increment: short.shortMinor } } });
      await tx.creditEntry.create({
        data: {
          storeId, storeCustomerId: order.storeCustomerId, orderId: order.id, type: "purchase", amountMinor: short.shortMinor,
          startAt: start, dueAt: new Date(start.getTime() + (settings?.creditTermDays ?? 30) * 86_400_000),
          note: `${SHORT_NOTE} ${short.orderNumber}${who}`.slice(0, 200), createdBy: null,
        },
      });
      // The order's own history says so too, for whoever opens the order.
      await tx.orderStatusHistory.create({
        data: { orderId: order.id, storeId, fromStatus: order.status, toStatus: order.status, reason: `${pesoText(short.shortMinor)} not paid at delivery: put on the customer's credit${who}`.slice(0, 300), actorType: "admin", actorId: null },
      });
      await tx.auditLog.create({
        data: { storeId, actorType: "system", actorId: null, action: "utang.delivery_short", entityType: "Order", entityId: order.id, after: { orderNumber: short.orderNumber, shortMinor: short.shortMinor, storeCustomerId: order.storeCustomerId, by: short.by ?? null } },
      });
      return "done";
    }, txOptions());
    if (answer === "done") {
      await cacheBust(cacheKey("credit-ledger", storeId));
      await cacheBust(cacheKey("customers", storeId));
    }
    return answer;
  };
}
