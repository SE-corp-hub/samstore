import { test } from "node:test";
import assert from "node:assert/strict";
import { tapMeans, SAME_SPOT_MS } from "./same-spot-tap";

test("a quick second tap on the same spot means the same item, even when the list moved", () => {
  const first = { id: "alsa", x: 200, y: 400, at: 1000 };
  assert.equal(tapMeans(first, "japonica", 201, 402, 1400), "alsa", "the list jumped under the finger");
  assert.equal(tapMeans(first, "alsa", 200, 400, 1400), "alsa");
  assert.equal(tapMeans(first, "japonica", 200, 446, 1400), "japonica", "the finger moved to another row");
  assert.equal(tapMeans(first, "japonica", 200, 400, 1000 + SAME_SPOT_MS + 1), "japonica", "not a quick second tap");
  assert.equal(tapMeans(first, "japonica", NaN, NaN, 1100), "japonica", "a key press has no place");
  assert.equal(tapMeans(null, "alsa", 1, 1, 1), "alsa");
});
