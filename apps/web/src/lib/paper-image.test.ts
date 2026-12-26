// The photo checks on the tablet, on made-up grey pictures: a white paper with dark writing on a brown table.
import test from "node:test";
import assert from "node:assert/strict";
import { lookAt } from "./paper-image";

const W = 750, H = 1000;
interface Paper { left?: number; top?: number; right?: number; bottom?: number; light?: number; ink?: number; table?: number }

/** Rows of strokes 3 px wide, like letters, on the paper. */
function photo({ left = 60, top = 60, right = W - 60, bottom = H - 60, light = 235, ink = 40, table = 110 }: Paper = {}): Uint8Array {
  const px = new Uint8Array(W * H).fill(table);
  for (let y = Math.max(0, top); y < Math.min(H, bottom); y++) for (let x = Math.max(0, left); x < Math.min(W, right); x++) {
    const inRow = (y - top) % 40 > 20 && y - top > 40 && bottom - y > 30, letter = (x - left) % 14 < 3 && x - left > 25 && right - x > 25 && (x - left) % 120 < 90;
    px[y * W + x] = inRow && letter ? ink : light;
  }
  return px;
}
/** Every pixel becomes the mean of the box around it: a photo out of focus. */
function blur(px: Uint8Array, r: number): Uint8Array {
  let cur = Float32Array.from(px);
  for (const step of [1, W]) {
    const out = new Float32Array(cur.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let sum = 0, n = 0;
      const at = step === 1 ? x : y, len = step === 1 ? W : H, i = y * W + x;
      for (let d = Math.max(-r, -at); d <= Math.min(r, len - 1 - at); d++) { sum += cur[i + d * step]!; n++; }
      out[i] = sum / n;
    }
    cur = out;
  }
  return Uint8Array.from(cur, Math.round);
}
const problem = (px: Uint8Array) => lookAt(px, W, H).problem;

test("a clear photo of a whole paper is taken", () => assert.equal(problem(photo()), null));
test("faint pencil on a clear photo is taken", () => assert.equal(problem(photo({ ink: 140 })), null));
test("a photo out of focus is sent back", () => assert.equal(problem(blur(photo(), 6)), "blurry"));
test("a dark photo is sent back", () => assert.equal(problem(photo({ light: 60, ink: 10, table: 25 })), "dark"));
test("writing that runs off a side is sent back, with the side", () => {
  const right = lookAt(photo({ right: W + 200 }), W, H);
  assert.deepEqual([right.problem, right.side], ["cut", "right"]);
  const left = lookAt(photo({ left: -137 }), W, H);
  assert.deepEqual([left.problem, left.side], ["cut", "left"]);
});
test("a paper that fills the photo but keeps its margins is taken", () => assert.equal(problem(photo({ left: 0, top: 0, right: W, bottom: H })), null));
