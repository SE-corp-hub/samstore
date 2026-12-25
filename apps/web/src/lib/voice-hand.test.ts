// Said on one stock screen, done on another (2026-12-25).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { handOver, HAND_MS, peekHand, placeOf, PLACE_TAB, takeHand } from "./voice-hand";
import type { PosAction, PosAnswer, StockExtra, VoiceOp } from "./voice-card";
import { waitingList } from "./stock-waiting";

const act = (op: VoiceOp): PosAction => ({ op, heard: "", productId: "p", options: [], lineKey: null, qty: 1, price: null, reason: null, pesoAmount: null, storeId: null, toStoreId: null, sourceStoreId: null });
const extra: StockExtra = { supplier: null, orderId: null, porterId: null, porterOptions: [], note: null, start: null, sizeFirst: null, command: null };
const ans = (intent: PosAnswer["intent"], ops: VoiceOp[], x: Partial<StockExtra> = {}): PosAnswer => ({ intent, customer: null, actions: ops.map(act), ignored: [], notAllowed: null, unknownIds: [], stock: { ...extra, ...x } });
const cmd = (name: string, target: string | null = null) => ans("command", [], { command: { name, target, nth: null } });

describe("where the words belong", () => {
  it("from Home: each kind of work opens its screen", () => {
    const at = (a: PosAnswer) => placeOf(a, "inventory", "home");
    assert.equal(at(ans("stock_in", ["stock_in"])), "stockin"); assert.equal(at(ans("move", ["move"])), "move"); assert.equal(at(ans("resack", ["resack_in", "resack_out"])), "resack");
    assert.equal(at(ans("write_off", ["write_off"])), "writeoff"); assert.equal(at(ans("count", ["count"])), "count"); assert.equal(at(ans("count", [], { start: { how: "all", kind: null, days: null } })), "count");
    assert.equal(at(ans("question", ["ask_stock"])), null); assert.equal(at(ans("question", ["history"])), "inventory"); assert.equal(at(ans("price_change", ["set_price"])), null);
  });
  it("on a form its own words stay; another's go", () => {
    assert.equal(placeOf(ans("stock_in", ["stock_in"]), "stockin", "stockin"), null); assert.equal(placeOf(ans("move", ["move"]), "stockin", "stockin"), "move");
    assert.equal(placeOf(ans("count", ["count", "move"]), "count", "count"), null); assert.equal(placeOf(ans("stock_in", ["stock_in"]), "count", "count"), null, "on an open sheet it is a number counted");
    assert.equal(placeOf(ans("count", ["count_add"]), "resack", "resack"), null); assert.equal(placeOf(ans("move", ["move"]), "products", "inventory"), null);
  });
  it("commands", () => {
    assert.equal(placeOf(cmd("filter", "out"), "inventory", "home"), "inventory"); assert.equal(placeOf(cmd("filter", "out"), "inventory", "inventory"), null);
    assert.equal(placeOf(cmd("past", "yesterday"), "stockin", "stockin"), "move"); assert.equal(placeOf(cmd("finish", "resack"), "inventory", "home"), "resack");
    assert.equal(placeOf(cmd("cancel_saved", "count"), "inventory", "tofinish"), "count"); assert.equal(placeOf(cmd("cancel_saved"), "inventory", "home"), "tofinish"); assert.equal(placeOf(cmd("cancel_saved"), "resack", "resack"), null); assert.equal(placeOf(cmd("cancel_saved", "count"), "count", "count"), null);
    assert.equal(placeOf(cmd("todo"), "move", "move"), null); assert.equal(placeOf(cmd("photo"), "countcheck", "count"), "writeoff");
  });
  it("is taken once, by its own screen, and not after a few minutes", () => {
    const h = { to: "stockin" as const, answer: ans("stock_in", ["stock_in"]), heard: "x", id: "1", locationId: "L" };
    handOver(h, 1000);
    assert.equal(peekHand("move", 1001), null); assert.equal(takeHand("stockin", 1001)?.id, "1"); assert.equal(takeHand("stockin", 1002), null);
    handOver(h, 1000); assert.equal(takeHand("stockin", 1001 + HAND_MS), null);
    handOver({ ...h, answer: null }, 1000); assert.equal(takeHand("stockin", 1001), null, "only opened");
    assert.equal(PLACE_TAB.writeoff, PLACE_TAB.count);
  });
});

it("waiting for you", () => {
  const line = { quantity: 10, receivedQty: 4 };
  const w = waitingList({ orders: [{ id: "a", docNumber: "PO-1", supplierName: "ABC", expectedAt: null, overdue: false, lines: [line] }, { id: "b", docNumber: "PO-2", supplierName: "Done", expectedAt: null, overdue: false, lines: [{ quantity: 1, receivedQty: 1 }] }],
    counts: [{ id: "c", status: "OPEN", locationId: "L" }, { id: "d", status: "OPEN", closing: true, locationId: "L" }], resacks: [{ id: "r", status: "STARTED" }, { id: "s", status: "FINISHED" }], suggested: 5 });
  assert.deepEqual(w.map((x) => x.text), ["ABC: 6 to receive, on the way", "1 count not finished", "1 resack not finished", "5 rice to count today"]);
});
