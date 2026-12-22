import { test } from "node:test";
import assert from "node:assert/strict";
import { pagePriceReason } from "../domain/page-price.js";
import { checkListPrices, PRICES_CHANGED, type ListedLine } from "./hub-list-price.js";

const list = { page: "Samrice Lipa", wholesaleFrom: 10, discountFrom: 50 };
const line = (unitPriceMinor: number, reason: string | null, more: Partial<ListedLine> = {}): ListedLine => ({
  name: "Dinorado 25kg", loose: false, gramsPerUnit: 25_000, quantity: 10, prices: { wholesaleMinor: 140_000, specialMinor: 136_000 },
  usualMinor: 145_000, unitPriceMinor, overridden: unitPriceMinor !== 145_000, reason, ...more,
});
const WS = pagePriceReason("Wholesale");

test("the list's own price passes, and the reason is the server's", () => {
  assert.deepEqual(checkListPrices(list, [line(140_000, WS)], false, false), { refusal: null, reasons: [WS], ours: [true], older: [] });
  assert.equal(checkListPrices(list, [line(136_000, WS)], true, false).reasons[0], pagePriceReason("Special"));
});

test("another price is refused while the customer is here, and kept when the sale already happened", () => {
  assert.equal(checkListPrices(list, [line(130_000, WS)], false, false).refusal, PRICES_CHANGED);
  assert.deepEqual(checkListPrices(list, [line(130_000, WS)], false, true), { refusal: null, reasons: [WS], ours: [true], older: ["Dinorado 25kg"] });
});

test("a list that is gone, too few sacks, or a buyer who is not a Reseller or Suki: not the list's price", () => {
  assert.equal(checkListPrices(null, [line(140_000, WS)], false, false).refusal, PRICES_CHANGED);
  assert.equal(checkListPrices(list, [line(140_000, WS, { quantity: 9 })], false, false).refusal, PRICES_CHANGED);
  assert.equal(checkListPrices(list, [line(136_000, pagePriceReason("Special"))], false, false).refusal, PRICES_CHANGED);
});

test("a typed price is nobody's business here, and an order being changed keeps the price it has", () => {
  assert.deepEqual(checkListPrices(list, [line(100_000, "Discount")], false, false), { refusal: null, reasons: ["Discount"], ours: [false], older: [] });
  assert.equal(checkListPrices(null, [line(140_000, WS, { keptMinor: 140_000 })], false, false).refusal, null);
});

test("the sacks of a typed line count for the others", () => {
  const typed = line(100_000, "Discount", { quantity: 5 });
  assert.equal(checkListPrices(list, [line(140_000, WS, { quantity: 5 }), typed], false, false).refusal, null);
});
