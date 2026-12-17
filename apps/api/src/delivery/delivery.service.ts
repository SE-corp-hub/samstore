// DELIVERY role (courier) — decision #4: sees ALL OUT_FOR_DELIVERY orders for the store
// (no per-order assignment). Marks DELIVERED / FAILED_DELIVERY (+ reason). Tenant-scoped.

import { prisma } from "../persistence/prisma-repositories.js";
import { settleForStatus } from "../domain/stock-settlement.js";
import { paymentEffectFor } from "../domain/order-state.js";
import { settleHandedOverOrder } from "../selling/settle-sale.js";
import { txOptions } from "../persistence/tx-options.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { cashNote } from "../domain/delivery-proof.js";
import { captureSignatures, signatureErrorResult, type Actor } from "../people/people.service.js";
import type { ApiError } from "@sam-store/contracts";

export type DeliveryResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

export const DELIVERY_SERVICE = Symbol("DELIVERY_SERVICE");


/** What the courier records when handing over an order (all optional: older app versions send none). */
export interface DeliveryProof {
  /** The signed-in courier. Left out for a tap that came from SE Corp Hub (integrations/hub-taps.ts): no login here made it. */
  actor?: Actor;
  cashCollectedMinor?: number;
  receivedBy?: string;
  signaturePng?: string;
  /** Where the step came from when not from this app, e.g. "Tapped Delivered in the hub by rey": kept on the history line. */
  via?: string;
}


export class DeliveryService {
  /** Active deliveries: all OUT_FOR_DELIVERY orders of the store. */
  async myDeliveries(storeId: string) {
    return prisma.order.findMany({
      where: { storeId, status: "OUT_FOR_DELIVERY" },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        orderNumber: true,
        customerName: true,
        customerPhone: true,
        deliveryAddressLine1: true,
        deliveryAddressLine2: true,
        landmark: true,
        deliverySchedule: true,
        notes: true,
        totalMinor: true,
        paymentMethod: true,
        createdAt: true,
        items: { select: { productName: true, quantity: true, lineTotalMinor: true } },
      },
    });
  }

  /** U7 — recently completed deliveries (recall for the courier). */
  async recentDeliveries(storeId: string) {
    return prisma.order.findMany({
      where: { storeId, status: { in: ["DELIVERED", "FAILED_DELIVERY"] } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        orderNumber: true,
        status: true,
        customerName: true,
        customerPhone: true,
        deliveryAddressLine1: true,
        totalMinor: true,
        createdAt: true,
      },
    });
  }

  /** Mark DELIVERED (collects COD) or FAILED_DELIVERY (+ reason). OUT_FOR_DELIVERY only. */
  async markStatus(
    storeId: string,
    orderId: string,
    toStatus: "DELIVERED" | "FAILED_DELIVERY",
    reason?: string,
    proof?: DeliveryProof,
  ): Promise<DeliveryResult<{ id: string; status: string; paymentStatus: string }>> {
    const order = await prisma.order.findFirst({ where: { storeId, id: orderId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
    if (order.status !== "OUT_FOR_DELIVERY") {
      return { ok: false, error: { type: "conflict", message: `Cannot update an order in ${order.status}` } };
    }
    // A GCash payment still to be checked stays in Payment review after delivery; everything else is paid on delivery.
    const paymentStatus = toStatus === "DELIVERED" ? paymentEffectFor("DELIVERED", order.paymentStatus) : order.paymentStatus;
    // Delivered: the cash the courier says they collected goes on the order's history line.
    const said = toStatus === "DELIVERED" && proof?.cashCollectedMinor !== undefined
      ? cashNote(proof.cashCollectedMinor, order.totalMinor)
      : reason?.trim() ?? null;
    const note = [said, proof?.via].filter(Boolean).join(". ") || null;
    try {
      await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id: orderId },
          data: { status: toStatus, paymentStatus: paymentStatus as never },
        });
        await tx.orderStatusHistory.create({
          data: { orderId, storeId, fromStatus: "OUT_FOR_DELIVERY", toStatus, reason: note, actorType: "delivery" },
        });
        if (toStatus === "DELIVERED" && proof?.signaturePng && proof.actor) {
          await captureSignatures(tx, storeId, proof.actor, { documentType: "ORDER", documentId: orderId, step: "DELIVERED", locationId: null },
            [{ signerKind: "CUSTOMER", signerName: proof.receivedBy, imagePng: proof.signaturePng }]);
        }
        // Delivered: the order becomes a sale at its store today, and the cash the rider collected is that store's cash.
        if (toStatus === "DELIVERED") {
          await settleHandedOverOrder(tx, { storeId, orderId, actorId: proof?.actor?.userId ?? null, cashCollectedMinor: proof?.cashCollectedMinor });
        }
        // Handed to the customer: consume the checkout reservation in the same
        // transaction. A FAILED_DELIVERY keeps the reservation so a retry can go out.
        await settleForStatus(tx, { id: orderId, storeId }, toStatus);
      }, txOptions());
    } catch (e) {
      const r = signatureErrorResult(e);
      if (r) return r;
      throw e;
    }
    // Award loyalty points when a delivery is completed (same rule as admin transition).
    if (toStatus === "DELIVERED") {
      await new LoyaltyService().earnForHandedOverOrder(orderId);
    }
    return { ok: true, value: { id: orderId, status: toStatus, paymentStatus } };
  }

  /** Retry a failed delivery: move FAILED_DELIVERY back to OUT_FOR_DELIVERY. */
  async retryDelivery(
    storeId: string,
    orderId: string,
    /** The history line, when the retry did not come from the Delivery screen. */
    note = "Retry dispatch",
  ): Promise<DeliveryResult<{ id: string; status: string }>> {
    const order = await prisma.order.findFirst({ where: { storeId, id: orderId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
    if (order.status !== "FAILED_DELIVERY") {
      return { ok: false, error: { type: "conflict", message: `Cannot retry an order in ${order.status}` } };
    }
    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: { status: "OUT_FOR_DELIVERY" },
      });
      await tx.orderStatusHistory.create({
        data: { orderId, storeId, fromStatus: "FAILED_DELIVERY", toStatus: "OUT_FOR_DELIVERY", reason: note, actorType: "delivery" },
      });
    });
    return { ok: true, value: { id: orderId, status: "OUT_FOR_DELIVERY" } };
  }

  /** Cancel a post-dispatch order. OUT_FOR_DELIVERY only; must be within the cancellation window. */
  async cancelPostDispatch(
    storeId: string,
    orderId: string,
    reason?: string,
  ): Promise<DeliveryResult<{ id: string; status: string }>> {
    const order = await prisma.order.findFirst({ where: { storeId, id: orderId } });
    if (!order) return { ok: false, error: { type: "not_found", message: "Order not found" } };
    if (order.status !== "OUT_FOR_DELIVERY") {
      return { ok: false, error: { type: "conflict", message: `Cannot cancel an order in ${order.status}` } };
    }
    const minutesSinceDispatch = (Date.now() - order.createdAt.getTime()) / 60_000;
    if (minutesSinceDispatch > 30) {
      return { ok: false, error: { type: "conflict", message: `Cancellation window expired (${Math.floor(minutesSinceDispatch)}m > 30m)` } };
    }
    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: { status: "CANCELLED" },
      });
      await tx.orderStatusHistory.create({
        data: { orderId, storeId, fromStatus: "OUT_FOR_DELIVERY", toStatus: "CANCELLED", reason: reason?.trim() ?? null, actorType: "delivery" },
      });
      // Never dispatched: the reserved units go back on the shelf.
      await settleForStatus(tx, { id: orderId, storeId }, "CANCELLED");
    });
    return { ok: true, value: { id: orderId, status: "CANCELLED" } };
  }
}