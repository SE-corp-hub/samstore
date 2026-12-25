// "Yes, move" (2026-12-25): only the exact words save; a stray "oo" or anything extra does not.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lineWords, manyWords, parseYes, readBack, sayNumber, YES_WORDS, type YesAction } from "./voice-yes";

describe("the spoken yes", () => {
  it("the words on the card, in both languages, however they are written down", () => {
    for (const [a, w] of Object.entries(YES_WORDS) as [YesAction, { yes: string; oo: string }][]) {
      assert.equal(parseYes(w.yes, a), "yes", w.yes);
      assert.equal(parseYes(w.oo, a), "yes", w.oo);
    }
    for (const s of ["yes move", "Yes. Move.", "OO, ILIPAT!", "Opo, ilipat na po", "oo i-lipat", "Oo ilipat na"]) assert.equal(parseYes(s, "move"), "yes", s);
    for (const s of ["yes, write-off", "Oo, i write off"]) assert.equal(parseYes(s, "writeoff"), "yes", s);
  });
  it("anything less, more or different is not a yes", () => {
    for (const s of ["oo", "yes", "Yes, yes", "oo sige", "yes move lima", "oo ilipat mo sa Lipa", "yes, moved", "yes, receive", "yes, don't move", "oo wag ilipat"]) assert.equal(parseYes(s, "move"), "almost", s);
    for (const s of ["move", "sige", "ilipat", "ilipat lima Alsa sa Lipa", "mali, siyam", "hindi, sampu", "sabi niya oo ilipat"]) assert.equal(parseYes(s, "move"), "other", s);
    assert.equal(parseYes("Yes, move", "cancel"), "almost");
    assert.equal(parseYes("cancel", "cancel"), "cancel", "closes the card, never the count");
  });
  it("no and again", () => {
    for (const s of ["cancel", "wag na", "huwag na po", "hindi", "No."]) assert.equal(parseYes(s, "move"), "cancel", s);
    for (const s of ["ulit", "ulitin mo", "Say again"]) assert.equal(parseYes(s, "move"), "again", s);
    assert.equal(parseYes("...", "move"), "almost");
  });
});

describe("the read-back", () => {
  it("numbers that sound alike are read twice", () => {
    assert.equal(sayNumber(15), "15, one five"); assert.equal(sayNumber(50), "50, five zero"); assert.equal(sayNumber(8), "8"); assert.equal(sayNumber(25), "25"); assert.equal(sayNumber(20), "20"); assert.equal(sayNumber(15.5), "15.5");
  });
  it("rice, number, store, then what to say", () => {
    const step = { action: "move" as const, title: "Move to Lipa?", say: "Move from Bodega to Lipa.", lines: [{ name: "Alsa 25kg", qty: 15 }, { name: "Sinandomeng (per kilo)", qty: 2.5, loose: true }], run: () => null };
    assert.equal(readBack(step), "Move from Bodega to Lipa. Alsa 25 kilos: 15, one five. Sinandomeng (per kilo): 2.5 kilos. Say yes, move.");
    assert.equal(lineWords({ name: "Mango 5kg", qty: 3 }), "Mango 5 kilos: 3");
  });
  it("over 50 is asked twice", () => { assert.equal(manyWords([{ name: "Alsa", qty: 50 }]), null); assert.match(manyWords([{ name: "Alsa", qty: 60 }])!, /Alsa 60/); });
});
