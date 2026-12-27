// Photo of paper: what is still open on the screen. The server settles by the same rules (apps/api/src/papers/paper-check.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { keepTyped, tidyTyped, typedHere } from "./paper-draft";
import { dayHead, dotted, fixAt, foundWords, headNeeds, linesNeed, maybeThere, neverSaved, newCosts, newLine, newRice, newSupplier, noCredit, progressOf, rowFits, saleTotal, saveDoes, totalNote, totalWords, unitOf, type CheckLine, type KeptLine, type PaperCheck, type PaperForm } from "./paper";

const line = (i: number, more: Partial<CheckLine> = {}): CheckLine => ({ i, page: 1, text: `Rice ${i}`, state: "green", what: "rice", side: "none", productId: `p${i}`, options: [], paper: 10, askNumber: false, shown: null, factor: 1, priceMinor: 100_00, amountMinor: 1000_00, priceRead: true, why: [], customer: "", pay: "none", top: 0, bottom: 10, ...more });
const kept = (i: number | null, more: Partial<KeptLine> = {}): KeptLine => ({ ...newLine("DELIVERY"), i, productId: `p${i}`, paper: 10, got: 10, priceMinor: 100_00, ...more });
const form = (lines: KeptLine[], more: Partial<PaperForm> = {}): PaperForm => ({
  supplierId: null, supplierName: "", paperNo: "", date: "", time: "", purchaseOrderId: null, makeOrder: false, toLocationId: null, kargadorId: null, reason: "", note: "", amountMinor: null, method: null, reference: "",
  category: "", customerId: null, customerName: "", cash: null, typedPacks: null, typedLines: null, lines, sales: [], ...more,
});
const check = (lines: CheckLine[], more: Partial<PaperCheck> = {}): PaperCheck => ({ kind: "DELIVERY", lines, totalMinor: 2000_00, linesSumMinor: 2000_00, othersMinor: 0, sumsMatch: true, countNeeded: false, twoReaders: true, ...more });
const on = { practice: false, loose: () => false };

test("a green line is done, a yellow one waits for a number and a tap", () => {
  const c = check([line(1), line(2, { state: "yellow", why: ["READERS"], paper: null, askNumber: true })]);
  const before = progressOf(c, form([kept(1), kept(2, { paper: null, got: null })]), on);
  assert.deepEqual(before.views.map((v) => v.state), ["done", "open"]);
  assert.equal(before.views[1]!.need, "Type the number on the paper.");
  assert.equal(progressOf(c, form([kept(1), kept(2)]), on).open, 1, "typed but not said to be right");
  const after = progressOf(c, form([kept(1), kept(2, { ok: true })]), on);
  assert.equal(after.open, 0);
  assert.equal(after.provenMinor, 2000_00);
});

test("in practice every line is checked by the person, green too", () => {
  assert.equal(progressOf(check([line(1)]), form([kept(1)]), { ...on, practice: true }).open, 1);
  assert.equal(progressOf(check([line(1)]), form([kept(1, { ok: true })]), { ...on, practice: true }).open, 0);
});

test("a paper with no prices: the typed totals settle its lines, and only when they match", () => {
  const c = check([line(1, { state: "yellow", why: ["COUNT"] }), line(2, { state: "yellow", why: ["COUNT"], paper: 4 })], { countNeeded: true });
  const lines = [kept(1), kept(2, { paper: 4, got: 4 })];
  assert.equal(progressOf(c, form(lines), on).totals, "type");
  const wrong = progressOf(c, form(lines, { typedPacks: 15, typedLines: 2 }), on);
  assert.deepEqual([wrong.totals, wrong.open], ["wrong", 2]);
  const right = progressOf(c, form(lines, { typedPacks: 14, typedLines: 2 }), on);
  assert.deepEqual([right.totals, right.open], ["right", 0]);
});

test("half a sack is not a number of sacks; half a kilo of loose rice is", () => {
  const half = form([kept(1, { paper: 2.5, got: 2.5 })]);
  assert.equal(progressOf(check([line(1)]), half, on).open, 1);
  assert.equal(progressOf(check([line(1)]), half, { practice: false, loose: () => true }).open, 0);
});

test("a line that is left out asks for nothing", () => {
  const p = progressOf(check([line(1, { state: "yellow", why: ["NAME"], productId: null })]), form([kept(1, { productId: null, skip: true })]), on);
  assert.deepEqual([p.open, p.lines], [0, 0]);
});

test("a typed number is checked against the price and the amount of its own row", () => {
  assert.equal(rowFits(line(1), kept(1)), true);
  assert.equal(rowFits(line(1), kept(1, { paper: 70 })), false);
  assert.equal(rowFits(line(1, { amountMinor: null }), kept(1)), null);
  assert.equal(rowFits(line(1, { priceRead: false }), kept(1)), null, "a price worked out from the amount proves nothing");
});

test("what the paper itself needs, by kind", () => {
  const f = form([]), who = { owner: true, today: "2026-12-26" };
  assert.deepEqual(headNeeds("UNKNOWN", f, who), ["Choose what this paper is."]);
  assert.deepEqual(headNeeds("DELIVERY", f, who), []);
  assert.deepEqual(headNeeds("DELIVERY", form([], { date: "2026-12-27" }), who), ["The date is in the future. Correct it."]);
  assert.deepEqual(headNeeds("COUNT", f, who), ["Choose the date and the time of the count."]);
  assert.deepEqual(headNeeds("SLIP", form([], { date: "2026-12-26", paperNo: "0123" }), who), []);
  assert.deepEqual(headNeeds("EXPENSE", form([], { amountMinor: 250_00, category: "food" }), who), ["Choose if it was paid from the drawer."]);
  assert.deepEqual(headNeeds("CREDIT_PAYMENT", form([], { amountMinor: 500_00, customerId: "c1", method: "bank" }), who), ["Choose Cash or GCash."]);
});

test("what the lines need: a resack goes in and comes out, a cash sale says where the cash is", () => {
  const p = (f: PaperForm) => progressOf(null, f, on);
  const oneSide = form([kept(null, { productId: "p1", side: "in" })]);
  assert.deepEqual(linesNeed("RESACK", oneSide, p(oneSide)), ["Mark every line as Went in or Came out."]);
  const sale = { n: 1, written: "Aling Rosa", customerId: null, newName: "", method: "cash" as const, reference: "", skip: false };
  const cash = form([kept(null, { productId: "p1", sale: 1, got: 2, priceMinor: 1200_00 })], { sales: [sale] });
  assert.deepEqual(linesNeed("NOTEBOOK", cash, p(cash)), ["Choose where the cash of these sales is."]);
  assert.equal(saleTotal(cash, 1), 2400_00);
  assert.equal(saleTotal(form([kept(null, { productId: "p1", sale: 1, got: 2, priceMinor: null })], { sales: [sale] }), 1, [{ id: "p1", priceMinor: 1250_00 }]), 2500_00, "no price on the paper: the app's price, as it is saved");
  const buy = { ...sale, method: "utang" as const }, credit = { ...cash, sales: [buy] };
  assert.deepEqual(linesNeed("NOTEBOOK", credit, p(credit)), ["Aling Rosa: a credit sale needs a customer."]);
  assert.equal(noCredit({ ...buy, newName: "Aling Rosa" }), true, "a new customer has no limit yet");
  assert.deepEqual([true, false].map((c) => noCredit({ ...buy, customerId: "c1" }, [{ id: "c1", name: "Aling Rosa", credit: c }])), [false, true]);
  assert.deepEqual(linesNeed("DELIVERY", form([]), p(form([]))), ["There are no lines yet. Add the rice on the paper."]);
});

test("the words on the screen: the day over the list, the unit of a rice, the whole paper in one line", () => {
  const now = new Date("2026-12-26T16:30:00Z"); // 12:30 AM on Dec 27 in Manila
  assert.deepEqual(["2026-12-26T16:10:00Z", "2026-12-26T15:50:00Z", "2026-12-24T03:00:00Z"].map((x) => dayHead(x, now)), ["Photos from today", "Photos from yesterday", "Photos from Dec 24, 2026"]);
  const rice = (id: string, kg: number | null, loose = false) => ({ id, name: id, kg, loose }) as Parameters<typeof totalWords>[1][number];
  const all = [rice("sack", 25), rice("pack", 5), rice("loose", null, true), rice("plain", null)];
  assert.deepEqual([unitOf(all[0]), unitOf(all[0], 1), unitOf(all[1]), unitOf(all[2], 1), unitOf(undefined)], ["sacks", "sack", "packs", "kg", "sacks"]);
  const said = (...l: [string, number][]) => totalWords(l.map(([productId, got]) => ({ productId, got })), all).replaceAll("\u00a0", " ");
  assert.equal(said(["sack", 100], ["loose", 12.5], ["pack", 15], ["plain", 10]), "110 sacks, 15 packs and 12.5 kg");
  assert.equal(said(["sack", 1]), "1 sack");
  assert.equal(said(), "");
  assert.equal(dotted(["Golden Grain Trading", "", "No. 004512", "Dec 24, 2026"]), "Golden Grain Trading\u00a0· No.\u00a0004512\u00a0· Dec\u00a024,\u00a02026");
});

test("what was found on the paper, said before anything is checked", () => {
  const said = (kind: string, c: PaperCheck | null, f: PaperForm) => foundWords(kind, c, f).replaceAll("\u00a0", " ");
  const c = check([line(1), line(2, { state: "yellow" }), line(3, { state: "crossed" }), line(4, { state: "blank" })], { totalMinor: 137_850_00 });
  assert.equal(said("DELIVERY", c, form([])), "2 lines · ₱137,850.00");
  assert.equal(said("DELIVERY", { ...c, totalMinor: undefined } as unknown as PaperCheck, form([])), "2 lines", "a login that does not see the cost");
  const sale = { n: 1, written: "Aling Rosa", customerId: null, newName: "", method: "cash" as const, reference: "", skip: false };
  assert.equal(said("NOTEBOOK", { ...c, totalMinor: null }, form([], { sales: [sale, { ...sale, n: 2 }] })), "2 sales · 2 lines");
  assert.equal(said("EXPENSE", null, form([], { amountMinor: 3420_50 })), "₱3,420.50");
  assert.equal(said("UNKNOWN", null, form([])), "");
});

test("before signing: what Save does, and when the paper's total is not what is saved", () => {
  const plain = (s: string | null) => s?.replaceAll("\u00a0", " ") ?? null, at = { store: "Lipa", to: "Bodega", today: "2026-12-26" };
  assert.equal(saveDoes("MOVE", form([]), at), "The stock of Lipa goes down and the stock of Bodega goes up.");
  assert.equal(plain(saveDoes("EXPENSE", form([], { amountMinor: 250_00, cash: "drawer", date: "2026-12-26" }), at)), "An expense of ₱250.00 is recorded for Lipa. It comes out of the drawer.");
  assert.match(plain(saveDoes("SUPPLIER_PAYMENT", form([], { amountMinor: 5000_00, supplierName: "Mill", date: "2026-12-20" }), at))!, /^What you owe Mill goes down by ₱5,000\.00\. It is recorded today, with Dec 20, 2026 in its note\.$/);
  assert.doesNotMatch(saveDoes("CREDIT_PAYMENT", form([], { amountMinor: 100_00, date: "2026-12-24" }), at), /old/);
  assert.match(saveDoes("CREDIT_PAYMENT", form([], { amountMinor: 100_00, date: "2026-12-22" }), at), /recorded today/);

  const sale = { n: 0, written: "", customerId: null, newName: "", method: "cash" as const, reference: "", skip: false };
  const sold = form([kept(1), kept(2)], { sales: [sale] }), less = line(3, { state: "other", what: "less", amountMinor: 50_00 });
  assert.equal(totalNote("SLIP", check([line(1), line(2)]), sold), null, "the same: nothing to say");
  assert.match(plain(totalNote("SLIP", check([line(1), line(2), less], { totalMinor: 1950_00 }), sold))!, /total is ₱1,950\.00\. The sale is saved as ₱2,000\.00\. A discount, .* are not in it\. If a customer paid another price/);
  assert.equal(totalNote("NOTEBOOK", check([line(1), line(2)]), form([kept(1), kept(2, { sale: 1 })], { sales: [sale, { ...sale, n: 1, skip: true }] })), null, "a sale left out on purpose explains itself");
  assert.match(plain(totalNote("ORDER", check([line(1)], { totalMinor: 1000_00 }), form([kept(1)]), [{ id: "p1", priceMinor: 110_00 }]))!, /uses the app's prices: ₱1,100\.00/);
  assert.equal(totalNote("DELIVERY", check([line(1), line(2)], { totalMinor: 2300_00 }), form([kept(1), kept(2)])), null, "no order: nothing is owed");
  assert.match(plain(totalNote("DELIVERY", check([line(1), line(2)], { totalMinor: 2300_00 }), form([kept(1), kept(2)], { makeOrder: true })))!, /What you owe is recorded as ₱2,000\.00/);
});

test("a new supplier: typed, not on the list, and Save says what happens with it", () => {
  const list = [{ id: "m", name: "Mill" }], f = form([], { supplierName: "Golden Grain" });
  assert.equal(newSupplier("DELIVERY", f, list), "Golden Grain");
  assert.equal(newSupplier("DELIVERY", { ...f, supplierName: " mill " }, list), null, "typed, but it is on the list");
  assert.equal(newSupplier("DELIVERY", { ...f, supplierId: "m" }, list), null);
  assert.equal(newSupplier("EXPENSE", f, list), null);
  assert.match(saveDoes("DELIVERY", f, { store: "S1", to: "", owner: true, suppliers: list }), /Golden Grain is added to your supplier list\.$/);
  assert.match(saveDoes("DELIVERY", f, { store: "S1", to: "", owner: false, suppliers: list }), /The owner is asked to add Golden Grain to the supplier list\.$/);
});

test("the costs a delivery changes: old and new, one per rice, not when a supplier order says the cost", () => {
  const products = [{ id: "p1", name: "Mango 25kg", kg: 25, loose: false, priceMinor: 1100_00, costMinor: 1000_00 }, { id: "p2", name: "Alsa 25kg", kg: 25, loose: false, priceMinor: 1170_00, costMinor: 1120_00 }];
  const f = form([kept(1, { got: 10, priceMinor: 1000_00 }), kept(1, { got: 10, priceMinor: 1040_00 }), kept(2, { priceMinor: 1120_00 }), kept(2, { skip: true, priceMinor: 5_00 })]);
  assert.deepEqual(newCosts("DELIVERY", f, products), [{ id: "p1", name: "Mango 25kg", was: 1000_00, now: 1020_00, priceMinor: 1100_00 }]);
  assert.deepEqual(newCosts("DELIVERY", { ...f, purchaseOrderId: "po" }, products), []);
  assert.deepEqual(newCosts("DELIVERY", form([kept(1, { priceMinor: null })]), products), [], "no price on the paper: the cost stays");
  assert.deepEqual(newCosts("COUNT", f, products), []);
});

test("a rice the app does not have starts with what the paper says", () => {
  const of = (text: string, priceMinor: number | null = null) => newRice(line(1, { text }), kept(1, { priceMinor }));
  assert.deepEqual(of("Sweet Pandan  25 kgs", 1200_00), { name: "Sweet Pandan 25kg", kilos: "25", cost: "1200" });
  assert.deepEqual(of("Buco Pandan 5"), { name: "Buco Pandan 5kg", kilos: "5", cost: "" });
  assert.deepEqual(of("Sweet Pandan"), { name: "Sweet Pandan 25kg", kilos: "25", cost: "" });
  assert.deepEqual(newRice(null, newLine("DELIVERY")), { name: "", kilos: "25", cost: "" });
});

test("cash of an earlier day: the app asks where it is, and says what happens with the drawer", () => {
  const who = { owner: true, today: "2026-12-26" }, at = { store: "Lipa", to: "", today: "2026-12-26" };
  const paid = (more: Partial<PaperForm>) => form([], { amountMinor: 500_00, customerId: "c1", method: "cash", date: "2026-12-24", ...more });
  assert.deepEqual(headNeeds("CREDIT_PAYMENT", paid({}), who), ["Choose where this cash is now."]);
  for (const f of [paid({ cash: "counted" }), paid({ date: "2026-12-26" }), paid({ date: "" }), paid({ method: "gcash" })]) assert.deepEqual(headNeeds("CREDIT_PAYMENT", f, who), []);
  assert.match(saveDoes("CREDIT_PAYMENT", paid({ cash: "owner" }), at), /Today's drawer stays the same\./);
  assert.match(saveDoes("CREDIT_PAYMENT", paid({ cash: "drawer" }), at), /The cash goes into today's drawer\./);
  assert.doesNotMatch(saveDoes("CREDIT_PAYMENT", paid({ method: "gcash" }), at), /drawer/);
});

test("a free sack costs 0 and lowers the cost of the others; an empty price is still asked for; a sale of 0 needs nothing", () => {
  const products = [{ id: "p1", name: "Mango 25kg", kg: 25, loose: false, priceMinor: 1100_00, costMinor: 1000_00 }];
  const with_ = (price: number | null) => form([kept(1, { got: 10, priceMinor: 1100_00 }), kept(null, { productId: "p1", got: 1, paper: 1, priceMinor: price })], { makeOrder: true, supplierId: "m" });
  assert.deepEqual(newCosts("DELIVERY", { ...with_(0), makeOrder: false }, products).map((c) => c.now), []);
  assert.deepEqual(newCosts("DELIVERY", form([kept(1, { got: 9, priceMinor: 1100_00 }), kept(null, { productId: "p1", got: 2, priceMinor: 0 })]), products).map((c) => c.now), [900_00]);
  assert.deepEqual(linesNeed("DELIVERY", with_(0), progressOf(null, with_(0), on)), []);
  assert.deepEqual(linesNeed("DELIVERY", with_(null), progressOf(null, with_(null), on)), ["Type the price of every rice, so what you owe is right."]);
  const sale = { n: 1, written: "Kuya Jun", customerId: null, newName: "", method: null, reference: "", skip: false }, cash = { ...sale, n: 0, written: "", method: "gcash" as const };
  const page = form([kept(null, { productId: "p1", sale: 1, got: 0, paper: 2 }), kept(null, { productId: "p1", sale: 0 })], { sales: [cash, sale] });
  assert.deepEqual(linesNeed("NOTEBOOK", page, progressOf(null, page, on)), [], "GCash with no reference number is fine too");
});

test("the warnings: what can be filed, what is never saved, and where Go back leads", () => {
  const w = (...codes: string[]) => codes.map((code) => ({ code, text: "" }));
  assert.deepEqual([maybeThere(w("SHORT", "MOVED")), maybeThere(w("SHORT", "OPEN_ORDER"))], [true, false]);
  assert.deepEqual([neverSaved(w("SAME_SLIP")), neverSaved(w("SAME_SALE"))], [true, false]);
  assert.deepEqual([fixAt(w("BELOW_COST", "OPEN_ORDER", "MORE"), "DELIVERY"), fixAt(w("SHORT"), "MOVE"), fixAt(w("NEW_CUSTOMER"), "NOTEBOOK"), fixAt(w("NEW_CUSTOMER"), "ORDER"), fixAt(w("RECENT"), "DELIVERY")], ["what", "lines", "lines", "what", null]);
});

test("typed with no internet: it comes back on the same form only, and old copies go", () => {
  const kept_ = new Map<string, string>();
  const box = new Proxy({ getItem: (k: string) => kept_.get(k) ?? null, setItem: (k: string, v: string) => void kept_.set(k, v), removeItem: (k: string) => void kept_.delete(k) }, { ownKeys: () => [...kept_.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
  Object.defineProperty(globalThis, "localStorage", { value: box, configurable: true });
  const f = form([kept(1, { got: 48 })]);
  keepTyped("a", f, "s1");
  assert.deepEqual(typedHere("a", "s1"), f);
  assert.equal(typedHere("a", "s2"), null, "another tablet changed it since");
  assert.equal(typedHere("a", "s1"), null, "and then the copy is gone");
  keepTyped("b", f, "s1");
  tidyTyped(Date.now() + 86_400_000);
  assert.equal(kept_.size, 1);
  tidyTyped(Date.now() + 15 * 86_400_000);
  assert.equal(kept_.size, 0);
});
