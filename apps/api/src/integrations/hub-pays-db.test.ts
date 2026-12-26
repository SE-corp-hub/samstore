// Money news about an order, from SE Corp Hub, against the real DB (hub-pays.ts):
//   * the delivery fee typed in the hub sets the order's fee and total, once, and never on an order that is paid,
//     handed over, cancelled or for pick-up;
//   * a GCash order paid in cash at the door is cash on delivery again before its Delivered tap, so the cash is kept;
//   * a cash order paid by GCash goes to Payment review; Money received in the hub checks the payment, once;
//   * a screenshot is noted on the order once, and puts it on top of Payment review;
//   * the beat acts on the news before the taps of the same answer, and answers every one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prisma } from "../persistence/prisma-repositories.js";
import { InMemoryCartRepository, InMemoryCatalogRepository, InMemoryStoreRepository } from "../persistence/repositories.js";
import { DeliveryService } from "../delivery/delivery.service.js";
import { OrderAdminService } from "../admin/order-admin.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { cashOfDay } from "../cash/cash-book.js";
import { manilaDate } from "../domain/reports.js";
import { HUB_LINK_VERSION, HubOrderService, syncWithHub } from "./hub-orders.service.js";
import { hubTapApplier } from "./hub-taps.js";
import { hubPayApplier, readPay, PROOF_NOTE } from "./hub-pays.js";

const SAMPLES = JSON.parse(readFileSync(new URL("../../../../docs/hub-link/samples.json", import.meta.url), "utf8")) as {
  link: number;
  pay: Record<"fee" | "proof" | "received" | "cash" | "gcash", Record<string, unknown>> & { done: unknown; refused: unknown };
};

const run = `HPY${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
let seq = 0;
let n = 0;

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where });
    await prisma.outboxEvent.deleteMany({ where });
    await prisma.loyaltyEntry.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.storePayableEntry.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  await prisma.$disconnect();
});

async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Pays ${seq}` } });
  storeIds.push(store.id);
  await prisma.storeSettings.create({ data: { storeId: store.id, requireOpenShift: false } });
  const main = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  return { storeId: store.id, slug: store.slug, main: main.id };
}
type Fx = Awaited<ReturnType<typeof fixture>>;

/** A hub order of the store: ₱2,900 of rice for delivery, paid by GCash and not checked yet, unless said otherwise. */
async function hubOrder(fx: Fx, o: { method?: string; payment?: string; status?: string; pickup?: boolean; feeMinor?: number; source?: string } = {}) {
  n += 1;
  const fee = o.feeMinor ?? 0;
  const method = o.method ?? "gcash";
  return prisma.order.create({
    data: {
      orderNumber: `${run}-${n}`, storeId: fx.storeId, status: (o.status ?? "RECEIVED") as never, source: o.source ?? "hub", currencyCode: "PHP", subtotalMinor: 290_000, deliveryFeeMinor: fee, discountMinor: 0, totalMinor: 290_000 + fee,
      snapshot: {}, paymentMethod: method, paymentStatus: (o.payment ?? (method === "gcash" ? "RECEIVED" : "PENDING")) as never, cartToken: `cart-${run}-${n}`, customerName: "Aling Rosa", customerPhone: "", deliveryAddressLine1: "Purok 2",
      deliveryType: o.pickup ? "pickup" : "delivery", fulfillmentType: o.pickup ? "PICKUP" : "DELIVERY", sellingLocationId: fx.main,
    },
  });
}

const delivery = new DeliveryService();
const apply = hubPayApplier(prisma);
const must = <T,>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value; };
const now = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, select: { status: true, paymentMethod: true, paymentStatus: true, deliveryFeeMinor: true, totalMinor: true } });
const history = async (id: string) => (await prisma.orderStatusHistory.findMany({ where: { orderId: id }, orderBy: { createdAt: "asc" } })).map((h) => h.reason);

test("the delivery fee typed in the hub sets the order's fee and total, once", async () => {
  const fx = await fixture();
  const order = await hubOrder(fx);
  const fee = { id: 1, orderNumber: order.orderNumber, kind: "fee" as const, amountMinor: 5_000, by: "lucy" };
  assert.equal(await apply(fx.storeId, fee), null);
  assert.deepEqual(await now(order.id), { status: "RECEIVED", paymentMethod: "gcash", paymentStatus: "RECEIVED", deliveryFeeMinor: 5_000, totalMinor: 295_000 });
  assert.deepEqual(await history(order.id), ["Delivery fee set to ₱50 in the hub by lucy: total ₱2,950"]);
  // Offered again (the hub did not hear the answer): nothing more is written.
  assert.equal(await apply(fx.storeId, fee), null);
  assert.equal((await history(order.id)).length, 1);
  assert.equal(await prisma.auditLog.count({ where: { storeId: fx.storeId, action: "order.hub_fee", entityId: order.id } }), 1);
  // Changed, and taken off again.
  assert.equal(await apply(fx.storeId, { ...fee, id: 2, amountMinor: 8_000 }), null);
  assert.equal((await history(order.id)).at(-1), "Delivery fee changed from ₱50 to ₱80 in the hub by lucy: total ₱2,980");
  assert.equal(await apply(fx.storeId, { ...fee, id: 3, amountMinor: 0 }), null);
  assert.deepEqual([(await now(order.id)).deliveryFeeMinor, (await now(order.id)).totalMinor], [0, 290_000]);

  // Never on an order whose money is settled, that is handed over or cancelled, or that is picked up.
  const paid = await hubOrder(fx, { payment: "REVIEWED" });
  assert.equal(await apply(fx.storeId, { ...fee, orderNumber: paid.orderNumber }), "Sam Store has this order as paid, so its total cannot change");
  const delivered = await hubOrder(fx, { status: "DELIVERED" });
  assert.equal(await apply(fx.storeId, { ...fee, orderNumber: delivered.orderNumber }), "This order is delivered in Sam Store, so its total cannot change");
  const cancelled = await hubOrder(fx, { status: "CANCELLED" });
  assert.equal(await apply(fx.storeId, { ...fee, orderNumber: cancelled.orderNumber }), "This order is cancelled in Sam Store, so its total cannot change");
  const pickup = await hubOrder(fx, { pickup: true });
  assert.equal(await apply(fx.storeId, { ...fee, orderNumber: pickup.orderNumber }), "A pick-up order has no delivery fee in Sam Store");
  for (const o of [paid, delivered, cancelled, pickup]) assert.equal((await now(o.id)).totalMinor, 290_000);

  // An order that did not come from the hub, or another store's order, is simply not found.
  const counter = await hubOrder(fx, { source: "online" });
  assert.equal(await apply(fx.storeId, { ...fee, orderNumber: counter.orderNumber }), "Sam Store has no hub order with this number");
  const other = await fixture();
  assert.equal(await apply(other.storeId, fee), "Sam Store has no hub order with this number");
});

test("a GCash order paid in cash at the door is cash on delivery again, so the Delivered tap keeps the cash", async () => {
  const fx = await fixture();
  const order = await hubOrder(fx, { status: "OUT_FOR_DELIVERY" });
  const cash = { id: 4, orderNumber: order.orderNumber, kind: "cash" as const, by: "jun" };
  for (let i = 0; i < 2; i++) assert.equal(await apply(fx.storeId, cash), null);
  assert.deepEqual([(await now(order.id)).paymentMethod, (await now(order.id)).paymentStatus], ["cod", "PENDING"]);
  assert.deepEqual(await history(order.id), ["Payment changed from GCash to cash on delivery in the hub by jun: the customer pays cash at the door"]);
  must(await delivery.markStatus(fx.storeId, order.id, "DELIVERED", undefined, { cashCollectedMinor: 290_000, via: "Tapped Delivered in the hub by jun" }));
  assert.deepEqual([(await now(order.id)).status, (await now(order.id)).paymentStatus], ["DELIVERED", "COLLECTED"]);
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.main, manilaDate(new Date()))).doorCashMinor, 290_000);

  // A GCash payment that was already checked is not turned back into cash; neither is a delivered order.
  const checked = await hubOrder(fx, { payment: "REVIEWED" });
  assert.equal(await apply(fx.storeId, { ...cash, orderNumber: checked.orderNumber }), "Sam Store has this order as paid already");
  const given = await hubOrder(fx, { status: "DELIVERED" });
  assert.equal(await apply(fx.storeId, { ...cash, orderNumber: given.orderNumber }), "This order is delivered in Sam Store, so how it is paid cannot change");
  assert.equal((await now(given.id)).paymentMethod, "gcash");
});

test("a cash order paid by GCash goes to Payment review, and Money received in the hub checks it, once", async () => {
  const fx = await fixture();
  const order = await hubOrder(fx, { method: "cod", status: "OUT_FOR_DELIVERY" });
  // Money received on a cash order: refused, the hub sends the change to GCash first.
  const received = { id: 6, orderNumber: order.orderNumber, kind: "received" as const, amountMinor: 290_000, ref: "4821", by: "lucy" };
  assert.equal(await apply(fx.storeId, received), "This order is cash on delivery in Sam Store");
  assert.equal(await apply(fx.storeId, { id: 5, orderNumber: order.orderNumber, kind: "gcash", by: "lucy" }), null);
  assert.deepEqual([(await now(order.id)).paymentMethod, (await now(order.id)).paymentStatus], ["gcash", "RECEIVED"]);
  const payments = new PaymentsService();
  assert.deepEqual((await payments.reviewQueue(fx.storeId)).map((q) => q.orderNumber), [order.orderNumber]);

  for (let i = 0; i < 2; i++) assert.equal(await apply(fx.storeId, received), null);
  assert.equal((await now(order.id)).paymentStatus, "REVIEWED");
  assert.deepEqual(await history(order.id), [
    "Payment changed from cash on delivery to GCash in the hub by lucy",
    "GCash money received in the hub by lucy: ₱2,900, reference ending 4821",
  ]);
  assert.equal(await prisma.paymentStatusHistory.count({ where: { orderId: order.id, toStatus: "REVIEWED" } }), 1);
  assert.equal(await prisma.auditLog.count({ where: { storeId: fx.storeId, action: "order.hub_gcash_received", entityId: order.id } }), 1);
  assert.deepEqual(await payments.reviewQueue(fx.storeId), []);
  // No cash is taken for it at the door.
  must(await delivery.markStatus(fx.storeId, order.id, "DELIVERED"));
  assert.deepEqual([(await now(order.id)).status, (await now(order.id)).paymentStatus], ["DELIVERED", "COLLECTED"]);
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.main, manilaDate(new Date()))).doorCashMinor, 0);

  // Money that came after the rice was handed over: the order is simply paid. A cancelled order is refused.
  const given = await hubOrder(fx, { status: "DELIVERED" });
  assert.equal(await apply(fx.storeId, { ...received, id: 7, orderNumber: given.orderNumber }), null);
  assert.equal((await now(given.id)).paymentStatus, "COLLECTED");
  const cancelled = await hubOrder(fx, { status: "CANCELLED" });
  assert.equal(await apply(fx.storeId, { ...received, id: 8, orderNumber: cancelled.orderNumber }), "This order is cancelled in Sam Store");
});

test("a screenshot is noted on the order once, and puts it on top of Payment review", async () => {
  const fx = await fixture();
  const first = await hubOrder(fx);
  const second = await hubOrder(fx);
  const payments = new PaymentsService();
  assert.deepEqual((await payments.reviewQueue(fx.storeId)).map((q) => [q.orderNumber, q.proofAt]), [[first.orderNumber, null], [second.orderNumber, null]]);
  const proof = { id: 9, orderNumber: second.orderNumber, kind: "proof" as const, by: "messenger customer", at: "2026-12-26T02:14:00Z" };
  for (let i = 0; i < 2; i++) assert.equal(await apply(fx.storeId, proof), null);
  const lines = await history(second.id);
  assert.equal(lines.length, 1);
  assert.ok(lines[0]!.startsWith(PROOF_NOTE));
  assert.match(lines[0]!, /from the customer in the chat: check the store's GCash, then tap Money received$/);
  assert.deepEqual([(await now(second.id)).paymentStatus, (await now(second.id)).totalMinor], ["RECEIVED", 290_000], "a screenshot proves nothing");
  const queue = await payments.reviewQueue(fx.storeId);
  assert.deepEqual(queue.map((q) => q.orderNumber), [second.orderNumber, first.orderNumber]);
  assert.ok(queue[0]!.proofAt);
  assert.equal(queue[1]!.proofAt, null);
  // The delivery person's photo at the door says who took it.
  assert.equal(await apply(fx.storeId, { ...proof, id: 10, orderNumber: first.orderNumber, by: "jun" }), null);
  assert.match((await history(first.id))[0]!, /from jun at the door/);
});

test("the sample messages are read, and what cannot be read is not", () => {
  assert.equal(HUB_LINK_VERSION, SAMPLES.link);
  assert.deepEqual(readPay(SAMPLES.pay.fee), { store: "sam-store", pay: { id: 51, orderNumber: "SAM-000013", kind: "fee", amountMinor: 5000, by: "lucy", at: "2026-12-26T02:10:00Z" } });
  assert.deepEqual(readPay(SAMPLES.pay.proof), { store: "sam-store", pay: { id: 52, orderNumber: "SAM-000013", kind: "proof", by: "messenger customer", at: "2026-12-26T02:14:00Z" } });
  assert.deepEqual(readPay(SAMPLES.pay.received), { store: "sam-store", pay: { id: 53, orderNumber: "SAM-000013", kind: "received", amountMinor: 295000, ref: "4821", by: "owner", at: "2026-12-26T02:20:00Z" } });
  assert.deepEqual(readPay(SAMPLES.pay.cash), { store: "sam-store", pay: { id: 54, orderNumber: "SAM-000013", kind: "cash", by: "jun", at: "2026-12-26T05:40:00Z" } });
  assert.deepEqual(readPay(SAMPLES.pay.gcash), { store: "sam-store", pay: { id: 55, orderNumber: "SAM-000013", kind: "gcash", by: "owner", at: "2026-12-26T05:45:00Z" } });
  for (const bad of [{ kind: "refund" }, { amountMinor: 12.5 }, { amountMinor: -1 }, { amountMinor: 1_000_001 }, { amountMinor: undefined }, { orderNumber: "" }, { store: "" }, { id: "51" }]) {
    assert.equal(readPay({ ...SAMPLES.pay.fee, ...bad }), null, JSON.stringify(bad));
  }
  assert.equal(readPay({ ...SAMPLES.pay.received, amountMinor: 0 }), null, "money received is never nothing");
});

test("the beat acts on money news before the taps of the same answer, and answers every one", async () => {
  const fx = await fixture();
  const door = await hubOrder(fx, { status: "OUT_FOR_DELIVERY" });
  const chat = await hubOrder(fx, { status: "CONFIRMED" });
  const stores = new InMemoryStoreRepository();
  stores.seed({ id: fx.storeId, slug: fx.slug, name: "Pays", status: "ACTIVE" } as never);
  // The same tap handler the app gives the hub door.
  const tap = hubTapApplier(
    (storeId, orderNumber) => prisma.order.findFirst({ where: { storeId, orderNumber, source: "hub" }, select: { id: true, status: true } }),
    new OrderAdminService(),
    delivery,
  );
  const svc = new HubOrderService(stores, new InMemoryCatalogRepository(), new InMemoryCartRepository(), {} as never, undefined, undefined, undefined, undefined, undefined, tap, undefined, { pay: apply });
  let body: { pays?: unknown; taps?: unknown } = {};
  let link: string | null = null;
  const hub = (async (_url: string, init: RequestInit = {}) => {
    link = new Headers(init.headers).get("x-samstore-link");
    if (init.method === "POST") body = JSON.parse(String(init.body));
    return Response.json(init.method === "POST" ? { ok: true } : {
      stores: [fx.slug], orders: [],
      // The Delivered tap comes first in the answer, as the hub sends it: the money news is still acted on first.
      taps: [{ id: 31, store: fx.slug, orderNumber: door.orderNumber, status: "DELIVERED", by: "jun", cashMinor: 290_000 }],
      pays: [
        { id: 21, store: fx.slug, orderNumber: door.orderNumber, kind: "cash", by: "jun" },
        { id: 22, store: fx.slug, orderNumber: chat.orderNumber, kind: "fee", amountMinor: 5_000, by: "lucy" },
        { id: 23, store: fx.slug, orderNumber: chat.orderNumber, kind: "received", amountMinor: 295_000, ref: "4821", by: "lucy" },
        { id: 24, store: fx.slug, orderNumber: chat.orderNumber, kind: "fee", amountMinor: 6_000, by: "lucy" },
        { id: 25, store: fx.slug, orderNumber: chat.orderNumber, kind: "tip", amountMinor: 100 },
        { id: 26, store: "another-store", orderNumber: chat.orderNumber, kind: "proof" },
      ],
    });
  }) as unknown as typeof fetch;
  // A quick beat answers too: money news is not left for the next full beat.
  await syncWithHub(svc, "https://hub.example", "h".repeat(40), hub, { full: false });
  assert.equal(link, String(SAMPLES.link));
  assert.deepEqual(body.pays, [
    { id: 21, ok: true },
    { id: 22, ok: true },
    { id: 23, ok: true },
    { id: 24, error: "Sam Store has this order as paid, so its total cannot change" },
    { id: 25, error: "Sam Store could not read this money news" },
    { id: 26, error: "Store not found" },
  ]);
  assert.equal(body.taps, undefined, "the Delivered tap was taken");
  assert.deepEqual(await now(door.id), { status: "DELIVERED", paymentMethod: "cod", paymentStatus: "COLLECTED", deliveryFeeMinor: 0, totalMinor: 290_000 });
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.main, manilaDate(new Date()))).doorCashMinor, 290_000);
  assert.deepEqual(await now(chat.id), { status: "CONFIRMED", paymentMethod: "gcash", paymentStatus: "REVIEWED", deliveryFeeMinor: 5_000, totalMinor: 295_000 });
});
