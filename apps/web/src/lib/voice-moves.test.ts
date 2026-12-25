// Several moves by voice (2026-12-25): one on the form, the rest wait in the order said.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addMoves, type MoveLine } from "./voice-moves";

const empty: MoveLine = { productId: "", qty: 1, from: "wh", to: "s1" };
const said = (moves: { productId: string; qty: number | null; to?: string | null }[], x: Partial<{ removes: string[]; clear: boolean }> = {}) => ({ moves: moves.map((m) => ({ from: "wh", to: null, ...m })), removes: [], clear: false, ...x });

test("the first fills the form, the others wait; a second sentence never pushes out a move that was not made", () => {
  const a = addMoves(empty, [], said([{ productId: "alsa", qty: 5, to: "s3" }, { productId: "planters", qty: 3, to: "s3" }]));
  assert.deepEqual(a.form, { productId: "alsa", qty: 5, from: "wh", to: "s3" });
  assert.deepEqual(a.next.map((m) => [m.productId, m.qty, m.to]), [["planters", 3, "s3"]]);
  const b = addMoves(a.form, a.next, said([{ productId: "deli", qty: 2 }]));
  assert.equal(b.form.productId, "alsa");
  assert.deepEqual(b.next.map((m) => [m.productId, m.qty, m.to]), [["planters", 3, "s3"], ["deli", 2, "s3"]]);
});

test("the same rice to the same place is corrected; to another place it is another move", () => {
  const form: MoveLine = { productId: "alsa", qty: 10, from: "wh", to: "s3" };
  assert.equal(addMoves(form, [], said([{ productId: "alsa", qty: 12 }])).form.qty, 12);
  const other = addMoves(form, [], said([{ productId: "alsa", qty: 3, to: "s1" }]));
  assert.equal(other.form.qty, 10);
  assert.deepEqual(other.next, [{ productId: "alsa", qty: 3, from: "wh", to: "s1" }]);
  // Corrected while it waits.
  assert.equal(addMoves(form, other.next, said([{ productId: "alsa", qty: 4, to: "s1" }])).next[0]!.qty, 4);
});

test("taking one off brings the next one up; clear empties both", () => {
  const form: MoveLine = { productId: "alsa", qty: 10, from: "wh", to: "s3" };
  const next: MoveLine[] = [{ productId: "planters", qty: 3, from: "wh", to: "s1" }];
  assert.deepEqual(addMoves(form, next, said([], { removes: ["alsa"] })), { form: next[0], next: [] });
  const c = addMoves(form, next, said([], { clear: true }));
  assert.deepEqual([c.form.productId, c.next.length], ["", 0]);
});
