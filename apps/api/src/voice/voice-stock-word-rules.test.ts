// Stock word rules (2026-12-25): "right or silent" on every sentence of the stock test list, and what they must leave to Claude.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFixed, readStockByRules } from "./voice-stock-word-rules.js";
import { gradeStock } from "./voice-stock-grade.js";
import { STOCK_SCENARIOS, STOCK_TEST_CATALOG } from "./test-list/stock-scenarios.js";
import type { StockInput } from "./voice-stock-answer.js";

const input = (transcript: string, x: Partial<StockInput> = {}): StockInput => ({ form: "count", store: "S3", lines: [], focus_product_id: null, previous: "", transcript, ...x });
const read = (t: string, x: Partial<StockInput> = {}) => readStockByRules(STOCK_TEST_CATALOG, input(t, x));
const got = (t: string, x: Partial<StockInput> = {}) => read(t, x)?.actions.map((a) => [a.op, a.product_id ?? a.options, a.qty]) ?? null;

describe("stock word rules", () => {
  it("right or silent on the whole stock test list, and useful on a good part of it", () => {
    let right = 0;
    for (const s of STOCK_SCENARIOS) {
      const a = readFixed(s.input) ?? readStockByRules(STOCK_TEST_CATALOG, s.input);
      if (!a) continue;
      assert.deepEqual(gradeStock(s.expected, a), [], `${s.id} “${s.input.transcript}”`);
      right++;
    }
    assert.ok(right >= 60, `${right} read`);
  });

  it("a plain count, in either order, one or several", () => {
    assert.deepEqual(got("Alsa walo"), [["count", "ALS-25", 8]]);
    assert.deepEqual(got("Alsa, walo."), [["count", "ALS-25", 8]]);
    assert.deepEqual(got("walong Alsa at limang Planters"), [["count", "ALS-25", 8], ["count", "PLA-25", 5]]);
    assert.deepEqual(got("Alsa walo Planters lima"), [["count", "ALS-25", 8], ["count", "PLA-25", 5]]);
    assert.deepEqual(got("limang five kilo Mango"), [["count", "MAN-5", 5]]);
    assert.deepEqual(got("Mango five kilo bente uno"), [["count", "MAN-5", 21]]);
    assert.deepEqual(got("dumating sampung sako Alsa", { form: "stockin" }), [["stock_in", "ALS-25", 10]]);
  });

  it("the line just said: mali, pala, dagdag, bawas; nothing without one", () => {
    const on = { focus_product_id: "ALS-25", lines: [{ product_id: "ALS-25", qty: 8 }] };
    assert.deepEqual(got("mali, siyam", on), [["count", "ALS-25", 9]]);
    assert.deepEqual(got("dagdag tatlo", on), [["count_add", "ALS-25", 3]]);
    assert.deepEqual(got("bawas isa", on), [["count_add", "ALS-25", -1]]);
    assert.equal(got("mali, siyam"), null);
    assert.equal(got("siyam", on), null, "a bare number may be anything");
  });

  it("silent when it could be wrong: 25, kilos, two rices of one name, a word it does not know, other forms", () => {
    for (const t of ["Alsa bente singko", "Alsa 25", "limang kilo Mango", "Alsa lima kilo", "Dinorado lima", "Alsa walo yata", "Alsa sampu, hindi, dose", "Alsa walo, Alsa lima", "tatlo't kalahating Alsa", "Alsa"]) assert.equal(got(t), null, t);
    assert.equal(got("Alsa walo", { form: "move" }), null);
  });

  it("whole sentences that mean one thing are read on every form", () => {
    assert.equal(readFixed(input("Tapos na po."))?.command, "done");
    assert.equal(readFixed(input("Ulitin mo", { form: "move" }))?.command, "again");
    assert.equal(readFixed(input("wag na"))?.intent, "cancel");
    assert.equal(readFixed(input("ibalik mo"))?.actions[0]?.op, "undo");
    assert.equal(readFixed(input("tapos na ang Alsa")), null);
  });
});
