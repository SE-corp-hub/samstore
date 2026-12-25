// Hands-free (2026-12-25): when a line ends, when silence is thrown away, and which choice an answer means.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { askWords, matchPick, newSegment, segTick } from "./hands-free";

/** Plays loudness by 100 ms steps; returns the first cut and when. */
function play(levels: number[]) {
  let s = newSegment(0);
  for (let i = 0; i < levels.length; i++) { const t = segTick(s, (i + 1) * 100, levels[i]!); if (t.cut) return { cut: t.cut, at: (i + 1) * 100 }; s = t.next; }
  return null;
}
const loud = (n: number) => Array<number>(n).fill(0.2);
const quiet = (n: number) => Array<number>(n).fill(0.005);

describe("cutting lines", () => {
  it("a line ends after 0.9 s of quiet, not at a short breath", () => {
    assert.deepEqual(play([...quiet(5), ...loud(8), ...quiet(20)]), { cut: "line", at: 2200 });
    assert.deepEqual(play([...loud(5), ...quiet(5), ...loud(5), ...quiet(20)]), { cut: "line", at: 2400 });
  });
  it("silence is thrown away; a knock is not a line; long talk is cut at 12 s", () => {
    assert.deepEqual(play(quiet(100)), { cut: "empty", at: 6000 });
    assert.deepEqual(play([...loud(1), ...quiet(100)]), { cut: "empty", at: 6000 });
    assert.deepEqual(play(loud(200)), { cut: "line", at: 12000 });
  });
});

describe("answering which rice", () => {
  const dino = [{ id: "r", label: "Riz Dinorado 25kg" }, { id: "s", label: "Samrice Dinorado 25kg" }];
  const size = [{ id: "a", label: "Mango 25kg" }, { id: "b", label: "Mango 5kg" }, { id: "c", label: "Mango (per kilo)" }];
  it("by the word that tells them apart", () => {
    assert.equal(matchPick("yung Riz po", dino), "r"); assert.equal(matchPick("Samrice Dinorado", dino), "s");
    assert.equal(matchPick("yung sako", size), "a"); assert.equal(matchPick("five kilo", size), "b"); assert.equal(matchPick("25 kg", size), "a");
    assert.equal(matchPick("una", dino), "r"); assert.equal(matchPick("pangalawa", dino), "s");
  });
  it("null when it fits none or both, so it is the next line instead", () => {
    assert.equal(matchPick("Dinorado", dino), null); assert.equal(matchPick("Alsa walo", dino), null); assert.equal(matchPick("", dino), null);
    assert.equal(matchPick("pangatlo", dino), null);
  });
  it("asks in words", () => assert.equal(askWords("Dinorado 6", dino), "Dinorado 6: Riz Dinorado 25 kilos, or Samrice Dinorado 25 kilos?"));
});
