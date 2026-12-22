// The senior citizen and PWD discount at the counter: 5% of the regular price, ₱125 a week for each person in all of
// this business's stores, never on top of a promo, and one business never sees another's count.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { prisma } from "../persistence/prisma-repositories.js";
import type { Actor } from "../people/people.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { BentaService, type BentaInput } from "./benta.service.js";

const run = `snr${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const userIds: string[] = [];

after(async () => {
  const where = { storeId: { in: storeIds } };
  const orderId = { in: (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id) };
  for (const table of ["auditLog", "outboxEvent", "payment", "stockMovement", "orderItem", "approvalRequest"] as const) await (prisma[table] as { deleteMany(a: object): Promise<unknown> }).deleteMany({ where });
  await prisma.orderStatusHistory.deleteMany({ where: { orderId } });
  await prisma.paymentStatusHistory.deleteMany({ where: { orderId } });
  for (const table of ["order", "storeCounter", "stockLevel", "locationPrice", "product", "userStore", "storeSettings", "warehouse"] as const) await (prisma[table] as { deleteMany(a: object): Promise<unknown> }).deleteMany({ where });
  await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

const counter = new BentaService();

/** A business with two stores and one 25 kg sack at ₱1,380. */
async function business(name: string, on = true) {
  const { id: storeId } = await prisma.store.create({ data: { slug: `${run}-${name}`, name } });
  storeIds.push(storeId);
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false, seniorPwdDiscountEnabled: on } });
  const [s1, s2] = await Promise.all(["S1", "S2"].map((code) => prisma.warehouse.create({ data: { storeId, name: `Store ${code}`, code, type: "STORE", isDefault: code === "S1" } })));
  const rice = await prisma.product.create({ data: { storeId, sku: `${run}-${name}`, name: "Sinandomeng 25 kg", priceMinor: 138_000, costMinor: 120_000, stockBaseUnit: "g", stockBaseQuantity: 25_000 } });
  await prisma.stockLevel.createMany({ data: [s1!, s2!].map((w) => ({ storeId, productId: rice.id, warehouseId: w.id, quantityOnHand: 50 })) });
  const user = await prisma.user.create({ data: { email: `${run}-${name}@snr.test`, passwordHash: "x", name: "Lucy", role: "STORE_OWNER" } });
  userIds.push(user.id);
  await prisma.userStore.create({ data: { userId: user.id, storeId, role: "OWNER" } });
  const owner: Actor = { userId: user.id, role: "OWNER", homeLocationId: null };
  const sell = (offMinor: number, more: Partial<BentaInput> & { usedMinor?: number; at?: string; id?: string } = {}) => {
    const { usedMinor, at, id, ...rest } = more;
    return counter.sell(storeId, owner, {
      idempotencyKey: `tap-${randomBytes(8).toString("hex")}`, locationId: at ?? s1!.id, lines: [{ productId: rice.id, quantity: 1 }], payment: { method: "cash" },
      statutory: { type: "senior", id: id ?? "osca-0412", name: "Maria Santos", ...(usedMinor === undefined ? {} : { usedMinor }), offMinor }, ...rest,
    });
  };
  const used = async (id = "OSCA-0412") => { const r = await counter.statutoryUsed(storeId, id); return r.ok ? r.value.usedMinor : -1; };
  return { storeId, s2: s2!.id, rice: rice.id, owner, sell, used };
}
const said = (r: { ok: boolean; error?: unknown }) => (r.ok ? "sold" : JSON.stringify(r.error));

test("5% comes off, the sale keeps whose it was, and the week is counted over every store", async () => {
  const b = await business("week");
  const first = await b.sell(6900);
  assert.ok(first.ok, said(first));
  assert.equal(first.value.totalMinor, 131_100);
  assert.deepEqual(first.value.discounts, [{ kind: "senior", name: "Senior Citizen discount", amountMinor: 6900 }]);
  const kept = await prisma.order.findUniqueOrThrow({ where: { id: first.value.orderId } });
  assert.deepEqual([kept.statutoryType, kept.statutoryId, kept.statutoryName, kept.discountMinor], ["senior", "OSCA-0412", "Maria Santos", 6900]);
  assert.equal(await b.used(), 6900);

  // At the other store the same week: ₱69 is used, so ₱56 is left.
  assert.match(said(await b.sell(6900, { at: b.s2 })), /senior or PWD discount changed/);
  assert.equal(said(await b.sell(5600, { at: b.s2 })), "sold");
  assert.equal(await b.used(), 12_500);
  // Another person starts at zero, but their booklet says ₱100 was used somewhere else.
  assert.match(said(await b.sell(6900, { id: "OSCA-9", usedMinor: 10_000 })), /changed/);
  assert.equal(said(await b.sell(2500, { id: "OSCA-9", usedMinor: 10_000 })), "sold");

  // The first sale is taken back: its ₱69 is theirs again.
  const back = await new PaymentsService().refundOrder(first.value.orderId, b.storeId, b.owner.userId, undefined, "Wrong rice");
  assert.ok(back.ok, said(back));
  assert.equal(await b.used(), 5600);
});

test("one business never counts another's", async () => {
  const [a, b] = [await business("mine"), await business("theirs")];
  assert.equal(said(await a.sell(6900)), "sold");
  assert.equal(await b.used(), 0);
  assert.equal(said(await b.sell(6900)), "sold");
});

test("off in Settings, a wrong ID, or together with a promo: refused, and nothing is sold", async () => {
  const off = await business("off", false);
  assert.match(said(await off.sell(6900)), /changed/);
  const b = await business("rules");
  assert.match(said(await b.sell(6900, { id: "x" })), /valid ID number/);
  assert.match(said(await b.sell(6900, { promoCode: { code: "RICE50", offMinor: 5000 } })), /does not go with a promo code/);
  // A lower price is a promo: ₱30 is off already, so ₱39 more makes the 5%.
  const lower = { lines: [{ productId: b.rice, quantity: 1, unitPriceMinorOverride: 135_000, priceOverrideReason: "Suki" }] };
  assert.match(said(await b.sell(6900, lower)), /changed/);
  const sold = await b.sell(3900, lower);
  assert.ok(sold.ok, said(sold));
  assert.equal(sold.value.totalMinor, 131_100);
  assert.equal(await prisma.order.count({ where: { storeId: b.storeId } }), 1);
  assert.equal(await prisma.order.count({ where: { storeId: off.storeId } }), 0);
});

test("a sale made with no internet keeps what the customer was given, and the owner sees it", async () => {
  const b = await business("offline");
  assert.equal(said(await b.sell(12_500, { lines: [{ productId: b.rice, quantity: 2 }] })), "sold");
  const late = await b.sell(6900, { soldAt: new Date(Date.now() - 3_600_000).toISOString() });
  assert.ok(late.ok, said(late));
  const note = await prisma.auditLog.findFirst({ where: { storeId: b.storeId, action: "benta.rule_passed", entityId: late.value.orderId } });
  assert.match(JSON.stringify(note?.after), /senior or PWD discount ₱69, the rule says ₱0/);
});
