// Stock voice (2026-12-25): its rules, answer shape, test list and the way to and from the form.
//   * the test list is a real answer key: at least 200 sentences, every id on its list, every op one the shape knows;
//   * the grader takes the right answer and refuses a wrong number, an extra line or a made-up supplier;
//   * Claude gets short ids only, no prices, and what it answers comes back in app ids (unknown ids dropped);
//   * the word list for the listening service keeps rice and the work words within the 100 it takes;
//   * learning: what was kept against what was read.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "./voice-catalog.js";
import { hintWords } from "./voice-listen.js";
import { failsChecks } from "./voice-pos.js";
import { mayUseVoice } from "./voice-pos.service.js";
import { STOCK_BOOK, SELLING_BOOK, systemBlocks } from "./voice-read.js";
import { buildStockCatalog, compareStock, mapStockAnswer, stockInput, stockWords, STOCK_WORDS } from "./voice-stock.js";
import { COUNT_STARTS, STOCK_FORMS, STOCK_INTENTS, STOCK_OPS, STOCK_SCHEMA, type StockAction, type StockAnswer } from "./voice-stock-answer.js";
import { gradeStock } from "./voice-stock-grade.js";
import { STOCK_SCENARIOS, STOCK_TEST_CATALOG } from "./test-list/stock-scenarios.js";

const act = (x: Partial<StockAction>): StockAction => ({ op: "stock_in", heard: "", product_id: null, options: [], qty: null, price: null, why: "none", store_id: null, to_store_id: null, ...x });
const answer = (x: Partial<StockAnswer>): StockAnswer => ({ intent: "stock_in", actions: [], supplier: null, order_id: null, porter_id: null, porter_options: [], note: null, count_start: "none", count_kind: null, count_days: null, size_first: "none", command: "none", target: "none", nth: null, ignored: [], not_allowed: "", ...x });

const built = buildCatalog({
  locations: [{ id: "w1", name: "Lipa", code: "S3", type: "STORE", sellPerKilo: true }, { id: "w4", name: "Bodega", code: "WH", type: "WAREHOUSE", sellPerKilo: false }],
  sellingAtId: "w1",
  products: [
    { id: "p-alsa", name: "Alsa 25kg", variety: null, priceMinor: 120000, loose: false, group: null },
    { id: "p-mango5", name: "Mango 5kg", variety: "mango", priceMinor: 28000, loose: false, group: null },
    { id: "p-mango25", name: "Mango 25kg", variety: "mango", priceMinor: 130000, loose: false, group: null },
  ],
  storePrices: new Map(), customers: [],
});
const stock = buildStockCatalog(built.catalog, built.ids, {
  porters: [{ id: "k-boy", name: "Boy" }], suppliers: ["Mang Tino"],
  orders: [{ id: "po-1", docNumber: "PO-000001", supplierName: "Mang Tino", lines: [{ productId: "p-alsa", left: 20, loose: false }, { productId: "p-gone", left: 3, loose: false }] }],
});

describe("stock voice: the test list", () => {
  it("has at least 200 sentences, each with its own id and a right answer that can be given", () => {
    assert.ok(STOCK_SCENARIOS.length >= 200, `${STOCK_SCENARIOS.length} sentences`);
    assert.equal(new Set(STOCK_SCENARIOS.map((s) => s.id)).size, STOCK_SCENARIOS.length);
    const products = new Set(STOCK_TEST_CATALOG.products.map((p) => p.id));
    const stores = new Set([...STOCK_TEST_CATALOG.stores.map((s) => s.id), "ALL"]);
    for (const s of STOCK_SCENARIOS) {
      assert.ok((STOCK_FORMS as readonly string[]).includes(s.input.form), s.id);
      assert.ok((STOCK_INTENTS as readonly string[]).includes(s.expected.intent), s.id);
      if (s.expected.count_start) assert.ok((COUNT_STARTS as readonly string[]).includes(s.expected.count_start), s.id);
      for (const l of s.input.lines) assert.ok(products.has(l.product_id), `${s.id} ${l.product_id}`);
      for (const a of s.expected.actions) {
        assert.ok((STOCK_OPS as readonly string[]).includes(a.op), `${s.id} ${a.op}`);
        for (const p of [a.product_id, ...(a.options ?? [])]) if (p) assert.ok(products.has(p), `${s.id} ${p}`);
        for (const p of [a.store_id, a.to_store_id]) if (p) assert.ok(stores.has(p), `${s.id} ${p}`);
      }
    }
    // Every stock form is practised, not only the easy ones.
    for (const f of STOCK_FORMS) assert.ok(STOCK_SCENARIOS.some((s) => s.input.form === f), f);
  });

  it("the grader takes the right answer and says what is wrong with another", () => {
    const e = { intent: "stock_in", actions: [{ op: "stock_in", product_id: "ALS-25", qty: 15 }], supplier: "Mang Tino" };
    const right = answer({ supplier: "mang tino", actions: [act({ product_id: "ALS-25", qty: 15 })] });
    assert.deepEqual(gradeStock(e, right), []);
    assert.match(gradeStock(e, answer({ ...right, actions: [act({ product_id: "ALS-25", qty: 50 })] })).join(), /missing stock_in ALS-25 15/);
    assert.match(gradeStock(e, answer({ ...right, actions: [...right.actions, act({ product_id: "PLA-25", qty: 1 })] })).join(), /extra/);
    assert.match(gradeStock(e, answer({ ...right, supplier: null })).join(), /supplier none/);
    assert.match(gradeStock({ intent: "count", actions: [{ op: "count", options: ["A", "B"], qty: 2 }] }, answer({ intent: "count", actions: [act({ op: "count", product_id: "A", options: [], qty: 2 })] })).join(), /missing/, "a guess between two rices is wrong");
    assert.deepEqual(gradeStock(e, null), ["no answer"]);
  });
});

describe("stock voice: what Claude gets", () => {
  it("its own rules; the selling rules and shape stay as they were", () => {
    assert.equal(systemBlocks({}, undefined)[0]!.text, SELLING_BOOK.rules);
    assert.match(systemBlocks({}, undefined, STOCK_BOOK.rules)[0]!.text, /Stock voice reader/);
    // Claude's structured outputs take 16 fields that may be null at most.
    assert.ok((JSON.stringify(STOCK_SCHEMA).match(/"anyOf"/g) ?? []).length <= 16);
  });

  it("no prices, customers or database ids; an order line of a rice that is not listed is left out", () => {
    const sent = JSON.stringify(stock.catalog);
    assert.ok(!/price|customer|p-alsa|k-boy|po-1/.test(sent), sent);
    assert.deepEqual(stock.catalog.open_orders[0]!.lines, [{ product_id: "P1", left: 20 }]);
  });

  it("the form's lines and the rice last said; Resack says which side a line is on", () => {
    const input = stockInput("resack", { customerId: null, focusKey: "out-0", lines: [{ key: "in-0", productId: "p-mango25", qty: 1, sourceLocationId: null }, { key: "out-0", productId: "p-mango5", qty: 5, sourceLocationId: null }] }, built.ids, "", "apat pala");
    assert.deepEqual(input.lines, [{ product_id: "P3", qty: 1, part: "in" }, { product_id: "P2", qty: 5, part: "out" }]);
    assert.equal(input.focus_product_id, "P2");
    assert.equal(stockInput("count", { customerId: null, lines: [{ key: "a", productId: "p-alsa", qty: 1, sourceLocationId: null }] }, built.ids, "", "x").lines[0]!.part, undefined);
  });

  it("the listening list keeps the work words even with a long rice list", () => {
    const many = { ...stock.catalog, products: Array.from({ length: 70 }, (_, i) => ({ id: `P${i}`, name: `Rice ${i} 25kg`, rice: `Rice ${i}`, size: "25kg", also_called: [`Nick ${i}`] })) };
    const hints = hintWords(stockWords(many));
    assert.equal(hints.length, 100);
    for (const w of STOCK_WORDS) assert.ok(hints.includes(w), w);
    assert.ok(hintWords(stockWords(stock.catalog)).includes("Boy") && hintWords(stockWords(stock.catalog)).includes("Mang Tino"));
  });
});

describe("stock voice: Claude's answer back on the form", () => {
  it("comes back in app ids with the porter, the order and the reason", () => {
    const p = mapStockAnswer(answer({ intent: "resack", order_id: "O1", porter_id: "K1", supplier: " Mang Tino ", actions: [act({ op: "write_off", product_id: "P1", qty: 1, why: "BASA" }), act({ op: "move", product_id: "P1", qty: 2, to_store_id: "WH" })] }), built.ids, stock.stockIds);
    assert.equal(p.stock?.orderId, "po-1");
    assert.equal(p.stock?.porterId, "k-boy");
    assert.equal(p.stock?.supplier, "Mang Tino");
    assert.equal(p.actions[0]!.why, "BASA");
    assert.equal(p.actions[1]!.toStoreId, "w4");
    assert.equal(p.actions[1]!.why, undefined);
    assert.equal(failsChecks(p), null);
  });

  it("an id that is not on the list is dropped and counted; a number of 5,000 fails the checks", () => {
    const p = mapStockAnswer(answer({ porter_id: "K9", actions: [act({ product_id: "P77", qty: 1 })] }), built.ids, stock.stockIds);
    assert.equal(p.stock?.porterId, null);
    assert.equal(p.actions[0]!.productId, null);
    assert.deepEqual(p.unknownIds.sort(), ["K9", "P77"]);
    assert.match(failsChecks(mapStockAnswer(answer({ actions: [act({ product_id: "P1", qty: 5000 })] }), built.ids, stock.stockIds)) ?? "", /count/);
  });

  it("learning: right when kept as read; a changed number is a miss; a pick from the choices is right", () => {
    const row = (x: object) => ({ op: "count", productId: "p-alsa", lineKey: null, qty: 8, price: null, sourceStoreId: null, ...x });
    const read = mapStockAnswer(answer({ intent: "count", actions: [act({ op: "count", product_id: "P1", qty: 8 })] }), built.ids, stock.stockIds);
    assert.deepEqual(compareStock(read, { outcome: "ok", rows: [row({})] }), { match: true, priceRight: true, customerRight: null });
    assert.deepEqual(compareStock(read, { outcome: "changed", rows: [row({ qty: 9 })] }), { match: false, priceRight: false, customerRight: null });
    assert.equal(compareStock(read, { outcome: "cancel" }), null);
    const choose = mapStockAnswer(answer({ intent: "count", actions: [act({ op: "count", options: ["P2", "P3"], qty: 8 })] }), built.ids, stock.stockIds);
    assert.equal(compareStock(choose, { outcome: "changed", rows: [row({ productId: "p-mango5", chose: true })] })?.match, true);
    assert.equal(compareStock(read, { outcome: "ok", porterId: "k-boy", rows: [row({})] })?.match, false, "a porter that was kept but not read");
  });

  it("who may speak: 'inventory' = the owner and the Inventory managers only", () => {
    assert.equal(mayUseVoice("inventory", "INVENTORY"), true);
    assert.equal(mayUseVoice("inventory", "OWNER"), true);
    assert.equal(mayUseVoice("inventory", "MANAGER"), false);
    assert.equal(mayUseVoice("inventory", "STAFF", true), false);
  });
});
