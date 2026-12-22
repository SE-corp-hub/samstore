// A Page order whose lines are changed here, against the real DB (hub-promo-check.ts, order-admin.service.ts):
//   * the hub is asked with the lines as they are now, and what should differ is kept on the order, never applied;
//   * the owner or a manager applies the new amounts or keeps the old ones, and the order's history says so;
//   * a free item holds its stock through a change and gives it back when it is taken off;
//   * an order paid at the counter keeps the discount it came with, and the Sales book lists it by name;
//   * another store never sees, asks or decides an order that is not its own.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../persistence/prisma-repositories.js";
import { OrderAdminService } from "../admin/order-admin.service.js";
import { RegisterService } from "../registers/register.service.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { PosService } from "../pos/pos.service.js";
import { bookPromos, salesBook } from "../reports/sales-book.js";
import { dayRange, manilaDate } from "../domain/reports.js";
import { pagePriceReason } from "../domain/page-price.js";
import { discountPartsOf } from "../domain/order-discounts.js";
import { moveOrderReservation } from "../domain/stock-settlement.js";
import { hubPriceReason } from "./hub-extras.js";
import { type AskHub, checkPromos, decidePromos, type HubCheckAnswer, type HubCheckAsk, type PromoCheck, readPromoCheck } from "./hub-promo-check.js";

const run = `HPC${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
let seq = 0;

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where });
    await prisma.outboxEvent.deleteMany({ where });
    await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.payment.deleteMany({ where });
    await prisma.stockMovement.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where });
    await prisma.orderItem.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.registerSession.deleteMany({ where });
    await prisma.register.deleteMany({ where });
    const mine = (await prisma.storeCustomer.findMany({ where, select: { customerId: true } })).map((m) => m.customerId);
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.customer.deleteMany({ where: { id: { in: mine } } });
    await prisma.stockLevel.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  await prisma.$disconnect();
});

const admin = new OrderAdminService();
const replace = admin.replaceOrderItems.bind(admin);
const CODE = (amountMinor: number) => ({ kind: "code" as const, name: "Rice Week (RICEWEEK)", amountMinor });
const boss = { id: "u-owner", role: "OWNER" };
const msg = (r: unknown) => JSON.stringify((r as { error?: unknown }).error ?? r);

/** A store with 50 sacks and 20 small packs, and a Page order of 10 sacks at the Wholesale price, ₱500 off by a code, one pack free. */
async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Promo check ${seq}` } });
  storeIds.push(store.id);
  const storeId = store.id;
  const shop = await prisma.warehouse.create({ data: { storeId, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const dino = await prisma.product.create({ data: { storeId, sku: `${run}-${seq}-D25`, name: "Dinorado 25kg", priceMinor: 145_000, costMinor: 125_000 } });
  const jas = await prisma.product.create({ data: { storeId, sku: `${run}-${seq}-J5`, name: "Jasmine 5kg", priceMinor: 32_000, costMinor: 28_000 } });
  await prisma.stockLevel.createMany({ data: [{ p: dino, n: 50 }, { p: jas, n: 20 }].map(({ p, n }) => ({ storeId, productId: p.id, warehouseId: shop.id, quantityOnHand: n })) });
  const o = await prisma.order.create({
    data: {
      orderNumber: `${run}-${seq}`, storeId, status: "CONFIRMED", source: "hub", currencyCode: "PHP", subtotalMinor: 1_400_000, discountMinor: 50_000, discountParts: [CODE(50_000)], totalMinor: 1_350_000,
      snapshot: {}, idempotencyKey: `${run}-${seq}`, cartToken: "", customerName: "Maria Santos", customerPhone: "0917 000 0000", deliveryAddressLine1: "", sellingLocationId: shop.id,
    },
  });
  const line = { storeId, orderId: o.id };
  await prisma.orderItem.create({ data: { ...line, productId: dino.id, productName: dino.name, sku: dino.sku, unitPriceMinor: 140_000, quantity: 10, lineTotalMinor: 1_400_000, priceOverridden: true, priceOverrideReason: pagePriceReason("Wholesale"), catalogUnitPriceMinor: 145_000 } });
  await prisma.orderItem.create({ data: { ...line, productId: jas.id, productName: jas.name, sku: jas.sku, unitPriceMinor: 0, quantity: 1, lineTotalMinor: 0, giftNote: "Free for a new customer" } });
  await prisma.$transaction((tx) => moveOrderReservation(tx, { id: o.id, storeId }, [{ productId: dino.id, quantity: 10 }, { productId: jas.id, quantity: 1 }], "test"));
  const read = () => prisma.order.findUniqueOrThrow({ where: { id: o.id }, include: { items: { orderBy: { productName: "asc" } } } });
  const shelf = async (p: { id: string }) => {
    const s = await prisma.stockLevel.findFirstOrThrow({ where: { storeId, productId: p.id } });
    return [s.quantityOnHand, s.quantityReserved];
  };
  const reasons = async () => (await prisma.orderStatusHistory.findMany({ where: { orderId: o.id }, orderBy: { createdAt: "asc" } })).map((h) => h.reason);
  /** Orders → Change items: the sacks at the price they had. */
  const change = async (quantity: number, over: Record<string, unknown> = {}) => {
    const r = await replace(storeId, o.id, [{ productId: dino.id, quantity, unitPriceMinorOverride: 140_000, priceOverrideReason: pagePriceReason("Wholesale"), ...over }], "u-staff", "STAFF");
    assert.ok(r.ok, msg(r));
  };
  const answer = (over: Partial<HubCheckAnswer> = {}): HubCheckAnswer => ({
    level: "Retail", items: [{ sku: dino.sku, name: dino.name, unitPriceMinor: 145_000 }], discounts: [CODE(10_000)], why: ["The Wholesale price starts at 5 sacks. This order has 2 sacks now."], ...over,
  });
  return { storeId, slug: store.slug, shop, dino, jas, id: o.id, orderNumber: o.orderNumber, read, shelf, reasons, change, answer };
}
const says = (a: HubCheckAnswer | null, asked: HubCheckAsk[] = []): AskHub => async (ask) => (asked.push(ask), a);

test("cut from ten sacks to two: the order keeps its amounts and says what they should be; applying them changes both", async () => {
  const fx = await fixture();
  await fx.change(2);
  let o = await fx.read();
  assert.deepEqual([o.totalMinor, o.discountMinor], [2 * 140_000 - 50_000, 50_000], "nothing is changed by itself");
  const asked: HubCheckAsk[] = [];
  const check = await checkPromos(prisma, says(fx.answer(), asked), fx.storeId, fx.id);
  assert.deepEqual(asked, [{ store: fx.slug, orderNumber: fx.orderNumber, items: [{ sku: fx.dino.sku, name: "Dinorado 25kg", quantity: 2, unitPriceMinor: 140_000, from: "page" }] }], "the free item is not asked about");
  assert.equal(check?.state, "differs");
  assert.deepEqual([check?.was.totalMinor, check?.now.totalMinor], [230_000, 2 * 145_000 - 10_000]);
  o = await fx.read();
  assert.deepEqual(readPromoCheck(o.promoCheck)?.now.discounts, [CODE(10_000)]);

  const done = await decidePromos(prisma, replace, fx.storeId, fx.id, "apply", boss);
  assert.ok(done.ok, msg(done));
  o = await fx.read();
  assert.deepEqual([o.totalMinor, o.discountMinor, o.discountParts, o.promoCheck], [280_000, 10_000, [CODE(10_000)], null]);
  assert.deepEqual(o.items.map((i) => [i.productName, i.quantity, i.unitPriceMinor, i.giftNote]), [["Dinorado 25kg", 2, 145_000, null], ["Jasmine 5kg", 1, 0, "Free for a new customer"]]);
  assert.equal((await fx.reasons()).at(-1), "prices and discounts updated for the changed order");
  const again = await decidePromos(prisma, replace, fx.storeId, fx.id, "keep", boss);
  assert.match(msg(again), /already decided/);
});

test("keeping the old amounts clears the warning, once, and the history says so", async () => {
  const fx = await fixture();
  await fx.change(2);
  await checkPromos(prisma, says(fx.answer()), fx.storeId, fx.id);
  assert.ok((await decidePromos(prisma, replace, fx.storeId, fx.id, "keep", boss)).ok);
  const o = await fx.read();
  assert.deepEqual([o.promoCheck, o.totalMinor], [null, 230_000]);
  assert.equal((await fx.reasons()).at(-1), "kept the old prices and discounts");
});

test("a warning about lines that were changed again is not applied; a new change clears it", async () => {
  const fx = await fixture();
  await fx.change(2);
  await checkPromos(prisma, says(fx.answer()), fx.storeId, fx.id);
  // Changed behind the screen's back (the lines only): the amounts on the warning no longer fit.
  await prisma.orderItem.updateMany({ where: { orderId: fx.id, productId: fx.dino.id }, data: { quantity: 3 } });
  assert.match(msg(await decidePromos(prisma, replace, fx.storeId, fx.id, "apply", boss)), /changed again/);
  await prisma.orderItem.updateMany({ where: { orderId: fx.id, productId: fx.dino.id }, data: { quantity: 2 } });
  await fx.change(9);
  assert.equal((await fx.read()).promoCheck, null);
  assert.equal(await checkPromos(prisma, says(fx.answer({ level: "Wholesale", items: [{ sku: fx.dino.sku, name: "x", unitPriceMinor: 140_000 }], discounts: [CODE(50_000)], why: [] })), fx.storeId, fx.id), null, "all as it should be: no warning");
});

test("the hub cannot answer: staff check by hand, but only when a discount or a Wholesale price is on the order", async () => {
  const fx = await fixture();
  await fx.change(2);
  const down: AskHub = async () => { throw new Error("offline"); };
  const check = (await checkPromos(prisma, down, fx.storeId, fx.id)) as PromoCheck;
  assert.equal(check.state, "unknown");
  assert.match(msg(await decidePromos(prisma, replace, fx.storeId, fx.id, "apply", boss)), /Check again/, "there is nothing to apply");
  // A price someone typed is not the hub's to change, and with no discount there is nothing to worry about.
  await fx.change(2, { unitPriceMinorOverride: 138_000, priceOverrideReason: "Damaged sack" });
  await prisma.order.update({ where: { id: fx.id }, data: { discountMinor: 0, discountParts: [] } });
  const asked: HubCheckAsk[] = [];
  assert.equal(await checkPromos(prisma, says(null, asked), fx.storeId, fx.id), null);
  assert.equal(asked[0]?.items[0]?.from, "typed");
  // The Page's own price, and this store's own price.
  await fx.change(2, { priceOverrideReason: hubPriceReason(undefined, undefined) });
  await checkPromos(prisma, says(null, asked), fx.storeId, fx.id);
  await fx.change(2, { unitPriceMinorOverride: undefined, priceOverrideReason: undefined });
  await checkPromos(prisma, says(null, asked), fx.storeId, fx.id);
  assert.deepEqual(asked.slice(1).map((a) => a.items[0]?.from), ["page", "store"]);
});

test("weighed rice goes as kilos with its own amount, and keeps it whatever the hub says", async () => {
  const fx = await fixture();
  await prisma.orderItem.create({ data: { storeId: fx.storeId, orderId: fx.id, productId: fx.jas.id, productName: "Loose Dinorado", sku: "LOOSE", unitPriceMinor: 6_200, quantity: 2_500, grams: 2_500, lineTotalMinor: 15_500, soldBy: "KILO" } });
  const asked: HubCheckAsk[] = [];
  const check = await checkPromos(prisma, says(fx.answer({ items: [{ sku: fx.dino.sku, name: "x", unitPriceMinor: 145_000 }, { sku: "LOOSE", name: "x", unitPriceMinor: 15_500 }] }), asked), fx.storeId, fx.id);
  assert.deepEqual(asked[0]?.items[1], { sku: "LOOSE", name: "Loose Dinorado", quantity: 1, unitPriceMinor: 15_500, from: "typed", kilos: 2.5 });
  assert.deepEqual(check?.lines.map((l) => l.nowMinor), [145_000, 6_200]);
  assert.equal(check?.now.totalMinor, 10 * 145_000 + 15_500 - 10_000);
});

test("a free item is on the hold like the rest, stays through a change, and gives its stock back when taken off", async () => {
  const fx = await fixture();
  assert.deepEqual([await fx.shelf(fx.dino), await fx.shelf(fx.jas)], [[50, 10], [20, 1]]);
  await fx.change(2);
  assert.deepEqual([await fx.shelf(fx.dino), await fx.shelf(fx.jas)], [[50, 2], [20, 1]]);
  // The same item is also bought: the free one is held on top of it.
  const both = await replace(fx.storeId, fx.id, [{ productId: fx.jas.id, quantity: 3 }], "u", "STAFF");
  assert.ok(both.ok, msg(both));
  assert.deepEqual(await fx.shelf(fx.jas), [20, 4]);
  const most = await replace(fx.storeId, fx.id, [{ productId: fx.jas.id, quantity: 20 }], "u", "STAFF");
  assert.match(msg(most), /Only 19 in stock/, "one of the twenty is the free one");
  const off = await replace(fx.storeId, fx.id, [{ productId: fx.jas.id, quantity: 3 }], "u", "STAFF", { dropGifts: true });
  assert.ok(off.ok, msg(off));
  assert.deepEqual(await fx.shelf(fx.jas), [20, 3]);
  assert.equal((await fx.read()).items.filter((i) => i.giftNote).length, 0);
  assert.equal((await fx.reasons()).at(-1), "items edited, free item taken off");
});

test("paid at the counter: the Page's discount stays on the order, the free item leaves the shelf, and the report lists it by name", async () => {
  const fx = await fixture();
  const pos = new PosService(new LoyaltyService(), new RegisterService());
  const register = await prisma.register.create({ data: { storeId: fx.storeId, name: "Counter" } });
  await prisma.registerSession.create({ data: { storeId: fx.storeId, registerId: register.id, openedBy: "u-owner" } });
  const paid = await pos.completeHold(fx.storeId, "u-owner", fx.id, { paymentMethod: "cash", tenderMinor: 1_350_000 } as Parameters<PosService["completeHold"]>[3]);
  assert.ok(paid.ok, msg(paid));
  const o = await fx.read();
  assert.deepEqual([o.status, o.totalMinor, o.discountMinor, discountPartsOf(o)], ["COMPLETED", 1_350_000, 50_000, [CODE(50_000)]]);
  assert.deepEqual([await fx.shelf(fx.dino), await fx.shelf(fx.jas)], [[40, 0], [19, 0]]);
  const day = dayRange(manilaDate(new Date()));
  const book = await salesBook(prisma, fx.storeId, { gte: day.from, lt: day.to });
  assert.deepEqual(bookPromos(book.entries), [
    { name: "Rice Week (RICEWEEK)", sales: 1, amountMinor: 50_000 },
    { name: "Jasmine 5kg", sales: 1, amountMinor: 0, free: { quantity: 1, loose: false } },
  ]);
});

test("another store cannot ask about, or decide, an order that is not its own", async () => {
  const [fx, other] = [await fixture(), await fixture()];
  await fx.change(2);
  await checkPromos(prisma, says(fx.answer()), fx.storeId, fx.id);
  const asked: HubCheckAsk[] = [];
  assert.equal(await checkPromos(prisma, says(fx.answer(), asked), other.storeId, fx.id), null);
  assert.deepEqual(asked, []);
  for (const action of ["apply", "keep"] as const) assert.match(msg(await decidePromos(prisma, replace, other.storeId, fx.id, action, boss)), /not found/i);
  assert.equal(readPromoCheck((await fx.read()).promoCheck)?.state, "differs", "the warning is still there");
  // An order that did not come from a Page is never asked about.
  await prisma.order.update({ where: { id: fx.id }, data: { source: "pos" } });
  assert.equal(await checkPromos(prisma, says(fx.answer(), asked), fx.storeId, fx.id), null);
  assert.deepEqual(asked, []);
});
