// Voice ordering on the screens (2026-12-19): the database parts (voice-pos.service.ts), against the real DB.
//   * Speak is off per store until the owner turns it on; one business cannot switch another's store;
//   * a step reads with Sonnet while learning and Haiku answers the same words quietly; after the switch Haiku reads
//     and Sonnet reads too only when Haiku's answer fails the app checks;
//   * the Bodega is not a place to sell from, but its stock screens may use voice;
//   * what the seller kept is saved, words learned from picks wait for the owner, a Yes puts them on the rice;
//   * cross-tenant: business B cannot keep, decide or rename anything of business A's.
// Claude is replaced by a stand-in here (no key, no network).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../persistence/prisma-repositories.js";
import { setClaudeForTests } from "./voice-read.js";
import { usedToday } from "./voice.service.js";
import {
  decideWord, keepTestList, lastTestList, learningProgress, saveKept, saveVoiceSettings, screenCatalog, setAlsoCalled, shadowsDone,
  switchMode, voiceLogList, voiceSettings, voiceStep, waitingWords,
} from "./voice-pos.service.js";

const run = `VPOS${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const customerIds: string[] = [];
let seq = 0;
const ENV = { ANTHROPIC_API_KEY: "test" } as NodeJS.ProcessEnv;

after(async () => {
  setClaudeForTests(null);
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    await prisma.voiceLog.deleteMany({ where });
    await prisma.voiceWord.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
    await prisma.product.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  await prisma.$disconnect();
});

async function business() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Voice POS test ${seq}` } });
  storeIds.push(store.id);
  const s1 = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const wh = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bodega", code: "WH", type: "WAREHOUSE" } });
  const alsa = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-A25`, name: "Alsa 25kg", priceMinor: 130_000, costMinor: 120_000 } });
  const dino = await prisma.product.create({ data: { storeId: store.id, sku: `${run}-${seq}-D25`, name: "Riz Dinorado 25kg", priceMinor: 160_000, costMinor: 150_000 } });
  const nena = await prisma.customer.create({ data: { name: `Nena ${run}-bauan` } });
  customerIds.push(nena.id);
  const sc = await prisma.storeCustomer.create({ data: { storeId: store.id, customerId: nena.id, addedAtId: s1.id } });
  return { store, s1, wh, alsa, dino, sc };
}

/** Haiku and Sonnet stand-ins: each answers with the product id given for its model. */
function fakeClaude(byModel: { fast: string; strong: string }) {
  const models: string[] = [];
  setClaudeForTests({
    beta: {
      messages: {
        parse: async (p: { model: string }) => {
          models.push(p.model);
          const pid = p.model.includes("haiku") ? byModel.fast : byModel.strong;
          return {
            stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
            parsed_output: { intent: "sale", customer: { heard: "kay Nena", match: "found", customer_id: "C1", options: [], new_name: null, town: null, phone: null }, actions: [{ op: "add", heard: "dalawang Dino", product_id: pid, options: [], line_id: null, qty: 2, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null }], ignored: [], not_allowed: null },
          };
        },
      },
    },
  } as never);
  return models;
}

test("Speak is off per store until the owner turns it on; another business cannot switch it", async () => {
  const a = await business();
  const b = await business();
  assert.deepEqual((await voiceSettings(a.store.id)).on, { [a.s1.id]: false, [a.wh.id]: false });
  const s = await saveVoiceSettings(a.store.id, { who: "all", practice: true, on: { [a.s1.id]: true } });
  assert.equal(s.who, "all");
  assert.equal(s.practice, true);
  assert.equal(s.on[a.s1.id], true);
  await saveVoiceSettings(b.store.id, { on: { [a.wh.id]: true } });
  assert.equal((await voiceSettings(a.store.id)).on[a.wh.id], false, "B cannot switch A's Bodega");
  assert.equal((await voiceSettings(b.store.id)).who, "owner", "the default: the owner only");
});

test("learning: Sonnet's answer is shown, Haiku answers quietly, the step is logged with words only", async () => {
  const a = await business();
  const models = fakeClaude({ fast: "P1", strong: "P2" }); // A to Z: P1 = Alsa, P2 = Riz Dinorado
  const r = await voiceStep({
    storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "kay Nena dalawang Dino",
    cart: { customerId: null, lines: [{ key: "k1", productId: a.alsa.id, qty: 1, sourceLocationId: null }] }, previous: "",
  }, ENV);
  await shadowsDone();
  assert.ok(r);
  assert.equal(r.error, null);
  assert.equal(r.reader, "strong");
  assert.equal(r.answer?.actions[0]?.productId, a.dino.id);
  assert.equal(r.answer?.customer?.customerId, a.sc.id);
  assert.deepEqual(models.sort(), ["claude-haiku-5-5", "claude-sonnet-5-5"]);
  const row = await prisma.voiceLog.findUniqueOrThrow({ where: { id: r.id } });
  assert.equal(row.screen, "pos");
  const reads = row.read as { reader: string; main: boolean; shadow?: boolean; answer: { actions: { productId: string }[] } }[];
  assert.equal(reads.length, 2);
  assert.equal(reads.find((x) => x.main)?.reader, "strong");
  assert.equal(reads.find((x) => x.shadow)?.answer.actions[0]?.productId, a.alsa.id);

  // The seller kept Riz Dinorado × 2 for Nena: Sonnet matched, Haiku did not.
  assert.equal(await saveKept(a.store.id, r.id, { outcome: "ok", customer: { customerId: a.sc.id, newName: null }, rows: [{ op: "add", productId: a.dino.id, lineKey: null, qty: 2, price: null, sourceStoreId: null }] }), true);
  const p = await learningProgress(a.store.id);
  assert.equal(p.steps, 1);
  assert.equal(p.haikuMatch, 0);
  assert.equal(p.sonnetMatch, 100);
  assert.equal(p.ready, false);
  assert.equal(p.goals.length, 5);
  const sw = await switchMode(a.store.id, "haiku");
  assert.equal(sw.ok, false, "no switch before every goal has a tick");
});

test("after the switch: Haiku reads; Sonnet reads only when Haiku's answer fails the checks", async () => {
  const a = await business();
  await prisma.storeSettings.create({ data: { storeId: a.store.id, voiceMode: "haiku" } });
  let models = fakeClaude({ fast: "P1", strong: "P2" });
  const ok = await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "dalawang Alsa" }, ENV);
  await shadowsDone();
  assert.equal(ok?.reader, "fast");
  assert.deepEqual(models, ["claude-haiku-5-5"], "no shadow, no backup");
  models = fakeClaude({ fast: "P99", strong: "P2" });
  const backed = await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "dalawang Dino" }, ENV);
  assert.equal(backed?.reader, "strong");
  assert.deepEqual(models, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
  assert.equal(backed?.answer?.actions[0]?.productId, a.dino.id);
  // Go back to Sonnet: any time.
  assert.deepEqual(await switchMode(a.store.id, "learning"), { ok: true, mode: "learning" });
});

test("the Bodega does not sell, but its stock screens may use voice", async () => {
  const a = await business();
  fakeClaude({ fast: "P1", strong: "P1" });
  assert.equal(await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.wh.id, screen: "pos", typed: "isang Alsa" }, ENV), null);
  const inv = await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.wh.id, screen: "inventory", typed: "dumating 10 Alsa" }, ENV);
  await shadowsDone();
  assert.equal(inv?.answer?.actions[0]?.productId, a.alsa.id);
  assert.equal((await screenCatalog(a.store.id, a.wh.id, "inventory"))?.catalog.customers.length, 0, "no customers on stock screens");
});

test("words learned from picks wait for the owner; Yes puts them on the rice; cross-tenant refused", async () => {
  const a = await business();
  const b = await business();
  fakeClaude({ fast: "P2", strong: "P2" });
  const r = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "isang Dino" }, ENV))!;
  await shadowsDone();
  const kept = { outcome: "changed" as const, rows: [{ op: "add", productId: a.dino.id, lineKey: null, qty: 1, price: null, sourceStoreId: null, chose: true }] };
  assert.equal(await saveKept(b.store.id, r.id, kept), false, "B cannot mark A's step");
  assert.equal(await saveKept(a.store.id, r.id, kept, [{ kind: "product", word: "Dino!", targetId: a.dino.id }, { kind: "product", word: "Alsa", targetId: a.alsa.id }]), true);
  await saveKept(a.store.id, r.id, kept, [{ kind: "product", word: "Dino", targetId: a.dino.id }, { kind: "product", word: "Dino", targetId: b.dino.id }]);
  const waiting = await waitingWords(a.store.id);
  assert.deepEqual(waiting.map((w) => [w.word, w.target, w.count]), [["Dino", "Riz Dinorado 25kg", 2]], "the rice's own name is not a new word; B's rice is not A's");
  assert.equal((await waitingWords(b.store.id)).length, 0);
  assert.equal(await decideWord(b.store.id, waiting[0]!.id, true, "ub"), false, "B cannot say Yes to A's word");
  assert.equal(await decideWord(a.store.id, waiting[0]!.id, true, "ua"), true);
  assert.deepEqual((await prisma.product.findUniqueOrThrow({ where: { id: a.dino.id } })).alsoCalled, ["Dino"]);
  const built = await screenCatalog(a.store.id, a.s1.id, "pos");
  assert.deepEqual(built?.catalog.products.find((p) => p.name === "Riz Dinorado 25kg")?.also_called, ["Dino"]);
  // By hand: Products › Also called, Customers › Nicknames.
  assert.deepEqual(await setAlsoCalled(a.store.id, "customer", a.sc.id, [" Aling Nena ", "aling nena", "Ate N"]), ["Aling Nena", "Ate N"]);
  assert.equal(await setAlsoCalled(b.store.id, "product", a.alsa.id, ["X"]), null, "B cannot rename A's rice");
  assert.deepEqual((await prisma.product.findUniqueOrThrow({ where: { id: a.alsa.id } })).alsoCalled, []);
  // The voice log: A's steps only.
  assert.equal((await voiceLogList(a.store.id)).length, 1);
  assert.equal((await voiceLogList(b.store.id)).length, 0);
});

test("a whole test list run is kept and does not count in today's use", async () => {
  const a = await business();
  const before = await usedToday(a.store.id);
  await keepTestList(a.store.id, { reader: "fast", model: "claude-haiku-5-5", right: 257, total: 257, avgMs: 900, wrong: [], stopped: null });
  assert.equal(await usedToday(a.store.id), before);
  assert.deepEqual((await lastTestList(a.store.id))?.right, 257);
});
