import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The rules themselves are tested in apps/api/src/domain/statutory-discount.test.ts.
test("the tablet and the server share the senior and PWD discount", () => {
  const here = readFileSync(new URL("./statutory-discount.ts", import.meta.url), "utf8");
  const server = readFileSync(new URL("../../../api/src/domain/statutory-discount.ts", import.meta.url), "utf8");
  assert.equal(here, server, "copy apps/api/src/domain/statutory-discount.ts to apps/web/src/lib/statutory-discount.ts");
});
