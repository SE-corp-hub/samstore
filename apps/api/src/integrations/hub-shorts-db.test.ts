// A delivery paid short, from SE Corp Hub, against the real DB (hub-shorts.ts):
//   * the Delivered tap with less cash than the order leaves the order delivered and the cash as collected;
//   * when the hub says the customer owes the rest, it goes on the customer's credit under the order, once, and the
//     store that sold it is the store the credit is owed to;
//   * an order still on its way waits; one that is paid in full, has no customer, was not cash on delivery, is
//     cancelled or is not a hub order of this store is refused in words, and nothing is written;
//   * the beat answers every short the hub offers, and stays silent on one that must wait.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prisma } from "../persistence/prisma-repositories.js";
import { InMemoryCartRepository, InMemoryCatalogRepository, InMemoryStoreRepository } from "../persistence/repositories.js";
import { DeliveryService } from "../delivery/delivery.service.js";
import { cashOfDay, storeOwedFirst } from "../cash/cash-book.js";
import { manilaDate } from "../domain/reports.js";
import { HubOrderService, syncWithHub } from "./hub-orders.service.js";
import { hubShortApplier, readShort, SHORT_NOTE } from "./hub-shorts.js";

const SAMPLES = JSON.parse(readFileSync(new URL("../../../../docs/hub-link/samples.json", import.meta.url), "utf8")) as {
  short: { offered: Record<string, unknown>; taken: unknown; refused: unknown };
};

const run = `HSH${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const customerIds: string[] = [];
let seq = 0;
let n = 0;

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where });
    await prisma.outboxEvent.deleteMany({ where });
    await prisma.loyaltyEntry.deleteMany({ where });
    await prisma.creditEntry.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.storePayableEntry.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  if (customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  await prisma.$disconnect();
});

async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Shorts ${seq}` } });
  storeIds.push(store.id);
  await prisma.storeSettings.create({ data: { storeId: store.id, requireOpenShift: false, creditTermDays: 15 } });
  const main = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const lipa = await prisma.warehouse.create({ data: { storeId: store.id, name: "Samrice Lipa", code: "S3", type: "STORE" } });
  const customer = await prisma.customer.create({ data: { name: "Aling Rosa", phone: `+63917${String(Date.now() + seq).slice(-7)}`, email: null, passwordHash: null } });
  customerIds.push(customer.id);
  // Not approved for credit and no limit: the short goes on all the same, the rice is already with her.
  const sc = await prisma.storeCustomer.create({ data: { storeId: store.id, customerId: customer.id } });
  const balance = async () => (await prisma.storeCustomer.findUniqueOrThrow({ where: { id: sc.id }, select: { creditBalanceMinor: true } })).creditBalanceMinor;
  return { storeId: store.id, slug: store.slug, main: main.id, lipa: lipa.id, customerId: sc.id, balance };
}
type Fx = Awaited<ReturnType<typeof fixture>>;

/** A hub order of the store, on its way to the customer, cash on delivery. */
async function onTheWay(fx: Fx, o: { totalMinor: number; customer?: boolean; method?: string; source?: string; status?: string }) {
  n += 1;
  return prisma.order.create({
    data: {
      orderNumber: `${run}-${n}`, storeId: fx.storeId, status: (o.status ?? "OUT_FOR_DELIVERY") as never, source: o.source ?? "hub", currencyCode: "PHP", subtotalMinor: o.totalMinor, deliveryFeeMinor: 0, discountMinor: 0, totalMinor: o.totalMinor,
      snapshot: {}, paymentMethod: o.method ?? "cod", paymentStatus: "PENDING", cartToken: `cart-${run}-${n}`, customerName: "Aling Rosa", customerPhone: "", deliveryAddressLine1: "Purok 2",
      deliveryType: "delivery", fulfillmentType: "DELIVERY", sellingLocationId: fx.lipa, ...(o.customer === false ? {} : { storeCustomerId: fx.customerId }),
    },
  });
}

const delivery = new DeliveryService();
const apply = hubShortApplier(prisma);
const must = <T,>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value; };

test("paid short at the door: the rest goes on the customer's credit under the order, once", async () => {
  const fx = await fixture();
  const order = await onTheWay(fx, { totalMinor: 125_000 });
  const short = { id: 1, orderNumber: order.orderNumber, shortMinor: 5_000, by: "lucy" };

  // Still on its way: the Delivered tap may not be here yet. Nothing is written and the hub asks again.
  assert.equal(await apply(fx.storeId, short), "later");
  assert.equal(await fx.balance(), 0);

  // Delivered, ₱1,200 of ₱1,250 handed over: the order is delivered and the cash is what was collected.
  must(await delivery.markStatus(fx.storeId, order.id, "DELIVERED", undefined, { cashCollectedMinor: 120_000, via: "Tapped Delivered in the hub by jun" }));
  const today = manilaDate(new Date());
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.lipa, today)).doorCashMinor, 120_000);

  // More than is unpaid here is refused; the right amount goes on her credit.
  assert.deepEqual(await apply(fx.storeId, { ...short, shortMinor: 6_000 }), { error: "Sam Store has only ₱50 unpaid on this order, not ₱60" });
  assert.equal(await fx.balance(), 0);
  assert.equal(await apply(fx.storeId, short), "done");
  assert.equal(await fx.balance(), 5_000);
  const entries = await prisma.creditEntry.findMany({ where: { storeId: fx.storeId, storeCustomerId: fx.customerId } });
  assert.equal(entries.length, 1);
  const e = entries[0]!;
  assert.equal(e.type, "purchase");
  assert.equal(e.amountMinor, 5_000);
  assert.equal(e.orderId, order.id);
  assert.equal(e.note, `${SHORT_NOTE} ${order.orderNumber}, decided in the hub by lucy`);
  assert.equal(Math.round((e.dueAt!.getTime() - e.startAt.getTime()) / 86_400_000), 15, "due by the store's own credit term");
  // The order says so for whoever opens it, and it stays delivered with the same cash.
  const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id }, orderBy: { createdAt: "desc" }, take: 1 });
  assert.equal(history[0]?.reason, "₱50 not paid at delivery: put on the customer's credit, decided in the hub by lucy");
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status, "DELIVERED");
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.lipa, today)).doorCashMinor, 120_000);
  assert.equal(await prisma.auditLog.count({ where: { storeId: fx.storeId, action: "utang.delivery_short", entityId: order.id } }), 1);
  // The credit is owed to the store that sold it, so a payment at another counter is noted for it.
  assert.equal(await storeOwedFirst(prisma, fx.storeId, fx.customerId, fx.main), fx.lipa);

  // Offered again (the hub did not hear the answer): nothing more is written.
  assert.equal(await apply(fx.storeId, short), "done");
  assert.equal(await fx.balance(), 5_000);
  assert.equal(await prisma.creditEntry.count({ where: { storeId: fx.storeId } }), 1);
});

test("a short that cannot go on credit is refused in words, and nothing is written", async () => {
  const fx = await fixture();
  const deliver = async (id: string, cashMinor: number) => must(await delivery.markStatus(fx.storeId, id, "DELIVERED", undefined, { cashCollectedMinor: cashMinor }));

  const full = await onTheWay(fx, { totalMinor: 100_000 });
  await deliver(full.id, 100_000);
  assert.deepEqual(await apply(fx.storeId, { id: 2, orderNumber: full.orderNumber, shortMinor: 5_000 }), { error: "Sam Store has this order as paid in full" });

  const nobody = await onTheWay(fx, { totalMinor: 100_000, customer: false });
  await deliver(nobody.id, 90_000);
  assert.deepEqual(await apply(fx.storeId, { id: 3, orderNumber: nobody.orderNumber, shortMinor: 10_000 }), { error: "This order has no customer in Sam Store to put the credit under" });

  const gcash = await onTheWay(fx, { totalMinor: 100_000, method: "gcash", status: "DELIVERED" });
  assert.deepEqual(await apply(fx.storeId, { id: 4, orderNumber: gcash.orderNumber, shortMinor: 10_000 }), { error: "This order was not cash on delivery in Sam Store" });

  const cancelled = await onTheWay(fx, { totalMinor: 100_000, status: "CANCELLED" });
  assert.deepEqual(await apply(fx.storeId, { id: 5, orderNumber: cancelled.orderNumber, shortMinor: 10_000 }), { error: "This order is cancelled in Sam Store" });

  // An order that did not come from the hub, or another store's order, is simply not found.
  const counter = await onTheWay(fx, { totalMinor: 100_000, source: "online", status: "DELIVERED" });
  assert.deepEqual(await apply(fx.storeId, { id: 6, orderNumber: counter.orderNumber, shortMinor: 10_000 }), { error: "Sam Store has no hub order with this number" });
  const other = await fixture();
  assert.deepEqual(await apply(other.storeId, { id: 7, orderNumber: full.orderNumber, shortMinor: 10_000 }), { error: "Sam Store has no hub order with this number" });

  assert.equal(await fx.balance(), 0);
  assert.equal(await prisma.creditEntry.count({ where: { storeId: { in: [fx.storeId, other.storeId] } } }), 0);
});

test("the sample message is read, and what cannot be read is not", () => {
  assert.deepEqual(readShort(SAMPLES.short.offered), { store: "sam-store", short: { id: 4212, orderNumber: "SAM-000011", shortMinor: 5000, by: "lucy" } });
  for (const bad of [{ shortMinor: 0 }, { shortMinor: 12.5 }, { shortMinor: -1 }, { orderNumber: "" }, { store: "" }, { id: "4212" }]) {
    assert.equal(readShort({ ...SAMPLES.short.offered, ...bad }), null, JSON.stringify(bad));
  }
});

test("the beat answers every short the hub offers, and says nothing of one that must wait", async () => {
  const fx = await fixture();
  const short = await onTheWay(fx, { totalMinor: 125_000 });
  must(await delivery.markStatus(fx.storeId, short.id, "DELIVERED", undefined, { cashCollectedMinor: 100_000 }));
  const paid = await onTheWay(fx, { totalMinor: 80_000 });
  must(await delivery.markStatus(fx.storeId, paid.id, "DELIVERED", undefined, { cashCollectedMinor: 80_000 }));
  const waiting = await onTheWay(fx, { totalMinor: 60_000 });

  const stores = new InMemoryStoreRepository();
  stores.seed({ id: fx.storeId, slug: fx.slug, name: "Shorts", status: "ACTIVE" } as never);
  const svc = new HubOrderService(stores, new InMemoryCatalogRepository(), new InMemoryCartRepository(), {} as never, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { short: apply });
  let body: { shorts?: unknown } = {};
  const hub = (async (_url: string, init: RequestInit = {}) => {
    if (init.method === "POST") body = JSON.parse(String(init.body));
    return Response.json(init.method === "POST" ? { ok: true } : {
      stores: [fx.slug], orders: [],
      shorts: [
        { id: 11, store: fx.slug, orderNumber: short.orderNumber, shortMinor: 25_000, by: "lucy" },
        { id: 12, store: fx.slug, orderNumber: paid.orderNumber, shortMinor: 5_000 },
        { id: 13, store: fx.slug, orderNumber: waiting.orderNumber, shortMinor: 5_000 },
        { id: 14, store: fx.slug, orderNumber: short.orderNumber, shortMinor: 0 },
        { id: 15, store: "another-store", orderNumber: short.orderNumber, shortMinor: 5_000 },
      ],
    });
  }) as unknown as typeof fetch;
  // A quick beat answers too: a short is not left for the next full beat.
  await syncWithHub(svc, "https://hub.example", "h".repeat(40), hub, { full: false });
  assert.deepEqual(body.shorts, [
    { id: 11, ok: true },
    { id: 12, error: "Sam Store has this order as paid in full" },
    { id: 14, error: "Sam Store could not read this short" },
    { id: 15, error: "Store not found" },
  ]);
  assert.equal(await fx.balance(), 25_000);
});
