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
import { usedToday, YES_LOG } from "./voice.service.js";
import {
  decideWord, keepTestList, lastTestList, learningProgress, refreshTestList, saveCommandWords, saveKept, saveVoiceSettings, screenCatalog, setAlsoCalled, shadowsDone,
  switchMode, voiceLogList, voiceSettings, voiceStep, waitingWords,
} from "./voice-pos.service.js";
import { isRunning } from "./voice-test-list.js";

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

const keptAlsa = (a: { alsa: { id: string } }, qty: number) => ({ outcome: "ok" as const, customer: null, rows: [{ op: "add", productId: a.alsa.id, lineKey: null, qty, price: null, sourceStoreId: null }] });

test("word rules: read quietly while Claude reads; shown, with no Claude call, only after the owner turns them on", async () => {
  const a = await business();
  await prisma.storeSettings.create({ data: { storeId: a.store.id, voiceMode: "haiku" } });
  let models = fakeClaude({ fast: "P1", strong: "P1" });
  const quiet = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "dalawang Alsa" }, ENV))!;
  assert.equal(quiet.reader, "fast", "Haiku still reads");
  const reads = (await prisma.voiceLog.findUniqueOrThrow({ where: { id: quiet.id } })).read as { reader: string; main: boolean; shadow?: boolean; answer: { actions: { productId: string; qty: number }[] } }[];
  const byRules = reads.find((x) => x.reader === "rules");
  assert.equal(byRules?.shadow, true);
  assert.equal(byRules?.main, false);
  assert.deepEqual(byRules?.answer.actions.map((x) => [x.productId, x.qty]), [[a.alsa.id, 2]]);

  // Not ready: one right answer is not fifty, and not a week.
  await saveKept(a.store.id, quiet.id, keptAlsa(a, 2));
  const p = await learningProgress(a.store.id);
  assert.equal(p.wordRules.streak, 1);
  assert.equal(p.wordRules.ready, false);
  assert.deepEqual(p.wordRules.goals.map((g) => g.done), [true, false, false]);
  assert.equal((await switchMode(a.store.id, "rules")).ok, false, "no word rules before every goal has a tick");

  // Fifty right in a row over more than a week: ready, and the owner's tap turns them on.
  const old = new Date(Date.now() - 8 * 86_400_000);
  const row = await prisma.voiceLog.findUniqueOrThrow({ where: { id: quiet.id } });
  await prisma.voiceLog.createMany({ data: Array.from({ length: 49 }, (_, i) => ({
    storeId: a.store.id, locationId: a.s1.id, userId: "u1", screen: "pos", typed: "dalawang Alsa", heard: [], read: row.read as object, check: row.check as object,
    createdAt: new Date(old.getTime() + i * 60_000),
  })) });
  const ready = await learningProgress(a.store.id);
  assert.equal(ready.wordRules.streak, 50);
  assert.equal(ready.wordRules.ready, true);
  assert.deepEqual(await switchMode(a.store.id, "rules"), { ok: true, mode: "rules" });

  // On: a plain order costs no Claude call; anything else still goes to Haiku.
  models = fakeClaude({ fast: "P2", strong: "P2" });
  const free = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "tatlong Alsa" }, ENV))!;
  assert.equal(free.reader, "rules");
  assert.equal(free.model, "word rules");
  assert.deepEqual(models, []);
  assert.deepEqual(free.answer?.actions.map((x) => [x.op, x.productId, x.qty]), [["add", a.alsa.id, 3]]);
  const hard = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "tatlong Alsa tig-1150" }, ENV))!;
  assert.equal(hard.reader, "fast");
  assert.deepEqual(models, ["claude-haiku-5-5"]);

  // Two misses in a week: "slipping", and going back to Haiku is always allowed.
  const miss = { outcome: "changed" as const, customer: null, rows: [{ op: "add", productId: a.dino.id, lineKey: null, qty: 3, price: null, sourceStoreId: null }] };
  await saveKept(a.store.id, free.id, miss);
  const free2 = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "apat na Alsa" }, ENV))!;
  await saveKept(a.store.id, free2.id, miss);
  const after2 = await learningProgress(a.store.id);
  assert.equal(after2.wordRules.streak, 0);
  assert.equal(after2.wordRules.slipping, true);
  assert.deepEqual(await switchMode(a.store.id, "haiku"), { ok: true, mode: "haiku" });
});

test("learning carried to Haiku: real kept orders of this business go with the rules, never another business's", async () => {
  const a = await business();
  const b = await business();
  await prisma.storeSettings.create({ data: { storeId: a.store.id, voiceMode: "haiku" } });
  await prisma.storeSettings.create({ data: { storeId: b.store.id, voiceMode: "haiku" } });
  const systems: { text: string }[][] = [];
  setClaudeForTests({ beta: { messages: { parse: async (p: { system: { text: string }[] }) => {
    systems.push(p.system);
    return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { intent: "sale", customer: null, actions: [], ignored: [], not_allowed: null } };
  } } } } as never);
  const now = new Date();
  await prisma.voiceLog.createMany({ data: ["dalawang alza", "tatlong alsa po", "isang alsang puti"].map((text, i) => ({
    storeId: a.store.id, locationId: a.s1.id, userId: "u1", screen: "pos", heard: [], read: [],
    check: { mode: "haiku", practice: false, text, previous: null, cartLines: 0, kept: keptAlsa(a, i + 1) } as object,
    createdAt: new Date(now.getTime() - (i + 1) * 60_000),
  })) });
  await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "kay Nena dalawang alza" }, ENV);
  await voiceStep({ storeId: b.store.id, userId: "u1", locationId: b.s1.id, screen: "pos", typed: "kay Nena dalawang alza" }, ENV);
  assert.equal(systems[0]!.length, 3, "rules, catalog, this store's examples");
  assert.match(systems[0]![2]!.text, /"dalawang alza" → add 1 × Alsa 25kg/);
  assert.match(systems[0]![2]!.text, /"isang alsang puti" → add 3 × Alsa 25kg/);
  assert.equal(systems[1]!.length, 2, "B has no examples of its own and never sees A's");
});

test("the test list re-runs by itself when the last whole run is old, at most one look an hour", async () => {
  const a = await business();
  fakeClaude({ fast: "P1", strong: "P1" });
  assert.equal(await refreshTestList(a.store.id, "learning", {} as NodeJS.ProcessEnv), false, "no Claude key: nothing to run");
  const t0 = Date.now();
  assert.equal(await refreshTestList(a.store.id, "learning", ENV, t0), true, "never run: starts");
  assert.equal(await refreshTestList(a.store.id, "learning", ENV, t0 + 60_000), false, "looked a minute ago");
  while (isRunning(a.store.id)) await new Promise((r) => setTimeout(r, 50));
  for (let i = 0; i < 40 && !(await lastTestList(a.store.id)); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal((await lastTestList(a.store.id))?.total, 257, "the run was kept");
  assert.equal(await refreshTestList(a.store.id, "learning", ENV, t0 + 2 * 3_600_000), false, "run two hours ago: fresh");
  assert.equal(await refreshTestList(a.store.id, "haiku", ENV, t0 + 2 * 86_400_000), false, "after the switch: once a week");
  assert.equal(await refreshTestList(a.store.id, "learning", ENV, t0 + 2 * 86_400_000 + 2 * 3_600_000), true, "learning: a day old is old");
  while (isRunning(a.store.id)) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 300));
});

test("own command words: saved per business, and both readers get them after the rules and the list", async () => {
  const a = await business();
  const b = await business();
  assert.deepEqual(await saveCommandWords(a.store.id, [{ word: "kapital", means: "cost" }, { word: "?", means: "cost" }]), [{ word: "kapital", means: "cost" }]);
  assert.deepEqual((await voiceSettings(a.store.id)).commands, [{ word: "kapital", means: "cost" }]);
  assert.deepEqual((await voiceSettings(b.store.id)).commands, [], "B has none of A's words");
  const systems: { model: string; system: { text: string }[] }[] = [];
  setClaudeForTests({ beta: { messages: { parse: async (p: { model: string; system: { text: string }[] }) => {
    systems.push({ model: p.model, system: p.system });
    return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: { intent: "cost_change", customer: null, actions: [], ignored: [], not_allowed: null } };
  } } } } as never);
  await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "products", typed: "kapital ng alsa 1100" }, ENV);
  await shadowsDone();
  await voiceStep({ storeId: b.store.id, userId: "u1", locationId: b.s1.id, screen: "products", typed: "kapital ng alsa 1100" }, ENV);
  await shadowsDone();
  const ofA = systems.slice(0, 2);
  assert.deepEqual(ofA.map((x) => x.model).sort(), ["claude-haiku-5-5", "claude-sonnet-5-5"], "learning: Sonnet shown, Haiku quietly");
  for (const x of ofA) assert.match(x.system[2]!.text, /"kapital" = the cost \(puhunan\) of a rice/);
  for (const x of systems.slice(2)) assert.equal(x.system.length, 2, "B's readers get the rules and the list only");
});

test("numbers that fail the app checks never reach a card; only the login that spoke says what was kept", async () => {
  const a = await business();
  // Both readers answer 5,000 sacks: nothing is shown, the seller is told to say it again (the step is still logged).
  const wild = (qty: number, price: number | null) => setClaudeForTests({ beta: { messages: { parse: async () => ({
    stop_reason: "end_turn", usage: {},
    parsed_output: { intent: "sale", customer: null, actions: [{ op: "add", heard: "limang libong Alsa", product_id: "P1", options: [], line_id: null, qty, price, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null }], ignored: [], not_allowed: null },
  }) } } } as never);
  wild(5000, null);
  const big = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "limang libong Alsa kay Nena po" }, ENV))!;
  await shadowsDone();
  assert.equal(big.answer, null);
  assert.equal(big.error, "Could not read the numbers. Say again, or tap.");
  wild(2, -5);
  const minus = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "dalawang Alsa presyo minus five kay Nena po" }, ENV))!;
  await shadowsDone();
  assert.equal(minus.answer, null);
  // A plain answer still shows.
  wild(2, null);
  const fine = (await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.s1.id, screen: "pos", typed: "dalawang Alsa kay Nena po" }, ENV))!;
  await shadowsDone();
  assert.equal(fine.answer?.actions[0]?.qty, 2);
  // Another login of the same business cannot mark this step (the screen sends "kept" for its own step only).
  const kept = { outcome: "ok" as const, rows: [{ op: "add", productId: a.alsa.id, lineKey: null, qty: 2, price: null, sourceStoreId: null }] };
  assert.equal(await saveKept(a.store.id, fine.id, kept, [], "u2"), false);
  assert.equal(await saveKept(a.store.id, fine.id, kept, [], "u1"), true);
});

/** A stock answer from the stand-in: "dumating sampung Alsa" with a porter and a supplier. */
function fakeStock() {
  const asked: { system: { text: string }[]; messages: { content: string }[] }[] = [];
  setClaudeForTests({ beta: { messages: { parse: async (p: (typeof asked)[number]) => {
    asked.push(p);
    return { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, parsed_output: {
      intent: "stock_in", actions: [{ op: "stock_in", heard: "sampung Alsa", product_id: "P1", options: [], qty: 10, price: null, why: "none", store_id: null, to_store_id: null }],
      supplier: "Mang Tino", order_id: null, porter_id: "K1", porter_options: [], note: null, count_start: "none", count_kind: null, count_days: null, size_first: "none", command: "none", target: "none", nth: null, ignored: [], not_allowed: "",
    } };
  } } } } as never);
  return asked;
}

test("stock voice has its own switches: turning it on, practice and Haiku change nothing on the selling screens", async () => {
  const a = await business();
  const b = await business();
  const s = await saveVoiceSettings(a.store.id, { who: "inventory", practice: true, on: { [a.wh.id]: true } }, "stock");
  assert.deepEqual([s.who, s.practice, s.on[a.wh.id], s.on[a.s1.id]], ["inventory", true, true, false]);
  const pos = await voiceSettings(a.store.id);
  assert.deepEqual([pos.who, pos.practice, pos.on[a.wh.id]], ["owner", false, false]);
  assert.equal((await saveVoiceSettings(a.store.id, { who: "inventory" })).who, "owner", "not a choice for the selling screens");
  await saveVoiceSettings(b.store.id, { on: { [a.s1.id]: true } }, "stock");
  assert.equal((await voiceSettings(a.store.id, "stock")).on[a.s1.id], false, "B cannot switch A's store");
  assert.equal((await switchMode(a.store.id, "rules", "stock")).ok, false, "its own goals first");
  // Saving by a spoken "Yes, move": practice until the owner turns it on; the selling screens never have it.
  assert.deepEqual([s.save, (await voiceSettings(b.store.id, "stock")).save, pos.save], ["practice", "practice", "off"]);
  assert.equal((await saveVoiceSettings(a.store.id, { save: "on" }, "stock")).save, "on");
  assert.equal((await saveVoiceSettings(a.store.id, { save: "on" })).save, "off");
  assert.equal((await voiceSettings(b.store.id, "stock")).save, "practice", "B keeps its own");
  assert.equal((await switchMode(a.store.id, "haiku", "stock")).ok, false, "its own goals first");
});

test("a stock step: read by the stock rules with porters and suppliers; counted, learned and limited apart from POS", async () => {
  const a = await business();
  const other = await business();
  await prisma.kargador.create({ data: { storeId: a.store.id, name: "Boy", homeLocationId: a.wh.id } });
  await prisma.kargador.create({ data: { storeId: a.store.id, name: "Elsewhere", homeLocationId: a.s1.id } });
  await prisma.kargador.create({ data: { storeId: other.store.id, name: "Not ours" } });
  await prisma.supplier.create({ data: { storeId: a.store.id, name: "Mang Tino" } });
  const asked = fakeStock();
  const r = await voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.wh.id, screen: "inventory", form: "stockin", typed: "dumating sampung Alsa galing kay Mang Tino", cart: { customerId: null, lines: [{ key: "0", productId: a.dino.id, qty: 3, sourceLocationId: null }] } }, ENV);
  await shadowsDone();
  assert.equal(r?.answer?.actions[0]?.productId, a.alsa.id);
  assert.equal(r?.answer?.stock?.supplier, "Mang Tino");
  assert.ok(r?.answer?.stock?.porterId);
  assert.match(asked[0]!.system[0]!.text, /Stock voice reader/);
  assert.match(asked[0]!.system[1]!.text, /"Boy"/);
  assert.ok(!/Elsewhere|Not ours|"price"/.test(asked[0]!.system[1]!.text));
  const sent = JSON.parse(asked[0]!.messages[0]!.content) as { form: string; lines: unknown[] };
  assert.equal(sent.form, "stockin");
  assert.deepEqual(sent.lines, [{ product_id: "P2", qty: 3 }]);
  assert.equal(await usedToday(a.store.id, "stock"), 1);
  assert.equal(await usedToday(a.store.id), 0, "a count by voice never uses up the counter's limit");

  assert.equal(await saveKept(a.store.id, r!.id, { outcome: "ok", rows: [{ op: "stock_in", productId: a.alsa.id, lineKey: null, qty: 10, price: null, sourceStoreId: null }] }), true);
  const p = await learningProgress(a.store.id, new Date(), "stock");
  assert.deepEqual([p.steps, p.haikuMatch, p.priceCustomer], [1, 100, 100]);
  assert.equal(p.goals.find((g) => g.id === "money")?.label, "Numbers right");
  assert.equal((await learningProgress(a.store.id)).steps, 0);
  await prisma.kargador.deleteMany({ where: { storeId: { in: [a.store.id, other.store.id] } } });
  await prisma.supplier.deleteMany({ where: { storeId: a.store.id } });
});

test("stock word rules: a fixed phrase never asks Claude; plain counts are read quietly, and are the reader in Word rules", async () => {
  const a = await business();
  const asked = fakeStock();
  const step = (typed: string, form: "count" | "stockin" = "count") => voiceStep({ storeId: a.store.id, userId: "u1", locationId: a.wh.id, screen: "inventory", form, typed, cart: { customerId: null, lines: [] } }, ENV);
  const done = await step("tapos na");
  assert.equal(done?.answer?.intent, "command");
  assert.equal(done?.answer?.stock?.command?.name, "done");
  assert.equal(asked.length, 0);

  const count = await step("Alsa walo");
  await shadowsDone();
  assert.ok(asked.length > 0, "still learning: Claude is asked");
  const log = await prisma.voiceLog.findUniqueOrThrow({ where: { id: count!.id } });
  const byRules = (log.read as { reader: string; answer: { actions: { productId: string; qty: number }[] } }[]).find((r) => r.reader === "rules");
  assert.deepEqual([byRules?.answer.actions[0]?.productId, byRules?.answer.actions[0]?.qty], [a.alsa.id, 8]);

  await prisma.storeSettings.update({ where: { storeId: a.store.id }, data: { voiceStockMode: "rules" } }).catch(() => prisma.storeSettings.create({ data: { storeId: a.store.id, voiceStockMode: "rules" } }));
  asked.length = 0;
  const free = await step("Alsa walo");
  assert.deepEqual([free?.answer?.intent, free?.answer?.actions[0]?.productId, free?.answer?.actions[0]?.qty], ["count", a.alsa.id, 8]);
  assert.equal(asked.length, 0, "read without Claude");
  await step("baka walo yata yung Alsa");
  await shadowsDone();
  assert.ok(asked.length > 0, "anything else still goes to Claude");
});

test("a spoken yes is kept in the log but never uses up the day's limit", async () => {
  const a = await business();
  await prisma.voiceLog.create({ data: { storeId: a.store.id, locationId: a.wh.id, userId: "u1", screen: YES_LOG, heard: [], read: [], check: { text: "yes move", about: "move" } } });
  assert.equal(await usedToday(a.store.id), 0);
  assert.equal(await usedToday(a.store.id, "stock"), 0);
  assert.equal((await learningProgress(a.store.id, new Date(), "stock")).steps, 0);
});
