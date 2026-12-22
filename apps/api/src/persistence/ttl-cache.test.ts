import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { cacheBust, cacheGet, cacheKey, cacheSet } from "./ttl-cache.js";

test("a value cached again and again is still busted by a write", async () => {
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    const key = cacheKey("bust-test", "store-a");
    // The same setting is read once a minute; the fifth copy is made just before the first list of keys would have ended.
    for (let minute = 0; minute < 4; minute++) {
      await cacheSet(key, "old", 60_000);
      mock.timers.tick(59_000);
    }
    await cacheSet(key, "old", 60_000);
    mock.timers.tick(5_000);
    assert.equal(await cacheGet(key), "old");
    await cacheBust(key);
    assert.equal(await cacheGet(key), undefined);
  } finally {
    mock.timers.reset();
  }
});
