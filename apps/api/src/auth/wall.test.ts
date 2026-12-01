// Per-store build, step 6 — the wall, against the real DB.
//   * who is behind the wall: a store login (not owner, not manager) with a home store;
//   * a store login is refused the whole-business screens and another store's orders;
//   * the order lists, held sales, payment review, Home numbers and a customer's sales show the
//     login's own store only; the main store also owns the old orders that name no store;
//   * every route that names an order in its address is covered by a rule (so a new one cannot
//     slip past the wall).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { prisma } from "../persistence/prisma-repositories.js";
import { PosService } from "../pos/pos.service.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { AnalyticsService } from "../admin/analytics.service.js";
import { checkWall, isCounterLogin, NO_STORE_WALL, orderInsideWall, orderWall, runWithWall, wallAt, wallFor, WALL_RULES, type Wall } from "./wall.js";

const run = `WAL${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const userIds: string[] = [];
let n = 0;

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    await prisma.order.deleteMany({ where });
    await prisma.userStore.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

async function fixture() {
  const store = await prisma.store.create({ data: { slug: `${run}`.toLowerCase(), name: "Wall" } });
  storeIds.push(store.id);
  const main = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const bt = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bahay Tindahan", code: "S2", type: "STORE", consignment: true } });
  const lipa = await prisma.warehouse.create({ data: { storeId: store.id, name: "Lipa", code: "S3", type: "STORE", consignment: true } });
  const person = async (name: string, role: "OWNER" | "MANAGER" | "STAFF", homeLocationId: string | null) => {
    const u = await prisma.user.create({ data: { email: `${run}-${name}@wal.test`, passwordHash: "x", name, role: role === "OWNER" ? "STORE_OWNER" : "STAFF" } });
    userIds.push(u.id);
    await prisma.userStore.create({ data: { userId: u.id, storeId: store.id, role, homeLocationId } });
    return u.id;
  };
  const order = async (locationId: string | null, status: "COMPLETED" | "ON_HOLD" = "COMPLETED", extra: Record<string, unknown> = {}) => {
    n += 1;
    return (await prisma.order.create({
      data: {
        orderNumber: `${run}-${n}`, storeId: store.id, status, source: "pos", currencyCode: "PHP", subtotalMinor: 10_000, deliveryFeeMinor: 0, discountMinor: 0, totalMinor: 10_000,
        snapshot: {}, paymentMethod: "cash", paymentStatus: "COLLECTED", cartToken: `cart-${run}-${n}`, customerName: "Walk-in", customerPhone: "", deliveryAddressLine1: "", sellingLocationId: locationId, ...extra,
      },
    })).id;
  };
  return {
    storeId: store.id, main: main.id, bt: bt.id, lipa: lipa.id,
    owner: await person("owner", "OWNER", null), manager: await person("manager", "MANAGER", bt.id),
    btStaff: await person("bt", "STAFF", bt.id), mainStaff: await person("main", "STAFF", main.id), floater: await person("floater", "STAFF", null),
    atMain: await order(main.id), noStore: await order(null), atBt: await order(bt.id), atLipa: await order(lipa.id),
    heldBt: await order(bt.id, "ON_HOLD"), heldLipa: await order(lipa.id, "ON_HOLD"),
  };
}

test("the wall: who is behind it, what it refuses, and what the lists show", async () => {
  const fx = await fixture();

  // Who is behind the wall.
  assert.equal(await wallFor(fx.storeId, fx.owner, "OWNER"), null, "the owner sees everything");
  // 2026-11-22: a manager runs their own store only, and a store login with no store yet sees no store at all.
  const mgr = await wallFor(fx.storeId, fx.manager, "MANAGER");
  assert.equal(mgr?.locationId, fx.bt, "a manager is walled to their home store");
  assert.equal((await wallFor(fx.storeId, fx.floater, "STAFF"))?.locationId, NO_STORE_WALL, "a login with no store yet sees no store");
  const bt = await wallFor(fx.storeId, fx.btStaff, "STAFF");
  const main = await wallFor(fx.storeId, fx.mainStaff, "STAFF");
  assert.equal(bt?.locationId, fx.bt);
  assert.equal(main?.locationId, fx.main);

  // Orders: its own store's only; the main store also owns the orders that name no store.
  const inside = async (w: Wall | null, id: string) => orderInsideWall(fx.storeId, id, w);
  assert.deepEqual([await inside(bt, fx.atBt), await inside(bt, fx.atLipa), await inside(bt, fx.atMain), await inside(bt, fx.noStore)], [true, false, false, false]);
  assert.deepEqual([await inside(main, fx.atMain), await inside(main, fx.noStore), await inside(main, fx.atBt)], [true, true, false]);
  assert.equal(await inside(null, fx.atLipa), true, "no wall: every order");

  // The rule table, as the interceptor asks it.
  const ask = (w: Wall | null, method: string, path: string, id?: string) => checkWall(w, fx.storeId, method, path, { id });
  for (const [method, path] of [
    ["GET", "/admin/reports/profit"], ["GET", "/admin/reports/sales-by-payment"], ["GET", "/admin/analytics/summary"], ["GET", "/admin/purchases"], ["POST", "/admin/purchases"],
    ["GET", "/admin/suppliers"], ["POST", "/admin/purchase-orders"], ["GET", "/admin/purchase-orders/owed"], ["GET", "/admin/purchase-orders/suppliers"], ["POST", "/admin/purchase-orders/:id/cancel"], ["GET", "/admin/customers/export.csv"], ["GET", "/admin/crm/customers"],
    ["GET", "/admin/export"], ["GET", "/admin/rice/weekly"], ["POST", "/admin/products"], ["PATCH", "/admin/products/:id"], ["DELETE", "/admin/products/:id"], ["PUT", "/admin/products/:id/photo"],
    // 2026-12-01: the old whole-business money screens answered every login by address.
    ["GET", "/admin/bir/sales-journal"], ["GET", "/admin/bir/cash-receipts-journal"], ["GET", "/admin/erp/trial-balance"], ["GET", "/admin/erp/income-statement"], ["POST", "/admin/erp/backfill"],
    ["GET", "/admin/security/incidents"], ["GET", "/admin/registers/report"], ["GET", "/admin/registers/sessions"], ["GET", "/admin/registers/sessions/:id"],
  ] as const) {
    const v = await ask(bt, method, path);
    assert.deepEqual([v.ok, v.ok ? 0 : v.status], [false, 403], `${method} ${path} is for the owner`);
    assert.equal((await ask(null, method, path)).ok, true, `${method} ${path} stays open to the owner`);
  }
  for (const [method, path] of [["GET", "/admin/products"], ["GET", "/admin/products/categories"], ["GET", "/admin/orders"], ["GET", "/admin/customers"], ["GET", "/admin/customers/:id"], ["GET", "/admin/rice/daily"], ["GET", "/admin/analytics/daily"], ["GET", "/admin/expenses"], ["GET", "/admin/purchase-orders"], ["GET", "/admin/registers/current"], ["POST", "/admin/registers/open"]] as const) {
    assert.equal((await ask(bt, method, path)).ok, true, `${method} ${path} stays open to a store login`);
  }
  for (const path of ["/admin/orders/:id", "/admin/orders/:id/status", "/admin/orders/:id/payments", "/admin/orders/:id/void", "/admin/orders/:id/refund", "/admin/orders/:id/receipt", "/admin/pos/holds/:id/complete", "/admin/pos/preorders/:id/finalize", "/admin/pos/sells/:id/for-delivery"]) {
    const other = await ask(bt, "GET", path, fx.atLipa);
    assert.deepEqual([other.ok, other.ok ? 0 : other.status], [false, 404], `${path}: another store's order is not found`);
    assert.equal((await ask(bt, "GET", path, fx.atBt)).ok, true, `${path}: its own order is fine`);
    assert.equal((await ask(null, "GET", path, fx.atLipa)).ok, true, `${path}: the owner opens any order`);
  }

  // The new owner-only rules (vouchers, payment methods, delivery areas, customer approval): walled logins are refused.
  for (const [method, path] of [["POST", "/admin/vouchers"], ["PATCH", "/admin/vouchers/:id"], ["POST", "/admin/payment-methods"], ["POST", "/admin/delivery-zones"], ["PATCH", "/admin/delivery-zones/:id"], ["DELETE", "/admin/delivery-zones/:id"], ["PATCH", "/admin/customers/:id/approval"]] as const) {
    const v = await ask(bt, method, path);
    assert.deepEqual([v.ok, v.ok ? 0 : v.status], [false, 403], `${method} ${path} is for the owner`);
    assert.equal((await ask(null, method, path)).ok, true, `${method} ${path} stays open to the owner`);
  }
  for (const [method, path] of [["GET", "/admin/vouchers"], ["GET", "/admin/payment-methods"], ["GET", "/admin/delivery-zones"]] as const) {
    assert.equal((await ask(bt, method, path)).ok, true, `${method} ${path}: reading stays open to a store login`);
  }

  // Finding 20: a staff login with NO home store is a counter login: no wall on the order lists,
  // but every owner-only rule refuses it, the same as a walled login.
  assert.equal(await isCounterLogin(fx.storeId, fx.floater, "STAFF"), true);
  assert.equal(await isCounterLogin(fx.storeId, fx.btStaff, "STAFF"), true);
  assert.equal(await isCounterLogin(fx.storeId, fx.owner, "OWNER"), false);
  assert.equal(await isCounterLogin(fx.storeId, fx.manager, "MANAGER"), false);
  const floater = (method: string, path: string, id?: string) => checkWall(null, fx.storeId, method, path, { id }, true);
  for (const [method, path] of [["GET", "/admin/reports/profit"], ["GET", "/admin/purchases"], ["POST", "/admin/suppliers"], ["POST", "/admin/products"], ["PATCH", "/admin/products/:id"], ["POST", "/admin/vouchers"], ["POST", "/admin/payment-methods"], ["POST", "/admin/delivery-zones"], ["PATCH", "/admin/customers/:id/approval"], ["GET", "/admin/export"]] as const) {
    const v = await floater(method, path);
    assert.deepEqual([v.ok, v.ok ? 0 : v.status], [false, 403], `no home store: ${method} ${path} is for the owner`);
  }
  for (const [method, path] of [["GET", "/admin/products"], ["GET", "/admin/orders"], ["GET", "/admin/customers"]] as const) {
    assert.equal((await floater(method, path)).ok, true, `no home store: ${method} ${path} stays open`);
  }
  const noStore = await wallFor(fx.storeId, fx.floater, "STAFF");
  assert.equal((await checkWall(noStore, fx.storeId, "GET", "/admin/orders/:id", { id: fx.atLipa }, true)).ok, false, "no store yet: no store's orders");

  // A walled manager: the whole-business screens are refused, but the `managerMay` routes (their own
  // store's product pictures and new products, customer approval) stay open; the route limits them.
  for (const [method, path] of [["GET", "/admin/reports/profit"], ["GET", "/admin/export"], ["GET", "/admin/payable/summary"], ["POST", "/admin/vouchers"]] as const) {
    assert.equal((await checkWall(mgr, fx.storeId, method, path, {}, false)).ok, false, `manager: ${method} ${path} is for the owner`);
  }
  for (const [method, path] of [["POST", "/admin/products"], ["PUT", "/admin/products/:id/photo"], ["PATCH", "/admin/customers/:id/approval"]] as const) {
    assert.equal((await checkWall(mgr, fx.storeId, method, path, {}, false)).ok, true, `manager: ${method} ${path} stays open`);
  }
  assert.equal((await checkWall(mgr, fx.storeId, "GET", "/admin/orders/:id", { id: fx.atLipa }, false)).ok, false, "manager: another store's order is not found");

  // The lists, read behind a wall.
  const ids = async () => (await prisma.order.findMany({ where: { storeId: fx.storeId, AND: [orderWall()] }, select: { id: true } })).map((o) => o.id).sort();
  assert.deepEqual(await runWithWall(bt, ids), [fx.atBt, fx.heldBt].sort());
  assert.deepEqual(await runWithWall(main, ids), [fx.atMain, fx.noStore].sort());
  assert.equal((await ids()).length, 6, "outside a request there is no wall");
  assert.equal((await runWithWall(wallAt(fx.lipa, fx.main), ids)).length, 2);

  const pos = new PosService(new LoyaltyService());
  assert.deepEqual((await runWithWall(bt, () => pos.listHolds(fx.storeId))).map((h) => h.id), [fx.heldBt], "held sales: its own store's");
  assert.equal((await pos.listHolds(fx.storeId)).length, 2);

  const analytics = new AnalyticsService();
  const count = (rows: { count: number }[]) => rows.reduce((a, r) => a + r.count, 0);
  assert.equal(count(await runWithWall(bt, () => analytics.statusBreakdown(fx.storeId)) as { count: number }[]), 2, "Home numbers: its own store's orders");
  assert.equal(count(await analytics.statusBreakdown(fx.storeId) as { count: number }[]), 6);
});

test("every route that names an order in its address is covered by the wall", () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) walk(p); else if (f.endsWith(".controller.ts")) files.push(p); } };
  walk(join(import.meta.dirname, ".."));
  const routes: string[] = [];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const prefix = /@Controller\(\s*"([^"]*)"\s*\)/.exec(src)?.[1] ?? "";
    if (!prefix.startsWith("admin")) continue;
    // @Get() with no path is the controller's own address (e.g. GET /admin/purchase-orders).
    for (const m of src.matchAll(/@(?:Get|Post|Patch|Put|Delete)\(\s*(?:"([^"]*)")?\s*\)/g)) routes.push(`/${prefix}/${m[1] ?? ""}`.replace(/\/+/g, "/").replace(/(.)\/$/, "$1"));
  }
  assert.ok(routes.length > 100, "the controllers were read");
  const orderRoutes = routes.filter((r) => /\/(orders|holds|preorders|sells)\/:/.test(r) && !/\/(agent-orders|purchase-orders|erp)\//.test(r)); // the ledger routes are owner and manager only
  assert.ok(orderRoutes.length >= 15, `order routes found: ${orderRoutes.length}`);
  const own = WALL_RULES.filter((r) => r.kind === "own-order");
  for (const r of orderRoutes) assert.ok(own.some((rule) => rule.path.test(r)), `${r} names an order but no wall rule covers it (use ":id" and add it to WALL_RULES)`);
  // And every rule still points at a real route.
  for (const rule of WALL_RULES) assert.ok(routes.some((r) => rule.path.test(r)), `wall rule ${rule.path} matches no route`);
});
