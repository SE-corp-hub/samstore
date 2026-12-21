// Voice ordering, phase 3: the free word rules must be RIGHT OR SILENT.
//   * on every sentence of the plan's test list they either give the right answer or give none (Claude reads it);
//   * they do read the plainest orders (so they are worth having);
//   * prices, sources, stores, commands, sound-alike names and half-known rice names are never read.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readByRules } from "./voice-word-rules.js";
import { gradeAnswer } from "./voice-grade.js";
import { TEST_CATALOG } from "./test-list/catalog.js";
import { TEST_SCENARIOS } from "./test-list/scenarios.js";
import type { VoiceCatalog } from "./voice-catalog.js";
import type { VoiceInput } from "./voice-answer.js";

const catalog = TEST_CATALOG as unknown as VoiceCatalog;
const empty: VoiceInput["cart"] = { customer_id: null, lines: [] };
const read = (transcript: string, store = "S1", cart = empty) => readByRules(catalog, { screen: "pos", store, cart, previous: "", transcript });

describe("word rules: right or silent", () => {
  it("never gives a wrong answer on the plan's test list, and reads a fair share of it", () => {
    const wrong: string[] = [];
    let readCount = 0;
    for (const s of TEST_SCENARIOS) {
      const a = readByRules(catalog, { screen: s.screen, store: s.store, cart: s.cart, previous: s.previous ?? "", transcript: s.transcript });
      if (!a) continue;
      readCount++;
      const why = gradeAnswer(s.expected, a);
      if (why.length) wrong.push(`${s.id} "${s.transcript}": ${why.join("; ")}`);
    }
    assert.deepEqual(wrong, []);
    assert.ok(readCount >= 30, `the rules read only ${readCount} of ${TEST_SCENARIOS.length} test sentences`);
  });

  it("reads a plain order: customer by whole name, counts, sizes", () => {
    const a = read("kay Ester, dalawang sako Alsa at tatlong five kilo Mango");
    assert.equal(a?.intent, "sale");
    assert.equal(a?.customer?.customer_id, "C10");
    assert.deepEqual(a?.actions.map((x) => [x.op, x.product_id, x.qty]), [["add", "ALS-25", 2], ["add", "MAN-5", 3]]);
  });

  it("asks which size when the rice has more than one and no size was said", () => {
    const a = read("isang Mango");
    assert.equal(a?.actions[0]?.product_id, null);
    assert.deepEqual(a?.actions[0]?.options, ["MAN-25", "MAN-5", "MAN-KG"]);
  });

  it("adds to the line when the rice is already in the cart", () => {
    const a = read("dalawang Alsa", "S1", { customer_id: "C24", lines: [{ line_id: "L1", product_id: "ALS-25", qty: 2 }] });
    assert.equal(a?.intent, "cart_edit");
    assert.deepEqual(a?.actions.map((x) => [x.op, x.product_id, x.line_id, x.qty]), [["change_qty", "ALS-25", "L1", 2]]);
  });

  it("stays silent on anything it is not sure of", () => {
    for (const s of [
      "kay Nena, dalawang Alsa", // Nena / Nina sound alike
      "kay Jun isang Alsa", // not the whole name
      "kay Pedro Santos tatlong Planters", // not a saved customer
      "dalawang Dinorado", // part of many rice names
      "dalawang alza", // misspelt
      "dalawang Alsa tig-1150", // a price
      "dalawang Alsa galing Bodega", // a source
      "limang kilo Mango", // five kilos or a 5 kg pack?
      "tatlong kilo Alsa", // Alsa is not sold per kilo
      "dalawang Alsa, bayad cash", // paying is tap only
      "dalawang Alsa at isang Alsa", // the same rice twice
      "isa pang Alsa", // nothing in the cart to add to
      "magkano ang Alsa", // a question
      "Alsa", // no count
      "",
    ]) assert.equal(read(s), null, s);
    // Kilo rice only where the store sells per kilo.
    assert.equal(read("tatlong kilo Mango", "S3"), null);
    assert.equal(read("tatlong kilo Mango", "S1")?.actions[0]?.product_id, "MAN-KG");
    // Not on Products or Inventory.
    assert.equal(readByRules(catalog, { screen: "products", store: "S1", cart: empty, previous: "", transcript: "dalawang Alsa" }), null);
  });
});
