// 2026-12-01 selling rules per store (the three test runs, problems 6, 9, 10):
//   * the warehouse does not sell;
//   * rice hidden at a store is not sold there;
//   * another store's rice in a sale: the owner or a manager, or a counter only from the stores the owner listed;
//   * a sale that already happened (it waited offline) is never refused: kept, and written to the history.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { prisma } from "../persistence/prisma-repositories.js";
import { BentaService } from "./benta.service.js";
import type { Actor } from "../people/people.service.js";

const run = `rul${Date.now()}${Math.floor(Math.random() * 1000)}`;
let storeId = "";
const userIds: string[] = [];

after(async () => {
  if (storeId) {
    const where = { storeId };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where });
    await prisma.productHiddenAt.deleteMany({ where });
    await prisma.outboxEvent.deleteMany({ where });
    if (orderIds.length) {
      await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    }
    await prisma.payment.deleteMany({ where });
    await prisma.storePayableEntry.deleteMany({ where });
    await prisma.stockMovement.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.cashMovement.deleteMany({ where });
    await prisma.registerSession.deleteMany({ where });
    await prisma.register.deleteMany({ where });
    await prisma.storeCounter.deleteMany({ where });
    await prisma.stockLevel.deleteMany({ where });
  await prisma.cashHandover.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.userStore.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: storeId } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

const key = () => `tap-${randomBytes(8).toString("hex")}`;
const why = (r: { ok: boolean; error?: unknown }) => JSON.stringify((r as { error?: unknown }).error ?? "");

test("selling rules: warehouse, hidden rice, another store's stock", async () => {
  const store = await prisma.store.create({ data: { slug: run, name: "Selling rules" } });
  storeId = store.id;
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false, dayOpenClose: false } });
  const bogs = await prisma.warehouse.create({ data: { storeId, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const bt = await prisma.warehouse.create({ data: { storeId, name: "Bahay Tindahan", code: "S2", type: "STORE" } });
  const bodega = await prisma.warehouse.create({ data: { storeId, name: "Bodega", code: "WH", type: "WAREHOUSE" } });
  const mk = (n: string) => prisma.product.create({ data: { storeId, sku: `${run}-${n}`, name: `${n} 25 kg`, priceMinor: 130_000, costMinor: 115_000, stockBaseUnit: "g", stockBaseQuantity: 25_000, stockConversionFamily: "Bigas" } });
  const rice = await mk("Sinandomeng");
  const hid = await mk("Mikami");
  await prisma.stockLevel.createMany({ data: [bogs.id, bt.id, bodega.id].flatMap((warehouseId) => [rice.id, hid.id].map((productId) => ({ storeId, productId, warehouseId, quantityOnHand: 50 }))) });
  await prisma.productHiddenAt.create({ data: { storeId, productId: hid.id, warehouseId: bogs.id } });
  const person = async (name: string, role: "OWNER" | "MANAGER" | "STAFF") => {
    const u = await prisma.user.create({ data: { email: `${run}-${name}@rul.test`, passwordHash: "x", name, role: role === "OWNER" ? "STORE_OWNER" : "STAFF" } });
    userIds.push(u.id);
    await prisma.userStore.create({ data: { userId: u.id, storeId, role } });
    return u.id;
  };
  const owner: Actor = { userId: await person("owner", "OWNER"), role: "OWNER", homeLocationId: null };
  const manager: Actor = { userId: await person("manager", "MANAGER"), role: "MANAGER", homeLocationId: bogs.id };
  const staff: Actor = { userId: await person("staff", "STAFF"), role: "STAFF", homeLocationId: bogs.id };
  const counter = new BentaService();
  const sell = (who: Actor, at: string, line: Record<string, unknown>, more: Record<string, unknown> = {}) =>
    counter.sell(storeId, who, { idempotencyKey: key(), locationId: at, lines: [line], payment: { method: "gcash", reference: "G-123" }, ...more } as never);
  const earlier = { soldAt: new Date(Date.now() - 2 * 3_600_000).toISOString() };

  // The warehouse does not sell.
  const wh = await sell(owner, bodega.id, { productId: rice.id, quantity: 1 });
  assert.equal(wh.ok, false, "the owner cannot sell at the warehouse");
  assert.match(why(wh), /warehouse: it does not sell/);
  const whOffline = await sell(owner, bodega.id, { productId: rice.id, quantity: 1 }, earlier);
  assert.ok(whOffline.ok, `a sale that waited offline is kept: ${why(whOffline)}`);

  // Rice hidden at a store is not sold there, but is sold where it shows.
  const hidden = await sell(staff, bogs.id, { productId: hid.id, quantity: 1 });
  assert.equal(hidden.ok, false, "hidden rice is refused at that store");
  assert.match(why(hidden), /is not sold at Bogs and Lucy/);
  assert.ok((await sell(owner, bt.id, { productId: hid.id, quantity: 1 })).ok, "the same rice sells at a store where it shows");
  assert.ok((await sell(staff, bogs.id, { productId: rice.id, quantity: 1 })).ok, "other rice sells as before");
  const hiddenOffline = await sell(staff, bogs.id, { productId: hid.id, quantity: 1 }, earlier);
  assert.ok(hiddenOffline.ok, `an offline sale of hidden rice is kept: ${why(hiddenOffline)}`);

  // Another store's rice: the owner or a manager, not a counter login.
  const taken = await sell(staff, bogs.id, { productId: rice.id, quantity: 1, sourceLocationId: bt.id });
  assert.equal(taken.ok, false, "a counter cannot take another store's rice");
  assert.match(why(taken), /Only the owner or a manager/);
  assert.equal((await prisma.stockLevel.findFirstOrThrow({ where: { storeId, productId: rice.id, warehouseId: bt.id } })).quantityOnHand, 50, "the other store's stock did not move");
  assert.ok((await sell(manager, bogs.id, { productId: rice.id, quantity: 1, sourceLocationId: bt.id })).ok, "a manager may");
  assert.ok((await sell(owner, bogs.id, { productId: rice.id, quantity: 1, sourceLocationId: bodega.id })).ok, "the owner may take from the warehouse");
  assert.ok((await sell(staff, bogs.id, { productId: rice.id, quantity: 1, sourceLocationId: bogs.id })).ok, "naming its own store is not another store");

  // Once the owner lists the stores this store takes rice from, its counter may take from those (and only those).
  await prisma.warehouse.update({ where: { id: bogs.id }, data: { sourceLocationIds: [bt.id] } });
  assert.ok((await sell(staff, bogs.id, { productId: rice.id, quantity: 1, sourceLocationId: bt.id })).ok, "a listed store: the counter may");
  assert.match(why(await sell(staff, bogs.id, { productId: rice.id, quantity: 1, sourceLocationId: bodega.id })), /may not take rice from Bodega/);

  // The kept sales are written down for the owner.
  const notes = await prisma.auditLog.findMany({ where: { storeId, action: "benta.rule_passed" } });
  assert.equal(notes.length, 2, "one history line per kept sale that passed a rule");

  // The price went up from ₱1,300 to ₱1,400 while a tablet had no internet (full store day test, 23 Dec 2026).
  // Its cost went up too: the old price is now under the lowest price, and it was still the owner's own that morning.
  await prisma.product.update({ where: { id: rice.id }, data: { priceMinor: 140_000, costMinor: 132_000 } });
  const told = { productId: rice.id, quantity: 1, shownPriceMinor: 130_000 };
  const cash = { payment: { method: "cash", tenderedMinor: 130_000 } };
  const late = await sell(staff, bogs.id, told, { ...cash, ...earlier });
  assert.ok(late.ok, `it was refused: "cash tendered cannot be less": ${why(late)}`);
  const line = await prisma.orderItem.findFirstOrThrow({ where: { orderId: late.value.orderId } });
  assert.deepEqual([late.value.totalMinor, line.unitPriceMinor, line.catalogUnitPriceMinor, line.priceOverrideReason], [130_000, 130_000, 140_000, "Price when it was sold"]);
  const [note] = await prisma.auditLog.findMany({ where: { storeId, action: "benta.rule_passed", entityId: late.value.orderId } });
  assert.match(JSON.stringify(note?.after), /sold at the price before it changed: Sinandomeng 25 kg/);
  // At the counter now, the sale is checked again: nobody pays another price than the screen shows.
  assert.match(why(await sell(staff, bogs.id, told, cash)), /The prices changed. Check it again/);
  assert.ok((await sell(staff, bogs.id, { ...told, shownPriceMinor: 140_000 })).ok, "today's price sells as before");
  assert.ok((await sell(staff, bogs.id, { productId: rice.id, quantity: 1 })).ok, "a tablet that does not say what it showed sells as before");
  assert.match(why(await sell(staff, bogs.id, { ...told, shownPriceMinor: "130000" }, earlier)), /Wrong price/);
});
