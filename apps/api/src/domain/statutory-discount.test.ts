import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeStatutoryId, statutoryOff, statutoryWeekStart, validateStatutoryClaim } from "./statutory-discount.js";

/** So many sacks at `unit` pesos, where the regular price is `regular`. */
const sacks = (n: number, unit: number, regular = unit) => ({ totalMinor: n * unit * 100, unitMinor: unit * 100, regularUnitMinor: regular * 100, units: n, loose: false });

test("5% of the regular price, to the centavo, down", () => {
  assert.equal(statutoryOff([sacks(1, 1380)], 0), 6900);
  assert.equal(statutoryOff([sacks(1, 280), { totalMinor: 13_250, unitMinor: 5300, regularUnitMinor: 5300, units: 2500, loose: true }], 0), 2062); // ₱412.50 → ₱20.625
  assert.equal(statutoryOff([], 0), 0);
});

test("at most ₱125 a week for each person", () => {
  assert.equal(statutoryOff([sacks(1, 2500)], 0), 12_500);
  assert.equal(statutoryOff([sacks(2, 1380)], 0), 12_500, "₱138, cut to ₱125");
  assert.equal(statutoryOff([sacks(1, 1380)], 10_000), 2500, "₱100 used: ₱25 left");
  assert.equal(statutoryOff([sacks(1, 1380)], 12_500), 0);
  assert.equal(statutoryOff([sacks(1, 1380)], 99_999), 0);
});

test("never on top of a promo: only what is missing up to 5%", () => {
  assert.equal(statutoryOff([sacks(1, 1380)], 0, 5000), 1900, "₱50 off already, ₱69 is the 5%");
  assert.equal(statutoryOff([sacks(1, 1380)], 0, 6900), 0);
  assert.equal(statutoryOff([sacks(1, 1350, 1380)], 0), 3900, "a lower price is a promo too");
  assert.equal(statutoryOff([sacks(10, 1330, 1380)], 0), 0, "wholesale saves ₱500");
  assert.equal(statutoryOff([sacks(1, 1400, 1380)], 0), 6900, "a raised price still counts from the regular one");
  // 2.5 kg of loose rice at ₱50 instead of ₱53: ₱132.50 regular, ₱6.62 is 5%, ₱7.50 is off already.
  assert.equal(statutoryOff([{ totalMinor: 12_500, unitMinor: 5000, regularUnitMinor: 5300, units: 2500, loose: true }], 0), 0);
});

test("the week starts on Monday, Manila time", () => {
  const start = (iso: string) => statutoryWeekStart(new Date(iso)).toISOString();
  assert.equal(start("2026-12-23T01:31:00+08:00"), "2026-12-20T16:00:00.000Z"); // Wednesday → Monday 21 December
  assert.equal(start("2026-12-21T00:00:00+08:00"), "2026-12-20T16:00:00.000Z");
  assert.equal(start("2026-12-20T23:59:59+08:00"), "2026-12-13T16:00:00.000Z"); // Sunday night is still last week
});

test("validateStatutoryClaim accepts valid senior/pwd claims", () => {
  assert.deepEqual(validateStatutoryClaim({ statutoryType: "senior", statutoryId: "SC-123-456", statutoryName: "Maria Santos" }), []);
  assert.deepEqual(validateStatutoryClaim({ statutoryType: "pwd", statutoryId: "PWD12345", statutoryName: "Juan Dela Cruz" }), []);
});

test("validateStatutoryClaim rejects missing/invalid fields", () => {
  const badType = validateStatutoryClaim({ statutoryType: "student", statutoryId: "X123", statutoryName: "A B" });
  assert.ok(badType.length > 0 && badType.some((m) => /statutoryType/.test(m)));
  const badId = validateStatutoryClaim({ statutoryType: "senior", statutoryId: "ab", statutoryName: "Maria Santos" });
  assert.ok(badId.some((m) => /ID number/.test(m)));
  const badName = validateStatutoryClaim({ statutoryType: "senior", statutoryId: "SC123", statutoryName: "A" });
  assert.ok(badName.some((m) => /name/.test(m)));
});

test("normalizeStatutoryId trims + uppercases", () => {
  assert.equal(normalizeStatutoryId("  sc-123 "), "SC-123");
});