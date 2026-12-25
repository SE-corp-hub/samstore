// Lines kept on the tablet when a stock form is left (2026-12-25).
import { test } from "node:test";
import assert from "node:assert/strict";
import { SAVED_COPY_PREFIX } from "./admin";
import { DRAFT_HOURS, dropDraft, readDraft, saveDraft } from "./voice-draft";

function box() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

test("kept per form and place, dropped when saved, too old or broken; log out clears it with the other copies", () => {
  const s = box();
  saveDraft("count:c1", { a: "12" }, s, 1000);
  assert.deepEqual(readDraft("count:c1", s, 2000), { at: 1000, form: { a: "12" } });
  assert.equal(readDraft("count:c2", s, 2000), null);
  assert.ok([...s.m.keys()].every((k) => k.startsWith(SAVED_COPY_PREFIX)));
  assert.equal(readDraft("count:c1", s, 1000 + DRAFT_HOURS * 3_600_000 + 1), null);
  assert.equal(s.m.size, 0, "an old one is removed");
  s.setItem(`${SAVED_COPY_PREFIX}voice-lines:x`, "{broken");
  assert.equal(readDraft("x", s), null);
  saveDraft("y", [1], s); dropDraft("y", s);
  assert.equal(readDraft("y", s), null);
  assert.equal(readDraft("y", null), null, "no storage: nothing kept, nothing breaks");
});
