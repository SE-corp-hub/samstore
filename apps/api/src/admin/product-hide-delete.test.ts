// 2026-11-30 — Products: hide rice at chosen stores, Delete with a check, Bring back. Against the real DB.
// One business with four places: Bogs and Lucy (main), Bahay Tindahan, Lipa, Bodega.
//   * who may hide where: the owner anywhere, a manager only at their own store, nobody else;
//   * hidden at Lipa = gone from Lipa's price list only; the other stores still sell it, and Lipa's stock stays;
//   * many rice at many stores in one go, and showing them again;
//   * Delete is refused while any store has stock or an open order has it; deleted rice leave the lists;
//   * Bring back puts it back as it was.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../persistence/prisma-repositories.js";
import { BentaService } from "../selling/benta.service.js";
import { ProductAdminService } from "./product-admin.service.js";
import { NO_STORE_WALL } from "../auth/wall.js";
import { deleteCheck, deleteProducts, hideRefusal, restoreProducts, setHiddenAt, HIDE_NOT_ALLOWED, HIDE_OWN_STORE_ONLY } from "./product-hide-delete.js";
import type { Actor } from "../people/people.service.js";

const run = `HID${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const userIds: string[] = [];
let seq = 0;
const benta = new BentaService();
const productsAdmin = new ProductAdminService();

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    if (orderIds.length) await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where });
    await prisma.productHiddenAt.deleteMany({ where });
    await prisma.stockLevel.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.userStore.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

/** Four places; Dinorado (10 sacks at each store), Jasmine (no stock anywhere), Malagkit (no stock). */
async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Hide ${seq}` } });
  storeIds.push(store.id);
  await prisma.storeSettings.create({ data: { storeId: store.id, requireOpenShift: false } });
  const s1 = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const s2 = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bahay Tindahan", code: "S2", type: "STORE" } });
  const s3 = await prisma.warehouse.create({ data: { storeId: store.id, name: "Lipa", code: "S3", type: "STORE" } });
  const wh = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bodega", code: "WH", type: "WAREHOUSE" } });
  const mk = (sku: string, name: string) => prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-${sku}`, name, priceMinor: 130_000, costMinor: 115_000 } });
  const dino = await mk("D25", "Dinorado 25 kg");
  const jas = await mk("J25", "Jasmine 25 kg");
  const mal = await mk("M25", "Malagkit 25 kg");
  await prisma.stockLevel.createMany({ data: [s1, s2, s3, wh].map((w) => ({ storeId: store.id, productId: dino.id, warehouseId: w.id, quantityOnHand: 10 })) });
  await prisma.stockLevel.createMany({ data: [s1, s3].map((w) => ({ storeId: store.id, productId: jas.id, warehouseId: w.id, quantityOnHand: 0 })) });
  const u = await prisma.user.create({ data: { email: `${run}-${seq}-owner@hide.test`, passwordHash: "x", name: "Owner", role: "STORE_OWNER" } });
  userIds.push(u.id);
  await prisma.userStore.create({ data: { userId: u.id, storeId: store.id, role: "OWNER" } });
  const owner: Actor = { userId: u.id, role: "OWNER", homeLocationId: null };
  return { storeId: store.id, s1: s1.id, s2: s2.id, s3: s3.id, wh: wh.id, dino: dino.id, jas: jas.id, mal: mal.id, owner };
}
type Fx = Awaited<ReturnType<typeof fixture>>;
const priceList = async (fx: Fx, at: string) => {
  const cat = await benta.catalog(fx.storeId, fx.owner, at);
  assert.equal(cat.ok, true);
  return cat.ok ? cat.value.products.map((p) => p.id) : [];
};
const stockAt = async (fx: Fx, productId: string, w: string) =>
  (await prisma.stockLevel.findFirst({ where: { storeId: fx.storeId, productId, warehouseId: w } }))?.quantityOnHand ?? null;

test("who may hide: owner anywhere, a manager only at their own store, nobody else", () => {
  assert.equal(hideRefusal("OWNER", null, ["a", "b"]), null);
  assert.equal(hideRefusal("STORE_OWNER", null, ["a"]), null);
  assert.equal(hideRefusal("MANAGER", "lipa", ["lipa"]), null);
  assert.equal(hideRefusal("MANAGER", "lipa", ["lipa", "bahay"]), HIDE_OWN_STORE_ONLY);
  assert.equal(hideRefusal("MANAGER", "lipa", ["bahay"]), HIDE_OWN_STORE_ONLY);
  assert.equal(hideRefusal("MANAGER", NO_STORE_WALL, ["lipa"]), HIDE_OWN_STORE_ONLY);
  assert.equal(hideRefusal("MANAGER", null, ["lipa"]), HIDE_OWN_STORE_ONLY);
  assert.equal(hideRefusal("STAFF", "lipa", ["lipa"]), HIDE_NOT_ALLOWED);
  assert.equal(hideRefusal("SALES_AGENT", null, ["lipa"]), HIDE_NOT_ALLOWED);
});

test("hidden at Lipa: gone from Lipa's price list only; Lipa's stock stays and the other stores still sell it", async () => {
  const fx = await fixture();
  const r = await setHiddenAt(fx.storeId, fx.owner.userId, [fx.dino], [fx.s3], true);
  assert.equal(r.ok, true);
  assert.equal((await priceList(fx, fx.s3)).includes(fx.dino), false, "not on Lipa's POS / Pre-order");
  for (const w of [fx.s1, fx.s2]) assert.equal((await priceList(fx, w)).includes(fx.dino), true, "still sold at the other stores");
  assert.equal(await stockAt(fx, fx.dino, fx.s3), 10, "Lipa's 10 sacks are still counted");
  const list = await productsAdmin.listFiltered(fx.storeId, {});
  assert.deepEqual(list.find((p) => p.id === fx.dino)?.hiddenAtIds, [fx.s3], "Products shows where it is hidden");
  // Hiding twice is fine; showing again brings it back.
  assert.equal((await setHiddenAt(fx.storeId, fx.owner.userId, [fx.dino], [fx.s3], true)).ok, true);
  assert.equal((await setHiddenAt(fx.storeId, fx.owner.userId, [fx.dino], [fx.s3], false)).ok, true);
  assert.equal((await priceList(fx, fx.s3)).includes(fx.dino), true);
});

test("many rice at many stores in one go; a store or rice of another business is refused", async () => {
  const a = await fixture();
  const b = await fixture();
  const r = await setHiddenAt(a.storeId, a.owner.userId, [a.dino, a.jas, a.mal], [a.s2, a.s3], true);
  assert.equal(r.ok, true);
  assert.equal(await prisma.productHiddenAt.count({ where: { storeId: a.storeId } }), 6);
  for (const w of [a.s2, a.s3]) {
    const ids = await priceList(a, w);
    assert.equal([a.dino, a.jas, a.mal].some((id) => ids.includes(id)), false);
  }
  assert.equal((await priceList(a, a.s1)).length, 3);
  assert.equal((await setHiddenAt(a.storeId, a.owner.userId, [a.dino], [b.s2], true)).ok, false, "another business's store");
  assert.equal((await setHiddenAt(a.storeId, a.owner.userId, [b.dino], [a.s2], true)).ok, false, "another business's rice");
  assert.equal((await setHiddenAt(a.storeId, a.owner.userId, [], [a.s2], true)).ok, false);
  assert.equal((await setHiddenAt(a.storeId, a.owner.userId, [a.dino], [], true)).ok, false);
  const shown = await setHiddenAt(a.storeId, a.owner.userId, [a.jas, a.mal], [a.s2, a.s3], false);
  assert.equal(shown.ok, true);
  assert.equal(await prisma.productHiddenAt.count({ where: { storeId: a.storeId } }), 2, "only Dinorado stays hidden");
});

test("Delete: refused while a store has stock or an open order has it; deleted rice leave the lists; Bring back", async () => {
  const fx = await fixture();
  const check = await deleteCheck(fx.storeId, [fx.dino, fx.jas]);
  assert.equal(check.ok, true);
  const rows = check.ok ? check.value : [];
  const dino = rows.find((r) => r.id === fx.dino)!;
  assert.equal(dino.ok, false);
  assert.equal(dino.blocks.length, 4, "one line per store with stock");
  assert.match(dino.blocks.join(" "), /10 still in stock at Lipa/);
  assert.equal(rows.find((r) => r.id === fx.jas)?.ok, true, "no stock anywhere: may go");

  // An open pre-order with Malagkit blocks it too.
  const order = await prisma.order.create({ data: { storeId: fx.storeId, orderNumber: `${run}-${seq}-1`, status: "RECEIVED", currencyCode: "PHP", subtotalMinor: 130_000, totalMinor: 130_000, snapshot: {}, cartToken: `${run}-${seq}-c`, customerName: "Aling Nena", customerPhone: "09170000000", deliveryAddressLine1: "-" } as never });
  await prisma.orderItem.create({ data: { storeId: fx.storeId, orderId: order.id, productId: fx.mal, productName: "Malagkit 25 kg", sku: "M25", quantity: 1, unitPriceMinor: 130_000, lineTotalMinor: 130_000 } as never });
  const r = await deleteProducts(fx.storeId, fx.owner.userId, [fx.dino, fx.jas, fx.mal]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.value.deleted, ["Jasmine 25 kg"]);
  assert.deepEqual(r.ok && r.value.kept.map((k) => k.id).sort(), [fx.dino, fx.mal].sort());
  assert.match(r.ok ? r.value.kept.find((k) => k.id === fx.mal)!.blocks.join(" ") : "", /open order/);
  assert.equal(await stockAt(fx, fx.dino, fx.s1), 10, "nothing happened to the rice that stayed");

  const list = await productsAdmin.listFiltered(fx.storeId, {});
  assert.equal(list.some((p) => p.id === fx.jas), false, "gone from Products");
  assert.equal((await priceList(fx, fx.s1)).includes(fx.jas), false, "gone from POS");
  const gone = await productsAdmin.listFiltered(fx.storeId, { deleted: true });
  assert.deepEqual(gone.map((p) => p.id), [fx.jas], "on the Deleted list");
  assert.equal((await setHiddenAt(fx.storeId, fx.owner.userId, [fx.jas], [fx.s1], true)).ok, false, "a deleted rice cannot be hidden");

  const back = await restoreProducts(fx.storeId, [fx.jas]);
  assert.equal(back.ok, true);
  assert.equal((await productsAdmin.listFiltered(fx.storeId, {})).some((p) => p.id === fx.jas && p.isActive), true);
  assert.equal((await priceList(fx, fx.s1)).includes(fx.jas), true, "back on POS");
});
