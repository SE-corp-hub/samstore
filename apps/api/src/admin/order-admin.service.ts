// Order admin service — status transitions with the state machine + audit history.

import { availableOf } from "../domain/stock-tracking.js";
import { lockOrder, OrderChanged } from "../domain/order-lock.js";
import { isKiloItem } from "../domain/kilo.js";
import { amountForGrams, formatKilos } from "../domain/weight.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { deductStock, InsufficientStockError, restoreStock } from "../domain/movements.js";
import { dispositionForOrderStatus, hasActiveReservation, moveOrderReservation, settleForStatus } from "../domain/stock-settlement.js";
import { resolveLinePrice } from "../domain/price-override.js";
import { lowestPriceRefusal } from "../selling/lowest-price.js";
import { assertTransition, paymentEffectFor, type OrderState } from "../domain/order-state.js";
import { computeOrderTotals } from "../domain/pricing.js";
import { taxColumnsFor } from "../domain/tax-store.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { earnsOnHandOver } from "../domain/loyalty.js";
import type { NotificationsService } from "../notifications/notifications.service.js";
import { settleHandedOverOrder } from "../selling/settle-sale.js";
import { priceAt } from "../domain/selling.js";
import { txOptions } from "../persistence/tx-options.js";
import { type DiscountPart, discountPartsOf, fitDiscountParts, sumParts } from "../domain/order-discounts.js";
import { readPromoCheck } from "../integrations/hub-promo-check.js";
import { Prisma } from "@prisma/client";
import type { ApiError } from "@sam-store/contracts";

/** Largest kilo rice line in Change items: 1,000 kg (in grams). */
const MAX_KILO_LINE_GRAMS = 1_000_000;

/** One line of an edited order: a changed price needs its reason (see domain/price-override). */
export interface OrderEditLine { productId: string; quantity: number; unitPriceMinorOverride?: number | null; priceOverrideReason?: string | null }

/** What else an edit may change besides the lines. */
export interface OrderEditOptions {
  /** Take the free items off too. Left out: they stay on the order. */
  dropGifts?: boolean;
  /** The order's discounts from now on (the owner's or a manager's decision on a changed order). Left out: they stay. */
  discounts?: DiscountPart[];
  /** The history line, when it was not just "items edited". */
  why?: string;
}

export type AdminResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

export class OrderAdminService {
  constructor(private readonly notify?: NotificationsService) {}

/** M8: unified delivery signal — the EXPLICIT fulfillmentType (M3 backfilled from the
 *  address); the address is only a fallback for rows created before the backfill. */
  private isDeliveryOrder(order: { fulfillmentType?: string | null; deliveryType?: string | null; deliveryAddressLine1?: string | null }): boolean {
    if (order.fulfillmentType) return order.fulfillmentType === "DELIVERY";
    return Boolean(order.deliveryAddressLine1?.trim()) || order.deliveryType === "delivery";
  }
  /** Transition an order's status (forward state machine; reason for manual overrides). */
  async transition(
    storeId: string,
    orderId: string,
    toStatus: OrderState,
    reason?: string,
    actor?: { type: string; id: string | null },
  ): Promise<AdminResult<{ id: string; status: OrderState }>> {
    const order = await prisma.order.findFirst({ where: { id: orderId, storeId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };

    const from = order.status as OrderState;
    // An agent's order moves on in Agent orders (Approve makes the delivery trips that take its rice; Delivered /
    // Not delivered settle them). Moved on here, its rice would never leave the shelf. Before approval it may be cancelled.
    if (order.source === "AGENT" && !(from === "RECEIVED" && toStatus === "CANCELLED")) {
      return { ok: false, error: { type: "conflict", message: "This is an agent's order: approve it, and mark it delivered or not delivered, in Orders → Agent orders." } };
    }
    // Delivery orders must stay in the delivery pipeline — COMPLETED only via courier DELIVERED (or prepaid payment).
    if (toStatus === "COMPLETED" && this.isDeliveryOrder(order)) {
      return { ok: false, error: { type: "conflict", message: "Delivery orders must go through the delivery pipeline" } };
    }
    try {
      assertTransition(from, toStatus, reason);
    } catch (e) {
      return {
        ok: false,
        error: { type: "conflict", message: e instanceof Error ? e.message : "Invalid transition" },
      };
    }

    const paymentStatus = paymentEffectFor(toStatus, order.paymentStatus);

    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: { status: toStatus, paymentStatus: paymentStatus as never },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          storeId,
          fromStatus: from,
          toStatus,
          reason: reason?.trim() ?? null,
          actorType: actor?.type ?? "system",
          actorId: actor?.id ?? null,
        },
      });
      // Handed over: an online / Facebook order becomes a sale at its store now (cost, what the store
      // owes, cash on delivery), dated today. No-op for counter sales, pre-orders and agent orders.
      if (toStatus === "DELIVERED" || toStatus === "COMPLETED") {
        await settleHandedOverOrder(tx, { storeId, orderId, actorId: actor?.id ?? null });
      }
      // Fulfilment consumes the checkout reservation; cancellation releases it.
      // Same transaction as the status change — never a half-applied outcome.
      await settleForStatus(tx, { id: orderId, storeId }, toStatus);
    }, txOptions());

    // Loyalty: points when the rice is handed over (and the order has a customer): delivered, or an online or
    // Facebook order picked up at the store.
    if (earnsOnHandOver(toStatus, order.source)) {
      await this.awardLoyalty(orderId);
    }

    // Notifications: status change → customer (Messenger suppressed until connected; SMS/email recorded).
    if (this.notify) {
      await this.notify.notify({
        storeId,
        customerPhone: order.customerPhone,
        psid: null, // no verified PSID yet — suppressed path
        template: toStatus === "OUT_FOR_DELIVERY" ? "order_out_for_delivery" : toStatus === "READY" ? "order_ready_for_pickup" : toStatus === "DELIVERED" ? "order_delivered" : "order_status",
        data: { orderNumber: order.orderNumber, status: toStatus },
      });
    }
    await cacheBust(cacheKey("orders", storeId));
    // Delivered / cancelled moves held stock: the product list must not show the old numbers.
    if (dispositionForOrderStatus(toStatus)) await cacheBust(cacheKey("products", storeId));
    return { ok: true, value: { id: orderId, status: toStatus } };
  }

  /** Award loyalty points for a handed-over order (idempotent via LoyaltyEntry). */
  private async awardLoyalty(orderId: string): Promise<void> {
    const loyalty = new LoyaltyService();
    await loyalty.earnForHandedOverOrder(orderId);
  }

  /** Order detail with items + history (for the admin). */
  async detail(storeId: string, orderId: string) {
    const order = await prisma.order.findFirst({
      where: { id: orderId, storeId },
      include: {
        items: true,
        statusHistory: { orderBy: { createdAt: "asc" } },
        claimTokens: { select: { token: true, usedAt: true, expiresAt: true } },
      },
    });
    if (!order) return null;
    // The order's own store and that store's own prices (Menu > Prices), so Change items shows and keeps
    // the store's price as the usual price. A product with no own price there sells at the main price.
    const store = order.sellingLocationId
      ? await prisma.warehouse.findFirst({ where: { id: order.sellingLocationId, storeId }, select: { name: true } })
      : null;
    const own = order.sellingLocationId
      ? await prisma.locationPrice.findMany({ where: { storeId, warehouseId: order.sellingLocationId }, select: { productId: true, priceMinor: true } })
      : [];
    return { ...order, discountParts: discountPartsOf(order), promoCheck: readPromoCheck(order.promoCheck), sellingLocationName: store?.name ?? null, storePrices: Object.fromEntries(own.map((x) => [x.productId, x.priceMinor])) };
  }

  // ─────────────────────────────── W1: edit + routing ───────────────────────────────

  /** Editable statuses: RECEIVED | CONFIRMED | ON_HOLD | PREPARING | READY (on-process). */
  private static EDITABLE = ["RECEIVED", "CONFIRMED", "ON_HOLD", "PREPARING", "READY"];

  /**
   * W1: replace an order's items (Orders → Change items): add or remove products, change how many and the
   * price of each. A price that differs from the list price needs a reason (domain/price-override), like POS.
   * Stock follows the edit: an order that still HOLDS stock (online / SE Corp Hub checkout) moves its hold to
   * the new lines; any other order gives back its old lines and takes the new ones (stock delta).
   * Free items (giftNote) are not in `items`: they stay as they are unless `opts.dropGifts`.
   */
  async replaceOrderItems(storeId: string, orderId: string, items: OrderEditLine[], actorId: string | null = null, /** The login changing the order (the screen always sends it): staff may change a price only down to the lowest price. */ role?: string, opts: OrderEditOptions = {}): Promise<AdminResult<{ id: string; status: string; totalMinor: number }>> {
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, error: { type: "validation", errors: ["At least one item with positive quantity is required"] } };
    }
    for (const it of items) {
      // Kilo rice is counted in grams (up to 1,000 kg a line); everything else up to 999 a line (checked below, per product).
      if (!it || typeof it.productId !== "string" || !Number.isInteger(it.quantity) || it.quantity <= 0 || it.quantity > MAX_KILO_LINE_GRAMS) {
        return { ok: false, error: { type: "validation", errors: ["quantity must be a positive whole number (max 999)"] } };
      }
    }
    if (new Set(items.map((i) => i.productId)).size !== items.length) {
      return { ok: false, error: { type: "validation", errors: ["Each product can be on the order only once"] } };
    }
    const order = await prisma.order.findFirst({ where: { storeId, id: orderId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
    if (!OrderAdminService.EDITABLE.includes(order.status)) {
      return { ok: false, error: { type: "conflict", message: `Cannot edit an order in ${order.status}` } };
    }
    // A credit sale over the limit waits for the owner in Para sa iyo with its rice held: only that decision may change it.
    if (order.source === "UTANG_PENDING") return { ok: false, error: { type: "conflict", message: "This credit sale is waiting for the owner. Approve or decline it first." } };
    // An agent's order takes its rice on delivery trips when it is approved (Agent orders → Approve). Before that
    // nothing has left the shelf, so a change moves no rice; after it, the trips carry the old lines.
    const agentOrder = order.source === "AGENT";
    if (agentOrder && order.status !== "RECEIVED") return { ok: false, error: { type: "conflict", message: "This agent order is already approved and its rice is on delivery trips. Change it only before it is approved." } };
    // A pre-order may be taken below zero (the count is fixed later), as when it was made.
    const preOrder = order.source === "PRE_ORDER";
    const reserved = await prisma.$transaction((tx) => hasActiveReservation(tx, storeId, orderId));

    // Fresh products + availability
    const ids = items.map((i) => i.productId);
    const products = await prisma.product.findMany({
      where: { storeId, id: { in: ids }, isActive: true },
      include: { stockLevels: true },
    });
    if (products.length !== ids.length) {
      return { ok: false, error: { type: "not_found", message: "One or more products not found or inactive" } };
    }
    const before = await prisma.orderItem.findMany({ where: { orderId } });
    const oldItems = before.filter((o) => !o.giftNote);
    const gifts = opts.dropGifts ? [] : before.filter((o) => o.giftNote);
    // What this order already has of a product counts as available to it (it holds or took those units).
    const mine = (productId: string) => before.filter((o) => o.productId === productId).reduce((s, o) => s + o.quantity, 0);
    const given = (productId: string) => gifts.filter((o) => o.productId === productId).reduce((s, o) => s + o.quantity, 0);
    for (const it of items) {
      const p = products.find((x) => x.id === it.productId)!;
      const available = availableOf(p, p.stockLevels.reduce((s, l) => s + l.quantityOnHand, 0), p.stockLevels.reduce((s, l) => s + l.quantityReserved, 0)) + mine(p.id) - given(p.id);
      if (available < it.quantity && !preOrder) {
        return { ok: false, error: { type: "conflict", message: `Only ${isKiloItem(p) ? formatKilos(Math.max(0, available)) : available} in stock for ${p.name}` } };
      }
    }

    // Prices: the list price unless the screen sends a changed one (bounded + reasoned). The screen sends a line's
    // earlier changed price again with its reason, so a later edit never quietly puts the list price back.
    // The list price is the order's own store's price (Menu > Prices) where it has one, else the main price:
    // an order changed after it was placed keeps its store's price.
    const own = order.sellingLocationId
      ? new Map((await prisma.locationPrice.findMany({ where: { storeId, warehouseId: order.sellingLocationId, productId: { in: ids } }, select: { productId: true, priceMinor: true } })).map((x) => [x.productId, x.priceMinor]))
      : new Map<string, number>();
    const newLines: {
      productId: string; productName: string; sku: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number; priceOverridden: boolean; priceOverrideReason: string | null; catalogUnitPriceMinor: number | null;
      soldBy: string; grams: number | null; enteredAmountMinor: number | null; sourceLocationId: string | null;
    }[] = [];
    for (const it of items) {
      const p = products.find((x) => x.id === it.productId)!;
      const kilo = isKiloItem(p);
      if (!kilo && it.quantity > 999) return { ok: false, error: { type: "validation", errors: ["quantity must be a positive whole number (max 999)"] } };
      let price;
      try {
        price = resolveLinePrice({ catalogUnitPriceMinor: priceAt(p.priceMinor, own.get(p.id)), override: it.unitPriceMinorOverride, reason: it.priceOverrideReason });
      } catch (e) {
        return { ok: false, error: { type: "validation", errors: [`${p.name}: ${e instanceof Error ? e.message : "Invalid price"}`] } };
      }
      // The same product's line before the change: where it is taken from stays, and a kilo line sold as
      // "₱100 worth" stays that line when neither its weight nor its price changed.
      const was = oldItems.find((o) => o.productId === p.id) ?? null;
      const keepPeso = kilo && was?.soldBy === "PESO" && was.quantity === it.quantity && was.unitPriceMinor === price.unitPriceMinor && was.enteredAmountMinor !== null;
      newLines.push({
        productId: p.id, productName: p.name, sku: p.sku, unitPriceMinor: price.unitPriceMinor, quantity: it.quantity,
        // Kilo rice: the price is per kilo and the quantity is grams.
        lineTotalMinor: keepPeso ? was!.enteredAmountMinor! : kilo ? amountForGrams(it.quantity, Math.max(1, price.unitPriceMinor)) : price.unitPriceMinor * it.quantity,
        priceOverridden: price.overridden, priceOverrideReason: price.reason,
        catalogUnitPriceMinor: price.overridden ? price.catalogUnitPriceMinor : null,
        soldBy: keepPeso ? "PESO" : kilo ? "KILO" : "PIECE",
        grams: kilo ? it.quantity : (p.stockBaseUnit ?? "").toLowerCase() === "g" && p.stockBaseQuantity ? p.stockBaseQuantity * it.quantity : null,
        enteredAmountMinor: keepPeso ? was!.enteredAmountMinor : null,
        sourceLocationId: was?.sourceLocationId ?? null,
      });
    }
    if (role !== undefined) {
      const tooLow = await lowestPriceRefusal(prisma, {
        storeId, role, locationId: order.sellingLocationId, kept: new Map(oldItems.filter((o) => o.priceOverridden && o.productId).map((o) => [o.productId!, o.unitPriceMinor])),
        lines: newLines.map((l) => ({ productId: l.productId, name: l.productName, unitPriceMinor: l.unitPriceMinor, overridden: l.priceOverridden })),
      });
      if (tooLow) return { ok: false, error: { type: "validation", errors: [tooLow] } };
    }
    // Totals (no delivery fee change: keep the order's original decision; recompute lines only)
    const totals = computeOrderTotals({ lines: newLines.map((l) => ({ unitPriceMinor: l.lineTotalMinor, quantity: 1 })) });
    const discountMinor = opts.discounts ? sumParts(opts.discounts) : order.discountMinor;
    const totalMinor = Math.max(0, totals.totalMinor + order.deliveryFeeMinor - discountMinor);
    // The free items keep their stock (or give it back) with the rest of the order.
    const stockLines = [...newLines, ...gifts.filter((g) => g.productId).map((g) => ({ productId: g.productId!, quantity: g.quantity }))];
    const actor = actorId ?? "admin";
    const overriddenAt = new Date();

    try {
      await prisma.$transaction(async (tx) => {
        // Two saves at once: the second waits here, then works from what the first one saved (no rice given back twice).
        const locked = await lockOrder(tx, storeId, orderId);
        if (!locked || !OrderAdminService.EDITABLE.includes(locked.status)) throw new OrderChanged("This order was completed or cancelled meanwhile. Open it again.");
        const nowItems = await tx.orderItem.findMany({ where: { orderId }, select: { productId: true, quantity: true } });
        if (agentOrder) {
          // Not approved yet: no rice was taken, so none goes back and none is taken now.
          if (locked.status !== "RECEIVED") throw new OrderChanged("This agent order was approved meanwhile. Open it again.");
        } else if (reserved) {
          // Online / hub order: the units are still on the shelf, only the hold moves to the new lines.
          await moveOrderReservation(tx, { id: orderId, storeId }, stockLines, actor);
        } else {
          // Stock-delta: restore old, deduct new (net effect = difference) + ledger.
          // Rice Ops M1: the old lines go back to the location they came from, the new
          // lines are taken from that same location, and the ledger names the editor.
          const firstTake = await tx.stockMovement.findFirst({
            where: { storeId, orderId, delta: { lt: 0 }, variantId: null, warehouseId: { not: null } },
            orderBy: { createdAt: "asc" },
            select: { warehouseId: true },
          });
          await restoreStock(tx, storeId, nowItems.map((oi) => ({ productId: oi.productId ?? "", quantity: oi.quantity })), { type: "RELEASE", orderId, createdBy: actor, documentType: "ORDER_EDIT", documentId: orderId });
          for (const nl of stockLines) {
            await deductStock(tx, storeId, [{ productId: nl.productId, quantity: nl.quantity }], { type: "CONSUME", orderId, createdBy: actor, warehouseId: firstTake?.warehouseId ?? order.sellingLocationId ?? null, documentType: "ORDER_EDIT", documentId: orderId, allowBelowZero: preOrder });
          }
        }
        await tx.orderItem.deleteMany({ where: { orderId, ...(opts.dropGifts ? {} : { giftNote: null }) } });
        await tx.orderItem.createMany({
          data: newLines.map((l) => ({
            orderId, storeId, productId: l.productId, productName: l.productName, sku: l.sku,
            unitPriceMinor: l.unitPriceMinor, quantity: l.quantity, lineTotalMinor: l.lineTotalMinor,
            soldBy: l.soldBy, grams: l.grams, enteredAmountMinor: l.enteredAmountMinor, sourceLocationId: l.sourceLocationId,
            priceOverridden: l.priceOverridden,
            priceOverrideReason: l.priceOverrideReason,
            priceOverriddenById: l.priceOverridden ? actorId : null,
            priceOverriddenAt: l.priceOverridden ? overriddenAt : null,
            catalogUnitPriceMinor: l.catalogUnitPriceMinor,
          })),
        });
        await tx.order.update({
          where: { id: orderId },
          data: {
            subtotalMinor: totals.subtotalMinor,
            totalMinor,
            ...(opts.discounts ? { discountMinor, discountParts: fitDiscountParts(opts.discounts, discountMinor) as object[] } : {}),
            // A warning about the old lines says nothing about these: the door asks again after the save.
            promoCheck: Prisma.DbNull,
            // M4: re-freeze the VAT breakdown — the edited basket may carry different exemptions.
            ...(await taxColumnsFor(storeId, newLines.map((l) => ({ productId: l.productId, lineTotalMinor: l.lineTotalMinor })), {
              discountMinor,
              deliveryFeeMinor: order.deliveryFeeMinor,
            })),
            snapshot: { lines: newLines, source: order.source, paymentMethod: order.paymentMethod } as object,
          },
        });
        await tx.orderStatusHistory.create({
          data: { orderId, storeId, fromStatus: order.status, toStatus: order.status, reason: opts.why ?? (opts.dropGifts && before.some((o) => o.giftNote) ? "items edited, free item taken off" : "items edited"), actorType: "admin", actorId },
        });
      });
    } catch (e) {
      if (e instanceof OrderChanged) return { ok: false, error: { type: "conflict", message: e.message } };
      if (e instanceof InsufficientStockError) {
        const name = products.find((p) => p.id === e.productId)?.name ?? "an item";
        return { ok: false, error: { type: "conflict", message: `Not enough stock for ${name}` } };
      }
      throw e;
    }
    await cacheBust(cacheKey("products", storeId));
    await cacheBust(cacheKey("orders", storeId));
    return { ok: true, value: { id: orderId, status: order.status, totalMinor } };
  }

  /** W1: one-tap advance CONFIRMED/PREPARING/READY → OUT_FOR_DELIVERY (delivery-type only). */
  async sendForDelivery(storeId: string, orderId: string, /** The history line, when the step did not come from the Orders screen. */ note = "send-for-delivery (one-tap)"): Promise<AdminResult<{ id: string; status: string }>> {
    const order = await prisma.order.findFirst({ where: { storeId, id: orderId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
    if (order.source === "AGENT") return { ok: false, error: { type: "conflict", message: "This is an agent's order: approve it, and mark it delivered or not delivered, in Orders → Agent orders." } };
    if (!this.isDeliveryOrder(order)) {
      return { ok: false, error: { type: "conflict", message: "Only delivery-type orders can be sent for delivery" } };
    }
    if (!["CONFIRMED", "PREPARING", "READY"].includes(order.status)) {
      return { ok: false, error: { type: "conflict", message: `Cannot send an order in ${order.status} for delivery` } };
    }
    const hops: OrderState[] = order.status === "CONFIRMED"
      ? ["PREPARING", "READY", "OUT_FOR_DELIVERY"]
      : order.status === "PREPARING" ? ["READY", "OUT_FOR_DELIVERY"] : ["OUT_FOR_DELIVERY"];

    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: orderId }, data: { status: "OUT_FOR_DELIVERY", paymentStatus: order.paymentStatus } });
      for (let i = 0; i < hops.length; i++) {
        await tx.orderStatusHistory.create({
          data: { orderId, storeId, fromStatus: i === 0 ? order.status : (hops[i - 1] as OrderState), toStatus: hops[i] as OrderState, reason: note, actorType: "admin", actorId: null },
        });
      }
    });
    await cacheBust(cacheKey("orders", storeId));
    return { ok: true, value: { id: orderId, status: "OUT_FOR_DELIVERY" } };
  }

  /** W1: complete a pickup/POS order directly from RECEIVED/CONFIRMED. */
  async completeNow(storeId: string, orderId: string, actorId: string | null = null): Promise<AdminResult<{ id: string; status: string }>> {
    const order = await prisma.order.findFirst({ where: { storeId, id: orderId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
    if (this.isDeliveryOrder(order)) {
      return { ok: false, error: { type: "conflict", message: "Delivery orders must go through the delivery pipeline" } };
    }
    if (!["RECEIVED", "CONFIRMED", "READY"].includes(order.status)) {
      return { ok: false, error: { type: "conflict", message: `Cannot complete an order in ${order.status}` } };
    }
    await prisma.$transaction(async (tx) => {
      // A GCash payment still to be checked stays in Payment review: handing the rice over does not prove the money came in.
      await tx.order.update({ where: { id: orderId }, data: { status: "COMPLETED", paymentStatus: paymentEffectFor("COMPLETED", order.paymentStatus) as never } });
      await tx.orderStatusHistory.create({
        data: { orderId, storeId, fromStatus: order.status, toStatus: "COMPLETED", reason: "move-to-completed (pickup)", actorType: "admin", actorId },
      });
      // Picked up: the order becomes a sale at its store now, and cash paid on pick-up is that store's cash.
      await settleHandedOverOrder(tx, { storeId, orderId, actorId });
      // Handed over at the counter: the checkout reservation is now consumed.
      await settleForStatus(tx, { id: orderId, storeId }, "COMPLETED");
    }, txOptions());
    // An online or Facebook order picked up here earns its points, as a delivered one does.
    if (earnsOnHandOver("COMPLETED", order.source)) await this.awardLoyalty(orderId);
    await cacheBust(cacheKey("orders", storeId));
    return { ok: true, value: { id: orderId, status: "COMPLETED" } };
  }
}