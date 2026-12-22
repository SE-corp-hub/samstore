import { test } from "node:test";
import assert from "node:assert/strict";
import { pagePriceLevel } from "./page-price";
import { pagePriceLevel as serverReads, pagePriceReason } from "../../../api/src/domain/page-price";

test("the hub's price levels are told apart from a price a person changed, the same way on the server and the screen", () => {
  for (const level of ["Wholesale", "Wholesale discount", "Special"]) {
    assert.equal(pagePriceLevel(pagePriceReason(level)), `${level} price`);
    assert.equal(serverReads(pagePriceReason(level)), `${level} price`);
  }
  for (const typed of ["Special price (regular customer)", "Wholesale price", "Price given on the Page (SE Corp Hub)", "Damaged sack (lucy, SE Corp Hub)", "", null, undefined])
    assert.equal(pagePriceLevel(typed), null, String(typed));
});
