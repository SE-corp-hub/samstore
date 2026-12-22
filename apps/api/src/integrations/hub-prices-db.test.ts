// SE Corp Hub's price list at the counter, against the real DB (hub-prices.ts, benta.service.ts, pos.service.ts):
//   * the hub's lists are kept per store and location, changed only when they change, and gone when the hub stops them;
//   * the Reseller / Suki tag goes on this store's customers by id or mobile number, and comes off again;
//   * a sale of 10 sacks and a pre-order pay the Wholesale price, a Suki the Special price, for staff too;
//   * the lower of the customer's own price and the hub's wins; the quota promo is not used there;
//   * a price the list no longer has is refused, except when the sale already happened with no internet;
//   * another store of this Sam Store never sees or uses a list that is not its own.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { prisma } from "../persistence/prisma-repositories.js";
import { RegisterService } from "../registers/register.service.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { PosService } from "../pos/pos.service.js";
import { BentaService } from "../selling/benta.service.js";
import { StoreSettingsService } from "../admin/store-settings.service.js";
import type { Actor } from "../people/people.service.js";
import { pagePriceReason } from "../domain/page-price.js";
import { hubListAt, hubPrices, type HubListIn, readHubLists, readHubSpecials } from "./hub-prices.js";

const run = `hpl${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const userIds: string[] = [];
const key = () => `tap-${randomBytes(8).toString("hex")}`;
const why = (r: unknown) => JSON.stringify((r as { error?: unknown }).error ?? "");

after(async () => {
  const where = { storeId: { in: storeIds } };
  const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
  await prisma.auditLog.deleteMany({ where });
  await prisma.outboxEvent.deleteMany({ where });
  await prisma.hubPriceList.deleteMany({ where });
  await prisma.customerPrice.deleteMany({ where });
  await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.payment.deleteMany({ where });
  await prisma.stockMovement.deleteMany({ where });
  await prisma.orderItem.deleteMany({ where });
  await prisma.order.deleteMany({ where });
  await prisma.storeCounter.deleteMany({ where });
  const mine = (await prisma.storeCustomer.findMany({ where, select: { customerId: true } })).map((m) => m.customerId);
  await prisma.storeCustomer.deleteMany({ where });
  await prisma.customer.deleteMany({ where: { id: { in: mine } } });
  await prisma.stockLevel.deleteMany({ where });
  await prisma.product.deleteMany({ where });
  await prisma.userStore.deleteMany({ where });
  await prisma.storeSettings.deleteMany({ where });
  await prisma.warehouse.deleteMany({ where });
  await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

const link = hubPrices(prisma);
let seq = 0;
/** A store with a main location (S1) and Lipa (S3), Dinorado at ₱1,450 (lowest price ₱1,420) and Jasmine 5 kg at ₱320. */
async function fixture() {
  const slug = `${run}-${++seq}`;
  const store = await prisma.store.create({ data: { slug, name: `Hub prices ${seq}` } });
  const storeId = store.id;
  storeIds.push(storeId);
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false, dayOpenClose: false, quotaPromoEnabled: true, quotaPromoMinSacks: 10, quotaPromoOffMinor: 2_000 } });
  const main = await prisma.warehouse.create({ data: { storeId, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const lipa = await prisma.warehouse.create({ data: { storeId, name: "Samrice Lipa", code: "S3", type: "STORE" } });
  const rice = (sku: string, name: string, priceMinor: number, kilos: number, floorPriceMinor?: number) =>
    prisma.product.create({ data: { storeId, sku: `${slug}-${sku}`, name, priceMinor, floorPriceMinor, costMinor: 100, stockBaseUnit: "g", stockBaseQuantity: kilos * 1000, stockConversionFamily: "Bigas" } });
  const dino = await rice("D25", "Dinorado 25kg", 145_000, 25, 142_000);
  const jas = await rice("J5", "Jasmine 5kg", 32_000, 5);
  await prisma.stockLevel.createMany({ data: [main.id, lipa.id].flatMap((warehouseId) => [dino.id, jas.id].map((productId) => ({ storeId, productId, warehouseId, quantityOnHand: 200 }))) });
  const u = await prisma.user.create({ data: { email: `${slug}@hpl.test`, passwordHash: "x", name: "Staff", role: "STAFF" } });
  userIds.push(u.id);
  await prisma.userStore.create({ data: { userId: u.id, storeId, role: "STAFF", homeLocationId: lipa.id } });
  const staff: Actor = { userId: u.id, role: "STAFF", homeLocationId: lipa.id };
  const person = async (name: string, phone: string | null) => {
    const c = await prisma.customer.create({ data: { name, phone } });
    return prisma.storeCustomer.create({ data: { storeId, customerId: c.id } });
  };
  const list = (more: Partial<HubListIn> = {}): HubListIn => ({
    store: slug, location: "S3", page: "Samrice Lipa", wholesaleFrom: 10, discountFrom: 50,
    items: { [dino.sku]: { wholesaleMinor: 140_000, discountMinor: 137_000, specialMinor: 136_000 }, [jas.sku]: { wholesaleMinor: 31_000 } }, ...more,
  });
  const benta = new BentaService();
  const pos = new PosService(new LoyaltyService(), new RegisterService());
  const at = (level: string, price: number) => ({ unitPriceMinorOverride: price, priceOverrideReason: pagePriceReason(level) });
  const sell = (lines: Record<string, unknown>[], more: Record<string, unknown> = {}, where = lipa.id, who: Actor = staff) =>
    benta.sell(storeId, who, { idempotencyKey: key(), locationId: where, lines, payment: { method: "gcash", reference: "G-123" }, ...more } as never);
  return { storeId, slug, main, lipa, dino, jas, staff, person, list, benta, pos, at, sell };
}

test("the sample lists and tags are read as they are, and a price that is not one is left out", () => {
  const samples = JSON.parse(readFileSync(new URL("../../../../docs/hub-link/samples.json", import.meta.url), "utf8"));
  const [list] = readHubLists(samples.prices.lists)!;
  assert.equal(list!.location, "S3");
  assert.deepEqual(list!.items["DINO-25"], { wholesaleMinor: 140_000, discountMinor: 137_000, specialMinor: 136_000 });
  assert.deepEqual(readHubSpecials(samples.specials)![0]!.list[0], { id: "cust-1", phone: "9171234567", tag: "Reseller" });
  assert.equal(readHubLists(undefined), null);
  assert.equal(readHubSpecials({}), null);
  const odd = { store: "s", wholesaleFrom: -1, discountFrom: "50", items: [{ sku: "A", wholesaleMinor: 1.5 }, { sku: "B", wholesaleMinor: 0, specialMinor: 900 }, { sku: "", specialMinor: 1 }, null] };
  assert.deepEqual(readHubLists([odd, { store: "s", items: [] }, null]), [{ store: "s", location: "", page: "", wholesaleFrom: null, discountFrom: null, items: { B: { specialMinor: 900 } } }]);
  assert.deepEqual(readHubSpecials([{ store: "s", list: [{ phone: "0917", tag: "Suki" }, { id: "x", tag: "Order" }] }]), [{ store: "s", list: [] }]);
});

test("the lists: each location has its own, the main store the one with no code, and a list the hub stops is gone", async () => {
  const a = await fixture();
  const b = await fixture();
  await link.lists([a.list(), a.list({ location: "", page: "Samrice" }), b.list({ location: "s3" }), a.list({ store: "not-here" }), a.list({ location: "S9" })]);
  assert.equal((await hubListAt(prisma, a.storeId, a.lipa.id))?.page, "Samrice Lipa");
  assert.equal((await hubListAt(prisma, a.storeId, a.main.id))?.page, "Samrice");
  assert.equal((await hubListAt(prisma, b.storeId, b.lipa.id))?.wholesaleFrom, 10);
  assert.equal(await hubListAt(prisma, b.storeId, b.main.id), null);
  assert.equal(await hubListAt(prisma, b.storeId, a.lipa.id), null, "another store's list is never read");
  assert.deepEqual((await new StoreSettingsService().get(b.storeId))?.hubPricesAt, ["Samrice Lipa"]);

  await link.lists([a.list({ wholesaleFrom: 5 })]);
  assert.equal((await hubListAt(prisma, a.storeId, a.lipa.id))?.wholesaleFrom, 5);
  assert.equal(await hubListAt(prisma, a.storeId, a.main.id), null);
  assert.equal(await hubListAt(prisma, b.storeId, b.lipa.id), null);
});

test("who is a Reseller or Suki: by id or mobile number, in their own store only, and no longer when the hub says so", async () => {
  const a = await fixture();
  const b = await fixture();
  const [ana, ben, carla] = [await a.person("Ana", null), await a.person("Ben", "0918 987 6543"), await a.person("Carla", "0919 111 2222")];
  const other = await b.person("Ben elsewhere", "+63 918 987 6543");
  const tags = async () => (await new LoyaltyService().adminCustomers(a.storeId)).map((c) => [c.customer.name, LoyaltyService.toAdminRow(c).hubTag]).sort();
  await tags(); // the customers list is kept a while: a new tag must show at once
  await link.specials([{ store: a.slug, list: [{ id: ana.id, phone: "", tag: "Reseller" }, { id: "", phone: "9189876543", tag: "Suki" }] }]);
  assert.deepEqual(await tags(), [["Ana", "Reseller"], ["Ben", "Suki"], ["Carla", null]]);
  assert.equal((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: other.id } })).hubTag, null);
  const before = await prisma.storeCustomer.findUniqueOrThrow({ where: { id: ben.id } });
  await link.specials([{ store: a.slug, list: [{ id: "", phone: "9189876543", tag: "Suki" }] }]);
  assert.deepEqual(await tags(), [["Ana", null], ["Ben", "Suki"], ["Carla", null]]);
  assert.deepEqual((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: ben.id } })).updatedAt, before.updatedAt, "nothing is written when nothing changed");
  await link.specials([{ store: a.slug, list: [] }]);
  assert.deepEqual((await prisma.storeCustomer.findMany({ where: { id: { in: [ana.id, ben.id, carla.id] } } })).map((c) => c.hubTag), [null, null, null]);
});

test("the tablet gets the hub's prices with the price list, and no quota promo, only where they are used", async () => {
  const f = await fixture();
  await link.lists([f.list()]);
  const lipa = await f.benta.catalog(f.storeId, f.staff, f.lipa.id);
  assert.ok(lipa.ok, why(lipa));
  assert.deepEqual(lipa.value.hubPrices, { page: "Samrice Lipa", wholesaleFrom: 10, discountFrom: 50 });
  assert.deepEqual(lipa.value.products.find((p) => p.id === f.jas.id)?.levels, { wholesaleMinor: 31_000 });
  assert.equal(lipa.value.quotaPromo, null);
  const main = await f.benta.catalog(f.storeId, { ...f.staff, role: "OWNER", homeLocationId: null }, f.main.id);
  assert.ok(main.ok, why(main));
  assert.equal(main.value.hubPrices, null);
  assert.equal(main.value.products.some((p) => p.levels), false);
  assert.equal(main.value.quotaPromo?.quotaPromoEnabled, true);
});

test("a sale: 10 sacks at Wholesale by staff, under the lowest price they may type; a Suki at Special; the reason says so", async () => {
  const f = await fixture();
  await link.lists([f.list()]);
  const ten = await f.sell([{ productId: f.dino.id, quantity: 8, ...f.at("Wholesale", 140_000) }, { productId: f.jas.id, quantity: 10, ...f.at("Wholesale", 31_000) }]);
  assert.ok(ten.ok, why(ten));
  assert.equal(ten.value.totalMinor, 8 * 140_000 + 10 * 31_000);
  const items = await prisma.orderItem.findMany({ where: { orderId: ten.value.orderId } });
  assert.deepEqual([...new Set(items.map((i) => i.priceOverrideReason))], ["Wholesale price (SE Corp Hub)"]);
  assert.deepEqual(items.map((i) => i.catalogUnitPriceMinor).sort(), [145_000, 32_000]);
  // The same price typed by staff is still under the lowest price, and nine sacks are not ten.
  assert.match(why(await f.sell([{ productId: f.dino.id, quantity: 10, unitPriceMinorOverride: 140_000, priceOverrideReason: "Discount" }])), /lowest price/);
  assert.match(why(await f.sell([{ productId: f.dino.id, quantity: 9, ...f.at("Wholesale", 140_000) }])), /prices changed/);
  // Another location has no list: it cannot be used there.
  assert.match(why(await f.sell([{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 140_000) }], {}, f.main.id, { ...f.staff, homeLocationId: f.main.id })), /prices changed/);

  const suki = await f.person("Ben", "0918 987 6543");
  const special = [{ productId: f.dino.id, quantity: 1, ...f.at("Special", 136_000) }];
  assert.match(why(await f.sell(special, { customerId: suki.id })), /prices changed/, "not a Suki yet");
  await link.specials([{ store: f.slug, list: [{ id: "", phone: "9189876543", tag: "Suki" }] }]);
  const one = await f.sell(special, { customerId: suki.id });
  assert.ok(one.ok, why(one));
  assert.equal(one.value.totalMinor, 136_000);
});

test("the lower of a customer's own price and the hub's list wins", async () => {
  const f = await fixture();
  const juan = await f.person("Juan", null);
  const own = await prisma.customerPrice.create({ data: { storeId: f.storeId, storeCustomerId: juan.id, productId: f.dino.id, priceMinor: 150_000, createdById: f.staff.userId } });
  const buy = (quantity: number, more = {}) => f.sell([{ productId: f.dino.id, quantity, ...more }], { customerId: juan.id });
  const before = await buy(1);
  assert.ok(before.ok && before.value.totalMinor === 150_000, "with no hub list the own price is the price, as before");
  await link.lists([f.list()]);
  const retail = await buy(1);
  assert.ok(retail.ok && retail.value.totalMinor === 145_000, "never more than a stranger pays");
  await prisma.customerPrice.update({ where: { id: own.id }, data: { priceMinor: 138_000 } });
  const lower = await buy(10);
  assert.ok(lower.ok && lower.value.totalMinor === 1_380_000, "the own price is under Wholesale: it stays, with no reason to give");
  assert.match(why(await buy(10, f.at("Wholesale", 140_000))), /prices changed/);
});

test("the list changed since the tablet read it: refused at the counter, kept when the sale happened with no internet", async () => {
  const f = await fixture();
  await link.lists([f.list()]);
  const lines = [{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 140_000) }];
  await link.lists([f.list({ items: { [f.dino.sku]: { wholesaleMinor: 141_000 } } })]);
  assert.match(why(await f.sell(lines)), /The prices changed/);
  const late = await f.sell(lines, { soldAt: new Date(Date.now() - 2 * 3_600_000).toISOString() });
  assert.ok(late.ok, why(late));
  assert.equal(late.value.totalMinor, 1_400_000);
  const [note] = await prisma.auditLog.findMany({ where: { storeId: f.storeId, action: "benta.rule_passed" } });
  assert.match(JSON.stringify(note?.after), /older SE Corp Hub price: Dinorado 25kg/);
});

test("a pre-order pays the same prices, keeps the one it has when it is changed, and may be written with no internet", async () => {
  const f = await fixture();
  await link.lists([f.list()]);
  await link.specials([]);
  const suki = await f.person("Ben", "0918 987 6543");
  await link.specials([{ store: f.slug, list: [{ id: suki.id, phone: "", tag: "Suki" }] }]);
  const make = (items: Record<string, unknown>[], more: Record<string, unknown> = {}) =>
    f.pos.createPreOrder(f.storeId, f.staff, { customerName: `Walk ${key()}`, locationId: f.lipa.id, idempotencyKey: key(), items, ...more } as never);
  const ten = await make([{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 140_000) }]);
  assert.ok(ten.ok, why(ten));
  assert.equal(ten.value.totalMinor, 1_400_000);
  const special = await make([{ productId: f.dino.id, quantity: 1, ...f.at("Special", 136_000) }], { customerId: suki.id });
  assert.ok(special.ok, why(special));
  assert.match(why(await make([{ productId: f.dino.id, quantity: 1, ...f.at("Special", 136_000) }])), /prices changed/);

  // The list is turned off: the price the customer was told stays on the order, a new one is not given.
  await link.lists([]);
  const change = (id: string, items: Record<string, unknown>[]) => f.pos.replaceItems(f.storeId, f.staff, id, { items } as never, { source: "PRE_ORDER" });
  const more = await change(ten.value.orderId, [{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 140_000) }, { productId: f.jas.id, quantity: 1 }]);
  assert.ok(more.ok, why(more));
  assert.equal(more.value.totalMinor, 1_400_000 + 32_000);
  assert.match(why(await change(ten.value.orderId, [{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 139_000) }])), /prices changed/);
  assert.match(why(await make([{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 140_000) }])), /prices changed/);
  const late = await make([{ productId: f.dino.id, quantity: 10, ...f.at("Wholesale", 140_000) }], { startAt: new Date(Date.now() - 2 * 3_600_000).toISOString() });
  assert.ok(late.ok, why(late));
});
