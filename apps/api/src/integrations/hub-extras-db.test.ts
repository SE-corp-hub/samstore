// The SE Corp Hub link's database parts (hub-extras.ts), against the real DB:
//   * per-kilo items are the ones the Page is never offered;
//   * a hub order goes under its customer: the one the hub named, else the one with that mobile number (also when
//     known only at another store), else a new one; an order staff already put under a customer is left alone;
//   * a line the hub sold at another price than ours is marked as a changed price, with why and who;
//   * a price change from the hub goes through the same door as Orders → Change items;
//   * the selling days are the sales book's numbers, for the whole store and for each location.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../persistence/prisma-repositories.js";
import { OrderAdminService } from "../admin/order-admin.service.js";
import { manilaDate } from "../domain/reports.js";
import { pagePriceLevel } from "../domain/page-price.js";
import { hubExtras, hubShelves } from "./hub-extras.js";
import type { HubDay } from "./hub-orders.service.js";

const run = `HEX${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const customerIds: string[] = [];
let seq = 0;

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    await prisma.expense.deleteMany({ where });
    await prisma.stockMovement.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where });
    await prisma.orderItem.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    const mine = await prisma.storeCustomer.findMany({ where, select: { customerId: true } });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.customer.deleteMany({ where: { id: { in: [...customerIds, ...mine.map((m) => m.customerId)] } } });
    await prisma.stockLevel.deleteMany({ where });
    await prisma.priceHistory.deleteMany({ where });
    await prisma.locationPrice.deleteMany({ where });
    await prisma.productHiddenAt.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  await prisma.$disconnect();
});

const extras = hubExtras(prisma, (storeId, orderId, items, actorId, role) => new OrderAdminService().replaceOrderItems(storeId, orderId, items, actorId, role));
/** A mobile number nobody else in the database has: 09 + nine digits from the clock and the count. */
const mobile = () => `09${String(Date.now() % 10_000_000).padStart(7, "0")}${String(++seq % 100).padStart(2, "0")}`;

async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Hub extras ${seq}` } });
  storeIds.push(store.id);
  const main = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const ers = await prisma.warehouse.create({ data: { storeId: store.id, name: "Extra Rice Store", code: "S2", type: "STORE" } });
  const dino = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-D25`, name: "Dinorado 25kg", priceMinor: 150_000, costMinor: 125_000 } });
  const jas = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-J25`, name: "Jasmine 25kg", priceMinor: 140_000, costMinor: 0 } });
  const kilo = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-DK`, name: "Dinorado · per kilo", priceMinor: 6_200, costMinor: 5_000, stockBaseUnit: "g", stockBaseQuantity: 1 } });
  await prisma.stockLevel.createMany({
    data: [dino, jas].map((p) => ({ storeId: store.id, productId: p.id, warehouseId: ers.id, quantityOnHand: 50 })),
  });
  let n = 0;
  /** A hub order as checkout leaves it: lines at the price the Page told, nothing marked yet. */
  const order = async (lines: { p: typeof dino; quantity: number; price: number; cost?: number }[], over: Record<string, unknown> = {}) => {
    n += 1;
    const total = lines.reduce((t, l) => t + l.price * l.quantity, 0);
    const o = await prisma.order.create({
      data: {
        orderNumber: `${run}-${seq}-${n}`, storeId: store.id, status: "CONFIRMED", source: "hub", currencyCode: "PHP", subtotalMinor: total, totalMinor: total,
        snapshot: {}, idempotencyKey: `${run}-${seq}-${n}`, cartToken: "", customerName: "Maria Santos", customerPhone: "0917 000 0000", deliveryAddressLine1: "Purok 1",
        sellingLocationId: ers.id, ...over,
      },
    });
    for (const l of lines)
      await prisma.orderItem.create({ data: { storeId: store.id, orderId: o.id, productId: l.p.id, productName: l.p.name, sku: l.p.sku, unitPriceMinor: l.price, quantity: l.quantity, lineTotalMinor: l.price * l.quantity, ...(l.cost !== undefined ? { unitCostMinor: l.cost } : {}) } });
    return o;
  };
  const read = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { productName: "asc" } } } });
  return { storeId: store.id, main, ers, dino, jas, kilo, order, read };
}

test("what each item costs, for the hub owner: the product's cost, or the shelf's own where the store counts per location", async () => {
  const fx = await fixture();
  // One cost per product: the same at every location. An item with no cost yet is left out.
  assert.deepEqual([...(await extras.costs(fx.storeId, null))].sort(), [[fx.dino.id, 125_000], [fx.kilo.id, 5_000]].sort());
  assert.equal((await extras.costs(fx.storeId, fx.ers.id)).get(fx.dino.id), 125_000);
  // Cost per location: Extra Rice Store's shelf has its own cost for Dinorado, and for Jasmine (no product cost).
  await prisma.storeSettings.upsert({ where: { storeId: fx.storeId }, update: { costMode: "PER_LOCATION" }, create: { storeId: fx.storeId, costMode: "PER_LOCATION" } });
  await prisma.stockLevel.updateMany({ where: { storeId: fx.storeId, warehouseId: fx.ers.id, productId: fx.dino.id }, data: { costMinor: 128_000 } });
  await prisma.stockLevel.updateMany({ where: { storeId: fx.storeId, warehouseId: fx.ers.id, productId: fx.jas.id }, data: { costMinor: 118_000 } });
  const atErs = await extras.costs(fx.storeId, fx.ers.id);
  assert.equal(atErs.get(fx.dino.id), 128_000);
  assert.equal(atErs.get(fx.jas.id), 118_000);
  // The main list (no location) and a shelf with no cost of its own keep the product's cost.
  const main = await extras.costs(fx.storeId, null);
  assert.equal(main.get(fx.dino.id), 125_000);
  assert.equal(main.has(fx.jas.id), false);
  assert.equal((await extras.costs(fx.storeId, fx.main.id)).get(fx.dino.id), 125_000);
  // A consignment store sells the main store's rice: its sales are measured against the main store's cost.
  await prisma.warehouse.update({ where: { id: fx.ers.id }, data: { consignment: true } });
  assert.equal((await extras.costs(fx.storeId, fx.ers.id)).get(fx.dino.id), 125_000);
  // Another store's costs are never in the answer.
  const other = await fixture();
  assert.equal((await extras.costs(other.storeId, null)).has(fx.dino.id), false);
});

test("only the per-kilo items are kept off the Page", async () => {
  const fx = await fixture();
  assert.deepEqual([...(await extras.kiloIds(fx.storeId))], [fx.kilo.id]);
});

test("a hub order goes under its customer: named by the hub, else found by mobile number, else made", async () => {
  const fx = await fixture();
  const other = await fixture();
  const info = (over: Record<string, unknown> = {}) => ({ customerName: "  Maria   Santos ", customerPhone: mobile(), address: "Purok 1, Bauan", repriced: [], ...over });

  // 1. The hub names this store's own customer.
  const known = await prisma.customer.create({ data: { name: "Maria Santos", phone: mobile(), email: null, passwordHash: null } });
  customerIds.push(known.id);
  const sc = await prisma.storeCustomer.create({ data: { storeId: fx.storeId, customerId: known.id } });
  const a = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }]);
  await extras.afterPlace(fx.storeId, a.orderNumber, info({ customerRef: sc.id }));
  assert.equal((await fx.read(a.id)).storeCustomerId, sc.id);

  // 2. No name from the hub, the same mobile number typed another way: the same customer, no double.
  const b = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }]);
  await extras.afterPlace(fx.storeId, b.orderNumber, info({ customerPhone: `+63 ${known.phone!.slice(1, 4)} ${known.phone!.slice(4)}` }));
  assert.equal((await fx.read(b.id)).storeCustomerId, sc.id);

  // 3. Another store's reference is not this store's customer; the person is known only at the other store: they
  //    join this store as the same person.
  const far = await prisma.customer.create({ data: { name: "Ana Cruz", phone: mobile(), email: null, passwordHash: null } });
  customerIds.push(far.id);
  const farSc = await prisma.storeCustomer.create({ data: { storeId: other.storeId, customerId: far.id } });
  const c = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }]);
  await extras.afterPlace(fx.storeId, c.orderNumber, info({ customerRef: farSc.id, customerName: "Ana Cruz", customerPhone: far.phone }));
  const joined = await prisma.storeCustomer.findFirstOrThrow({ where: { storeId: fx.storeId, customerId: far.id } });
  assert.equal((await fx.read(c.id)).storeCustomerId, joined.id);
  assert.equal(joined.addedVia, "ONLINE");
  assert.equal(joined.addedAtId, fx.ers.id, "added at the store the order sells from");

  // 4. Nobody has this number: a new customer, with the name tidied.
  const phone = mobile();
  const d = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }]);
  await extras.afterPlace(fx.storeId, d.orderNumber, info({ customerPhone: phone }));
  const made = await prisma.storeCustomer.findUniqueOrThrow({ where: { id: (await fx.read(d.id)).storeCustomerId! }, include: { customer: true } });
  assert.equal(made.customer.name, "Maria Santos");
  assert.equal(made.customer.phone, phone);
  assert.equal(made.customer.address, "Purok 1, Bauan");
  // Asked again (the hub offered the order twice): still one customer.
  await extras.afterPlace(fx.storeId, d.orderNumber, info({ customerPhone: phone }));
  assert.equal(await prisma.customer.count({ where: { phone } }), 1);

  // 5. Staff already put the order under someone: left alone. And no usable number: it stays a guest order.
  const e = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }], { storeCustomerId: sc.id });
  await extras.afterPlace(fx.storeId, e.orderNumber, info());
  assert.equal((await fx.read(e.id)).storeCustomerId, sc.id);
  const f = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }]);
  await extras.afterPlace(fx.storeId, f.orderNumber, info({ customerPhone: "none" }));
  assert.equal((await fx.read(f.id)).storeCustomerId, null);
  // An order that is not from the hub is never touched.
  const g = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }], { source: "pos" });
  await extras.afterPlace(fx.storeId, g.orderNumber, info());
  assert.equal((await fx.read(g.id)).storeCustomerId, null);
});

test("a line the hub sold at another price is marked as a changed price, with why and who, once", async () => {
  const fx = await fixture();
  const o = await fx.order([{ p: fx.dino, quantity: 2, price: 140_000 }, { p: fx.jas, quantity: 1, price: 140_000 }]);
  const info = { customerName: "Maria Santos", customerPhone: "none", repriced: [{ productId: fx.dino.id, catalogUnitPriceMinor: 150_000 }] };
  await extras.afterPlace(fx.storeId, o.orderNumber, { ...info, priceReason: "Suki, pays cash", priceBy: "owner" });
  const [dino, jas] = (await fx.read(o.id)).items;
  assert.equal(dino?.priceOverridden, true);
  assert.equal(dino?.priceOverrideReason, "Suki, pays cash (owner, SE Corp Hub)");
  assert.equal(dino?.catalogUnitPriceMinor, 150_000);
  assert.ok(dino?.priceOverriddenAt);
  assert.equal(jas?.priceOverridden, false, "sold at our own price: not a changed price");
  // Offered again without the reason: what is already written stays.
  await extras.afterPlace(fx.storeId, o.orderNumber, info);
  assert.equal((await fx.read(o.id)).items[0]?.priceOverrideReason, "Suki, pays cash (owner, SE Corp Hub)");
  // With no reason from the hub (a wholesale price, or our price changed in between): plain words.
  const p = await fx.order([{ p: fx.dino, quantity: 10, price: 145_000 }]);
  await extras.afterPlace(fx.storeId, p.orderNumber, info);
  assert.equal((await fx.read(p.id)).items[0]?.priceOverrideReason, "Price given on the Page (SE Corp Hub)");
});

test("a price change from the hub is done as on Orders → Change items, and the other lines keep their price", async () => {
  const fx = await fixture();
  // Jasmine was sold at 1,350 on the Page while our price is 1,400; nobody marked it (an order from before).
  const o = await fx.order([{ p: fx.dino, quantity: 2, price: 150_000 }, { p: fx.jas, quantity: 1, price: 135_000 }]);
  const ask = (items: { sku?: string; name?: string; unitPriceMinor: number }[], orderNumber = o.orderNumber) =>
    extras.change(fx.storeId, { orderNumber, items, reason: "Suki price", by: "lea", role: "manager" });

  assert.equal(await ask([{ sku: fx.dino.sku, name: "An old name", unitPriceMinor: 142_000 }]), null);
  const after1 = await fx.read(o.id);
  const [dino, jas] = after1.items;
  assert.equal(dino?.unitPriceMinor, 142_000);
  assert.equal(dino?.priceOverridden, true);
  assert.equal(dino?.priceOverrideReason, "Suki price (lea, SE Corp Hub)");
  assert.equal(dino?.catalogUnitPriceMinor, 150_000);
  assert.equal(jas?.unitPriceMinor, 135_000, "not put back to today's list price");
  assert.equal(jas?.priceOverrideReason, "Price given on the Page (SE Corp Hub)");
  assert.equal(after1.totalMinor, 2 * 142_000 + 135_000);

  // The same ask again (the answer was lost on the way): nothing to do, and nothing changes.
  assert.equal(await ask([{ sku: fx.dino.sku, unitPriceMinor: 142_000 }]), null);
  assert.equal((await fx.read(o.id)).updatedAt.getTime(), after1.updatedAt.getTime());

  // Why not, in words the hub shows.
  assert.equal(await ask([{ name: "Malagkit 25kg", unitPriceMinor: 100_000 }]), '"Malagkit 25kg" is not on this order in Sam Store now');
  assert.equal(await ask([{ sku: fx.dino.sku, unitPriceMinor: 140_000 }], "NO-SUCH-ORDER"), "Sam Store has no such order from the hub");
  await prisma.order.update({ where: { id: o.id }, data: { status: "COMPLETED" } });
  assert.match((await ask([{ sku: fx.dino.sku, unitPriceMinor: 140_000 }])) ?? "", /Cannot edit an order in COMPLETED/);
  // Never an order that did not come from the hub.
  const pos = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }], { source: "pos" });
  assert.equal(await ask([{ sku: fx.dino.sku, unitPriceMinor: 140_000 }], pos.orderNumber), "Sam Store has no such order from the hub");
});

test("selling days: sales, cost, expenses and profit from the sales book, for the store and each location", async () => {
  const fx = await fixture();
  const now = new Date();
  const today = manilaDate(now);
  // A hub sale at Extra Rice Store with its cost frozen; a counter sale at the main store of an item with no cost.
  await fx.order([{ p: fx.dino, quantity: 2, price: 150_000, cost: 120_000 }], { status: "DELIVERED", occurredAt: now });
  await fx.order([{ p: fx.jas, quantity: 3, price: 140_000 }], { status: "COMPLETED", source: "pos", occurredAt: now, sellingLocationId: fx.main.id });
  // Not sold yet: counts nowhere.
  await fx.order([{ p: fx.dino, quantity: 5, price: 150_000 }]);
  await prisma.expense.createMany({
    data: [
      { storeId: fx.storeId, category: "transport", amountMinor: 20_000, spentAt: now, locationId: fx.ers.id },
      { storeId: fx.storeId, category: "rent", amountMinor: 50_000, spentAt: now },
      { storeId: fx.storeId, category: "other", amountMinor: 99_000, spentAt: now, voidedAt: now },
    ],
  });
  const days = await extras.days(fx.storeId, 3, now);
  assert.equal(days.filter((d) => d.location === "").length, 3, "every day has a row for the whole store, also a day with no sale");
  const of = (location: string) => days.find((d) => d.day === today && d.location === location);
  // The split for the hub's Sales numbers is checked on its own (its order follows the book's).
  const bare = (location: string) => {
    const rest: Partial<HubDay> = { ...of(location) };
    delete rest.parts;
    return rest;
  };
  const parts = (location: string) =>
    [...(of(location)?.parts ?? [])].sort((a, b) => `${a.kind} ${a.name}`.localeCompare(`${b.kind} ${b.name}`));
  assert.deepEqual(bare(""), {
    day: today, location: "", salesMinor: 300_000 + 420_000, costMinor: 240_000, expensesMinor: 70_000, profitMinor: 720_000 - 240_000 - 70_000,
    orders: 2, noCostUnits: 3, hubSalesMinor: 300_000, hubOrders: 1,
  });
  assert.deepEqual(bare("S2"), { day: today, location: "S2", salesMinor: 300_000, costMinor: 240_000, expensesMinor: 20_000, profitMinor: 40_000, orders: 1, noCostUnits: 0, hubSalesMinor: 300_000, hubOrders: 1 });
  assert.deepEqual(bare("S1"), { day: today, location: "S1", salesMinor: 420_000, costMinor: 0, expensesMinor: 0, profitMinor: 420_000, orders: 1, noCostUnits: 3, hubSalesMinor: 0, hubOrders: 0 });
  // By way of selling (the hub's own order says "hub": the hub knows how it was sold) and by item, with its cost.
  assert.deepEqual(parts(""), [
    { kind: "channel", name: "counter", salesMinor: 420_000, costMinor: 0 },
    { kind: "channel", name: "hub", salesMinor: 300_000, costMinor: 0 },
    { kind: "rice", name: "Dinorado 25kg", salesMinor: 300_000, costMinor: 240_000 },
    { kind: "rice", name: "Jasmine 25kg", salesMinor: 420_000, costMinor: 0 },
  ]);
  assert.deepEqual(parts("S2"), [
    { kind: "channel", name: "hub", salesMinor: 300_000, costMinor: 0 },
    { kind: "rice", name: "Dinorado 25kg", salesMinor: 300_000, costMinor: 240_000 },
  ]);
  assert.deepEqual(days.find((d) => d.day !== today && d.location === "")?.parts, [], "a day with no sale has no parts");
  assert.equal(days[0]?.day, today, "today first");
});

test("a day's kinds of rice add up to its sales after a discount, and a sale taken back that day is no order", async () => {
  const fx = await fixture();
  const now = new Date();
  // ₱4,200 of Jasmine and ₱1,500 of Dinorado, with ₱570 off by a promo code.
  await fx.order([{ p: fx.jas, quantity: 3, price: 140_000, cost: 100_000 }, { p: fx.dino, quantity: 1, price: 150_000, cost: 120_000 }], {
    status: "COMPLETED", source: "pos", occurredAt: now, discountMinor: 57_000, discountParts: [{ kind: "code", name: "Promo SUKI10", amountMinor: 57_000 }], totalMinor: 513_000,
  });
  const undone = await fx.order([{ p: fx.jas, quantity: 1, price: 140_000 }], { status: "CANCELLED", occurredAt: now });
  await prisma.orderStatusHistory.create({ data: { storeId: fx.storeId, orderId: undone.id, fromStatus: "COMPLETED", toStatus: "CANCELLED", actorType: "pos_refund", createdAt: now } });
  const day = (await extras.days(fx.storeId, 1, now)).find((d) => d.location === "S2")!;
  assert.deepEqual([day.salesMinor, day.orders, day.hubOrders], [513_000, 1, 0]);
  const rice = (day.parts ?? []).filter((p) => p.kind === "rice").sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(rice.map((p) => [p.name, p.salesMinor]), [["Dinorado 25kg", 135_000], ["Jasmine 25kg", 378_000]]);
});

test("the hub hears which rice an open order holds on another shelf, and nothing once it has left", async () => {
  const fx = await fixture();
  // Sold from S1 (Bogs and Lucy): 6 held on its own shelf, 4 on S2's.
  const a = await fx.order([{ p: fx.dino, quantity: 10, price: 150_000 }], { sellingLocationId: fx.main.id });
  const hold = (warehouseId: string, delta: number, type = "RESERVE") =>
    prisma.stockMovement.create({ data: { storeId: fx.storeId, productId: fx.dino.id, warehouseId, delta, type, orderId: a.id, createdBy: "checkout" } });
  await hold(fx.main.id, 6);
  await hold(fx.ers.id, 4);
  // One with no selling location is left out; one that has gone out says "nothing to pick up".
  const b = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }], { sellingLocationId: null });
  const c = await fx.order([{ p: fx.dino, quantity: 1, price: 150_000 }], { status: "OUT_FOR_DELIVERY" });
  const got = await hubShelves(prisma, fx.storeId, [a, b, c]);
  assert.deepEqual(got.get(a.id), [{ location: "S2", name: "Extra Rice Store", items: [{ name: "Dinorado 25kg", quantity: 4 }] }]);
  assert.equal(got.has(b.id), false);
  assert.deepEqual(got.get(c.id), []);
  // Let go of S2's sacks: nothing away any more.
  await hold(fx.ers.id, 4, "RELEASE_RESERVATION");
  assert.deepEqual((await hubShelves(prisma, fx.storeId, [a])).get(a.id), []);
});

test("what else the hub knows of an item: held back here, the owner's lowest price, the sack size, who changed the price", async () => {
  const fx = await fixture();
  const other = await fixture();
  const where = (p: { id: string }) => ({ where: { id: p.id } });
  await prisma.product.update({ ...where(fx.dino), data: { floorPriceMinor: 135_000, stockBaseUnit: "g", stockBaseQuantity: 25_000 } });
  await prisma.product.update({ ...where(fx.jas), data: { reviewStatus: "FOR_REVIEW" } });
  await prisma.productHiddenAt.create({ data: { storeId: fx.storeId, productId: fx.dino.id, warehouseId: fx.main.id } });
  const at = (loc: string | null) => extras.about(fx.storeId, loc);
  // Hidden at the main store only: the Page that sells from the other store still offers it.
  assert.deepEqual((await at(fx.ers.id)).get(fx.dino.id), { floorMinor: 135_000, grams: 25_000 });
  assert.equal((await at(fx.main.id)).get(fx.dino.id)?.held, "hidden");
  assert.equal((await at(null)).get(fx.dino.id)?.held, "hidden", "no location named: the main store sells");
  assert.equal((await at(fx.ers.id)).get(fx.jas.id)?.held, "review", "an item for review is held at every store");
  assert.equal((await at(fx.ers.id)).has(fx.kilo.id), false, "nothing to say: left out, and one gram is not a sack size");
  assert.equal([...(await at(fx.ers.id)).keys()].includes(other.dino.id), false, "never another store's items");
  // The main price changed twice, once long ago: the last change is the one told.
  const user = await prisma.user.create({ data: { name: "Lucy", passwordHash: "x", phone: mobile() } });
  const change = (newMinor: number, reason: string, days: number) =>
    prisma.priceHistory.create({ data: { storeId: fx.storeId, productId: fx.dino.id, field: "PRICE", oldMinor: 1, newMinor, reason, changedById: user.id, createdAt: new Date(Date.now() - days * 86_400_000) } });
  await change(148_000, "Too old to tell", 30);
  assert.equal((await at(fx.ers.id)).get(fx.dino.id)?.priced, undefined);
  await change(149_000, "First try", 2);
  await change(150_000, "New delivery price", 1);
  assert.deepEqual((await at(fx.ers.id)).get(fx.dino.id)?.priced, { minor: 150_000, why: "New delivery price", by: "Lucy" });
  // A price of the store's own is the one its Page sells at, so it is the one told about.
  await prisma.locationPrice.create({ data: { storeId: fx.storeId, productId: fx.dino.id, warehouseId: fx.ers.id, priceMinor: 146_000, updatedBy: user.id } });
  assert.deepEqual((await at(fx.ers.id)).get(fx.dino.id)?.priced, { minor: 146_000, why: "", by: "Lucy" });
  assert.equal((await at(null)).get(fx.dino.id)?.priced?.minor, 150_000);
  await prisma.user.delete({ where: { id: user.id } });
});

test("a line sold at one of the hub's price levels says so, and an edit of the order leaves it alone", async () => {
  const fx = await fixture();
  const o = await fx.order([{ p: fx.dino, quantity: 10, price: 140_000 }, { p: fx.jas, quantity: 1, price: 139_000 }]);
  await extras.afterPlace(fx.storeId, o.orderNumber, {
    customerName: "Maria Santos", customerPhone: mobile(),
    repriced: [{ productId: fx.dino.id, catalogUnitPriceMinor: 150_000, level: "Wholesale" }, { productId: fx.jas.id, catalogUnitPriceMinor: 140_000 }],
  });
  const [dino, jas] = (await fx.read(o.id)).items;
  assert.deepEqual([dino!.priceOverridden, dino!.priceOverrideReason, dino!.catalogUnitPriceMinor], [true, "Wholesale price (SE Corp Hub)", 150_000]);
  assert.equal(pagePriceLevel(dino!.priceOverrideReason), "Wholesale price");
  assert.equal(jas!.priceOverrideReason, "Price given on the Page (SE Corp Hub)");
  assert.equal(pagePriceLevel(jas!.priceOverrideReason), null);
  // The hub changes the other line's price: the wholesale line keeps its price and its name.
  assert.equal(await extras.change(fx.storeId, { orderNumber: o.orderNumber, items: [{ sku: fx.jas.sku, unitPriceMinor: 135_000 }], reason: "Damaged sack", by: "lucy", role: "owner" }), null);
  const after = (await fx.read(o.id)).items;
  assert.deepEqual([after[0]!.unitPriceMinor, after[0]!.priceOverrideReason], [140_000, "Wholesale price (SE Corp Hub)"]);
  assert.match(after[1]!.priceOverrideReason ?? "", /^Damaged sack/);
});
