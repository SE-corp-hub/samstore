// Money news about an order, from SE Corp Hub (link 11). The hub's free GCash flow happens in the customer's chat:
// staff type the delivery fee when they confirm, the customer sends a GCash screenshot, and the owner or a Business
// lead who saw the money in GCash taps Money received there. An unpaid GCash order can also be paid at the door, in
// cash. The order lives here, so the hub offers each piece of news on our usual beat
// (integrations/hub-orders.service.ts) and this file changes the order:
//   fee      – the delivery fee, and with it the order's total;
//   gcash    – a cash order the customer paid by GCash instead: it goes to Payment review;
//   cash     – a GCash order the customer paid in cash at the door: cash on delivery again, so the Delivered tap
//              that follows in the same answer keeps the cash;
//   proof    – a screenshot came in: a line on the order's history, nothing else;
//   received – a person saw the money: the payment is checked, the same as Money received in Payment review.
// Each one is answered: done, or why not, in words staff read in the hub. News offered again (the hub did not hear
// our answer) changes nothing the second time.

import type { PrismaClient } from "@prisma/client";
import { lockOrder } from "../domain/order-lock.js";
import { taxColumnsFor } from "../domain/tax-store.js";
import { pesoText } from "../domain/utang.js";
import { txOptions } from "../persistence/tx-options.js";

export type HubPayKind = "fee" | "gcash" | "cash" | "proof" | "received";

/** One piece of money news as the hub offers it. `id` is the hub's own id for it, `by` the hub login behind it. */
export interface HubPay {
  id: number;
  orderNumber: string;
  kind: HubPayKind;
  amountMinor?: number;
  ref?: string;
  by?: string;
  at?: string;
}

/** Null when the order is changed (now or before), else why not. */
export type HubPayApplier = (storeId: string, pay: HubPay) => Promise<string | null>;

const KINDS: HubPayKind[] = ["fee", "gcash", "cash", "proof", "received"];
/** The most a delivery fee can be: ₱10,000, as in the hub. */
const MAX_FEE = 1_000_000;

/** Money news as the hub sent it, checked: the store's slug and the news, or null when it can't be read. */
export function readPay(raw: unknown): { store: string; pay: HubPay } | null {
  const x = (raw ?? {}) as Record<string, unknown>;
  if (typeof x.id !== "number" || !Number.isSafeInteger(x.id) || x.id <= 0) return null;
  if (typeof x.store !== "string" || !x.store.trim() || typeof x.orderNumber !== "string" || !x.orderNumber.trim()) return null;
  const kind = KINDS.find((k) => k === x.kind);
  if (!kind) return null;
  const amount = x.amountMinor;
  const whole = typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0 && amount <= 100_000_000;
  if (amount !== undefined && !whole) return null;
  // A fee is always a number (0 takes it off); money received is always more than nothing.
  if (kind === "fee" && (!whole || (amount as number) > MAX_FEE)) return null;
  if (kind === "received" && (!whole || amount === 0)) return null;
  return {
    store: x.store.trim().slice(0, 120),
    pay: {
      id: x.id,
      orderNumber: x.orderNumber.trim().slice(0, 64),
      kind,
      ...(whole ? { amountMinor: amount as number } : {}),
      ...(typeof x.ref === "string" && x.ref.trim() ? { ref: x.ref.trim().slice(0, 40) } : {}),
      ...(typeof x.by === "string" && x.by.trim() ? { by: x.by.trim().slice(0, 60) } : {}),
      ...(typeof x.at === "string" && x.at.trim() ? { at: x.at.trim().slice(0, 40) } : {}),
    },
  };
}

/** Steps an order is in before it is handed over. */
const OPEN = new Set(["RECEIVED", "CONFIRMED", "PREPARING", "READY", "OUT_FOR_DELIVERY", "FAILED_DELIVERY"]);
const HANDED = new Set(["DELIVERED", "COMPLETED"]);
/** The payment is in: collected, or a GCash payment someone checked. */
const PAID = new Set(["COLLECTED", "REVIEWED"]);
const words = (status: string) => status.toLowerCase().replaceAll("_", " ");

/** How the history line of a screenshot starts. One screenshot (by its time in the hub) is noted once. */
export const PROOF_NOTE = "GCash screenshot came in";
/** How the history line of money a person saw arrive starts. */
export const RECEIVED_NOTE = "GCash money received";

/** Acts on one piece of money news, against the real database. */
export function hubPayApplier(db: PrismaClient): HubPayApplier {
  return async (storeId, pay) => {
    const found = await db.order.findFirst({
      where: { storeId, orderNumber: pay.orderNumber, source: "hub" },
      select: { id: true, subtotalMinor: true, discountMinor: true, deliveryFeeMinor: true, deliveryType: true, items: { select: { productId: true, lineTotalMinor: true } } },
    });
    if (!found) return "Sam Store has no hub order with this number";
    const who = pay.by ? ` by ${pay.by}` : "";
    // The VAT breakdown of the new total is read before the order is locked: it needs no lock and reads the store's settings.
    const fee = pay.kind === "fee" ? (pay.amountMinor ?? 0) : null;
    const tax =
      fee !== null && fee !== found.deliveryFeeMinor
        ? await taxColumnsFor(storeId, found.items.map((i) => ({ productId: i.productId, lineTotalMinor: i.lineTotalMinor })), { discountMinor: found.discountMinor, deliveryFeeMinor: fee })
        : null;

    return db.$transaction(async (tx): Promise<string | null> => {
      // Two beats at once, or a tap at the counter in the same second: the second waits and works from what the first saved.
      const locked = await lockOrder(tx, storeId, found.id);
      if (!locked) return "Sam Store has no hub order with this number";
      const order = await tx.order.findUniqueOrThrow({
        where: { id: found.id },
        select: { status: true, paymentStatus: true, paymentMethod: true, subtotalMinor: true, discountMinor: true, deliveryFeeMinor: true, totalMinor: true },
      });
      const status = String(order.status);
      const payment = String(order.paymentStatus);
      const note = (reason: string) =>
        tx.orderStatusHistory.create({ data: { orderId: found.id, storeId, fromStatus: order.status, toStatus: order.status, reason: reason.slice(0, 300), actorType: "system", actorId: null } });
      const audit = (action: string, before: object, after: object) =>
        tx.auditLog.create({ data: { storeId, actorType: "system", actorId: null, action, entityType: "Order", entityId: found.id, before, after: { orderNumber: pay.orderNumber, hubBy: pay.by ?? null, ...after } } });
      const payMoves = (to: string, reason: string) =>
        tx.paymentStatusHistory.create({ data: { storeId, orderId: found.id, paymentId: null, fromStatus: payment, toStatus: to, reason: reason.slice(0, 300), actorType: "system", actorId: null } });

      if (pay.kind === "fee") {
        const to = fee ?? 0;
        if (order.deliveryFeeMinor === to) return null;
        if (found.deliveryType === "pickup") return "A pick-up order has no delivery fee in Sam Store";
        if (!OPEN.has(status)) return `This order is ${words(status)} in Sam Store, so its total cannot change`;
        if (PAID.has(payment)) return "Sam Store has this order as paid, so its total cannot change";
        // The lines changed between the read and the lock (someone edited the items): the hub offers it again.
        if (order.subtotalMinor !== found.subtotalMinor || order.discountMinor !== found.discountMinor || !tax) throw new Error("order changed while the fee was being set");
        const totalMinor = Math.max(0, order.subtotalMinor + to - order.discountMinor);
        await tx.order.update({ where: { id: found.id }, data: { deliveryFeeMinor: to, totalMinor, ...tax } });
        await note(`Delivery fee ${order.deliveryFeeMinor ? `changed from ${pesoText(order.deliveryFeeMinor)} to` : "set to"} ${pesoText(to)} in the hub${who}: total ${pesoText(totalMinor)}`);
        await audit("order.hub_fee", { deliveryFeeMinor: order.deliveryFeeMinor, totalMinor: order.totalMinor }, { deliveryFeeMinor: to, totalMinor });
        return null;
      }

      if (pay.kind === "proof") {
        if (status === "CANCELLED") return "This order is cancelled in Sam Store";
        const reason = `${PROOF_NOTE}${pay.at ? ` (${pay.at})` : ""}${who === " by messenger customer" ? " from the customer in the chat" : who ? ` from ${pay.by} at the door` : ""}: check the store's GCash, then tap Money received`;
        if (!(await tx.orderStatusHistory.findFirst({ where: { orderId: found.id, reason: reason.slice(0, 300) }, select: { id: true } }))) await note(reason);
        return null;
      }

      if (pay.kind === "gcash") {
        if (order.paymentMethod === "gcash") return null;
        if (!OPEN.has(status)) return `This order is ${words(status)} in Sam Store, so how it is paid cannot change`;
        if (PAID.has(payment)) return "Sam Store has this order as paid already";
        if (order.paymentMethod !== "cod" || payment !== "PENDING") return `Sam Store has this payment as ${words(payment)}`;
        await tx.order.update({ where: { id: found.id }, data: { paymentMethod: "gcash", paymentStatus: "RECEIVED" } });
        await payMoves("RECEIVED", `Paid by GCash instead of cash, said in the hub${who}`);
        await note(`Payment changed from cash on delivery to GCash in the hub${who}`);
        await audit("order.hub_pay_method", { paymentMethod: "cod", paymentStatus: payment }, { paymentMethod: "gcash", paymentStatus: "RECEIVED" });
        return null;
      }

      if (pay.kind === "cash") {
        if (order.paymentMethod === "cod") return null;
        if (!OPEN.has(status)) return `This order is ${words(status)} in Sam Store, so how it is paid cannot change`;
        if (PAID.has(payment)) return "Sam Store has this order as paid already";
        if (order.paymentMethod !== "gcash" || payment !== "RECEIVED") return `Sam Store has this payment as ${words(payment)}`;
        await tx.order.update({ where: { id: found.id }, data: { paymentMethod: "cod", paymentStatus: "PENDING" } });
        await payMoves("PENDING", `Paid in cash at the door instead of GCash, said in the hub${who}`);
        await note(`Payment changed from GCash to cash on delivery in the hub${who}: the customer pays cash at the door`);
        await audit("order.hub_pay_method", { paymentMethod: "gcash", paymentStatus: payment }, { paymentMethod: "cod", paymentStatus: "PENDING" });
        return null;
      }

      // received
      if (PAID.has(payment)) return null;
      if (status === "CANCELLED") return "This order is cancelled in Sam Store";
      if (order.paymentMethod === "cod") return "This order is cash on delivery in Sam Store";
      if (payment !== "RECEIVED") return `Sam Store has this payment as ${words(payment)}`;
      // A delivered order whose GCash is confirmed afterwards is simply paid (the same as Payment review).
      const to = HANDED.has(status) ? "COLLECTED" : "REVIEWED";
      const said = `${RECEIVED_NOTE} in the hub${who}: ${pesoText(pay.amountMinor ?? 0)}${pay.ref ? `, reference ending ${pay.ref}` : ""}`;
      await tx.order.update({ where: { id: found.id }, data: { paymentStatus: to } });
      await payMoves("REVIEWED", said);
      await note(said);
      await audit("order.hub_gcash_received", { paymentStatus: payment }, { paymentStatus: to, amountMinor: pay.amountMinor ?? 0, ref: pay.ref ?? null });
      return null;
    }, txOptions());
  };
}
