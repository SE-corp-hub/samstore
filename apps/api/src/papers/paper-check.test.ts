// Photo of paper: the three proofs, with made-up papers (real ones stay in the database).
import { test } from "node:test";
import assert from "node:assert/strict";
import { paperAnswerFrom, secondAnswerFrom, type PaperAnswer, type SecondAnswer } from "./paper-answer.js";
import { checkPaper, lineUp, linesToZoom, quantityOf, settle, withZoom, type KeptLine, type PaperCheck, type Why } from "./paper-check.js";
import type { PaperKind } from "./paper-kinds.js";
import { isDitto, kilosIn, matchPerson, matchRice, riceChoices, WRITTEN_NAMES, type PaperProduct } from "./paper-names.js";

const p = (id: string, name: string, kg: number | null, costPesos: number, extra: Partial<PaperProduct> = {}): PaperProduct => ({
  id, name, rice: name.replace(/\s*\d+kg$/, ""), kg, loose: false, alsoCalled: [], costMinor: costPesos * 100, priceMinor: (costPesos + 50) * 100, ...extra,
});
const RICE: PaperProduct[] = [
  p("alsa", "Alsa 25kg", 25, 1150, { alsoCalled: ["Super Alsa"] }),
  p("mango25", "Mango 25kg", 25, 1010),
  p("mango5", "Mango 5kg", 5, 215),
  p("deli", "Deliciozo 25kg", 25, 1200),
  p("jred", "Jasmine Red 25kg", 25, 1200),
  p("sjas", "Samrice Jasmine 25kg", 25, 1150, { rice: "Samrice Jasmine" }),
  p("alsakilo", "Alsa per kilo", null, 46, { rice: "Alsa", loose: true }),
];
const SHORT = new Map(RICE.map((r, i) => [`P${i + 1}`, r.id]));

type L = { text?: string; q?: number | null; qt?: string; price?: number | null; amount?: number | null; what?: string; product?: string; options?: string[]; size?: string; unit?: string; crossed?: boolean; page?: number };
const main = (lines: L[], head: Partial<PaperAnswer> = {}): PaperAnswer => paperAnswerFrom({
  page: "paper", kind: "DELIVERY", store: "", to_store: "", party: "", paper_no: "", date_written: "", date: "", time: "", app_number: "", reference: "", pay: "none", why: "none", note: "", total: null, ...head,
  lines: lines.map((l, i) => ({ page: l.page ?? 1, text: l.text ?? "", what: l.what ?? "rice", product: l.product ?? "", options: l.options ?? [], quantity: l.q ?? null, quantity_text: l.qt ?? "", unit: l.unit ?? "none", size: l.size ?? "", price: l.price ?? null, amount: l.amount ?? null, crossed: l.crossed ?? false, side: "none", customer: "", pay: "none", top: i * 10, bottom: i * 10 + 8 })),
})!;
const second = (lines: { text?: string; q?: number | null; qt?: string; crossed?: boolean; rice?: boolean }[], total: number | null = null): SecondAnswer => secondAnswerFrom({ total, lines: lines.map((l) => ({ page: 1, text: l.text ?? "", quantity: l.q ?? null, quantity_text: l.qt ?? "", crossed: l.crossed ?? false, is_rice: l.rice ?? true })) })!;
const check = (m: PaperAnswer, s: SecondAnswer | null, kind: PaperKind = "DELIVERY"): PaperCheck => checkPaper({ kind, main: m, second: s, products: RICE, productOf: (x) => SHORT.get(x) ?? null });
const states = (c: PaperCheck) => c.lines.map((l) => l.state);
const why = (c: PaperCheck, i: number): Why[] => c.lines[i]!.why;

const GOOD = main([{ text: "Alsa 25kg", q: 50, price: 1150, amount: 57500 }, { text: "Mango 25kg", q: 30, price: 1000, amount: 30000 }], { total: 87500 });
const GOOD2 = second([{ text: "Alsa 25kg", q: 50 }, { text: "Mango 25 kg", q: 30 }]);

test("three proofs together turn a line green", () => {
  const c = check(GOOD, GOOD2);
  assert.deepEqual(states(c), ["green", "green"]);
  assert.equal(c.sumsMatch, true);
  assert.equal(c.countNeeded, false);
  assert.deepEqual(c.lines.map((l) => l.paper), [50, 30]);
});

test("a reader that changes a number to fit the sum is caught by the second reader, and the number is hidden", () => {
  // The paper says 45 x 1,150 = 57,500 (a wrong sum). The first reader "fixes" it to 50.
  const c = check(GOOD, second([{ text: "Alsa 25kg", q: 45 }, { text: "Mango 25kg", q: 30 }]));
  assert.deepEqual(why(c, 0), ["READERS"]);
  assert.equal(c.lines[0]!.askNumber, true);
  assert.equal(c.lines[0]!.paper, null, "a number in doubt is never sent to the screen");
  assert.equal(states(c)[1], "green");
});

test("the right sum with a name the app does not know stays yellow and offers rice, never picks one", () => {
  const c = check(main([{ text: "Jsmn", q: 10, price: 1200, amount: 12000, options: ["P5", "P6"] }], { total: 12000 }), second([{ text: "Jsmn", q: 10 }]));
  assert.deepEqual(why(c, 0), ["NAME"]);
  assert.equal(c.lines[0]!.productId, null);
  assert.deepEqual(c.lines[0]!.options.slice(0, 2), ["jred", "sjas"]);
  assert.equal(c.lines[0]!.paper, 10, "the number has its proofs, so it is shown");
});

test("a saved 'Also called' name counts as the name", () => {
  const c = check(main([{ text: "Super Alsa", q: 5, price: 1150, amount: 5750, size: "25kg" }], { total: 5750 }), second([{ text: "Super Alsa", q: 5 }]));
  assert.deepEqual(states(c), ["green"]);
  assert.equal(c.lines[0]!.productId, "alsa");
});

test("the reader's own pick against the written name: someone looks", () => {
  const c = check(main([{ text: "Alsa 25kg", product: "P4", q: 5, price: 1150, amount: 5750 }], { total: 5750 }), second([{ text: "Alsa 25kg", q: 5 }]));
  assert.deepEqual(why(c, 0), ["NAME"]);
  assert.deepEqual(c.lines[0]!.options, ["alsa", "deli"]);
});

test("the two readers read two different rice", () => {
  const c = check(main([{ text: "Jasmine Red 25kg", q: 5, price: 1200, amount: 6000 }], { total: 6000 }), second([{ text: "Samrice Jasmine 25kg", q: 5 }]));
  assert.ok(why(c, 0).includes("NAME_OTHER"));
});

test("25kg or 5kg not written: asks when the rice has both, not when it has one", () => {
  const c = check(main([{ text: "Mango", q: 4, price: 1010, amount: 4040 }, { text: "Deliciozo", q: 2, price: 1200, amount: 2400 }], { total: 6440 }), second([{ text: "Mango", q: 4 }, { text: "Deliciozo", q: 2 }]));
  assert.deepEqual(why(c, 0), ["SIZE"]);
  assert.deepEqual(c.lines[0]!.options.sort(), ["mango25", "mango5"]);
  assert.equal(states(c)[1], "green");
});

test("50 kg sacks and kilos are changed to the app's sacks, with the change shown", () => {
  const c = check(main([{ text: "Alsa", size: "50 kgs", q: 10, price: 2300, amount: 23000 }, { text: "Deliciozo", unit: "kilo", q: 500, price: 48, amount: 24000 }], { total: 47000 }), second([{ text: "Alsa", q: 10 }, { text: "Deliciozo", q: 500 }]));
  assert.deepEqual(why(c, 0), ["CONVERT"]);
  assert.equal(c.lines[0]!.paper, 20);
  assert.equal(c.lines[0]!.shown, "10 sacks of 50 kg = 20 of 25 kg");
  assert.equal(c.lines[0]!.priceMinor, 115000);
  assert.equal(c.lines[1]!.paper, 20);
  assert.equal(c.lines[1]!.shown, "500 kilos = 20 sacks of 25 kg");
  assert.equal(c.lines[1]!.priceMinor, 120000);
});

test("a wrong sum on the row, and a wrong total", () => {
  const row = check(main([{ text: "Alsa 25kg", q: 50, price: 1150, amount: 56500 }], { total: 56500 }), second([{ text: "Alsa 25kg", q: 50 }]));
  assert.ok(why(row, 0).includes("LINE_SUM"));
  assert.equal(row.lines[0]!.paper, null);
  const total = check(main([{ text: "Alsa 25kg", q: 50, price: 1150, amount: 57500 }], { total: 58500 }), second([{ text: "Alsa 25kg", q: 50 }]));
  assert.deepEqual(why(total, 0), ["TOTAL_SUM"]);
  assert.equal(total.linesSumMinor, 5750000);
  assert.equal(total.totalMinor, 5850000);
  assert.equal(total.lines[0]!.paper, 50);
});

test("hauling, discount and old balance count in the total only", () => {
  for (const t of [87500 + 500, 87500 + 500 - 200, 87500 + 500 - 200 + 3000]) {
    const m = main([{ text: "Alsa 25kg", q: 50, price: 1150, amount: 57500 }, { text: "Mango 25kg", q: 30, price: 1000, amount: 30000 }, { text: "Hauling", what: "add", amount: 500 }, { text: "Less discount", what: "less", amount: 200 }, { text: "Old bal", what: "old_balance", amount: 3000 }], { total: t });
    const c = check(m, second([{ text: "Alsa 25kg", q: 50 }, { text: "Mango 25kg", q: 30 }, { text: "Hauling", rice: false }, { text: "Less discount", rice: false }, { text: "Old bal", rice: false }]));
    assert.deepEqual(states(c), ["green", "green", "other", "other", "other"], String(t));
  }
});

test("a price more than 20% away from the usual cost, and a rice with no cost yet", () => {
  const far = check(main([{ text: "Alsa 25kg", q: 10, price: 1500, amount: 15000 }], { total: 15000 }), second([{ text: "Alsa 25kg", q: 10 }]));
  assert.deepEqual(why(far, 0), ["PRICE_FAR"]);
  const free = checkPaper({ kind: "DELIVERY", main: main([{ text: "New 25kg", q: 10, price: 900, amount: 9000 }], { total: 9000 }), second: second([{ text: "New 25kg", q: 10 }]), products: [p("n", "New 25kg", 25, 0)], productOf: () => null });
  assert.deepEqual(why(free, 0), ["NO_COST"]);
});

test("ditto marks, sums, tally marks and crossed-out rows", () => {
  const c = check(main([{ text: "Alsa 25kg", qt: "10 + 10 + 5", price: 1150, amount: 28750 }, { text: "〃", q: 5, price: 1150, amount: 5750 }, { text: "Mango 25kg", q: 9, crossed: true }], { total: 34500 }), second([{ text: "Alsa 25kg", qt: "10+10+5" }, { text: "\"", q: 5 }, { text: "Mango 25kg", q: 9, crossed: true }]));
  assert.deepEqual(states(c), ["green", "green", "crossed"]);
  assert.equal(c.lines[0]!.shown, "10 + 10 + 5 = 25");
  assert.equal(c.lines[1]!.productId, "alsa");
  assert.ok(isDitto("-do-") && isDitto("same") && !isDitto("Dog Rice"));
  assert.deepEqual(quantityOf(20, "10 + 5"), { value: null, summed: "10 + 5" }, "a sum that disagrees with the number beside it is nobody's guess");
});

test("only one reader says crossed out: the line is asked, not dropped", () => {
  const c = check(main([{ text: "Mango 25kg", q: 9, price: 1010, amount: 9090, crossed: true }], { total: 9090 }), second([{ text: "Mango 25kg", q: 9 }]));
  assert.deepEqual(states(c), ["yellow"]);
  assert.ok(why(c, 0).includes("READERS"));
});

test("no second reader: nothing is green and every number is typed", () => {
  const c = check(GOOD, null);
  assert.deepEqual(states(c), ["yellow", "yellow"]);
  assert.ok(c.lines.every((l) => l.askNumber && l.paper === null));
});

test("a row only the second reader saw is added, empty", () => {
  const c = check(GOOD, second([{ text: "Alsa 25kg", q: 50 }, { text: "Deliciozo 25kg", q: 7 }, { text: "Mango 25kg", q: 30 }]));
  assert.equal(c.lines.length, 3);
  assert.deepEqual(why(c, 2), ["ADDED"]);
  assert.equal(c.lines[2]!.paper, null);
  assert.deepEqual(c.lines[2]!.options, ["deli"]);
});

test("a paper with no prices waits for the typed totals", () => {
  const c = check(main([{ text: "Alsa 25kg", q: 50 }, { text: "Mango 25kg", q: 30 }]), GOOD2);
  assert.equal(c.countNeeded, true);
  assert.deepEqual(why(c, 0), ["COUNT"]);
  const kept: KeptLine[] = [k(0, "alsa", 50), k(1, "mango25", 30)];
  const opts = { practice: false, name: (id: string) => id, loose: () => false };
  assert.match(settle(c, kept, { ...opts, typedPacks: null, typedLines: null }).errors[0]!, /Type all the numbers/);
  assert.match(settle(c, kept, { ...opts, typedPacks: 81, typedLines: 2 }).errors[0]!, /do not match/);
  assert.deepEqual(settle(c, kept, { ...opts, typedPacks: 80, typedLines: 2 }).errors, []);
});

test("count sheet: blank is not zero", () => {
  const c = check(main([{ text: "Alsa 25kg", q: 0 }, { text: "Mango 25kg" }, { text: "Deliciozo 25kg", q: 4 }], { kind: "COUNT" }), second([{ text: "Alsa 25kg", q: 0 }, { text: "Mango 25kg" }, { text: "Deliciozo 25kg", q: 4 }]), "COUNT");
  assert.deepEqual(states(c), ["yellow", "blank", "yellow"]);
  assert.equal(c.lines[0]!.paper, 0);
});

test("a sale row with only its amount is proven by the store's own price", () => {
  const c = check(main([{ text: "Alsa 25kg", q: 2, amount: 2400 }, { text: "Mango 25kg", q: 1, amount: 1100 }], { kind: "SLIP", total: 3500 }), second([{ text: "Alsa 25kg", q: 2 }, { text: "Mango 25kg", q: 1 }]), "SLIP");
  assert.deepEqual(states(c), ["green", "yellow"]);
  assert.deepEqual(why(c, 1), ["COUNT"]);
});

test("only the amount is written and the number is in doubt: no price either, because amount ÷ price would tell the number", () => {
  const c = check(main([{ text: "Alsa 25kg", q: 3, amount: 3600 }], { kind: "NOTEBOOK" }), second([{ text: "Alsa 25kg", q: 8 }]), "NOTEBOOK");
  const l = c.lines[0]!;
  assert.deepEqual([l.askNumber, l.paper, l.priceMinor, l.amountMinor], [true, null, null, 360000]);
});

test("a payment: both readers must read the same amount, and its rows must add up to it", () => {
  const m = main([], { kind: "SUPPLIER_PAYMENT", total: 25000 });
  assert.equal(check(m, second([], 25000), "SUPPLIER_PAYMENT").amountMinor, 2500000);
  assert.equal(check(m, second([], 26000), "SUPPLIER_PAYMENT").amountMinor, null);
  assert.equal(check(m, null, "SUPPLIER_PAYMENT").amountMinor, null);
  const gas = main([{ text: "Diesel", what: "money", amount: 700 }, { text: "Oil", what: "money", amount: 250 }], { kind: "EXPENSE", total: 1000 });
  assert.equal(check(gas, second([], 1000), "EXPENSE").amountMinor, null);
});

test("the rows of the two readers are lined up by name and order, never by their numbers", () => {
  assert.deepEqual(lineUp([{ page: 1, text: "Alsa" }, { page: 1, text: "Mango" }, { page: 1, text: "Deliciozo" }], [{ page: 1, text: "Alsa" }, { page: 1, text: "Delicioso" }]), [0, null, 1]);
  assert.deepEqual(lineUp([{ page: 1, text: "" }, { page: 1, text: "Mngo" }], [{ page: 1, text: "x" }, { page: 1, text: "Mango" }]), [0, 1]);
});

test("a closer look replaces both numbers and every proof runs again", () => {
  const m = main([{ text: "Alsa 25kg", q: 30, price: 1150, amount: 57500 }, { text: "Mango 25kg", q: 30, price: 1000, amount: 30000 }], { total: 87500 });
  const first = check(m, GOOD2);
  assert.deepEqual(linesToZoom(first), [0]);
  const again = withZoom(m, GOOD2, [0], { strips: [{ strip: 1, quantity: 50, quantity_text: "", price: 1150, amount: 57500 }] }, { strips: [{ strip: 1, quantity: 50, quantity_text: "", price: null, amount: null }] });
  assert.deepEqual(states(check(again.main, again.second)), ["green", "green"]);
  const still = withZoom(m, GOOD2, [0], { strips: [{ strip: 1, quantity: 50, quantity_text: "", price: null, amount: null }] }, { strips: [{ strip: 1, quantity: 80, quantity_text: "", price: null, amount: null }] });
  assert.equal(check(still.main, still.second).lines[0]!.state, "yellow");
});

// ───────────────────────── what the person kept ─────────────────────────

function k(i: number | null, productId: string | null, paper: number | null, got = paper, more: Partial<KeptLine> = {}): KeptLine {
  return { i, productId, paper, got, skip: false, ok: false, priceMinor: null, side: null, sale: 0, ...more };
}
const OPTS = { practice: false, typedPacks: null, typedLines: null, name: (id: string) => id, loose: (id: string) => id === "alsakilo" };

test("green lines save as they are; 2 torn sacks are kept as a difference", () => {
  const s = settle(check(GOOD, GOOD2), [k(0, "alsa", 50, 48), k(1, "mango25", 30)], OPTS);
  assert.deepEqual(s.errors, []);
  assert.equal(s.different, true);
  assert.equal(s.wrongGreen, 0, "fewer arrived is not a reading mistake");
  assert.equal(s.lines[0]!.got, 48);
});

test("Practice: green lines need a tap too", () => {
  const c = check(GOOD, GOOD2);
  assert.equal(settle(c, [k(0, "alsa", 50), k(1, "mango25", 30)], { ...OPTS, practice: true }).errors.length, 2);
  assert.equal(settle(c, [k(0, "alsa", 50, 50, { ok: true }), k(1, "mango25", 30, 30, { ok: true })], { ...OPTS, practice: true }).errors.length, 0);
});

test("a changed green line is counted as a wrong green line", () => {
  assert.equal(settle(check(GOOD, GOOD2), [k(0, "alsa", 40), k(1, "mango25", 30)], OPTS).wrongGreen, 1);
});

test("a yellow line needs its number typed and a tap; a line left out is a difference; a missing answer stops the save", () => {
  const c = check(GOOD, second([{ text: "Alsa 25kg", q: 45 }, { text: "Mango 25kg", q: 30 }]));
  assert.match(settle(c, [k(0, "alsa", null), k(1, "mango25", 30)], OPTS).errors[0]!, /type the number on the paper/);
  assert.match(settle(c, [k(0, "alsa", 45), k(1, "mango25", 30)], OPTS).errors[0]!, /tap "This is right"/);
  assert.deepEqual(settle(c, [k(0, "alsa", 45, 45, { ok: true }), k(1, "mango25", 30)], OPTS).errors, []);
  assert.equal(settle(c, [k(0, null, null, null, { skip: true }), k(1, "mango25", 30)], OPTS).different, true);
  assert.match(settle(c, [k(1, "mango25", 30)], OPTS).errors[0]!, /not answered/);
});

test("filled by hand beside the photo when nothing could be read", () => {
  assert.deepEqual(settle(null, [k(null, "alsa", 12)], OPTS).errors, []);
  assert.match(settle(null, [], OPTS).errors[0]!, /no rice line/);
  assert.match(settle(null, [k(null, "alsa", 1.5)], OPTS).errors[0]!, /type the number/);
  assert.deepEqual(settle(null, [k(null, "alsakilo", 1.5)], OPTS).errors, []);
});

// ───────────────────────── names ─────────────────────────

test("names and sizes as written", () => {
  assert.equal(kilosIn("Alsa 25 kgs."), 25);
  assert.equal(kilosIn("50"), 50);
  assert.equal(kilosIn("3r Maharlika"), null);
  assert.equal(matchRice("SUPER  ALSA 25 kg", RICE).how, "also");
  assert.equal(matchRice("Alsaa", RICE).how, "none");
  assert.deepEqual(matchRice("Deliciozo 25", RICE).hits.map((r) => r.id), ["deli"], "the size without kg");
  assert.equal(matchRice("Deliciozo 64", RICE).how, "none", "64 is not a sack size");
  assert.ok(riceChoices("Alsaa", [], RICE).includes("alsa"));
  assert.equal(WRITTEN_NAMES.length, 17);
});

test("a person is sure only when the name is the same", () => {
  const people = [{ id: "1", name: "Acel-bauan", alsoCalled: ["Aling Acel"] }, { id: "2", name: "Ana Lipa", alsoCalled: [] }, { id: "3", name: "Anna", alsoCalled: [] }];
  assert.equal(matchPerson("acel", people).id, "1");
  assert.equal(matchPerson("Aling Acel", people).id, "1");
  assert.equal(matchPerson("Ana", people).id, "2");
  const near = matchPerson("Anaa", people);
  assert.equal(near.id, null);
  assert.ok(near.options.length > 0);
});

test("an answer of the wrong shape is nothing read, never an error", () => {
  assert.equal(paperAnswerFrom("no"), null);
  assert.equal(secondAnswerFrom({}), null);
  const a = paperAnswerFrom({ kind: "BUY_EVERYTHING", total: "1e99", lines: [{ quantity: "50", crossed: "yes" }, 7] })!;
  assert.equal(a.kind, "UNKNOWN");
  assert.equal(a.total, null);
  assert.equal(a.lines.length, 1);
  assert.equal(a.lines[0]!.quantity, null);
});
