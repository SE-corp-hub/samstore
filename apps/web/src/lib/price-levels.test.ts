import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pagePriceLevel, pagePriceReason } from "./page-price";

// The rules themselves are tested in apps/api/src/domain/price-levels.test.ts.
test("the tablet works out the hub's prices with the very same text as the server", () => {
  const here = readFileSync(new URL("./price-levels.ts", import.meta.url), "utf8");
  const server = readFileSync(new URL("../../../api/src/domain/price-levels.ts", import.meta.url), "utf8");
  assert.equal(here, server, "copy apps/api/src/domain/price-levels.ts to apps/web/src/lib/price-levels.ts");
});

test("the reason the tablet sends is one the screens read back as a price level", () => {
  for (const level of ["Wholesale", "Wholesale discount", "Special"]) assert.equal(pagePriceLevel(pagePriceReason(level)), `${level} price`);
  assert.equal(pagePriceLevel(pagePriceReason("Retail")), null);
});
