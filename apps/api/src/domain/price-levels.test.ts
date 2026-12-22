// The hub's price list at the counter: the sample sales both systems must agree on, and the few rules only this side has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gramsInName, levelSale, nextLevel, saleSacks, type LevelLine, type LevelPrices } from "./price-levels.js";

type Case = { why: string; special: boolean; sacks: number; level: string; each: number[]; lines: { sku: string; name: string; retailMinor: number; quantity: number; grams?: number }[] };
const SAMPLES = JSON.parse(readFileSync(new URL("../../../../docs/hub-link/samples.json", import.meta.url), "utf8")) as {
  prices: { lists: { page: string; wholesaleFrom: number; discountFrom: number; items: ({ sku: string } & LevelPrices)[] }[] };
  counter: { cases: Case[] };
};
const rules = SAMPLES.prices.lists[0]!;
const pricesOf = (sku: string) => rules.items.find((i) => i.sku === sku);

for (const c of SAMPLES.counter.cases) {
  test(`a sale at the hub's prices: ${c.why}`, () => {
    const lines: LevelLine[] = c.lines.map((l) => ({ name: l.name, loose: false, gramsPerUnit: l.grams ?? null, quantity: l.quantity, usualMinor: l.retailMinor, prices: pricesOf(l.sku) }));
    const sale = levelSale(rules, lines, c.special);
    assert.equal(sale.level, c.level);
    assert.equal(Math.round(sale.sacks * 100) / 100, c.sacks);
    assert.deepEqual(sale.each.map((p, i) => p ?? lines[i]!.usualMinor), c.each);
  });
}

const dino = (quantity: number, more: Partial<LevelLine> = {}): LevelLine => ({ name: "Samrice Dinorado 25kg", loose: false, gramsPerUnit: 25_000, quantity, usualMinor: 145_000, prices: pricesOf("DINO-25"), ...more });

test("a customer's own price under the hub's stays, and one above it does not", () => {
  assert.deepEqual(levelSale(rules, [dino(10, { usualMinor: 138_000 })], false).each, [null]);
  assert.deepEqual(levelSale(rules, [dino(10, { usualMinor: 142_000 })], false).each, [140_000]);
  assert.deepEqual(levelSale(rules, [dino(1, { usualMinor: 135_500 })], true).each, [null]);
});

test("a typed price is left alone, but its sacks count", () => {
  assert.deepEqual(levelSale(rules, [dino(5), dino(5, { fixed: true, usualMinor: 145_000 })], false).each, [140_000, null]);
});

test("kilo rice counts toward the sacks and keeps its price per kilo", () => {
  const kilos: LevelLine = { name: "Dinorado · per kilo", loose: true, gramsPerUnit: null, quantity: 25_000, usualMinor: 6_000, prices: { wholesaleMinor: 100 } };
  assert.deepEqual(levelSale(rules, [dino(9), kilos], false), { level: "Wholesale", sacks: 10, each: [140_000, null] });
});

test("small packs add up to whole sacks exactly", () => {
  const pack = (kilos: number, quantity: number): LevelLine => ({ ...dino(quantity), name: `Rice ${kilos}kg`, gramsPerUnit: kilos * 1000 });
  assert.equal(saleSacks([pack(25, 9), pack(5, 1), pack(10, 1), pack(5, 2)]), 10);
});

test("the kilos in a name", () => {
  assert.equal(gramsInName("Jasmine 5kg"), 5_000);
  assert.equal(gramsInName("Jasmine 2.5 kilos"), 2_500);
  assert.equal(gramsInName("Jasmine sack"), null);
  assert.equal(gramsInName("Jasmine 5000 kg"), null);
});

test("how many more sacks the next price takes: only when it is really lower", () => {
  assert.deepEqual(nextLevel(rules, [dino(7)], false), { level: "Wholesale", more: 3 });
  assert.deepEqual(nextLevel(rules, [dino(10)], false), { level: "Wholesale discount", more: 40 });
  assert.equal(nextLevel(rules, [dino(50)], false), null);
  assert.equal(nextLevel(rules, [dino(1)], true), null);
  // Nothing in this sale has a Wholesale price: straight to the one that does lower it.
  assert.deepEqual(nextLevel(rules, [dino(4, { prices: pricesOf("SINA-50"), name: "Sinandomeng 50kg", usualMinor: 260_000 })], false), { level: "Wholesale discount", more: 42 });
  assert.equal(nextLevel({ page: "x", wholesaleFrom: null, discountFrom: null }, [dino(4)], false), null);
});
