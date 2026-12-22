// Voice ordering on POS (2026-12-19): the card for one spoken step, and what OK does to the cart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCard, cardTotal, closeNames, emptyState, planOf, riceWord, stillToChoose, type CardContext, type PosAction, type PosAnswer, type VItem } from "./voice-card";

const items: VItem[] = [
  { id: "alsa", name: "Alsa 25kg", loose: false, gramsPerUnit: 25000, priceMinor: 120000, stock: { s1: 5, s2: 20, wh: 50 }, tracked: true },
  { id: "dino25", name: "Riz Dinorado 25kg", loose: false, gramsPerUnit: 25000, priceMinor: 160000, stock: { s1: 3, s2: 0, wh: 0 }, tracked: true },
  { id: "dino5", name: "Samrice Dinorado 5kg", loose: false, gramsPerUnit: 5000, priceMinor: 35000, stock: { s1: 10, s2: 0, wh: 0 }, tracked: true },
  { id: "sin-kg", name: "Sinandomeng · per kilo", loose: true, gramsPerUnit: null, priceMinor: 5400, stock: { s1: 30000 }, tracked: true },
  { id: "mango", name: "Mango 25kg", loose: false, gramsPerUnit: 25000, priceMinor: 112000, stock: { s1: 0, s2: 4, wh: 9 }, tracked: true },
];
const locations = [
  { id: "s1", name: "Bogs and Lucy", code: "S1", type: "STORE" },
  { id: "s2", name: "Bahay Tindahan", code: "S2", type: "STORE" },
  { id: "s3", name: "Lipa", code: "S3", type: "STORE" },
  { id: "wh", name: "Bodega", code: "WH", type: "WAREHOUSE" },
];
const customers = [
  { id: "nena", name: "Nena", town: "Bauan" as const },
  { id: "leni", name: "Leni", town: "Bauan" as const },
  { id: "lenlen", name: "Lenlen Bago", town: "Bauan" as const },
];
const ctx = (x: Partial<CardContext> = {}): CardContext => ({
  screen: "pos", items, lines: [], customers, locations, here: "s1", fromIds: ["s1", "s2", "wh"], who: "", mustChooseWho: false, townHere: "Bauan", ...x,
});
const act = (x: Partial<PosAction>): PosAction => ({ op: "add", heard: "", productId: null, options: [], lineKey: null, qty: null, price: null, reason: null, pesoAmount: null, storeId: null, toStoreId: null, sourceStoreId: null, ...x });
const ans = (x: Partial<PosAnswer>): PosAnswer => ({ intent: "sale", customer: null, actions: [], ignored: [], notAllowed: null, unknownIds: [], ...x });
let k = 0;
const newKey = () => `n${++k}`;

test("an order: customer found, two rice, Is this the order?, Add to cart puts the lines in the cart", () => {
  const c = ctx();
  const card = buildCard(ans({
    customer: { heard: "kay Nena", match: "found", customerId: "nena", options: [], newName: null, town: null, phone: null },
    actions: [act({ heard: "dalawang sako Alsa", productId: "alsa", qty: 2 }), act({ heard: "tatlong kilo Sinandomeng", productId: "sin-kg", qty: 3 })],
  }), c);
  assert.equal(card.kind, "order");
  assert.equal(card.title, "Is this the order?");
  assert.equal(card.main, "Add to cart");
  assert.equal(card.customer?.title, "Customer: Nena · Bauan");
  assert.deepEqual(card.rows.map((r) => [r.tone, r.title]), [["sure", "Alsa 25kg ×\u00a02"], ["sure", "Sinandomeng · per kilo 3 kg"]]);
  assert.equal(stillToChoose(card, emptyState()), null);
  const plan = planOf(card, emptyState(), c, newKey);
  assert.deepEqual(plan.lines.map((l) => [l.productId, l.mode, l.value, l.sourceLocationId]), [["alsa", "PIECE", "2", null], ["sin-kg", "KILO", "3", null]]);
  assert.deepEqual(plan.customer, { kind: "id", id: "nena" });
  assert.equal(plan.kept.outcome, "ok");
  assert.equal(cardTotal(card, emptyState(), c), 240000 + 16200);
  assert.match(plan.summary, /^for Nena, Alsa 25kg × 2, Sinandomeng · per kilo 3 kg$/);
});

test("no size said: every size in amber, nothing picked; Add to cart says what to choose first; the pick is learned", () => {
  const c = ctx({ soldCount: (id) => (id === "dino5" ? 9 : 1) });
  const card = buildCard(ans({ actions: [act({ heard: "isang Dino", options: ["dino25", "dino5"], qty: 1 })] }), c);
  const row = card.rows[0]!;
  assert.equal(row.tone, "choose");
  assert.deepEqual(row.choices?.map((x) => x.id), ["dino5", "dino25"], "most sold first");
  assert.match(row.choices![0]!.sub!, /most sold here/);
  assert.deepEqual(stillToChoose(card, emptyState()), { rowId: row.id, words: "Choose the Dino first" });
  const st = { ...emptyState(), picks: { [row.id]: "dino25" } };
  const plan = planOf(card, st, c, newKey);
  assert.deepEqual(plan.lines.map((l) => [l.productId, l.value]), [["dino25", "1"]]);
  assert.equal(plan.kept.outcome, "changed");
  assert.deepEqual(plan.kept.rows[0], { op: "add", productId: "dino25", lineKey: null, qty: 1, price: null, sourceStoreId: null, chose: true });
  assert.deepEqual(plan.learned, [{ kind: "product", word: "Dino", targetId: "dino25" }]);
});

test("no stock here: amber with the stores that have it (Bahay Tindahan first) and Sell all from here", () => {
  const card = buildCard(ans({ actions: [act({ heard: "dalawang Mango", productId: "mango", qty: 2 })] }), ctx());
  const row = card.rows[0]!;
  assert.equal(row.tone, "choose");
  assert.equal(row.sub, "No Mango 25kg here (0 left). Where from?");
  assert.deepEqual(row.sources?.map((s) => s.label), ["From Bahay Tindahan", "From Bodega", "Sell all from here"]);
  const plan = planOf(card, { ...emptyState(), sources: { [row.id]: "wh" } }, ctx(), newKey);
  assert.equal(plan.lines[0]!.sourceLocationId, "wh");
  assert.equal(plan.kept.rows[0]!.sourceStoreId, null, "a stock pick is not a reading fix");
  const here = planOf(card, { ...emptyState(), sources: { [row.id]: "s1" } }, ctx(), newKey);
  assert.equal(here.lines[0]!.sourceLocationId, null, "sell from here anyway");
});

test("kahit saan (ANY): the store with enough, Bahay Tindahan first; a counter login only its listed stores", () => {
  const any = buildCard(ans({ actions: [act({ heard: "limang Mango kahit saan", productId: "mango", qty: 3, sourceStoreId: "ANY" })] }), ctx());
  assert.equal(any.rows[0]!.tone, "sure");
  assert.equal(any.rows[0]!.sourceId, "s2");
  const counter = buildCard(ans({ actions: [act({ heard: "dalawang Mango galing Bodega", productId: "mango", qty: 2, sourceStoreId: "wh" })] }), ctx({ fromIds: ["s1"] }));
  assert.equal(counter.rows[0]!.tone, "no");
  assert.match(counter.rows[0]!.sub!, /cannot take rice from Bodega/);
});

test("follow-ups on a cart: +1, set the count, price, remove, size; the Changes card", () => {
  const lines = [{ key: "a", productId: "alsa", mode: "PIECE" as const, value: "2", sourceLocationId: null }, { key: "d", productId: "dino25", mode: "PIECE" as const, value: "1", sourceLocationId: null }];
  const c = ctx({ lines });
  const card = buildCard(ans({
    intent: "cart_edit",
    actions: [
      act({ op: "change_qty", heard: "isa pa", lineKey: "a", productId: "alsa", qty: 1 }),
      act({ op: "set_price", heard: "1150", lineKey: "a", productId: "alsa", price: 1150, reason: "Regular customer" }),
      act({ op: "change_size", heard: "gawing five kilo", lineKey: "d", productId: "dino5" }),
    ],
  }), c);
  assert.equal(card.kind, "changes");
  assert.equal(card.main, "OK change");
  assert.deepEqual(card.rows.map((r) => r.sub), ["2 → 3", "₱1,200 → ₱1,150 each", "same count (1)"]);
  const plan = planOf(card, emptyState(), c, newKey);
  assert.deepEqual(plan.lines, [
    { key: "a", productId: "alsa", mode: "PIECE", value: "3", sourceLocationId: null, price: 115000, reason: "Special price (regular customer)" },
    { key: "d", productId: "dino5", mode: "PIECE", value: "1", sourceLocationId: null, price: undefined, reason: undefined },
  ]);
  assert.deepEqual(plan.priced, ["a"]);
  assert.equal(plan.focusKey, "d");
  const gone = buildCard(ans({ intent: "cart_edit", actions: [act({ op: "change_qty", lineKey: "d", qty: -1 })] }), c);
  assert.equal(gone.rows[0]!.title, "Remove Riz Dinorado 25kg");
  assert.deepEqual(planOf(gone, emptyState(), c, newKey).lines.map((l) => l.key), ["a"]);
});

test("rice said again adds to its line (2 → 4), not a second line", () => {
  const lines = [{ key: "a", productId: "alsa", mode: "PIECE" as const, value: "2", sourceLocationId: null }];
  const card = buildCard(ans({ intent: "cart_edit", actions: [act({ heard: "dalawang Alsa", productId: "alsa", qty: 2 })] }), ctx({ lines }));
  assert.equal(card.rows[0]!.sub, "2 → 4 in the cart");
  assert.deepEqual(planOf(card, emptyState(), ctx({ lines }), newKey).lines.map((l) => [l.key, l.value]), [["a", "4"]]);
});

test("a price for a rice not in the cart adds 1 at that price; ₱100 worth of kilo rice", () => {
  const card = buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_price", heard: "presyo ng Alsa 1150", productId: "alsa", price: 1150 }), act({ heard: "100 pesos na Sinandomeng", productId: "sin-kg", pesoAmount: 100 })] }), ctx());
  const plan = planOf(card, emptyState(), ctx(), newKey);
  assert.deepEqual(plan.lines.map((l) => [l.productId, l.mode, l.value, l.price]), [["alsa", "PIECE", "1", 115000], ["sin-kg", "PESO", "100", undefined]]);
  assert.equal(plan.priced.length, 1);
  assert.match(card.rows[0]!.sub!, /Not in the cart yet/);
});

test("customers: Who is “Len”? (choose), new customer with close names, walk-in, and the owner is asked", () => {
  const len = buildCard(ans({ customer: { heard: "kay Len", match: "choose", customerId: null, options: ["leni", "lenlen"], newName: null, town: null, phone: null }, actions: [act({ productId: "alsa", qty: 1 })] }), ctx());
  assert.equal(len.customer?.title, "Who is “Len”?");
  assert.deepEqual(stillToChoose(len, emptyState())?.rowId, "customer");
  const plan = planOf(len, { ...emptyState(), customer: { kind: "id", id: "leni" } }, ctx(), newKey);
  assert.deepEqual(plan.learned, [{ kind: "customer", word: "Len", targetId: "leni" }]);

  const nenna = buildCard(ans({ customer: { heard: "bagong customer Nenna", match: "new", customerId: null, options: [], newName: "Nenna", town: null, phone: "09171234567" } }), ctx());
  assert.equal(nenna.customer?.tone, "choose");
  assert.deepEqual(nenna.customer?.choices?.map((x) => x.id), ["nena"]);
  assert.equal(nenna.customer?.town, "Bauan", "the store's town when none was said");
  const pepe = buildCard(ans({ customer: { heard: "Pepe", match: "new", customerId: null, options: [], newName: "Pepe", town: "Lipa", phone: null } }), ctx());
  assert.equal(pepe.customer?.tone, "sure");
  assert.deepEqual(planOf(pepe, emptyState(), ctx(), newKey).customer, { kind: "new", name: "Pepe", phone: "", town: "Lipa" });

  const owner = buildCard(ans({ actions: [act({ productId: "alsa", qty: 1 })] }), ctx({ mustChooseWho: true }));
  assert.equal(owner.customer?.title, "Who is buying?");
  const walk = planOf(owner, { ...emptyState(), customer: { kind: "walkin" } }, ctx({ mustChooseWho: true }), newKey);
  assert.equal(walk.kept.customer, null, "the owner's pick is not a reading fix");
  assert.equal(buildCard(ans({ actions: [act({ productId: "alsa", qty: 1 })] }), ctx()).customer, null, "a store login: walk-in, no question");
});

test("tap-only words, stock screens' words and Pre-order kilo are refused in red", () => {
  const card = buildCard(ans({ intent: "not_allowed", notAllowed: "pay by GCash", actions: [act({ op: "stock_in", productId: "alsa", qty: 10 })] }), ctx());
  assert.equal(card.kind, "refused");
  assert.deepEqual(card.rows.map((r) => [r.tone, r.title]), [["no", "Not on POS. Do this on Stock in."], ["no", "Not by voice: pay by GCash"]]);
  const pre = buildCard(ans({ actions: [act({ productId: "sin-kg", qty: 2 })] }), ctx({ screen: "preorder" }));
  assert.equal(pre.rows[0]!.title, "Sinandomeng · per kilo: kilo rice is not on Pre-order");
  const half = buildCard(ans({ actions: [act({ productId: "alsa", qty: 0.5 })] }), ctx());
  assert.equal(half.rows[0]!.tone, "no");
});

test("answers: stock here and at other stores, price, total", () => {
  const lines = [{ key: "a", productId: "alsa", mode: "PIECE" as const, value: "2", sourceLocationId: null }];
  const card = buildCard(ans({ intent: "question", actions: [act({ op: "ask_stock", productId: "mango", storeId: "ALL" }), act({ op: "ask_total" }), act({ op: "ask_price", productId: "alsa" })] }), ctx({ lines }));
  assert.equal(card.kind, "answer");
  assert.deepEqual(card.rows.map((r) => r.sub), ["0 here · Bahay Tindahan 4 · Lipa 0 · Bodega 9", "1 line", "₱1,200 each here"]);
  assert.equal(card.rows[1]!.title, "Total ₱2,400");
});

test("store, clear, undo, check cards", () => {
  assert.equal(buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_selling_store", storeId: "s3" })] }), ctx()).kind, "store");
  assert.equal(buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_selling_store", storeId: "wh" })] }), ctx()).rows[0]!.title, "Bodega does not sell");
  const lines = [{ key: "a", productId: "alsa", mode: "PIECE" as const, value: "2", sourceLocationId: null }];
  const clear = buildCard(ans({ intent: "cart_edit", actions: [act({ op: "clear_cart" })] }), ctx({ lines }));
  assert.equal(clear.title, "Are you sure?");
  assert.equal(planOf(clear, emptyState(), ctx({ lines }), newKey).clear, true);
  assert.equal(buildCard(ans({ intent: "cart_edit", actions: [act({ op: "go_check" })] }), ctx({ lines })).kind, "check");
  assert.equal(buildCard(ans({ intent: "unclear" }), ctx()).kind, "unclear");
});

test("set the source of every line (lahat galing Bahay Tindahan); kilo lines stay", () => {
  const lines = [
    { key: "a", productId: "alsa", mode: "PIECE" as const, value: "2", sourceLocationId: null },
    { key: "k", productId: "sin-kg", mode: "KILO" as const, value: "3", sourceLocationId: null },
  ];
  const card = buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_source", lineKey: "ALL", sourceStoreId: "s2" })] }), ctx({ lines }));
  assert.equal(card.rows.length, 1);
  assert.deepEqual(planOf(card, emptyState(), ctx({ lines }), newKey).lines.map((l) => l.sourceLocationId), ["s2", null]);
});

test("the rice word and close names", () => {
  assert.equal(riceWord("dalawang sako Dino"), "Dino");
  assert.equal(riceWord("isang Princess pa"), "Princess");
  assert.equal(riceWord("2"), "");
  assert.deepEqual(closeNames("Nina", customers).map((c) => c.id), ["nena"]);
  assert.deepEqual(closeNames("Bogart", customers), []);
});

test("Pre-order: kilo rice refused, 'Add to order', no Walk-in, a name is needed first", () => {
  const c = ctx({ screen: "preorder", mustChooseWho: true });
  const card = buildCard(ans({
    customer: { heard: "walk-in", match: "walk_in", customerId: null, options: [], newName: null, town: null, phone: null },
    actions: [act({ heard: "dalawang Alsa", productId: "alsa", qty: 2 }), act({ heard: "tatlong kilo Sinandomeng", productId: "sin-kg", qty: 3 })],
  }), c);
  assert.equal(card.main, "Add to order");
  assert.equal(card.customer?.kind, "ask");
  assert.equal(card.customer?.title, "Who is it for?");
  assert.equal(card.customer?.noWalkIn, true);
  assert.deepEqual(card.rows.map((r) => r.tone), ["sure", "no"]);
  assert.match(card.rows[1]!.title, /kilo rice is not on Pre-order/);
  assert.deepEqual(stillToChoose(card, emptyState()), { rowId: "customer", words: "Choose who it is for first" });
  // "+ New customer" with no name typed yet: still blocked.
  assert.deepEqual(stillToChoose(card, { ...emptyState(), customer: { kind: "new", name: " ", phone: "", town: "Bauan" } }), { rowId: "customer", words: "Type the new customer's name first" });
  const st = { ...emptyState(), customer: { kind: "id" as const, id: "nena" } };
  const plan = planOf(card, st, c, newKey);
  assert.deepEqual(plan.lines.map((l) => [l.productId, l.value]), [["alsa", "2"]]);
  assert.deepEqual(plan.customer, { kind: "id", id: "nena" });
  assert.equal(plan.kept.customer, null, "the owner's pick is not a fix of the reading");
});

test("Pre-order: short stock is not asked (the rice is set aside later); a saved pre-order keeps its customer", () => {
  const c = ctx({ screen: "preorder", who: "nena", whoFixed: "Nena" });
  const card = buildCard(ans({
    customer: { heard: "kay Leni", match: "found", customerId: "leni", options: [], newName: null, town: null, phone: null },
    actions: [act({ heard: "sampung Mango", productId: "mango", qty: 10 })],
  }), c);
  assert.equal(card.rows[0]!.tone, "sure", "Pre-order does not ask where from when short here");
  assert.equal(card.customer?.title, "Customer stays: Nena");
  const plan = planOf(card, emptyState(), c, newKey);
  assert.equal(plan.customer, null);
  // Said from a store that is short: the choices end with "Take all from here".
  const card2 = buildCard(ans({ actions: [act({ heard: "sampung Mango sa Bahay Tindahan", productId: "mango", qty: 10, sourceStoreId: "s2" })] }), ctx({ screen: "preorder", who: "nena" }));
  assert.equal(card2.rows[0]!.tone, "choose");
  assert.equal(card2.rows[0]!.sources!.at(-1)!.label, "Take all from here");
});

test("Pre-order hides prices when the store hides them: no price on choices, ask_price refused", () => {
  const c = ctx({ screen: "preorder", who: "nena", hidePrices: true });
  const card = buildCard(ans({ actions: [act({ heard: "isang Dino", options: ["dino25", "dino5"], qty: 1 }), act({ op: "ask_price", heard: "magkano Alsa", productId: "alsa" })] }), c);
  assert.ok(card.hidePrices);
  assert.ok(!card.rows[0]!.choices!.some((x) => x.sub?.includes("₱")));
  assert.equal(card.rows[1]!.tone, "no");
});

test("Are you sure? Over 25 kg on one kilo line, or a price over 20% away, waits for its Yes", () => {
  const c = ctx();
  // "54" heard as 54 kilos instead of the ₱54 rice.
  const big = buildCard(ans({ actions: [act({ heard: "limampu't apat na kilo", productId: "sin-kg", qty: 54 }), act({ heard: "dalawang Alsa", productId: "alsa", qty: 2 })] }), c);
  const row = big.rows[0]!;
  assert.match(row.confirm!.words, /54 kg of Sinandomeng · per kilo is a lot/);
  assert.equal(big.rows[1]!.confirm, undefined, "sacks are never asked");
  assert.deepEqual(stillToChoose(big, emptyState()), { rowId: row.id, words: "Tap “Yes, 54 kg” first, or ✕ to remove it" });
  assert.equal(stillToChoose(big, { ...emptyState(), sure: [row.id] }), null);
  assert.equal(stillToChoose(big, { ...emptyState(), removed: [row.id] }), null, "✕ on the row is the other way out");
  assert.equal(buildCard(ans({ actions: [act({ heard: "25 kilo", productId: "sin-kg", qty: 25 })] }), c).rows[0]!.confirm, undefined, "25 kg is not over 25");
  // Kilos already in the cart count: 20 + 10 = 30.
  const kiloLine = { key: "k1", productId: "sin-kg", mode: "KILO" as const, value: "20", sourceLocationId: null };
  assert.match(buildCard(ans({ intent: "cart_edit", actions: [act({ heard: "sampung kilo pa", productId: "sin-kg", qty: 10 })] }), ctx({ lines: [kiloLine] })).rows[0]!.confirm!.yes, /Yes, 30 kg/);
  assert.match(buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_qty", heard: "gawing apatnapu", lineKey: "k1", qty: 40 })] }), ctx({ lines: [kiloLine] })).rows[0]!.confirm!.yes, /Yes, 40 kg/);

  // A price: ₱1,200 → ₱120 is a dropped digit; ₱1,150 is a normal discount.
  const line = { key: "a1", productId: "alsa", mode: "PIECE" as const, value: "2", sourceLocationId: null };
  const cheap = buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_price", heard: "presyo 120", lineKey: "a1", price: 120 })] }), ctx({ lines: [line] }));
  assert.match(cheap.rows[0]!.confirm!.words, /₱120 is 90% below the usual price of ₱1,200/);
  assert.ok(stillToChoose(cheap, emptyState()));
  assert.equal(buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_price", heard: "presyo 1150", lineKey: "a1", price: 1150 })] }), ctx({ lines: [line] })).rows[0]!.confirm, undefined);
  assert.equal(buildCard(ans({ actions: [act({ heard: "dalawang Alsa tig-960", productId: "alsa", qty: 2, price: 960 })] }), c).rows[0]!.confirm, undefined, "exactly 20% is not over 20%");
  assert.match(buildCard(ans({ actions: [act({ heard: "dalawang Alsa tig-2400", productId: "alsa", qty: 2, price: 2400 })] }), c).rows[0]!.confirm!.words, /100% above/);
});

test("gap check 21 Dec: a zero or minus count, a zero price and pesos' worth of a sack never become a cart line", () => {
  const c = ctx();
  const card = buildCard(ans({ actions: [
    act({ heard: "zero Alsa", productId: "alsa", qty: 0 }),
    act({ heard: "minus dalawang Alsa", productId: "alsa", qty: -2 }),
    act({ heard: "isang Alsa libre", productId: "alsa", qty: 1, price: 0 }),
    act({ heard: "100 pesos na Alsa", productId: "alsa", pesoAmount: 100 }),
    act({ heard: "100 pesos na Sinandomeng", productId: "sin-kg", pesoAmount: 100 }),
  ] }), c);
  assert.deepEqual(card.rows.map((r) => r.tone), ["no", "no", "no", "no", "sure"]);
  assert.equal(card.rows[0]!.title, "Alsa 25kg: how many?");
  assert.equal(card.rows[2]!.title, "Alsa 25kg: which price?");
  assert.equal(card.rows[3]!.title, "Alsa 25kg: ₱100 worth?");
  const plan = planOf(card, emptyState(), c, newKey);
  assert.deepEqual(plan.lines.map((l) => [l.productId, l.mode, l.value]), [["sin-kg", "PESO", "100"]]);
  // A price of zero on a line in the cart is refused too (a free sack is tapped).
  const inCart = ctx({ lines: [{ key: "a", productId: "alsa", mode: "PIECE", value: "2", sourceLocationId: null }] });
  const free = buildCard(ans({ intent: "cart_edit", actions: [act({ op: "set_price", heard: "libre na yung Alsa", lineKey: "a", price: 0 })] }), inCart);
  assert.equal(free.rows[0]!.tone, "no");
  assert.equal(planOf(free, emptyState(), inCart, newKey).lines[0]!.price, undefined);
});

test("gap check 21 Dec: a customer the server knows but this screen does not is never offered as a new customer", () => {
  // Made on the phone a minute ago: the tablet's list does not have her yet.
  const card = buildCard(ans({
    customer: { heard: "kay Aling Pacing", match: "found", customerId: "pacing-made-on-the-phone", options: [], newName: null, town: null, phone: null },
    actions: [act({ heard: "isang Alsa", productId: "alsa", qty: 1 })],
  }), ctx());
  assert.equal(card.customer?.kind, "ask");
  assert.equal(card.customer?.title, "“Aling Pacing” is not on this screen's list yet");
  assert.equal(stillToChoose(card, emptyState())?.rowId, "customer");
  // A new customer said with "kay" in front is named without it.
  const fresh = buildCard(ans({ customer: { heard: "kay maria santos", match: "new", customerId: null, options: [], newName: "kay maria santos", town: null, phone: null } }), ctx());
  assert.equal(fresh.customer?.newName, "Maria Santos");
});

test("the card's total has SE Corp Hub's prices, as the cart will: Wholesale from 10 sacks, Special for a Suki, a said price stays", () => {
  const listed = items.map((i) => (i.id === "alsa" ? { ...i, levels: { wholesaleMinor: 112000, specialMinor: 110000 } } : i));
  const hub = { items: listed, hubPrices: { page: "Samrice", wholesaleFrom: 10, discountFrom: null }, getsSpecial: (id: string) => id === "nena" };
  const total = (qty: number, x: Partial<PosAnswer> = {}, price: number | null = null, c = ctx(hub)) =>
    cardTotal(buildCard(ans({ actions: [act({ productId: "alsa", qty, price, reason: price ? "Discount" : null })], ...x }), c), emptyState(), c);
  const nena = { customer: { heard: "kay Nena", match: "found" as const, customerId: "nena", options: [], newName: null, town: null, phone: null } };
  assert.equal(total(9), 9 * 120000);
  assert.equal(total(10), 10 * 112000);
  assert.equal(total(1, nena), 110000, "a Suki said on the card");
  assert.equal(total(1, {}, null, ctx({ ...hub, who: "nena" })), 110000, "a Suki already chosen");
  assert.equal(total(10, {}, 1150), 10 * 115000, "a said price stays");
  assert.equal(total(10, {}, null, ctx()), 10 * 120000, "no list here");
});
