// Full store day test, 23 Dec 2026: money given back on returns.
//   * A sale with a promo code or the suki reward gave the full price back: ₱1,330 paid, ₱1,380 returned.
//   * A sale paid part cash, part GCash with one sack returned gave everything back again on a whole refund.
// The drawer, the sales book and the promos of the day must agree with what was really given.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "../persistence/prisma-repositories.js";
import { BentaService } from "../selling/benta.service.js";
import { PaymentsService } from "./payments.service.js";
import { TransferFlowService } from "../transfers/transfer-flow.service.js";
import { CashService } from "../cash/cash.service.js";
import { clearStoreActivity } from "../admin/clear-store-activity.js";
import { PeopleService, type Actor } from "../people/people.service.js";
import { bookPromos, bookTotals, salesBook } from "../reports/sales-book.js";
import { dayRange, manilaDate } from "../domain/reports.js";
import "../utang/utang.service.js"; // registers the REFUND approval handler (the money back)

const run = `retmoney${Date.now()}${Math.floor(Math.random() * 1000)}`;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
const PRICE = 138_000;
let storeId = "", s1 = "", sack = "", juan = "", owner: Actor;

before(async () => {
  storeId = (await prisma.store.create({ data: { slug: run, name: "Money back" } })).id;
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false } });
  s1 = (await prisma.warehouse.create({ data: { storeId, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } })).id;
  sack = (await prisma.product.create({ data: { storeId, sku: `${run}-J25`, name: "Jasmine 25 kg", priceMinor: PRICE, costMinor: 115_000, stockBaseUnit: "g", stockBaseQuantity: 25_000 } })).id;
  await prisma.stockLevel.create({ data: { storeId, productId: sack, warehouseId: s1, quantityOnHand: 100 } });
  const user = await prisma.user.create({ data: { email: `${run}@ret.test`, passwordHash: "x", name: "Lucy", role: "STORE_OWNER", pinHash: await bcrypt.hash("2468", 4) } });
  await prisma.userStore.create({ data: { userId: user.id, storeId, role: "OWNER" } });
  owner = { userId: user.id, role: "OWNER", homeLocationId: null };
  const customer = await prisma.customer.create({ data: { name: "Juan", phone: `+639${String(Date.now()).slice(-9)}` } });
  juan = (await prisma.storeCustomer.create({ data: { storeId, customerId: customer.id, creditApproved: true, creditUnlimited: true } })).id;
});

after(async () => {
  await clearStoreActivity(storeId, { apply: true });
  const where = { storeId };
  const people = await prisma.storeCustomer.findMany({ where, select: { customerId: true } });
  await prisma.auditLog.deleteMany({ where });
  await prisma.storeCustomer.deleteMany({ where });
  await prisma.customer.deleteMany({ where: { id: { in: people.map((p) => p.customerId) } } });
  await prisma.product.deleteMany({ where });
  await prisma.storeCounter.deleteMany({ where });
  await prisma.userStore.deleteMany({ where });
  await prisma.storeSettings.deleteMany({ where });
  await prisma.warehouse.deleteMany({ where });
  await prisma.store.delete({ where: { id: storeId } });
  await prisma.user.deleteMany({ where: { id: owner.userId } });
  await prisma.$disconnect();
});

type Pay = Parameters<BentaService["sell"]>[2]["payment"];
/** A sale of `quantity` sacks; `offMinor` = a promo code that came off it. */
async function sell(quantity: number, offMinor = 0, payment: Pay = { method: "cash" }) {
  const credit = payment?.method === "utang";
  const r = await new BentaService().sell(storeId, owner, {
    idempotencyKey: `tap-${randomBytes(8).toString("hex")}`, locationId: s1, lines: [{ productId: sack, quantity }], payment,
    ...(credit ? { customerId: juan, signatures: [{ signerKind: "CUSTOMER", signerName: "Juan", imagePng: PNG }] } : {}),
  });
  assert.ok(r.ok, JSON.stringify(r));
  const id = r.value.orderId;
  if (offMinor) {
    // As a promo code of SE Corp Hub leaves it: the lines keep their price, the discount is on the sale.
    await prisma.order.update({ where: { id }, data: { discountMinor: offMinor, discountParts: [{ kind: "code", name: "Promo RICE", amountMinor: offMinor }], totalMinor: quantity * PRICE - offMinor } });
    await prisma.payment.updateMany({ where: { orderId: id, type: "payment" }, data: { amountMinor: quantity * PRICE - offMinor } });
    if (credit) {
      await prisma.creditEntry.updateMany({ where: { orderId: id }, data: { amountMinor: quantity * PRICE - offMinor } });
      await prisma.storeCustomer.update({ where: { id: juan }, data: { creditBalanceMinor: { decrement: offMinor } } });
    }
  }
  return id;
}
async function giveBack(orderId: string, quantity = 1) {
  const r = await new TransferFlowService().createReturn(storeId, owner, { locationId: s1, productId: sack, quantity, condition: "GOOD", reason: "brought back", orderId, signatures: [{ signerKind: "STAFF", imagePng: PNG }] });
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok((await new PeopleService().decideApproval(storeId, r.value.approvalId, owner, { decision: "APPROVE", pin: "2468" })).ok);
}
/** What went back to the customer, by the way it was given. */
const rows = async (orderId: string) => {
  const by: Record<string, number> = {};
  for (const p of await prisma.payment.findMany({ where: { orderId, type: "refund" } })) by[p.method] = (by[p.method] ?? 0) + Math.abs(p.amountMinor);
  return by;
};
const debt = async () => (await prisma.storeCustomer.findUniqueOrThrow({ where: { id: juan } })).creditBalanceMinor;
const refundAll = async (id: string) => new PaymentsService().refundOrder(id, storeId, owner.userId, undefined, "all back");

test("a sale with a promo code gives back what was paid, sack by sack and to the last peso", async () => {
  const one = await sell(1, 5_000);
  await giveBack(one);
  assert.deepEqual(await rows(one), { cash: 133_000 }, "₱1,330 was paid (it gave ₱1,380)");

  const two = await sell(2, 10_000);
  await giveBack(two);
  assert.deepEqual(await rows(two), { cash: 133_000 });
  await giveBack(two);
  assert.deepEqual(await rows(two), { cash: 266_000 });
});

test("a credit sale with a discount: the debt goes to zero and no cash is handed out", async () => {
  const id = await sell(2, 27_600, { method: "utang" });
  assert.equal(await debt(), 248_400);
  await giveBack(id);
  assert.equal(await debt(), 124_200);
  await giveBack(id);
  assert.equal(await debt(), 0);
  assert.deepEqual(await rows(id), {}, "it handed out ₱276 in cash");
});

test("part cash, part GCash: a return comes out of the cash first, and a whole refund gives only the rest", async () => {
  const id = await sell(2, 0, { method: "split", tenders: [{ method: "cash", amountMinor: 100_000 }, { method: "gcash", amountMinor: 176_000, reference: "1234567890123" }] });
  await giveBack(id);
  assert.deepEqual(await rows(id), { cash: 100_000, gcash: 38_000 });
  assert.ok((await refundAll(id)).ok);
  assert.deepEqual(await rows(id), { cash: 100_000, gcash: 176_000 }, "never more than the ₱2,760 paid (it gave ₱4,140)");
});

test("the drawer, the sales and the promos of the day agree with the money really given back", async () => {
  const today = manilaDate(new Date());
  const { from, to } = dayRange(today);
  const book = await salesBook(prisma, storeId, { gte: from, lt: to }, { locationId: s1 });
  const t = bookTotals(book.entries, book.splits);
  const drawer = await new CashService().day(storeId, owner, { locationId: s1, date: today });
  assert.ok(drawer.ok, JSON.stringify(drawer));
  // Every sale so far came back whole, so nothing is left anywhere.
  assert.deepEqual([t.totalMinor, t.cashMinor, t.gcashMinor, t.creditMinor, t.otherMinor], [0, 0, 0, 0, 0]);
  assert.equal(drawer.value.cash.inMinor, drawer.value.cash.givenBackMinor);
  assert.equal(bookPromos(book.entries).find((p) => p.name === "Promo RICE")?.amountMinor, 0, "the discount went back with the rice");
});

test("a return of a split sale from before this fix (written as 'split') counts on a whole refund", async () => {
  const old = await sell(2, 0, { method: "split", tenders: [{ method: "cash", amountMinor: 100_000 }, { method: "gcash", amountMinor: 176_000, reference: "1234567890124" }] });
  await prisma.payment.create({ data: { storeId, orderId: old, method: "split", amountMinor: PRICE, type: "refund", status: "pending" } });
  assert.ok((await refundAll(old)).ok);
  assert.deepEqual(await rows(old), { split: 138_000, gcash: 138_000 });
});

test("a credit sale already paid off: a return gives cash, and cancelling the sale after it gives only the rest", async () => {
  const id = await sell(2, 0, { method: "utang" });
  await prisma.storeCustomer.update({ where: { id: juan }, data: { creditBalanceMinor: 0 } }); // the customer paid it all
  await giveBack(id);
  assert.deepEqual(await rows(id), { cash: 138_000 });
  assert.ok((await new PaymentsService().voidOrder(id, storeId, owner.userId, "all back")).ok);
  assert.deepEqual(await rows(id), { cash: 276_000 }, "it gave ₱4,140");
  assert.equal(await debt(), 0);
});

test("a delivery paid short: a return takes the debt off first, then gives cash; the last sack settles both", async () => {
  const id = await sell(2);
  // ₱2,260 was handed over at the door and ₱500 went on the customer's credit, under this order.
  await prisma.payment.updateMany({ where: { orderId: id }, data: { amountMinor: 226_000 } });
  await prisma.order.update({ where: { id }, data: { paymentMethod: "cod", storeCustomerId: juan } });
  await prisma.creditEntry.create({ data: { storeId, storeCustomerId: juan, orderId: id, type: "purchase", amountMinor: 50_000 } });
  await prisma.storeCustomer.update({ where: { id: juan }, data: { creditBalanceMinor: 80_000 } }); // ₱300 more is from another sale
  const { from, to } = dayRange(manilaDate(new Date()));
  const reported = async () => {
    const book = await salesBook(prisma, storeId, { gte: from, lt: to });
    const t = bookTotals(book.entries.filter((e) => e.orderId === id), book.splits);
    return [t.totalMinor, t.cashMinor, t.creditMinor];
  };
  assert.deepEqual(await reported(), [276_000, 226_000, 50_000], "the report counts only the cash that was handed over");
  await giveBack(id);
  assert.deepEqual([await debt(), await rows(id), await reported()], [30_000, { cash: 88_000 }, [138_000, 138_000, 0]]);
  await giveBack(id);
  assert.deepEqual([await debt(), await rows(id), await reported()], [30_000, { cash: 226_000 }, [0, 0, 0]], "all the cash is back, and the other sale is still owed");
});
