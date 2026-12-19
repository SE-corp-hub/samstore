// Voice ordering, Phase 0: the voice test's database parts (voice.service.ts), against the real DB.
//   * the list Claude picks from is this business's rice at the store being sold at (its own price there, the rice
//     hidden there left out) and this business's customers; the Bodega is not a place to sell from;
//   * one business never sees, marks or counts another business's voice tests (cross-tenant);
//   * the voice log keeps 30 days: older rows of the same business go, other businesses' rows stay.
// Claude is replaced by a stand-in here (no key, no network): it answers "2 of the first rice".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../persistence/prisma-repositories.js";
import { setClaudeForTests } from "./voice-read.js";
import { runTest, saveCheck, storeCatalog, testHistory, usedToday } from "./voice.service.js";

const run = `VOX${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const customerIds: string[] = [];
let seq = 0;

after(async () => {
  setClaudeForTests(null);
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    await prisma.voiceLog.deleteMany({ where });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.locationPrice.deleteMany({ where });
    await prisma.productHiddenAt.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  await prisma.$disconnect();
});

async function business() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Voice test ${seq}` } });
  storeIds.push(store.id);
  const s1 = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true, sellPerKilo: true } });
  const lipa = await prisma.warehouse.create({ data: { storeId: store.id, name: "Lipa", code: "S3", type: "STORE" } });
  const wh = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bodega", code: "WH", type: "WAREHOUSE" } });
  const alsa = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-A25`, name: "Alsa 25kg", priceMinor: 130_000, costMinor: 120_000 } });
  const hidden = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-H25`, name: "Hidden 25kg", priceMinor: 100_000, costMinor: 90_000 } });
  const kilo = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-SK`, name: "Sinandomeng · per kilo", priceMinor: 5_400, costMinor: 4_800, stockBaseUnit: "g", stockBaseQuantity: 1 } });
  await prisma.locationPrice.create({ data: { storeId: store.id, productId: alsa.id, warehouseId: s1.id, priceMinor: 132_000 } });
  await prisma.productHiddenAt.create({ data: { storeId: store.id, productId: hidden.id, warehouseId: s1.id } });
  const nena = await prisma.customer.create({ data: { name: `Nena ${run}-bauan` } });
  customerIds.push(nena.id);
  await prisma.storeCustomer.create({ data: { storeId: store.id, customerId: nena.id, addedAtId: s1.id } });
  return { store, s1, lipa, wh, alsa, hidden, kilo };
}

/** A stand-in for Claude that adds 2 of the first rice on the list and records what it was sent. */
function fakeClaude() {
  const sent: { system: { text: string }[] }[] = [];
  setClaudeForTests({
    beta: {
      messages: {
        parse: async (p: { system: { text: string }[] }) => {
          sent.push(p);
          return {
            stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
            parsed_output: { intent: "order", customer: null, actions: [{ op: "add", heard: "dalawang Alsa", product_id: "P1", options: [], line_id: null, qty: 2, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null }], ignored: [], not_allowed: null },
          };
        },
      },
    },
  } as never);
  return sent;
}

test("the list is this business's rice at the store being sold at, with its own price; the Bodega does not sell", async () => {
  const a = await business();
  const built = await storeCatalog(a.store.id, a.s1.id);
  assert.ok(built);
  const names = built.catalog.products.map((p) => p.name);
  assert.ok(names.includes("Alsa 25kg"));
  assert.ok(!names.includes("Hidden 25kg"), "hidden at this store");
  const alsa = built.catalog.products.find((p) => p.name === "Alsa 25kg")!;
  assert.equal(alsa.price, 1320, "the store's own price, in pesos");
  assert.equal(built.ids.product.get(alsa.id), a.alsa.id);
  assert.ok(built.catalog.products.some((p) => p.size === "kilo"), "per kilo sold here");
  assert.deepEqual(built.catalog.customers.map((c) => [c.name, c.town]), [[`Nena ${run}`, "Bauan"]], "said without the town tag, town kept");

  const lipa = await storeCatalog(a.store.id, a.lipa.id);
  assert.ok(lipa);
  assert.ok(!lipa.catalog.products.some((p) => p.size === "kilo"), "Lipa does not sell per kilo here");
  assert.equal(await storeCatalog(a.store.id, a.wh.id), null, "the Bodega is not a selling place");
});

test("one business never reads, marks or counts another business's voice tests", async () => {
  const a = await business();
  const b = await business();
  const sent = fakeClaude();
  const t = await runTest({ storeId: a.store.id, userId: "owner-a", locationId: a.s1.id, typed: "dalawang Alsa", readers: ["fast"] });
  assert.ok(t);
  assert.deepEqual(t.read[0]!.readable?.lines, ["Add 2 × Alsa 25kg"]);
  assert.ok(sent[0]!.system[1]!.text.includes("Alsa 25kg"), "the catalog went to Claude");
  assert.ok(!sent[0]!.system[1]!.text.includes(a.alsa.id), "short ids only, never the app's ids");

  // Business B: not A's store, not A's test.
  assert.equal(await runTest({ storeId: b.store.id, userId: "owner-b", locationId: a.s1.id, typed: "dalawang Alsa", readers: ["fast"] }), null);
  assert.equal(await storeCatalog(b.store.id, a.s1.id), null);
  assert.equal(await saveCheck(b.store.id, t.id, { readers: { fast: false } }), false);
  assert.equal((await testHistory(b.store.id)).total, 0);
  assert.equal(await usedToday(b.store.id), 0);

  // Business A: its own test, its own marks, its own count.
  assert.equal(await saveCheck(a.store.id, t.id, { rightService: "none", said: "  dalawang Alsa po  ", readers: { fast: true } }), true);
  assert.equal(await saveCheck(a.store.id, t.id, { readers: { strong: false } }), true);
  const row = await prisma.voiceLog.findUniqueOrThrow({ where: { id: t.id } });
  assert.deepEqual(row.check, { rightService: "none", said: "dalawang Alsa po", readers: { fast: true, strong: false } });
  const h = await testHistory(a.store.id);
  assert.equal(h.total, 1);
  assert.equal(h.readers.find((r) => r.reader === "fast")!.right, 1);
  assert.equal(await usedToday(a.store.id), 1);
});

test("the voice log keeps 30 days, for each business on its own", async () => {
  const a = await business();
  const b = await business();
  fakeClaude();
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  const oldA = await prisma.voiceLog.create({ data: { storeId: a.store.id, userId: "x", screen: "test", heard: [], read: [], createdAt: old } });
  const oldB = await prisma.voiceLog.create({ data: { storeId: b.store.id, userId: "x", screen: "test", heard: [], read: [], createdAt: old } });
  await runTest({ storeId: a.store.id, userId: "owner-a", locationId: a.s1.id, typed: "isang Alsa", readers: ["fast"] });
  assert.equal(await prisma.voiceLog.findUnique({ where: { id: oldA.id } }), null, "A's old row is gone");
  assert.ok(await prisma.voiceLog.findUnique({ where: { id: oldB.id } }), "B's row is not A's to remove");
});
