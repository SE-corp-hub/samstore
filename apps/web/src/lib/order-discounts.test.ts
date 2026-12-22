import { test } from "node:test";
import assert from "node:assert/strict";
import { changeRows, discountRows, type PromoCheck } from "./order-discounts";

const code = (amountMinor: number) => ({ kind: "code", name: "Rice Week (RICEWEEK)", amountMinor });

test("the discount rows always add up to the order's discount; an old order shows one plain Discount", () => {
  assert.deepEqual(discountRows({ discountMinor: 0, discountParts: [code(500)] }), []);
  assert.deepEqual(discountRows({ discountMinor: 700 }), [{ kind: "other", name: "Discount", amountMinor: 700 }]);
  assert.deepEqual(discountRows({ discountMinor: 700, discountParts: [code(500)] }), [code(500), { kind: "other", name: "Discount", amountMinor: 200 }]);
  assert.deepEqual(discountRows({ discountMinor: 300, discountParts: [code(500), { kind: "suki", name: "Suki card reward", amountMinor: 100 }] }), [code(300)]);
  assert.deepEqual(discountRows({ discountMinor: 700, discountParts: [null, { name: 5, amountMinor: 1 }, { name: "x", amountMinor: "9" }, code(700)] }), [code(700)], "what is not a part is left out");
});

test("a changed order shows only what changes: prices each, then each discount, one that is gone at zero", () => {
  const line = (name: string, unitPriceMinor: number, nowMinor: number) => ({ productId: name, name, quantity: 2, unitPriceMinor, nowMinor });
  const check: PromoCheck = {
    state: "differs", level: "Retail", why: [],
    lines: [line("Dinorado", 140_000, 145_000), line("Jasmine", 32_000, 32_000)],
    was: { discounts: [code(50_000), { kind: "suki", name: "Suki card reward", amountMinor: 10_000 }, { kind: "bulk", name: "Bulk discount", amountMinor: 14_000 }], totalMinor: 1 },
    now: { discounts: [code(10_000), { kind: "suki", name: "Suki card reward", amountMinor: 10_000 }], totalMinor: 2 },
  };
  assert.deepEqual(changeRows(check), [
    { name: "Dinorado, price each", wasMinor: 140_000, nowMinor: 145_000, off: false },
    { name: "Rice Week (RICEWEEK)", wasMinor: 50_000, nowMinor: 10_000, off: true },
    { name: "Bulk discount", wasMinor: 14_000, nowMinor: 0, off: true },
  ]);
});
