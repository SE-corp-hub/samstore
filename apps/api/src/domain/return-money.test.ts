import { test } from "node:test";
import assert from "node:assert/strict";
import { heldOfSale, readReturnMoney, type Returned, returnMoney, takeFromHeld } from "./return-money.js";

const line = (productId: string, quantity: number, unitPriceMinor: number, more: object = {}) =>
  ({ productId, soldBy: "PIECE", unitPriceMinor, quantity, lineTotalMinor: unitPriceMinor * quantity, giftNote: null, ...more });
/** Several returns of one sale, one after the other. */
function all(sale: Parameters<typeof returnMoney>[0], asks: { productId: string; units: number }[]) {
  const before: Returned[] = [];
  for (const a of asks) before.push({ ...a, givenMinor: returnMoney(sale, before, a).backMinor });
  return before.map((b) => b.givenMinor);
}

test("rice brought back gives back what was paid for it, not its price before the discount", () => {
  // 1 sack of ₱1,480 with ₱200 off: ₱1,280 was paid.
  assert.deepEqual(returnMoney({ discountMinor: 20_000, items: [line("a", 1, 148_000)] }, [], { productId: "a", units: 1 }), { goodsMinor: 148_000, backMinor: 128_000 });
  // No discount: the price itself.
  assert.deepEqual(all({ discountMinor: 0, items: [line("a", 3, 148_000)] }, [{ productId: "a", units: 1 }, { productId: "a", units: 2 }]), [148_000, 296_000]);
});

test("several returns add up to exactly what was paid", () => {
  const sale = { discountMinor: 10_000, items: [line("a", 3, 131_000), line("b", 1, 31_000), line("a", 1, 0, { giftNote: "Free" })] };
  const got = all(sale, [{ productId: "a", units: 1 }, { productId: "b", units: 1 }, { productId: "a", units: 1 }, { productId: "a", units: 1 }, { productId: "a", units: 1 }]);
  assert.equal(got.reduce((s, x) => s + x, 0), 424_000 - 10_000);
  assert.equal(got[4], 0, "the free sack gives nothing back");
});

test("loose rice sold by the peso adds up too, and a product not on the sale gives nothing", () => {
  const sale = { discountMinor: 0, items: [line("k", 1_923, 5_200, { soldBy: "PESO", lineTotalMinor: 10_000 })] };
  assert.equal(all(sale, [{ productId: "k", units: 700 }, { productId: "k", units: 1_223 }]).reduce((s, x) => s + x, 0), 10_000);
  assert.deepEqual(returnMoney(sale, [], { productId: "other", units: 1 }), { goodsMinor: 0, backMinor: 0 });
});

test("an earlier return that gave too much is made up for", () => {
  // 2 sacks of ₱1,380 less ₱276: ₱2,484 paid. The first return gave the full ₱1,380 (before 23 Dec 2026).
  const sale = { discountMinor: 27_600, items: [line("a", 2, 138_000)] };
  assert.equal(returnMoney(sale, [{ productId: "a", units: 1, givenMinor: 138_000 }], { productId: "a", units: 1 }).backMinor, 110_400);
});

test("money goes back the way it was paid, cash first", () => {
  const paid = [{ type: "payment", method: "cash", amountMinor: 100_000 }, { type: "payment", method: "gcash", amountMinor: 176_000 }, { type: "payment", method: "credit", amountMinor: 5_000 }, { type: "void", method: "cash", amountMinor: 0 }];
  const { held } = heldOfSale(paid);
  assert.deepEqual([...held], [["cash", 100_000], ["gcash", 176_000]]);
  assert.deepEqual(takeFromHeld(held, 138_000), [{ method: "cash", amountMinor: 100_000 }, { method: "gcash", amountMinor: 38_000 }]);
  assert.deepEqual(takeFromHeld(held, 999_000).reduce((s, p) => s + p.amountMinor, 0), 276_000, "never more than is held");
  assert.deepEqual(takeFromHeld(new Map(), 1_000), []);
});

test("money given back as 'split' or 'cod' counts too, and what no payment covers is told", () => {
  const split = heldOfSale([{ type: "payment", method: "cash", amountMinor: 100_000 }, { type: "payment", method: "gcash", amountMinor: 176_000 }, { type: "refund", method: "split", amountMinor: 138_000 }]);
  assert.deepEqual([[...split.held], split.overMinor], [[["cash", 0], ["gcash", 138_000]], 0]);
  const credit = heldOfSale([{ type: "payment", method: "credit", amountMinor: 276_000 }, { type: "refund", method: "cash", amountMinor: 138_000 }]);
  assert.deepEqual([[...credit.held], credit.overMinor], [[], 138_000]);
});

test("a decided return keeps its money; an older one has none", () => {
  assert.equal(readReturnMoney({ quantity: 1, orderId: "x" }), null);
  assert.equal(readReturnMoney(null), null);
  assert.deepEqual(readReturnMoney({ goodsMinor: 5, refundMinor: 4 }), { goodsMinor: 5, refundMinor: 4, refundParts: [] });
});
