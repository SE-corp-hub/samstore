// A counter sale that still has to be brought to the customer (one-agent plan, gap 11). The sale is rung up and
// paid, or put on credit, at the counter like any other; the rice goes out later with the hub's delivery person.
//
// The sale itself never changes: it stays a finished counter sale, counted on its own day in the sales book and in
// the drawer. Only the DELIVERY is told to SE Corp Hub, which shows it on its Deliveries list as "from the store
// counter: collect nothing". The hub never counts it as a sale of its own, so nothing is sold twice.
//
// It is kept as a DeliveryBooking of the sale with courier "hub":
//   created   = staff sent it; the hub has not heard of it yet
//   accepted  = it is on the hub's Deliveries list
//   delivered = the hub's delivery person tapped Delivered
//   cancelled = staff took it off the list (or the sale was refunded)
// A try that did not work ("Not delivered" in the hub) is a DeliveryEvent "failed" with the reason; the booking stays
// accepted, so it is tried again. Every step also writes a line in the sale's own history.
//
// The link (integrations/hub-orders.service.ts): on a full beat Sam Store sends the WHOLE list of counter deliveries
// that are still open, and the hub makes its list match. The hub's taps come back on the beat as `dropTaps`.

import type { Prisma, PrismaClient } from "@prisma/client";
import { cacheBust, cacheKey } from "../persistence/ttl-cache.js";
import { txOptions } from "../persistence/tx-options.js";

/** The courier name of a delivery the hub's own people make. */
export const HUB_COURIER = "hub";

/** How many open counter deliveries are sent to the hub at once. More than this and the hub closes none by itself. */
export const DROPS_MAX = 100;

/** One counter delivery as the hub is sent it. */
export interface HubDrop {
  /** The selling location's code ("S1"), so the hub knows which of its businesses it belongs to. */
  location?: string;
  orderNumber: string;
  name: string;
  phone: string;
  address: string;
  note?: string;
  /** quantity = pieces (sacks); grams is set for loose rice sold by weight. */
  items: { name: string; quantity: number; grams?: number }[];
  totalMinor: number;
  /** false = the sale is on the customer's credit. Either way nothing is collected at the door. */
  paid: boolean;
  soldAt: string;
}

/** A tap from the hub's Deliveries list on a counter delivery. */
export interface HubDropTap {
  orderNumber: string;
  step: "delivered" | "missed";
  /** Why it was not delivered, in words ("Nobody was home"). */
  why?: string;
  by?: string;
  at?: string;
}

/** What the link needs of counter deliveries, per store. */
export interface HubDrops {
  /** Every counter delivery still to be made, oldest first, and the ones the hub has not heard of yet. */
  open: (storeId: string) => Promise<{ drops: HubDrop[]; fresh: string[] }>;
  /** The hub has these now. */
  sent: (storeId: string, orderNumbers: string[]) => Promise<void>;
  /** Null when the tap is kept (or was already), else why not. */
  tap: (storeId: string, tap: HubDropTap) => Promise<string | null>;
}

export const NO_DROPS: HubDrops = {
  open: async () => ({ drops: [], fresh: [] }),
  sent: async () => {},
  tap: async () => "This Sam Store cannot take counter deliveries yet",
};

/** A tap as the hub sent it, checked: the store's slug and the tap, or null when it can't be read. */
export function readDropTap(raw: unknown): { store: string; tap: HubDropTap } | null {
  const x = (raw ?? {}) as Record<string, unknown>;
  if (typeof x.store !== "string" || !x.store.trim() || typeof x.orderNumber !== "string" || !x.orderNumber.trim()) return null;
  if (x.step !== "delivered" && x.step !== "missed") return null;
  const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
  const [why, by, at] = [text(x.why, 200), text(x.by, 60), text(x.at, 40)];
  return {
    store: x.store.trim().slice(0, 120),
    tap: { orderNumber: x.orderNumber.trim().slice(0, 64), step: x.step, ...(why ? { why } : {}), ...(by ? { by } : {}), ...(at ? { at } : {}) },
  };
}

export type DropResult<T> = { ok: true; value: T } | { ok: false; error: { type: "not_found" | "conflict"; message: string } | { type: "validation"; errors: string[] } };

/** Where a sale's delivery stands, for the counter's screens. */
export interface DropView {
  /** none = never sent. waiting = sent, the hub has not picked it up yet. listed = on the hub's Deliveries list. */
  state: "none" | "waiting" | "listed" | "delivered" | "off";
  /** May this sale be sent (or sent again with changes)? Empty = yes, else why not. */
  blocked: string;
  /** A walk-in sale has no customer: the name is typed. A sale with a customer keeps the customer's name. */
  nameFixed: boolean;
  name: string;
  phone: string;
  address: string;
  note: string;
  /** What happened, newest first, in words. */
  lines: { at: string; say: string }[];
}

const STATE: Record<string, DropView["state"]> = { created: "waiting", accepted: "listed", delivered: "delivered", cancelled: "off" };

const bookingOf = (tx: Prisma.TransactionClient | PrismaClient, storeId: string, orderId: string) =>
  tx.deliveryBooking.findFirst({ where: { storeId, orderId, courier: HUB_COURIER }, orderBy: { createdAt: "desc" } });

/** Why a sale cannot go on the delivery list, or "" when it can. */
function blockedWhy(order: { source: string; status: string }, booking: { status: string } | null): string {
  if (order.source !== "pos") return "Only a sale made at the counter is sent this way. An order from the hub or the shop link is on the delivery list already.";
  if (booking?.status === "delivered") return "This sale was already delivered.";
  if (order.status !== "COMPLETED") return "This sale is not a finished sale any more, so it cannot be sent for delivery.";
  return "";
}

/** The counter side: send a finished sale for delivery, take it back, and show where it stands. */
export class CounterDropService {
  constructor(private readonly db: PrismaClient) {}

  async view(storeId: string, orderId: string): Promise<DropResult<DropView>> {
    const order = await this.db.order.findFirst({
      where: { storeId, id: orderId },
      select: { source: true, status: true, customerName: true, customerPhone: true, deliveryAddressLine1: true, landmark: true, storeCustomerId: true, storeCustomer: { select: { customer: { select: { phone: true, address: true } } } } },
    });
    if (!order) return { ok: false, error: { type: "not_found", message: "Sale not found" } };
    const booking = await this.db.deliveryBooking.findFirst({
      where: { storeId, orderId, courier: HUB_COURIER },
      orderBy: { createdAt: "desc" },
      include: { events: { orderBy: { createdAt: "desc" }, take: 10 } },
    });
    const walkIn = !order.storeCustomerId;
    return {
      ok: true,
      value: {
        state: booking ? (STATE[booking.status] ?? "listed") : "none",
        blocked: blockedWhy(order, booking),
        nameFixed: !walkIn,
        name: walkIn && order.customerName === "Walk-in" ? "" : order.customerName,
        phone: order.customerPhone || order.storeCustomer?.customer.phone || "",
        address: order.deliveryAddressLine1 || order.storeCustomer?.customer.address || "",
        note: booking ? (order.landmark ?? "") : "",
        lines: (booking?.events ?? []).map((e) => ({ at: e.createdAt.toISOString(), say: e.note ?? e.status })),
      },
    };
  }

  /** Puts a finished counter sale on the hub's Deliveries list, or changes what was sent. */
  async send(storeId: string, actorId: string, orderId: string, input: { name?: string; phone?: string; address?: string; note?: string }): Promise<DropResult<DropView>> {
    const address = input.address?.trim().slice(0, 200) ?? "";
    const phone = input.phone?.trim().slice(0, 30) ?? "";
    const note = input.note?.trim().slice(0, 200) ?? "";
    const typedName = input.name?.trim().slice(0, 80) ?? "";
    const errors: string[] = [];
    if (address.length < 3) errors.push("Type the address to deliver to.");
    if (phone && phone.replace(/\D/g, "").length < 7) errors.push("That mobile number looks too short.");
    const done = await this.db.$transaction(async (tx): Promise<DropResult<null>> => {
      const order = await tx.order.findFirst({ where: { storeId, id: orderId }, select: { id: true, source: true, status: true, orderNumber: true, customerName: true, storeCustomerId: true } });
      if (!order) return { ok: false, error: { type: "not_found", message: "Sale not found" } };
      const booking = await bookingOf(tx, storeId, orderId);
      const why = blockedWhy(order, booking);
      if (why) return { ok: false, error: { type: "conflict", message: why } };
      const name = order.storeCustomerId ? order.customerName : typedName;
      if (name.length < 2) errors.push("Type the customer's name.");
      if (errors.length) return { ok: false, error: { type: "validation", errors } };
      await tx.order.update({ where: { id: order.id }, data: { customerName: name, customerPhone: phone, deliveryAddressLine1: address, landmark: note || null } });
      const again = !!booking && booking.status !== "cancelled";
      const say = again ? `Delivery details changed: ${address}` : `Sent for delivery: ${address}`;
      if (booking) {
        // "created" again, so the hub is sent the new details (or the delivery again, after it was taken back).
        await tx.deliveryBooking.update({ where: { id: booking.id }, data: { status: "created" } });
        await tx.deliveryEvent.create({ data: { storeId, bookingId: booking.id, status: "created", note: say } });
      } else {
        await tx.deliveryBooking.create({ data: { storeId, orderId: order.id, courier: HUB_COURIER, status: "created", codMinor: 0, events: { create: { storeId, status: "created", note: say } } } });
      }
      await tx.orderStatusHistory.create({ data: { orderId: order.id, storeId, fromStatus: "COMPLETED", toStatus: "COMPLETED", reason: `${say}. It goes on the hub's Deliveries list; nothing is collected at the door.`.slice(0, 300), actorType: "pos", actorId } });
      await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId, action: again ? "delivery.counter_changed" : "delivery.counter_sent", entityType: "Order", entityId: order.id, after: { orderNumber: order.orderNumber, name, phone, address, note } } });
      return { ok: true, value: null };
    }, txOptions());
    if (!done.ok) return done;
    await cacheBust(cacheKey("orders", storeId));
    return this.view(storeId, orderId);
  }

  /** Takes a counter delivery off the list: the customer came for it after all, or it was sent by mistake. */
  async takeBack(storeId: string, actorId: string, orderId: string): Promise<DropResult<DropView>> {
    const done = await this.db.$transaction(async (tx): Promise<DropResult<null>> => {
      const booking = await bookingOf(tx, storeId, orderId);
      if (!booking || booking.status === "cancelled") return { ok: false, error: { type: "conflict", message: "This sale is not on the delivery list." } };
      if (booking.status === "delivered") return { ok: false, error: { type: "conflict", message: "This sale was already delivered." } };
      const say = "Taken off the delivery list at the counter";
      await tx.deliveryBooking.update({ where: { id: booking.id }, data: { status: "cancelled" } });
      await tx.deliveryEvent.create({ data: { storeId, bookingId: booking.id, status: "cancelled", note: say } });
      await tx.orderStatusHistory.create({ data: { orderId, storeId, fromStatus: "COMPLETED", toStatus: "COMPLETED", reason: `${say}.`, actorType: "pos", actorId } });
      await tx.auditLog.create({ data: { storeId, actorType: "USER", actorId, action: "delivery.counter_taken_back", entityType: "Order", entityId: orderId, after: {} } });
      return { ok: true, value: null };
    }, txOptions());
    if (!done.ok) return done;
    await cacheBust(cacheKey("orders", storeId));
    return this.view(storeId, orderId);
  }
}

/** The link side of counter deliveries, against the real database. */
export function hubDrops(db: PrismaClient): HubDrops {
  return {
    async open(storeId) {
      const rows = await db.deliveryBooking.findMany({
        // A sale that was refunded or cancelled since is no delivery any more: the hub drops what is not listed.
        where: { storeId, courier: HUB_COURIER, status: { in: ["created", "accepted"] }, order: { source: "pos", status: "COMPLETED" } },
        orderBy: { createdAt: "asc" },
        take: DROPS_MAX + 1,
        select: {
          status: true,
          order: {
            select: {
              orderNumber: true, customerName: true, customerPhone: true, deliveryAddressLine1: true, landmark: true, totalMinor: true, paymentMethod: true,
              occurredAt: true, createdAt: true, sellingLocation: { select: { code: true } },
              items: { select: { productName: true, quantity: true, grams: true, soldBy: true }, orderBy: { id: "asc" } },
            },
          },
        },
      });
      return {
        fresh: rows.filter((r) => r.status === "created").map((r) => r.order.orderNumber),
        drops: rows.map(({ order: o }) => ({
          ...(o.sellingLocation?.code ? { location: o.sellingLocation.code } : {}),
          orderNumber: o.orderNumber,
          name: o.customerName,
          phone: o.customerPhone,
          address: o.deliveryAddressLine1,
          ...(o.landmark ? { note: o.landmark } : {}),
          // Loose rice: quantity is its grams there, so it is sent as one line with its weight.
          items: o.items.map((i) => (i.grams && i.soldBy !== "PIECE" ? { name: i.productName, quantity: 1, grams: i.grams } : { name: i.productName, quantity: i.quantity })),
          totalMinor: o.totalMinor,
          paid: o.paymentMethod !== "credit",
          soldAt: (o.occurredAt ?? o.createdAt).toISOString(),
        })),
      };
    },

    async sent(storeId, orderNumbers) {
      if (!orderNumbers.length) return;
      const fresh = await db.deliveryBooking.findMany({ where: { storeId, courier: HUB_COURIER, status: "created", order: { orderNumber: { in: orderNumbers } } }, select: { id: true } });
      for (const b of fresh) {
        await db.$transaction([
          // Still "created"? Staff may have changed the details while the beat was on its way: then it is sent again.
          db.deliveryBooking.updateMany({ where: { id: b.id, storeId, status: "created" }, data: { status: "accepted" } }),
          db.deliveryEvent.create({ data: { storeId, bookingId: b.id, status: "accepted", note: "On the hub's Deliveries list" } }),
        ]);
      }
    },

    async tap(storeId, tap) {
      const who = tap.by ? ` by ${tap.by}` : "";
      return db.$transaction(async (tx) => {
        const order = await tx.order.findFirst({ where: { storeId, orderNumber: tap.orderNumber, source: "pos" }, select: { id: true, status: true } });
        if (!order) return "Sam Store has no counter sale with this number";
        const booking = await bookingOf(tx, storeId, order.id);
        if (!booking) return "This sale was not sent for delivery in Sam Store";
        // Heard before? The hub offers a tap again until it hears our answer.
        if (booking.status === "delivered") return null;
        const status = order.status;
        if (tap.step === "missed") {
          const say = `Not delivered${tap.why ? `: ${tap.why}` : ""} (tapped in the hub${who})`.slice(0, 300);
          const at = tap.at && !Number.isNaN(Date.parse(tap.at)) ? new Date(tap.at) : new Date();
          if (await tx.deliveryEvent.findFirst({ where: { storeId, bookingId: booking.id, status: "failed", createdAt: at }, select: { id: true } })) return null;
          await tx.deliveryEvent.create({ data: { storeId, bookingId: booking.id, status: "failed", note: say, createdAt: at } });
          await tx.orderStatusHistory.create({ data: { orderId: order.id, storeId, fromStatus: status, toStatus: status, reason: `${say}. It comes back to the store until it is tried again.`.slice(0, 300), actorType: "system" } });
          return null;
        }
        const say = `Delivered to the customer (tapped in the hub${who})`;
        await tx.deliveryBooking.update({ where: { id: booking.id }, data: { status: "delivered" } });
        await tx.deliveryEvent.create({ data: { storeId, bookingId: booking.id, status: "delivered", note: say } });
        await tx.orderStatusHistory.create({ data: { orderId: order.id, storeId, fromStatus: status, toStatus: status, reason: `${say}.`, actorType: "system" } });
        await tx.auditLog.create({ data: { storeId, actorType: "system", actorId: null, action: "delivery.counter_delivered", entityType: "Order", entityId: order.id, after: { orderNumber: tap.orderNumber, by: tap.by ?? null } } });
        return null;
      }, txOptions()).then(async (r) => {
        if (r === null) await cacheBust(cacheKey("orders", storeId));
        return r;
      });
    },
  };
}
