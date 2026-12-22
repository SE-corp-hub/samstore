// A counter sale brought to the customer by the hub's delivery person, against the real DB (hub-drops.ts):
//   * sending it changes nothing of the sale: still a finished counter sale, same day, same money;
//   * it is on the list sent to the hub until it is delivered, taken back, or the sale is no sale any more;
//   * the hub's Not delivered leaves it open with the reason, its Delivered closes it, each once;
//   * only a finished counter sale can be sent, a delivered one cannot be sent or taken back again;
//   * the beat sends the whole open list to a hub that takes them, and only when it changed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { prisma } from "../persistence/prisma-repositories.js";
import { InMemoryCartRepository, InMemoryCatalogRepository, InMemoryStoreRepository } from "../persistence/repositories.js";
import { HubOrderService, syncWithHub } from "./hub-orders.service.js";
import { CounterDropService, hubDrops, readDropTap } from "./hub-drops.js";

const SAMPLES = JSON.parse(readFileSync(new URL("../../../../docs/hub-link/samples.json", import.meta.url), "utf8")) as {
  drop: { sent: Record<string, unknown>; delivered: Record<string, unknown>; missed: Record<string, unknown> };
};

const run = `HDR${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const customerIds: string[] = [];
let seq = 0;
let n = 0;

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where });
    await prisma.deliveryBooking.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderItem.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  if (customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  await prisma.$disconnect();
});

async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Drops ${seq}` } });
  storeIds.push(store.id);
  const main = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const customer = await prisma.customer.create({ data: { name: "Aling Rosa", phone: `+63917${String(Date.now() + seq).slice(-7)}`, address: "Purok 2, San Roque", email: null, passwordHash: null } });
  customerIds.push(customer.id);
  const sc = await prisma.storeCustomer.create({ data: { storeId: store.id, customerId: customer.id } });
  return { storeId: store.id, slug: store.slug, main: main.id, customerId: sc.id, phone: customer.phone! };
}
type Fx = Awaited<ReturnType<typeof fixture>>;

/** A sale rung up at the counter: finished and paid, as the POS saves it. */
async function counterSale(fx: Fx, o: { customer?: boolean; method?: string; source?: string; status?: string } = {}) {
  n += 1;
  return prisma.order.create({
    data: {
      orderNumber: `${run}-${n}`, storeId: fx.storeId, status: (o.status ?? "COMPLETED") as never, source: o.source ?? "pos", currencyCode: "PHP", subtotalMinor: 262_500, deliveryFeeMinor: 0, discountMinor: 0, totalMinor: 262_500,
      snapshot: {}, paymentMethod: o.method ?? "cash", paymentStatus: "COLLECTED", cartToken: "", customerName: o.customer ? "Aling Rosa" : "Walk-in", customerPhone: "", deliveryAddressLine1: "",
      fulfillmentType: "PICKUP", sellingLocationId: fx.main, ...(o.customer ? { storeCustomerId: fx.customerId } : {}),
      items: { create: [
        { productName: "Dinorado 25 kg", sku: "DINO-25", unitPriceMinor: 125_000, quantity: 2, lineTotalMinor: 250_000, soldBy: "PIECE" },
        { productName: "Jasmine (loose)", sku: "JAS-L", unitPriceMinor: 5_000, quantity: 2_500, lineTotalMinor: 12_500, soldBy: "KILO", grams: 2_500 },
      ] },
    },
  });
}

const counter = new CounterDropService(prisma);
const link = hubDrops(prisma);
const must = <T,>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value; };
const why = (r: { ok: boolean; error?: unknown }) => { const e = r.error as { message?: string; errors?: string[] } | undefined; return e?.message ?? e?.errors?.join(" ") ?? ""; };

test("a counter sale sent for delivery stays the same sale, and is on the hub's list until it is delivered", async () => {
  const fx = await fixture();
  const sale = await counterSale(fx);

  // Not sent yet: nothing for the hub. A walk-in sale has no name to show, so the form starts empty.
  assert.deepEqual(await link.open(fx.storeId), { drops: [], fresh: [] });
  const before = must(await counter.view(fx.storeId, sale.id));
  assert.deepEqual([before.state, before.blocked, before.nameFixed, before.name], ["none", "", false, ""]);

  // The address is needed, and a name for a walk-in.
  const bad = await counter.send(fx.storeId, "user-1", sale.id, { address: " " });
  assert.equal(why(bad), "Type the address to deliver to. Type the customer's name.");

  const sent = must(await counter.send(fx.storeId, "user-1", sale.id, { name: "Aling Rosa", phone: "0917 555 0101", address: "Purok 2, San Roque", note: "Blue gate" }));
  assert.equal(sent.state, "waiting");
  // The sale itself: still finished, still paid, still a counter sale. Only who and where were added.
  const kept = await prisma.order.findUniqueOrThrow({ where: { id: sale.id } });
  assert.deepEqual([kept.status, kept.source, kept.paymentStatus, kept.totalMinor, kept.fulfillmentType], ["COMPLETED", "pos", "COLLECTED", 262_500, "PICKUP"]);
  assert.deepEqual([kept.customerName, kept.customerPhone, kept.deliveryAddressLine1, kept.landmark], ["Aling Rosa", "0917 555 0101", "Purok 2, San Roque", "Blue gate"]);

  // What the hub is sent: as in the shared samples, but for this sale's own number and time.
  const open = await link.open(fx.storeId);
  assert.deepEqual(open.fresh, [sale.orderNumber]);
  assert.deepEqual({ store: "sam-store", ...open.drops[0] }, { ...SAMPLES.drop.sent, orderNumber: sale.orderNumber, soldAt: kept.createdAt.toISOString() });

  // The hub took it: it shows as on the list, and is still sent as open (the whole list, every time).
  await link.sent(fx.storeId, [sale.orderNumber]);
  assert.equal(must(await counter.view(fx.storeId, sale.id)).state, "listed");
  assert.deepEqual((await link.open(fx.storeId)).fresh, []);
  assert.equal((await link.open(fx.storeId)).drops.length, 1);

  // Not delivered: it stays open with the reason, written once however often the hub offers the tap.
  const missed = readDropTap({ ...SAMPLES.drop.missed, orderNumber: sale.orderNumber })!.tap;
  assert.equal(await link.tap(fx.storeId, missed), null);
  assert.equal(await link.tap(fx.storeId, missed), null);
  const tried = must(await counter.view(fx.storeId, sale.id));
  assert.equal(tried.state, "listed");
  assert.equal(tried.lines.filter((l) => l.say === "Not delivered: Nobody was home (tapped in the hub by jun)").length, 1);

  // Delivered: off the list, once, and the sale says so in its history.
  const delivered = readDropTap({ ...SAMPLES.drop.delivered, orderNumber: sale.orderNumber })!.tap;
  assert.equal(await link.tap(fx.storeId, delivered), null);
  assert.equal(await link.tap(fx.storeId, delivered), null);
  assert.deepEqual(await link.open(fx.storeId), { drops: [], fresh: [] });
  const done = must(await counter.view(fx.storeId, sale.id));
  assert.deepEqual([done.state, done.blocked], ["delivered", "This sale was already delivered."]);
  const history = await prisma.orderStatusHistory.findMany({ where: { orderId: sale.id }, orderBy: { createdAt: "asc" } });
  assert.deepEqual(history.map((h) => h.reason), [
    "Sent for delivery: Purok 2, San Roque. It goes on the hub's Deliveries list; nothing is collected at the door.",
    "Not delivered: Nobody was home (tapped in the hub by jun). It comes back to the store until it is tried again.",
    "Delivered to the customer (tapped in the hub by jun).",
  ]);
  assert.ok(history.every((h) => h.fromStatus === "COMPLETED" && h.toStatus === "COMPLETED"));
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: sale.id } })).status, "COMPLETED");

  // Delivered is the end: it cannot be sent or taken back again.
  assert.equal(why(await counter.send(fx.storeId, "user-1", sale.id, { name: "Aling Rosa", address: "Purok 2" })), "This sale was already delivered.");
  assert.equal(why(await counter.takeBack(fx.storeId, "user-1", sale.id)), "This sale was already delivered.");
});

test("a sale with a customer keeps the customer's name; credit is not collected at the door either", async () => {
  const fx = await fixture();
  const sale = await counterSale(fx, { customer: true, method: "credit" });
  // The form starts with what the store knows of the customer.
  const start = must(await counter.view(fx.storeId, sale.id));
  assert.deepEqual([start.nameFixed, start.name, start.phone, start.address], [true, "Aling Rosa", fx.phone, "Purok 2, San Roque"]);
  must(await counter.send(fx.storeId, "user-1", sale.id, { name: "Somebody else", phone: fx.phone, address: "Purok 2, San Roque" }));
  const [drop] = (await link.open(fx.storeId)).drops;
  assert.deepEqual([drop!.name, drop!.paid, drop!.note], ["Aling Rosa", false, undefined]);
});

test("changed details are sent again; taken back, refunded or sent by mistake leaves the list", async () => {
  const fx = await fixture();
  const sale = await counterSale(fx);
  must(await counter.send(fx.storeId, "user-1", sale.id, { name: "Mang Ben", address: "Purok 5" }));
  await link.sent(fx.storeId, [sale.orderNumber]);
  // A new address: the hub has not heard of it, so it is fresh again.
  assert.equal(must(await counter.send(fx.storeId, "user-1", sale.id, { name: "Mang Ben", address: "Purok 6, by the chapel" })).state, "waiting");
  const again = await link.open(fx.storeId);
  assert.deepEqual([again.fresh, again.drops[0]!.address], [[sale.orderNumber], "Purok 6, by the chapel"]);

  // Taken back at the counter: not open any more, and not twice.
  assert.equal(must(await counter.takeBack(fx.storeId, "user-1", sale.id)).state, "off");
  assert.deepEqual(await link.open(fx.storeId), { drops: [], fresh: [] });
  assert.equal(why(await counter.takeBack(fx.storeId, "user-1", sale.id)), "This sale is not on the delivery list.");
  // … and it can be sent again after that.
  assert.equal(must(await counter.send(fx.storeId, "user-1", sale.id, { name: "Mang Ben", address: "Purok 6" })).state, "waiting");
  assert.equal((await link.open(fx.storeId)).drops.length, 1);

  // The sale is refunded: it is no delivery any more, whatever the booking says.
  await prisma.order.update({ where: { id: sale.id }, data: { status: "CANCELLED" } });
  assert.deepEqual(await link.open(fx.storeId), { drops: [], fresh: [] });
  assert.equal(must(await counter.view(fx.storeId, sale.id)).blocked, "This sale is not a finished sale any more, so it cannot be sent for delivery.");
});

test("only a finished counter sale of this store can be sent; a tap the store cannot place is answered in words", async () => {
  const fx = await fixture();
  const other = await fixture();
  const hubOrder = await counterSale(fx, { source: "hub" });
  const held = await counterSale(fx, { status: "ON_HOLD" });
  const input = { name: "Mang Ben", address: "Purok 5" };
  assert.match(why(await counter.send(fx.storeId, "user-1", hubOrder.id, input)), /^Only a sale made at the counter is sent this way\./);
  assert.match(why(await counter.send(fx.storeId, "user-1", held.id, input)), /^This sale is not a finished sale any more/);
  // Another store's sale is not found at all.
  const theirs = await counterSale(other);
  assert.equal(why(await counter.send(fx.storeId, "user-1", theirs.id, input)), "Sale not found");
  assert.equal(await prisma.deliveryBooking.count({ where: { storeId: { in: [fx.storeId, other.storeId] } } }), 0);

  const never = await counterSale(fx);
  assert.equal(await link.tap(fx.storeId, { orderNumber: never.orderNumber, step: "delivered" }), "This sale was not sent for delivery in Sam Store");
  assert.equal(await link.tap(fx.storeId, { orderNumber: "NO-SUCH", step: "delivered" }), "Sam Store has no counter sale with this number");
  assert.equal(readDropTap({ id: 1, store: fx.slug, orderNumber: never.orderNumber, step: "on the way" }), null);
});

test("the beat sends the whole open list to a hub that takes counter deliveries, and only when it changed", async () => {
  const fx = await fixture();
  const sale = await counterSale(fx);
  must(await counter.send(fx.storeId, "user-1", sale.id, { name: "Mang Ben", phone: "09175550102", address: "Purok 5" }));

  const stores = new InMemoryStoreRepository();
  stores.seed({ id: fx.storeId, slug: fx.slug, name: "Drops", status: "ACTIVE" } as never);
  const svc = new HubOrderService(stores, new InMemoryCatalogRepository(), new InMemoryCartRepository(), {} as never, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { drops: link });
  type Sent = { drops?: { orderNumber: string; store: string }[]; dropsWhole?: boolean; dropTaps?: unknown };
  const said: { body: Sent | null } = { body: null };
  let dropTaps: unknown[] | undefined;
  const hub = (async (_url: string, init: RequestInit = {}) => {
    if (init.method === "POST") said.body = JSON.parse(String(init.body)) as Sent;
    return Response.json(init.method === "POST" ? { ok: true } : { stores: [fx.slug], orders: [], ...(dropTaps ? { dropTaps } : {}) });
  }) as unknown as typeof fetch;
  const lastSaid = (): Sent | null => said.body;
  const beat = async (full = true) => { said.body = null; await syncWithHub(svc, "https://hub.example", "h".repeat(40), hub, { full }); return lastSaid(); };

  // An older hub says nothing of counter deliveries: it is sent none, and the sale keeps waiting.
  assert.equal((await beat())!.drops, undefined);
  assert.equal(must(await counter.view(fx.storeId, sale.id)).state, "waiting");

  // A hub that takes them: the whole list goes, and the sale is on the hub's list once the hub kept it.
  dropTaps = [];
  const first = (await beat())!;
  assert.deepEqual([first.drops!.map((d) => [d.store, d.orderNumber]), first.dropsWhole], [[[fx.slug, sale.orderNumber]], true]);
  assert.equal(must(await counter.view(fx.storeId, sale.id)).state, "listed");
  // Nothing changed: the list is not sent again, and a quick beat with nothing waiting says nothing at all.
  assert.equal((await beat())!.drops, undefined);
  assert.equal(await beat(false), null);

  // The hub's taps are answered, also on a quick beat; after Delivered the list is sent again, empty.
  dropTaps = [
    { id: 30, store: fx.slug, orderNumber: sale.orderNumber, step: "missed", why: "Nobody was home", by: "jun", at: "2026-12-23T03:15:00.000Z" },
    { id: 31, store: fx.slug, orderNumber: sale.orderNumber, step: "delivered", by: "jun" },
    { id: 32, store: fx.slug, orderNumber: "NO-SUCH", step: "delivered" },
    { id: 33, store: fx.slug, orderNumber: sale.orderNumber, step: "lost" },
  ];
  assert.deepEqual((await beat(false))!.dropTaps, [
    { id: 30, ok: true },
    { id: 31, ok: true },
    { id: 32, error: "Sam Store has no counter sale with this number" },
    { id: 33, error: "Sam Store could not read this tap" },
  ]);
  dropTaps = [];
  assert.deepEqual((await beat())!.drops, []);
  assert.equal(must(await counter.view(fx.storeId, sale.id)).state, "delivered");
});
