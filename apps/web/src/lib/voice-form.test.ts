// Voice on Products, Stock in, Count and Move stock (2026-12-19): the card, and what OK saves or fills.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyState, type PosAction, type PosAnswer, type StockExtra } from "./voice-card";
import { ALL, fillsAtOnce, formCard, formPlan, MAIN, type FItem, type FormContext } from "./voice-form";

const items: FItem[] = [
  { id: "alsa", name: "Alsa 25kg", loose: false, priceMinor: 118000, costMinor: 115000, stock: { s1: 5, s2: 20, s3: 2, wh: 50 }, tracked: true, storePrice: { s3: 122000 } },
  { id: "dino25", name: "Riz Dinorado 25kg", loose: false, priceMinor: 160000, costMinor: 150000, stock: { s1: 3 }, tracked: true },
  { id: "dino5", name: "Samrice Dinorado 5kg", loose: false, priceMinor: 35000, costMinor: 30000, stock: { s1: 10 }, tracked: true },
  { id: "planters", name: "Planters 25kg", loose: false, priceMinor: 120000, costMinor: 110000, stock: { s1: 12, s3: 4 }, tracked: true },
  { id: "sin-kg", name: "Sinandomeng · per kilo", loose: true, priceMinor: 5400, costMinor: 4600, stock: { s1: 30000 }, tracked: true },
];
const locations = [
  { id: "s1", name: "Bogs and Lucy", code: "S1", type: "STORE" },
  { id: "s2", name: "Bahay Tindahan", code: "S2", type: "STORE" },
  { id: "s3", name: "Lipa", code: "S3", type: "STORE" },
  { id: "wh", name: "Bodega", code: "WH", type: "WAREHOUSE" },
];
const owner = { mainPrice: true, storePrices: ["s1", "s2", "s3"], cost: true, seesCost: true };
const ctx = (x: Partial<FormContext>): FormContext => ({ kind: "products", items, locations, here: "", rights: owner, ...x });
const act = (x: Partial<PosAction>): PosAction => ({ op: "add", heard: "", productId: null, options: [], lineKey: null, qty: null, price: null, reason: null, pesoAmount: null, storeId: null, toStoreId: null, sourceStoreId: null, ...x });
const ans = (actions: PosAction[], x: Partial<PosAnswer> = {}): PosAnswer => ({ intent: "price_change", customer: null, actions, ignored: [], notAllowed: null, unknownIds: [], ...x });

test("Products, owner: price at all stores and cost in one sentence → Is this right? / OK save", () => {
  const card = formCard(ans([act({ op: "set_price", heard: "change price alsa 1200 sa lahat ng tindahan", productId: "alsa", price: 1200, storeId: ALL }), act({ op: "set_cost", heard: "palitan puhunan alsa 1100", productId: "alsa", price: 1100 })]), ctx({}));
  assert.equal(card.title, "Is this right?");
  assert.equal(card.main, "OK save");
  assert.equal(card.rows[0]!.title, "Alsa 25kg · price at all 3 stores");
  assert.match(card.rows[0]!.sub!, /₱1,180 → ₱1,200/);
  assert.match(card.rows[0]!.sub!, /Own prices go too: Lipa ₱1,220/);
  assert.match(card.rows[0]!.sub!, /Profit ₱100 each \(was ₱30\)/);
  assert.equal(card.rows[1]!.title, "Alsa 25kg · cost");
  assert.match(card.rows[1]!.sub!, /₱1,150 → ₱1,100/);
  const plan = formPlan(card, emptyState());
  assert.deepEqual(plan.prices, [{ productId: "alsa", target: ALL, priceMinor: 120000 }]);
  assert.deepEqual(plan.costs, [{ productId: "alsa", costMinor: 110000 }]);
});

test("Products: no store said = main price for the owner, the manager's own store for a manager; cost is the owner's", () => {
  const said = act({ op: "set_price", heard: "presyo ng alsa 1150", productId: "alsa", price: 1150 });
  const o = formCard(ans([said]), ctx({}));
  assert.equal(o.rows[0]!.title, "Alsa 25kg · main price");
  assert.match(o.rows[0]!.sub!, /Stores with their own price keep it: Lipa ₱1,220/);
  assert.equal(formPlan(o, emptyState()).prices[0]!.target, MAIN);
  const manager = { mainPrice: false, storePrices: ["s3"], cost: false, seesCost: false };
  const m = formCard(ans([said, act({ op: "set_cost", heard: "puhunan alsa 1100", productId: "alsa", price: 1100 }), act({ op: "set_price", heard: "sa bogs 1150", productId: "alsa", price: 1150, storeId: "s1" })]), ctx({ here: "s3", rights: manager }));
  assert.equal(m.rows[0]!.title, "Alsa 25kg · price at Lipa");
  assert.match(m.rows[0]!.sub!, /₱1,220 → ₱1,150/);
  assert.ok(!/Profit|cost/.test(m.rows[0]!.sub!), "a login that does not see cost gets no profit line");
  assert.equal(m.rows[1]!.tone, "no");
  assert.equal(m.rows[1]!.title, "Cost is set by the owner");
  assert.equal(m.rows[2]!.tone, "no");
  assert.deepEqual(formPlan(m, emptyState()).prices, [{ productId: "alsa", target: "s3", priceMinor: 115000 }]);
});

test("Products: below cost is said on the row; a rice that fits several is chosen and learned", () => {
  const card = formCard(ans([act({ op: "set_price", heard: "presyo ng dino 1400", options: ["dino25", "dino5"], price: 1400 })]), ctx({}));
  assert.equal(card.rows[0]!.tone, "choose");
  const st = { ...emptyState(), picks: { [card.rows[0]!.id]: "dino25" } };
  const plan = formPlan(card, st);
  assert.deepEqual(plan.prices, [{ productId: "dino25", target: MAIN, priceMinor: 140000 }]);
  assert.deepEqual(plan.learned, [{ kind: "product", word: "Dino", targetId: "dino25" }]);
  const low = formCard(ans([act({ op: "set_price", heard: "alsa 1100", productId: "alsa", price: 1100 })]), ctx({}));
  assert.match(low.rows[0]!.sub!, /Below the cost of ₱1,150/);
});

test("Stock in: rice and count fill the form at once; the owner's cost goes on the line; Bodega words refused", () => {
  const c = ctx({ kind: "stockin", here: "s3" });
  const card = formCard(ans([act({ op: "stock_in", heard: "dumating sampung sako alsa", productId: "alsa", qty: 10 }), act({ heard: "limang planters", productId: "planters", qty: 5 })], { intent: "stock_in" }), c);
  assert.equal(card.title, "Fill Stock in?");
  assert.ok(fillsAtOnce(card));
  assert.deepEqual(formPlan(card, emptyState()).fills, [{ productId: "alsa", qty: 10 }, { productId: "planters", qty: 5 }]);
  const withCost = formCard(ans([act({ op: "stock_in", heard: "sampung alsa", productId: "alsa", qty: 10 }), act({ op: "set_cost", heard: "puhunan 1100", productId: "alsa", price: 1100 })]), c);
  assert.deepEqual(formPlan(withCost, emptyState()).fills, [{ productId: "alsa", qty: 10, costMinor: 110000 }]);
  const elsewhere = formCard(ans([act({ op: "stock_in", heard: "sa bodega", productId: "alsa", qty: 3, storeId: "wh" }), act({ op: "set_price", heard: "presyo 1200", productId: "alsa", price: 1200 })]), c);
  assert.deepEqual(elsewhere.rows.map((r) => r.tone), ["no", "no"]);
  assert.equal(elsewhere.kind, "refused");
  assert.match(elsewhere.rows[1]!.sub!, /Products/);
});

test("Count is blind: a number fills the sheet, stock questions are off, rice not on the sheet refused", () => {
  const c = ctx({ kind: "count", here: "s1", only: ["alsa", "planters"] });
  const card = formCard(ans([act({ op: "count", heard: "bilang Planters labindalawa", productId: "planters", qty: 12 }), act({ op: "ask_stock", heard: "ilan pa alsa", productId: "alsa" }), act({ op: "count", heard: "dino lima", productId: "dino5", qty: 5 })], { intent: "count" }), c);
  assert.deepEqual(card.rows.map((r) => [r.tone, r.title]), [["sure", "Planters 25kg ×\u00a012"], ["no", "Not while counting"], ["no", "Samrice Dinorado 5kg is not on this count"]]);
  assert.ok(!fillsAtOnce(card), "a refused row: the card shows first");
  assert.deepEqual(formPlan(card, emptyState()).fills, [{ productId: "planters", qty: 12 }]);
  const kilo = formCard(ans([act({ op: "count", heard: "sinandomeng dalawampu't isa't kalahating kilo", productId: "sin-kg", qty: 21.5 })]), ctx({ kind: "count", here: "s1" }));
  assert.equal(kilo.rows[0]!.title, "Sinandomeng · per kilo 21.5 kg");
});

test("Move: from (said or the screen's), to, rice and count; several in one go; rights and short stock shown", () => {
  const c = ctx({ kind: "move", here: "s1", moveFrom: ["s1", "s2", "s3", "wh"], moveTo: ["s1", "s2", "s3", "wh"] });
  const card = formCard(ans([act({ op: "move", heard: "ilipat limang sako alsa sa lipa", productId: "alsa", qty: 5, toStoreId: "s3" }), act({ op: "move", heard: "at dalawang planters", productId: "planters", qty: 2, toStoreId: "s3" })], { intent: "move" }), c);
  assert.equal(card.rows[0]!.sub, "From Bogs and Lucy → Lipa");
  assert.ok(fillsAtOnce(card));
  assert.deepEqual(formPlan(card, emptyState()).moves, [{ productId: "alsa", qty: 5, from: "s1", to: "s3" }, { productId: "planters", qty: 2, from: "s1", to: "s3" }]);
  assert.equal(formPlan(card, emptyState()).kept.rows[0]!.toStoreId, "s3");
  const short = formCard(ans([act({ op: "move", heard: "mula lipa sampung planters sa bogs", productId: "planters", qty: 10, storeId: "s3", toStoreId: "s1" })]), c);
  assert.match(short.rows[0]!.sub!, /only 4 at Lipa/);
  const staff = formCard(ans([act({ op: "move", heard: "mula bodega papuntang lipa", productId: "alsa", qty: 1, storeId: "wh", toStoreId: "s3" })]), ctx({ kind: "move", here: "s1", moveFrom: ["s1"], moveTo: ["s1"] }));
  assert.equal(staff.rows[0]!.tone, "no");
});

test("Products: a price over 20% away asks Are you sure?; a cost at or above the price offers the owner's price rule", () => {
  const far = formCard(ans([act({ op: "set_price", heard: "presyo ng alsa 120", productId: "alsa", price: 120 })]), ctx({}));
  assert.match(far.rows[0]!.confirm!.words, /₱120 is 90% below the usual price of ₱1,180/);
  assert.equal(formCard(ans([act({ op: "set_price", heard: "presyo ng alsa 1200", productId: "alsa", price: 1200 })]), ctx({})).rows[0]!.confirm, undefined);

  // Cost ₱1,200 on a rice that sells at ₱1,180: the cost row warns, and a price row at cost + ₱50 is offered.
  const card = formCard(ans([act({ op: "set_cost", heard: "puhunan alsa 1200", productId: "alsa", price: 1200 })], { intent: "cost_change" }), ctx({}));
  assert.deepEqual(card.rows.map((r) => [r.op, r.title]), [["set_cost", "Alsa 25kg · cost"], ["set_price", "Alsa 25kg · main price too?"]]);
  assert.match(card.rows[0]!.sub!, /Above the selling price ₱1,180: no profit/);
  assert.match(card.rows[1]!.sub!, /₱1,180 → ₱1,250 \(the new cost \+ ₱50\)/);
  assert.deepEqual(formPlan(card, emptyState()).prices, [{ productId: "alsa", target: MAIN, priceMinor: 125000 }]);
  // ✕ on the offer keeps the price; the cost is still saved.
  const kept = formPlan(card, { ...emptyState(), removed: [card.rows[1]!.id] });
  assert.deepEqual(kept.prices, []);
  assert.deepEqual(kept.costs, [{ productId: "alsa", costMinor: 120000 }]);
  // 5 kg packs: + ₱10. Kilo rice and a price said in the same sentence: no offer.
  const pack = formCard(ans([act({ op: "set_cost", heard: "puhunan dino 350", productId: "dino5", price: 350 })]), ctx({}));
  assert.equal(pack.rows[1]!.priceMinor, 36000);
  assert.match(pack.rows[0]!.sub!, /The same as the selling price ₱350: no profit/);
  assert.equal(formCard(ans([act({ op: "set_cost", heard: "puhunan sinandomeng 60", productId: "sin-kg", price: 60 })]), ctx({})).rows.length, 1);
  assert.equal(formCard(ans([act({ op: "set_price", heard: "presyo alsa 1300", productId: "alsa", price: 1300 }), act({ op: "set_cost", heard: "puhunan 1200", productId: "alsa", price: 1200 })]), ctx({})).rows.length, 2);
  // A big jump in cost is asked too.
  assert.match(formCard(ans([act({ op: "set_cost", heard: "puhunan alsa 115", productId: "alsa", price: 115 })]), ctx({})).rows[0]!.confirm!.words, /below the usual cost of ₱1,150/);
});

test("Inventory: stock questions only; with all stores on screen “running low” adds every place together", () => {
  const all = formCard(ans([act({ op: "ask_low", heard: "ano ang paubos" })], { intent: "question" }), ctx({ kind: "inventory", here: "" }));
  assert.equal(all.kind, "answer");
  assert.equal(all.rows[0]!.title, "Running low, all stores together");
  // Dinorado 25kg has 3 in all, Samrice Dinorado 5kg 10, Planters 16: never "0" for a rice that has stock.
  assert.match(all.rows[0]!.sub!, /^Riz Dinorado 25kg: 3 · Samrice Dinorado 5kg: 10 · Planters 25kg: 16/);
  const one = formCard(ans([act({ op: "ask_low", heard: "ano ang paubos sa lipa", storeId: "s3" })], { intent: "question" }), ctx({ kind: "inventory", here: "" }));
  assert.equal(one.rows[0]!.title, "Running low at Lipa");
  // No prices here, and nothing is changed from this screen.
  const price = formCard(ans([act({ op: "ask_price", heard: "magkano ang alsa", productId: "alsa" })], { intent: "question" }), ctx({ kind: "inventory", items: items.map((i) => ({ ...i, priceMinor: 0 })) }));
  assert.equal(price.rows[0]!.title, "No prices on this screen");
  assert.equal(formCard(ans([act({ op: "set_price", heard: "presyo alsa 1200", productId: "alsa", price: 1200 })]), ctx({ kind: "inventory" })).rows[0]!.tone, "no");
});

// ── Every stock form (2026-12-25) ──
const extra = (x: Partial<StockExtra>): StockExtra => ({ supplier: null, orderId: null, porterId: null, porterOptions: [], note: null, start: null, sizeFirst: null, ...x });
const orders = [{ id: "po1", label: "PO-000012 · ABC Trading", supplier: "ABC Trading", only: ["alsa"] }];

test("Stock in: a supplier fills its box; an order brings its own rice list; another supplier than the order's is refused", () => {
  const c = ctx({ kind: "stockin", here: "s1", orders });
  const sup = formCard(ans([act({ op: "stock_in", heard: "sampung alsa", productId: "alsa", qty: 10 })], { stock: extra({ supplier: "Mang Tino" }) }), c);
  assert.ok(fillsAtOnce(sup, "stockin"));
  assert.equal(formPlan(sup, emptyState()).supplier, "Mang Tino");
  const po = formCard(ans([act({ op: "stock_in", heard: "alsa 18", productId: "alsa", qty: 18 }), act({ op: "stock_in", heard: "planters", productId: "planters", qty: 2 })], { stock: extra({ orderId: "po1", supplier: "ABC Trading" }) }), c);
  assert.deepEqual(po.rows.map((r) => r.tone), ["sure", "sure", "no"]);
  const plan = formPlan(po, emptyState());
  assert.deepEqual([plan.orderId, plan.supplier, plan.kept.orderId], ["po1", null, "po1"]);
  assert.deepEqual(plan.fills, [{ productId: "alsa", qty: 18 }]);
  const other = formCard(ans([], { stock: extra({ supplier: "Mang Tino" }) }), { ...c, orderNow: "po1" });
  assert.equal(other.rows[0]!.title, "This order is from ABC Trading");
  assert.equal(formCard(ans([], { stock: extra({ orderId: "gone" }) }), c).rows[0]!.tone, "no");
});

test("“Dagdag tatlo” adds to the line, “bawas” never goes below none, and the score keeps what was said", () => {
  const c = ctx({ kind: "count", here: "s1", now: { alsa: 8 } });
  const card = formCard(ans([act({ op: "count_add", heard: "dagdag tatlo sa alsa", productId: "alsa", qty: 3 })]), c);
  assert.equal(card.rows[0]!.title, "Alsa 25kg 11");
  assert.match(card.rows[0]!.sub!, /was 8, \+3/);
  const plan = formPlan(card, emptyState());
  assert.deepEqual(plan.fills, [{ productId: "alsa", qty: 11 }]);
  assert.deepEqual([plan.kept.rows[0]!.op, plan.kept.rows[0]!.qty], ["count_add", 3]);
  assert.equal(formCard(ans([act({ op: "count_add", heard: "bawas siyam", productId: "alsa", qty: -9 })]), c).rows[0]!.tone, "no");
  assert.match(formCard(ans([act({ op: "count_add", heard: "bawas isa", productId: "planters", qty: -1 })]), c).rows[0]!.title, /no number yet/);
  // Twice in one sentence: the second adds to the first.
  const two = formPlan(formCard(ans([act({ op: "count", heard: "alsa sampu", productId: "alsa", qty: 10 }), act({ op: "count_add", heard: "dagdag dalawa", productId: "alsa", qty: 2 })]), c), emptyState());
  assert.deepEqual(two.fills, [{ productId: "alsa", qty: 12 }]);
  // On Resack it goes to the side the rice is on.
  const rs = formPlan(formCard(ans([act({ op: "count_add", heard: "dagdag isa", productId: "dino5", qty: 1 })]), ctx({ kind: "resack", here: "s1", now: { dino5: 5 }, side: { dino5: "out" } })), emptyState());
  assert.deepEqual([rs.ins, rs.outs], [[], [{ productId: "dino5", qty: 6 }]]);
});

test("“Sako muna” picks the sack when no size is said, never when a size is said; one rice left on the sheet needs no pick", () => {
  const said = act({ op: "count", heard: "dino lima", options: ["dino25", "dino5"], qty: 5 });
  const c = ctx({ kind: "count", here: "s1" });
  assert.equal(formCard(ans([said]), c).rows[0]!.tone, "choose");
  const sack = formPlan(formCard(ans([said]), { ...c, sizeFirst: "sack" }), emptyState());
  assert.deepEqual(sack.fills, [{ productId: "dino25", qty: 5 }]);
  assert.equal(sack.kept.rows[0]!.chose, true);
  assert.equal(formPlan(formCard(ans([said]), { ...c, sizeFirst: "pack" }), emptyState()).fills[0]!.productId, "dino5");
  assert.equal(formCard(ans([{ ...said, heard: "dino five kilo lima" }]), { ...c, sizeFirst: "sack" }).rows[0]!.tone, "choose", "the size said is not overruled");
  assert.deepEqual(formPlan(formCard(ans([said]), { ...c, only: ["dino5", "alsa"] }), emptyState()).fills, [{ productId: "dino5", qty: 5 }]);
});

test("Resack: in, out and the porter; two porters that fit are asked; what went in stays when finishing", () => {
  const porters = [{ id: "k1", name: "Boy" }, { id: "k2", name: "Boyet" }];
  const c = ctx({ kind: "resack", here: "s1", porters });
  const lines = [act({ op: "resack_in", heard: "isang sako dinorado", productId: "dino25", qty: 1 }), act({ op: "resack_out", heard: "limang five kilo", productId: "dino5", qty: 5 })];
  const card = formCard(ans(lines, { intent: "resack", stock: extra({ porterId: "k1" }) }), c);
  assert.ok(fillsAtOnce(card, "resack"));
  const plan = formPlan(card, emptyState());
  assert.deepEqual([plan.ins, plan.outs, plan.porterId, plan.kept.porterId], [[{ productId: "dino25", qty: 1 }], [{ productId: "dino5", qty: 5 }], "k1", "k1"]);
  const ask = formCard(ans([], { stock: extra({ porterOptions: ["k1", "k2"] }) }), c);
  assert.equal(ask.rows[0]!.tone, "choose");
  assert.equal(formPlan(ask, { ...emptyState(), picks: { [ask.rows[0]!.id]: "k2" } }).porterId, "k2");
  assert.deepEqual(formCard(ans(lines, { stock: extra({ porterId: "k1" }) }), { ...c, finishing: true }).rows.map((r) => r.tone), ["no", "no", "sure"]);
  assert.equal(formCard(ans([act({ op: "resack_in", heard: "", productId: "alsa", qty: 1 })]), ctx({ kind: "move", here: "s1" })).rows[0]!.sub, "Do this on Resack.");
});

test("Write-off: rice, how many, the reason and a note; one at a time; half a sack refused", () => {
  const whys = [{ code: "BASA", label: "Got wet" }, { code: "IBA", label: "Other" }];
  const c = ctx({ kind: "writeoff", here: "s1", whys });
  const plan = formPlan(formCard(ans([act({ op: "write_off", heard: "isang planters kinain ng daga", productId: "planters", qty: 1, why: "IBA" })], { stock: extra({ note: "kinain ng daga" }) }), c), emptyState());
  assert.deepEqual(plan.writeOff, { productId: "planters", qty: 1, why: "IBA", note: "kinain ng daga" });
  const two = formCard(ans([act({ op: "write_off", heard: "a", productId: "planters", qty: 1, why: "BASA" }), act({ op: "write_off", heard: "b", productId: "alsa", qty: 1, why: "BASA" })]), c);
  assert.deepEqual(two.rows.map((r) => r.tone), ["sure", "no"]);
  assert.equal(formCard(ans([act({ op: "write_off", heard: "kalahati", productId: "alsa", qty: 0.5 })]), c).rows[0]!.tone, "no");
});

test("Starting a count: the card shows what will start; one rice or the suggested list only opens", () => {
  const c = ctx({ kind: "counthome", here: "s1", kinds: [{ id: "dinorado", label: "Dinorado", n: 2 }, { id: "jasmine", label: "Jasmine", n: 1 }], staleCount: (d) => (d > 20 ? 0 : 3) });
  const start = (how: "all" | "kind" | "stale" | "suggested" | "pick", x: { kind?: string; days?: number } = {}) => ans([], { intent: "count", stock: extra({ start: { how, kind: x.kind ?? null, days: x.days ?? null } }) });
  const all = formCard(start("all"), c);
  assert.deepEqual([all.title, all.main, all.rows[0]!.sub, fillsAtOnce(all, "counthome")], ["Start this count?", "Start counting", "5 items", false]);
  assert.deepEqual(formPlan(formCard(start("kind", { kind: "Dinorado" }), c), emptyState()).start, { how: "kind", kind: "dinorado", days: null });
  assert.deepEqual(formPlan(formCard(start("stale", { days: 7 }), c), emptyState()).start, { how: "stale", kind: null, days: 7 });
  assert.equal(formCard(start("stale", { days: 30 }), c).rows[0]!.tone, "no");
  assert.ok(fillsAtOnce(formCard(start("suggested"), c), "counthome"));
  // A name that is no kind of its own: the rice called so become the list.
  assert.deepEqual(formPlan(formCard(start("kind", { kind: "Planters" }), c), emptyState()).fills, [{ productId: "planters", qty: null }]);
  const one = formCard(ans([act({ op: "count", heard: "alsa walo", productId: "alsa", qty: 8 })]), c);
  assert.ok(fillsAtOnce(one, "counthome"));
  const some = formCard(ans([act({ op: "count", heard: "alsa walo", productId: "alsa", qty: 8 }), act({ op: "count", heard: "planters lima", productId: "planters", qty: 5 })]), c);
  assert.ok(!fillsAtOnce(some, "counthome"), "a list is started from the card");
});

test("Checking a count: reasons always show first, only ones that fit the difference; all short at once", () => {
  const short = [{ code: "UNRINGED", label: "Sold but not rung up" }, { code: "WET", label: "Got wet" }];
  const c = ctx({ kind: "countcheck", here: "s1", only: ["alsa", "planters"], differs: { alsa: { short: true, reason: null, whys: short }, planters: { short: false, reason: null, whys: [{ code: "MISCOUNT", label: "Counted wrong before" }] } } });
  const card = formCard(ans([act({ op: "set_reason", heard: "alsa nabasa", productId: "alsa", why: "WET" }), act({ op: "set_reason", heard: "planters nabasa", productId: "planters", why: "WET" })]), c);
  assert.deepEqual([card.title, card.main, fillsAtOnce(card, "countcheck")], ["Is this right?", "OK save", false]);
  assert.deepEqual(card.rows.map((r) => r.tone), ["sure", "no"]);
  assert.match(card.rows[1]!.sub!, /It is over: Counted wrong before/);
  assert.deepEqual(formPlan(card, emptyState()).reasons, [{ productId: "alsa", why: "WET", note: null }]);
  const every = formCard(ans([act({ op: "reason_all_short", heard: "lahat ng kulang nabenta", why: "UNRINGED" })]), c);
  assert.equal(every.rows[0]!.title, "All 1 short: Sold but not rung up");
  assert.equal(formPlan(every, emptyState()).allShort, "UNRINGED");
});

test("Taking off, clearing and undoing by voice; a rice that is not on the form is said so", () => {
  const c = ctx({ kind: "stockin", here: "s1", now: { alsa: 5 } });
  assert.deepEqual(formPlan(formCard(ans([act({ op: "remove", heard: "tanggalin alsa", productId: "alsa" })]), c), emptyState()).removes, ["alsa"]);
  assert.equal(formCard(ans([act({ op: "remove", heard: "tanggalin planters", productId: "planters" })]), c).rows[0]!.tone, "no");
  assert.equal(formPlan(formCard(ans([act({ op: "clear", heard: "burahin lahat" })]), c), emptyState()).clear, true);
  assert.equal(formPlan(formCard(ans([act({ op: "undo", heard: "ibalik mo" })]), c), emptyState()).undo, true);
});
