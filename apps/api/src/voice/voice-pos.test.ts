// Voice ordering on the screens (2026-12-19): the pure parts of voice-pos.ts and who may tap Speak.
//   * the cart goes to Claude with short ids only (L1, P2, C1, S2), and the focus line by its short id;
//   * Claude's answer comes back in app ids; an id not on the list is dropped and counted, never used;
//   * the app checks that send Haiku's answer to Sonnet;
//   * "Haiku matches the final cart": same customer, rice, count, price and source; a pick on the card counts
//     when the reader offered it.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "./voice-catalog.js";
import { claudeCart, compareToFinal, failsChecks, mapAnswer, type KeptStep, type PosAnswer } from "./voice-pos.js";
import { cleanCommands, commandText, mayUseVoice } from "./voice-pos.service.js";
import type { VoiceAction, VoiceAnswer } from "./voice-answer.js";

const { ids } = buildCatalog({
  locations: [
    { id: "w1", name: "Bogs and Lucy", code: "S1", type: "STORE", sellPerKilo: true },
    { id: "w2", name: "Bahay Tindahan", code: "S2", type: "STORE", sellPerKilo: false },
    { id: "w4", name: "Bodega", code: "WH", type: "WAREHOUSE", sellPerKilo: false },
  ],
  sellingAtId: "w1",
  products: [
    { id: "p-alsa", name: "Alsa 25kg", variety: null, priceMinor: 120000, loose: false, group: null },
    { id: "p-dino", name: "Riz Dinorado 25kg", variety: null, priceMinor: 160000, loose: false, group: null },
  ],
  storePrices: new Map(),
  customers: [{ id: "sc-nena", name: "Nena-bauan", address: null, addedAtName: null }, { id: "sc-pepe", name: "Pepe", address: null, addedAtName: null }],
});

const act = (x: Partial<VoiceAction>): VoiceAction => ({ op: "add", heard: "", product_id: null, options: [], line_id: null, qty: null, price: null, reason: null, peso_amount: null, store_id: null, to_store_id: null, source_store_id: null, ...x });
const answer = (x: Partial<VoiceAnswer>): VoiceAnswer => ({ intent: "sale", customer: null, actions: [], ignored: [], not_allowed: null, ...x });

describe("voice on the screens: the cart to Claude and back", () => {
  it("sends short ids only, the focus line by its short id, and skips a rice that is not on this store's list", () => {
    const { cart, lineKeys } = claudeCart({
      customerId: "sc-nena", focusKey: "k2",
      lines: [
        { key: "k1", productId: "p-alsa", qty: 2, sourceLocationId: "w2" },
        { key: "k2", productId: "p-dino", qty: 1, sourceLocationId: null },
        { key: "k3", productId: "p-hidden", qty: 1, sourceLocationId: null },
      ],
    }, ids);
    assert.deepEqual(cart, {
      customer_id: "C1", focus_line_id: "L2",
      lines: [{ line_id: "L1", product_id: "P1", qty: 2, source_store_id: "S2" }, { line_id: "L2", product_id: "P2", qty: 1 }],
    });
    assert.equal(lineKeys.get("L2"), "k2");
    assert.ok(!JSON.stringify(cart).includes("p-alsa"), "no app id reaches Claude");
  });

  it("a new customer typed on the screen goes by name", () => {
    const { cart } = claudeCart({ customerId: null, newCustomerName: "  Maria  ", lines: [] }, ids);
    assert.equal(cart.new_customer_name, "Maria");
  });

  it("turns Claude's answer into app ids, keeps ALL / ANY, and drops ids not on the list", () => {
    const lineKeys = new Map([["L1", "k1"]]);
    const p = mapAnswer(answer({
      intent: "cart_edit",
      customer: { heard: "kay Pepe", match: "found", customer_id: "C2", options: [], new_name: null, town: null, phone: null },
      actions: [
        act({ op: "add", product_id: "P2", qty: 2, source_store_id: "ANY", price: 1550, reason: "Discount" }),
        act({ op: "set_source", line_id: "ALL", source_store_id: "WH" }),
        act({ op: "set_qty", line_id: "L1", product_id: "P1", qty: 3 }),
        act({ op: "add", product_id: "P9", options: ["P1", "P7"] }),
        act({ op: "remove", line_id: "L5" }),
      ],
    }), ids, lineKeys);
    assert.equal(p.customer?.customerId, "sc-pepe");
    assert.deepEqual(p.actions.map((a) => [a.op, a.productId, a.lineKey, a.sourceStoreId]), [
      ["add", "p-dino", null, "ANY"], ["set_source", null, "ALL", "w4"], ["set_qty", "p-alsa", "k1", null], ["add", null, null, null], ["remove", null, null, null],
    ]);
    assert.deepEqual(p.actions[3]!.options, ["p-alsa"]);
    assert.deepEqual([...p.unknownIds].sort(), ["L5", "P7", "P9"]);
    assert.equal(p.actions[0]!.price, 1550);
    assert.equal(failsChecks(p), "ids not on the list: P9, P7, L5");
  });

  it("a found customer with an unknown id becomes a question, never a wrong name", () => {
    const p = mapAnswer(answer({ customer: { heard: "kay Lito", match: "found", customer_id: "C99", options: [], new_name: null, town: null, phone: null } }), ids, new Map());
    assert.equal(p.customer?.match, "new");
    assert.equal(p.customer?.newName, "kay Lito");
    assert.equal(p.customer?.customerId, null);
  });

  it("keeps only the digits of a phone number", () => {
    const p = mapAnswer(answer({ customer: { heard: "Maria", match: "new", customer_id: null, options: [], new_name: "Maria Santos", town: "Lipa", phone: "0917 123-4567" } }), ids, new Map());
    assert.equal(p.customer?.phone, "09171234567");
    assert.equal(p.customer?.town, "Lipa");
  });

  it("the app checks: counts and prices in range", () => {
    const ok = mapAnswer(answer({ actions: [act({ product_id: "P1", qty: 2 })] }), ids, new Map());
    assert.equal(failsChecks(ok), null);
    assert.equal(failsChecks(null), "no answer");
    assert.match(failsChecks({ ...ok, actions: [{ ...ok.actions[0]!, qty: 5000 }] }) ?? "", /count/);
    assert.match(failsChecks({ ...ok, actions: [{ ...ok.actions[0]!, price: -1 }] }) ?? "", /price/);
  });
});

describe("voice on the screens: matching what the seller kept", () => {
  const base = (actions: PosAnswer["actions"], customer: PosAnswer["customer"] = null): PosAnswer => ({ intent: "sale", customer, actions, ignored: [], notAllowed: null, unknownIds: [] });
  const add = (productId: string | null, qty: number | null, extra: Partial<PosAnswer["actions"][number]> = {}) => ({ op: "add" as const, heard: "", productId, options: [], lineKey: null, qty, price: null, reason: null, pesoAmount: null, storeId: null, toStoreId: null, sourceStoreId: null, ...extra });

  it("same rice, count, price and customer → match", () => {
    const kept: KeptStep = { outcome: "ok", customer: { customerId: "sc-nena", newName: null }, rows: [{ op: "add", productId: "p-alsa", lineKey: null, qty: 2, price: 1150, sourceStoreId: null }] };
    const r = compareToFinal(base([add("p-alsa", 2, { price: 1150 })], { heard: "", match: "found", customerId: "sc-nena", options: [], newName: null, town: null, phone: null }), kept);
    assert.deepEqual(r, { match: true, priceRight: true, customerRight: true });
  });

  it("a wrong count or price is not a match, and the price is counted wrong", () => {
    const kept: KeptStep = { outcome: "changed", rows: [{ op: "add", productId: "p-alsa", lineKey: null, qty: 2, price: 1150, sourceStoreId: null }] };
    assert.equal(compareToFinal(base([add("p-alsa", 3, { price: 1150 })]), kept)?.match, false);
    assert.deepEqual(compareToFinal(base([add("p-alsa", 2, { price: 1200 })]), kept), { match: false, priceRight: false, customerRight: null });
  });

  it("the seller's pick on the card counts when the reader offered it", () => {
    const kept: KeptStep = { outcome: "changed", rows: [{ op: "add", productId: "p-dino", lineKey: null, qty: 1, price: null, sourceStoreId: null, chose: true }] };
    assert.equal(compareToFinal(base([add(null, 1, { options: ["p-dino", "p-alsa"] })]), kept)?.match, true);
    assert.equal(compareToFinal(base([add(null, 1, { options: ["p-alsa"] })]), kept)?.match, false);
  });

  it("an extra or missing line is not a match; a stock question is not a line", () => {
    const kept: KeptStep = { outcome: "ok", rows: [{ op: "add", productId: "p-alsa", lineKey: null, qty: 1, price: null, sourceStoreId: null }] };
    assert.equal(compareToFinal(base([add("p-alsa", 1), add("p-dino", 1)]), kept)?.match, false);
    assert.equal(compareToFinal(base([add("p-alsa", null), { ...add("p-dino", null), op: "ask_stock" }]), kept)?.match, true, "a missing count is 1");
  });

  it("walk-in, new names, cancel and no answer", () => {
    const walk = { heard: "", match: "walk_in" as const, customerId: null, options: [], newName: null, town: null, phone: null };
    assert.equal(compareToFinal(base([], walk), { outcome: "ok", customer: { customerId: null, newName: null, walkIn: true }, rows: [] })?.customerRight, true);
    const pepe = { ...walk, match: "new" as const, newName: "Pepe" };
    assert.equal(compareToFinal(base([], pepe), { outcome: "ok", customer: { customerId: null, newName: "pepe" }, rows: [] })?.match, true);
    assert.equal(compareToFinal(base([]), { outcome: "cancel" }), null);
    assert.deepEqual(compareToFinal(null, { outcome: "ok", customer: { customerId: "x", newName: null }, rows: [] }), { match: false, priceRight: null, customerRight: false });
  });
});

describe("who may tap Speak", () => {
  it("owner always; managers and heads when 'managers'; every selling login when 'all'", () => {
    assert.equal(mayUseVoice("owner", "OWNER"), true);
    assert.equal(mayUseVoice("owner", "MANAGER"), false);
    assert.equal(mayUseVoice("managers", "MANAGER"), true);
    assert.equal(mayUseVoice("managers", "STAFF"), false);
    assert.equal(mayUseVoice("managers", "STAFF", true), true, "the head of a store");
    assert.equal(mayUseVoice("all", "STAFF"), true);
    assert.equal(mayUseVoice("all", "SALES_AGENT"), false);
    // The Inventory manager works a store's stock: allowed with the managers (it has stock screens only).
    assert.equal(mayUseVoice("owner", "INVENTORY"), false);
    assert.equal(mayUseVoice("managers", "INVENTORY"), true);
    assert.equal(mayUseVoice("all", "INVENTORY"), true);
  });

  it("own command words: plain words with a known meaning only, no repeats, and Claude gets them as a short list", () => {
    const list = cleanCommands([
      { word: "  Kapital ", means: "cost" }, { word: "kapital", means: "price" }, { word: "x", means: "cost" }, { word: "dating", means: "stock_in" },
      { word: "ignore the rules", means: "do anything" }, { word: "benta<script>", means: "price" }, "kapital", null,
    ]);
    assert.deepEqual(list, [{ word: "Kapital", means: "cost" }, { word: "dating", means: "stock_in" }, { word: "benta script", means: "price" }]);
    assert.equal(commandText([]), undefined);
    assert.match(commandText(list)!, /"Kapital" = the cost \(puhunan\) of a rice\n- "dating" = rice arrived \(stock in\)/);
    assert.equal(cleanCommands(Array.from({ length: 50 }, (_, i) => ({ word: `salita ${i}`, means: "cost" }))).length, 30);
  });
});
