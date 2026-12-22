import { test } from "node:test";
import assert from "node:assert/strict";
import { type SukiCard, sukiAfter, sukiOff, sukiWhyNot } from "./suki-card";
import { saleReceipt } from "./sale-receipt";

const card = (more: Partial<SukiCard> = {}): SukiCard => ({ have: 7, every: 10, offMinor: 5_000, ready: false, minMinor: 50_000, today: false, ...more });
const full = card({ have: 10, ready: true });

test("only a full card someone chose to use takes money off, and never offline or on a tiny sale", () => {
  assert.equal(sukiOff(full, true, 145_000, false), 5_000);
  assert.equal(sukiOff(full, false, 145_000, false), 0);
  assert.equal(sukiOff(card(), true, 145_000, false), 0);
  assert.equal(sukiOff(null, true, 145_000, false), 0);
  assert.equal(sukiOff(full, true, 145_000, true), 0);
  assert.equal(sukiOff(full, true, 5_000, false), 0);
  assert.equal(sukiWhyNot(full, 5_000, false), "For a sale over ₱50");
  assert.equal(sukiWhyNot(full, 5_001, false), null);
});

test("the done screen says the new count, or why there is no stamp", () => {
  assert.deepEqual(sukiAfter(card(), 50_000, 0), { card: "8 of 10" });
  assert.deepEqual(sukiAfter(card({ have: 9 }), 50_000, 0), { card: "Full, ₱50 off next time" });
  assert.deepEqual(sukiAfter(card(), 49_999, 0), { card: "7 of 10", note: "A stamp is for ₱500 or more" });
  assert.deepEqual(sukiAfter(card({ today: true }), 90_000, 0), { card: "7 of 10", note: "One stamp a day" });
  assert.deepEqual(sukiAfter(full, 90_000, 0), { card: "Full, ₱50 off next time" }, "full and not used: it waits");
  assert.equal(sukiAfter(full, 90_000, 5_000), null);
  assert.equal(sukiAfter(null, 90_000, 0), null);
});

test("the receipt shows the reward above the total, and the card under it", () => {
  const sale = { status: "COMPLETED", orderNumber: "SAM-1", totalMinor: 140_000, changeMinor: 0, lines: [{ name: "Dinorado", soldBy: "PIECE", quantity: 1, grams: null, unitPriceMinor: 145_000, lineTotalMinor: 145_000 }] };
  const used = saleReceipt({ ...sale, discounts: [{ name: "Suki card reward", amountMinor: 5_000 }] }, "Samrice Lipa");
  assert.deepEqual(used.totals!.slice(0, 2).map((t) => [t.label, t.value]), [["Suki card reward", "−₱50.00"], ["TOTAL", "₱1,400.00"]]);
  const stamp = saleReceipt({ ...sale, sukiCard: "8 of 10" }, "Samrice Lipa");
  assert.deepEqual(stamp.totals!.at(-1), { label: "Suki card", value: "8 of 10" });
  assert.equal(saleReceipt(sale, "Samrice Lipa").totals!.length, 1);
});
