import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { codeAmount, codeOff, codeWhyNot, type HubCode } from "./promo-code";

const { money, good } = (JSON.parse(readFileSync(new URL("../../../../docs/hub-link/samples.json", import.meta.url), "utf8")) as {
  code: {
    good: { answer: { code: HubCode } };
    money: { cases: { why: string; offMinor: number; percent: number; perSack: boolean; sumMinor: number; sacks: number; amountMinor: number }[] };
  };
}).code;

test("a code takes off what the hub says, by the sample sales both systems work out", () => {
  assert.ok(money.cases.length >= 5);
  for (const c of money.cases) assert.equal(codeAmount(c, c.sumMinor, c.sacks), c.amountMinor, c.why);
});

test("the money follows the sale, and a code that can't be used now takes nothing off and says why", () => {
  const code = { ...good.answer.code, minMinor: 100_000 };
  assert.equal(codeOff(code, 145_000, 1, false), 5_000);
  assert.equal(codeOff(code, 290_000, 2, false), 10_000);
  assert.equal(codeOff(null, 290_000, 2, false), 0);
  assert.deepEqual([codeOff(code, 290_000, 2, true), codeWhyNot(code, 290_000, 2, true)], [0, "Needs internet"]);
  assert.deepEqual([codeOff(code, 99_999, 1, false), codeWhyNot(code, 99_999, 1, false)], [0, "For ₱1,000 or more"]);
  const big = { ...code, perSack: false, offMinor: 150_000 };
  assert.deepEqual([codeOff(big, 145_000, 1, false), codeWhyNot(big, 145_000, 1, false)], [0, "For a bigger sale"]);
});
