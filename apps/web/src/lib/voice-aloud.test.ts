// Voice ordering: the words a device reads aloud for a stock answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerWords, canReadAloud, readAloudOn } from "./voice-aloud";

test("an answer reads as plain words: kilos and pesos spelled out, only the blue rows", () => {
  assert.equal(answerWords([
    { tone: "info", title: "Alsa 25kg", sub: "5 here · Bahay Tindahan 20 · Bodega 50" },
    { tone: "no", title: "Not by voice: paying", sub: "Tap it on the screen." },
    { tone: "info", title: "Sinandomeng · per kilo", sub: "30 kg here" },
    { tone: "info", title: "Total ₱1,200", sub: "2 lines" },
  ]), "Alsa 25 kilos: 5 here, Bahay Tindahan 20, Bodega 50. Sinandomeng, per kilo: 30 kilos here. Total 1,200 pesos: 2 lines");
  assert.equal(answerWords([{ tone: "sure", title: "Alsa 25kg × 2" }]), "", "nothing to read on a card that is not an answer");
});

test("off until turned on, and quiet where the device cannot speak", () => {
  assert.equal(canReadAloud(), false, "no browser here");
  assert.equal(readAloudOn(), false);
});
