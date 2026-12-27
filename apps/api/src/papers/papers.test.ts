// Photo of paper against the real database, with stand-ins for the two readers. All papers here are made up.
// What must hold: a paper becomes exactly the record its screen would have made, once, for a login that may make it,
// and never before a person settled every line.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { prisma } from "../persistence/prisma-repositories.js";
import { clearStoreActivity } from "../admin/clear-store-activity.js";
import { BentaService, type BentaInput } from "../selling/benta.service.js";
import { CountService } from "../counts/count.service.js";
import { PurchaseOrderService } from "../purchase-orders/purchase-order.service.js";
import { ResackService } from "../resack/resack.service.js";
import { TruckService } from "../selling/truck.service.js";
import { TransferFlowService } from "../transfers/transfer-flow.service.js";
import { manilaDate } from "../domain/reports.js";
import type { Actor, SignatureInput } from "../people/people.service.js";
import type { PaperAnswer, PaperLineAnswer, SecondAnswer } from "./paper-answer.js";
import type { PaperForm } from "./paper-form.js";
import type { PaperKind } from "./paper-kinds.js";
import { setPaperReadersForTests } from "./paper-read.js";
import { addPage, cancelPaper, keepDraft, keepOnly, newPaper, openPaper, paperDetail, paperListOf, paperPhoto, paperSetup, paperWaiting, readPaper, setKind, zoomPaper } from "./paper.service.js";
import { answerAsk, offerPrice } from "./paper-asks.js";
import { savePaper, saveWithTruck, truckLines, type SaveAnswer, type TruckPaper } from "./paper-save.js";
import { checkOnceMore, undoPaper } from "./paper-undo.js";
import { addTestPaper, answerWrittenName, photoSettings, readTestPaper, savePhotoSettings, saveTestPaper, testList, writtenNames } from "./paper-test.js";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
const sig: SignatureInput[] = [{ signerKind: "STAFF", imagePng: PNG }];
const run = `pap${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [], userIds: string[] = [], customerIds: string[] = [];
const today = manilaDate(new Date());
const daysAgo = (n: number) => manilaDate(new Date(Date.now() - n * 86_400_000));

before(() => { process.env.ANTHROPIC_API_KEY ||= "test"; process.env.GEMINI_API_KEY ||= "test"; });
after(async () => {
  setPaperReadersForTests(null, null);
  for (const storeId of storeIds) {
    await clearStoreActivity(storeId, { apply: true });
    const where = { storeId };
    await prisma.auditLog.deleteMany({ where });
    await prisma.voiceWord.deleteMany({ where });
    await prisma.priceHistory.deleteMany({ where });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.supplier.deleteMany({ where });
    await prisma.storeCounter.deleteMany({ where });
    await prisma.kargador.deleteMany({ where });
    await prisma.userStore.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.delete({ where: { id: storeId } });
  }
  await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

// ───────────── stand-ins for the two readers ─────────────
interface Says { main: PaperAnswer | null; second: SecondAnswer | null; zoomMain?: unknown; zoomSecond?: unknown }
let says: Says = { main: null, second: null };
let asked = 0;
const wantsZoom = (schema: unknown) => JSON.stringify(schema).includes('"strips"');
function readers(s: Says) {
  says = s;
  setPaperReadersForTests({ beta: { messages: { parse: async (req: { output_config: { format: { schema: unknown } } }) => {
    asked++;
    const out = wantsZoom(req.output_config.format.schema) ? says.zoomMain : says.main;
    if (!out) throw new Error("reader down");
    return { parsed_output: out, stop_reason: "end_turn", usage: { input_tokens: 8000, output_tokens: 2000 } };
  } } } } as never, (async (_url: string, init: { body: string }) => {
    asked++;
    const out = wantsZoom(JSON.parse(init.body).generationConfig.responseJsonSchema) ? says.zoomSecond : says.second;
    if (!out) return new Response("{}", { status: 503 });
    return new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(out) }] } }], usageMetadata: { promptTokenCount: 8000, candidatesTokenCount: 2000 } }), { status: 200 });
  }) as never);
}
const L = (text: string, quantity: number | null, over: Partial<PaperLineAnswer> = {}): PaperLineAnswer => ({ page: 1, text, what: "rice", product: "", options: [], quantity, quantity_text: "", unit: "sack", size: "", price: null, amount: null, crossed: false, side: "none", customer: "", pay: "none", top: 10, bottom: 14, ...over });
const priced = (text: string, q: number, price: number, over: Partial<PaperLineAnswer> = {}) => L(text, q, { price, amount: q * price, ...over });
const paper = (kind: PaperAnswer["kind"], lines: PaperLineAnswer[], over: Partial<PaperAnswer> = {}): PaperAnswer => ({ page: "paper", kind, store: "", to_store: "", party: "", paper_no: "", date_written: "", date: today, time: "", app_number: "", reference: "", pay: "none", why: "none", note: "", total: lines.every((l) => l.amount !== null) && lines.length ? lines.reduce((s, l) => s + l.amount!, 0) : null, lines, ...over });
/** The second reader agrees with the first unless told otherwise. */
const same = (a: PaperAnswer): SecondAnswer => ({ total: a.total, lines: a.lines.map((l) => ({ page: 1, text: l.text, quantity: l.quantity, quantity_text: l.quantity_text, crossed: l.crossed, is_rice: l.what === "rice" })) });
const reads = (a: PaperAnswer, second: SecondAnswer | null = same(a)) => readers({ main: a, second });

const photo = () => { const b = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400)]); const u = `data:image/jpeg;base64,${b.toString("base64")}`; return { image: u, small: u, tiny: u, hash: randomBytes(32).toString("hex") }; };
const msg = (r: unknown) => JSON.stringify((r as { error?: unknown }).error ?? r);
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => { assert.ok(r.ok, msg(r)); return r.value; };
const saved = (r: { ok: true; value: SaveAnswer } | { ok: false; error: unknown }) => { const v = ok(r); assert.ok(v.saved, JSON.stringify(v)); return v; };
const warned = (r: { ok: true; value: SaveAnswer } | { ok: false; error: unknown }) => { const v = ok(r); assert.ok(!v.saved, JSON.stringify(v)); return v.warnings; };

async function fixture(mode: "off" | "practice" | "on" = "on", pair: string | null = "sonnet+gemini") {
  const n = storeIds.length;
  const store = await prisma.store.create({ data: { slug: `${run}-${n}`, name: "Papers" } });
  storeIds.push(store.id);
  const storeId = store.id;
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false, photoPair: pair } });
  const place = (name: string, code: string, type: "STORE" | "WAREHOUSE", isDefault = false) => prisma.warehouse.create({ data: { storeId, name, code, type, isDefault, photoPaper: mode } });
  const s1 = await place("Bogs and Lucy", "S1", "STORE", true), s2 = await place("Bahay Tindahan", "S2", "STORE");
  const rice = (name: string, cost: number, price: number, kg = 25, alsoCalled: string[] = []) => prisma.product.create({ data: { storeId, sku: `${run}-${name}-${n}`, name, priceMinor: price * 100, costMinor: cost * 100, stockBaseUnit: "g", stockBaseQuantity: kg * 1000, alsoCalled } });
  const mango = await rice("Mango 25kg", 1000, 1100), alsa = await rice("Alsa 25kg", 1120, 1170, 25, ["Super Alsa"]), blue = await rice("Perfect Blue 25kg", 1200, 1300);
  const mk = async (name: string, role: "OWNER" | "MANAGER" | "STAFF" | "INVENTORY", home: string | null): Promise<Actor> => {
    const u = await prisma.user.create({ data: { email: `${run}-${n}-${name}@papers.test`, passwordHash: "x", name, role: role === "OWNER" ? "STORE_OWNER" : "STAFF" } });
    userIds.push(u.id);
    await prisma.userStore.create({ data: { userId: u.id, storeId, role, homeLocationId: home } });
    return { userId: u.id, role, homeLocationId: home };
  };
  const owner = await mk("Sam", "OWNER", null), manager = await mk("Ana", "MANAGER", s1.id), staff = await mk("Ben", "STAFF", s1.id), stock = await mk("Inv", "INVENTORY", s1.id), other = await mk("Lita", "MANAGER", s2.id);
  const mill = await prisma.supplier.create({ data: { storeId, name: "Mill" } });
  const cust = async (name: string) => { const c = await prisma.customer.create({ data: { name } }); customerIds.push(c.id); return prisma.storeCustomer.create({ data: { storeId, customerId: c.id, creditApproved: true, creditUnlimited: true } }); };
  const onHand = async (p: { id: string }, w: { id: string } = s1) => (await prisma.stockLevel.findFirst({ where: { storeId, productId: p.id, warehouseId: w.id } }))?.quantityOnHand ?? 0;
  const shelf = (p: { id: string }, q: number, w: { id: string } = s1) => prisma.stockLevel.upsert({ where: { storeId_productId_warehouseId: { storeId, productId: p.id, warehouseId: w.id } }, create: { storeId, productId: p.id, warehouseId: w.id, quantityOnHand: q }, update: { quantityOnHand: q } });
  return { storeId, s1, s2, mango, alsa, blue, owner, manager, staff, stock, other, mill, cust, onHand, shelf };
}
type Fx = Awaited<ReturnType<typeof fixture>>;
type Detail = { check: { lines: { state: string; productId: string | null; paper: number | null; why: string[]; priceMinor?: number | null }[] } | null; form: PaperForm; status: string; kind: string; notes: string[]; zoom: number[]; asks: { id: string; state: string; text: string }[]; looksLike: { kind: string; label: string; who: string | null } | null; written: { note: string; toHere: boolean; like: string[] } | null; photo: boolean; canUndo: boolean; checkingBy: string | null; docs: { type: string; id: string; no: string }[] };
const detail = async (fx: Fx, who: Actor, id: string) => ok(await paperDetail(fx.storeId, who, id)) as unknown as Detail;
/** Take a photo, read it, and give back the paper and its form. */
async function take(fx: Fx, who: Actor, kind?: PaperKind, at = fx.s1) {
  const p = ok(await newPaper(fx.storeId, who, { ...photo(), locationId: at.id, kind }));
  ok(await readPaper(fx.storeId, who, p.id));
  const d = await detail(fx, who, p.id);
  return { id: p.id, d, form: d.form };
}
const settled = (f: PaperForm, over: Partial<PaperForm> = {}): PaperForm => ({ ...f, ...over, lines: (over.lines ?? f.lines).map((l) => ({ ...l, ok: true })) });
const save = (fx: Fx, who: Actor, id: string, form: PaperForm, accept: string[] = [], signatures = sig) => savePaper(fx.storeId, who, id, { form, signatures, accept });

// ───────────── step 1: delivery receipts ─────────────

test("a delivery receipt: three proofs turn green, 48 of 50 came, stock and what you owe both say 48", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 50, 1000), priced("Super Alsa 25kg", 20, 1120)], { party: "mill", paper_no: "4512", time: "09:30" }));
  const t = await take(fx, fx.owner);
  assert.deepEqual(t.d.check!.lines.map((l) => l.state), ["green", "green"], JSON.stringify(t.d.check!.lines.map((l) => l.why)));
  assert.equal(t.form.supplierId, fx.mill.id, "the supplier is known by name");
  const form = settled(t.form, { makeOrder: true, time: "" });
  form.lines[0]!.got = 48;
  const before = new Set((await prisma.stockIn.findMany({ where: { storeId: fx.storeId } })).map((x) => x.id));
  const r = saved(await save(fx, fx.owner, t.id, form));
  assert.match(r.no, /^IN-/);
  assert.equal(await fx.onHand(fx.mango), 48);
  assert.equal(await fx.onHand(fx.alsa), 20);
  const doc = await prisma.stockIn.findFirstOrThrow({ where: { storeId: fx.storeId, id: { notIn: [...before] } } });
  assert.equal(doc.paperNo, "4512");
  const owed = ok(await new PurchaseOrderService().balances(fx.storeId));
  assert.equal(JSON.stringify(owed).includes(String(48 * 100_000 + 20 * 112_000)), true, JSON.stringify(owed));
  const p = await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id }, include: { photos: true } });
  assert.equal(p.different, true, "the owner sees it under Different from the paper");
  assert.equal(p.photos[0]!.big, null, "only the small copy is kept");
  const list = await paperListOf(fx.storeId, fx.owner, { tab: "different" });
  assert.deepEqual(list.papers.map((x) => [x.short, x.savedBy]), [[-2, "Sam"]]);
});

test("saved once: a double tap, a lost answer and two tablets at the same time make one Stock in", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  const all = await Promise.all([1, 2, 3].map(() => save(fx, fx.owner, t.id, t.form, ["COUNTED"])));
  const good = all.filter((r) => r.ok && r.value.saved);
  assert.ok(good.length >= 1, all.map(msg).join());
  for (const r of all) if (!r.ok) assert.match(msg(r), /being saved on another tablet/);
  const again = saved(await save(fx, fx.owner, t.id, t.form));
  assert.match(again.no, /^IN-/);
  assert.equal(await prisma.stockIn.count({ where: { storeId: fx.storeId } }), 1);
  assert.equal(await fx.onHand(fx.mango), 10);
});

test("a save cut off after the stock was written finishes the paper and adds nothing twice", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  // The Stock in was written, then the server stopped before the paper was marked.
  ok(await new BentaService().stockIn(fx.storeId, fx.owner, { locationId: fx.s1.id, lines: [{ productId: fx.mango.id, quantity: 10 }], signatures: sig }, { no: null, date: today, key: `${t.id}:1` }));
  await prisma.paperScan.update({ where: { id: t.id }, data: { status: "SAVING", savingAt: new Date(), kept: t.form as never } });
  assert.match(msg(await save(fx, fx.owner, t.id, t.form)), /being saved/);
  await prisma.paperScan.update({ where: { id: t.id }, data: { savingAt: new Date(Date.now() - 5 * 60_000) } });
  saved(await save(fx, fx.owner, t.id, t.form));
  assert.equal(await prisma.stockIn.count({ where: { storeId: fx.storeId } }), 1);
  assert.equal(await fx.onHand(fx.mango), 10);
});

test("nothing unsettled is saved: no signature, a number in doubt, an unknown rice", async () => {
  const fx = await fixture();
  const a = paper("DELIVERY", [priced("Mango 25kg", 10, 1000), priced("Sam snd 25kg", 5, 1000)]);
  const s = same(a); s.lines[0]!.quantity = 70;
  reads(a, s);
  const t = await take(fx, fx.owner);
  assert.equal(t.d.check!.lines[0]!.paper, null, "the two readers differ: no number is suggested");
  assert.match(msg(await save(fx, fx.owner, t.id, t.form)), /type the number on the paper/);
  assert.match(msg(await save(fx, fx.owner, t.id, t.form)), /choose the rice/);
  const form = settled(t.form); form.lines[0]!.paper = 10; form.lines[0]!.got = 10; form.lines[1]!.productId = fx.alsa.id;
  assert.match(msg(await save(fx, fx.owner, t.id, form, [], [])), /Sign in the box/);
  assert.equal(await prisma.stockIn.count({ where: { storeId: fx.storeId } }), 0);
  saved(await save(fx, fx.owner, t.id, form));
  assert.equal(await fx.onHand(fx.alsa), 5);
  // The name the person fixed waits for the owner's Yes; it is not used by itself.
  const word = await prisma.voiceWord.findFirstOrThrow({ where: { storeId: fx.storeId } });
  assert.deepEqual([word.word, word.targetId, word.status], ["sam snd", fx.alsa.id, "waiting"]);
});

test("not twice: same photo, same receipt number, same rice within 3 days, already counted, an IN number on the paper", async () => {
  const fx = await fixture();
  const a = paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill", paper_no: "77" });
  reads(a);
  const shot = photo();
  const one = ok(await newPaper(fx.storeId, fx.owner, { ...shot, locationId: fx.s1.id }));
  const twin = ok(await newPaper(fx.storeId, fx.owner, { ...shot, locationId: fx.s1.id }));
  assert.deepEqual([twin.id, twin.again], [one.id, true], "the same photo is the same paper");
  assert.equal((await newPaper(fx.storeId, fx.other, { ...shot, locationId: fx.s2.id })).ok, false, "another store never sees it");
  ok(await readPaper(fx.storeId, fx.owner, one.id));
  const first = saved(await save(fx, fx.owner, one.id, (await detail(fx, fx.owner, one.id)).form));

  const b = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, b.id, b.form)).map((w) => [w.code, w.doc?.no]), [["SAME_NO", first.no]]);
  const c = { ...b.form, paperNo: "78" };
  assert.deepEqual(warned(await save(fx, fx.owner, b.id, c)).map((w) => w.code), ["SAME_LINES"]);
  const other = { ...c, supplierId: null, supplierName: "Another mill" };
  assert.deepEqual(warned(await save(fx, fx.owner, b.id, other)).map((w) => w.code), ["RECENT"]);
  // Counted after the sacks arrived: it asks, and the paper can be kept alone.
  const counts = new CountService();
  const cnt = ok(await counts.start(fx.storeId, fx.owner, { locationId: fx.s1.id, productIds: [fx.mango.id] }));
  ok(await counts.record(fx.storeId, fx.owner, cnt.id, [{ productId: fx.mango.id, counted: 10 }]));
  ok(await counts.submit(fx.storeId, fx.owner, cnt.id, sig));
  assert.deepEqual(warned(await save(fx, fx.owner, b.id, other, ["RECENT"])).map((w) => w.code), ["COUNTED"]);
  ok(await keepOnly(fx.storeId, fx.owner, b.id));
  assert.equal(await fx.onHand(fx.mango), 10, "kept only: no stock");

  reads({ ...a, app_number: first.no });
  const d = ok(await newPaper(fx.storeId, fx.owner, { ...photo(), locationId: fx.s1.id }));
  const no = ok(await readPaper(fx.storeId, fx.owner, d.id));
  assert.match(no.refused!, new RegExp(first.no));
  assert.equal(no.doc?.no, first.no);
  assert.equal(await prisma.paperPhoto.count({ where: { paperId: d.id } }), 0);
});

test("refused papers: a price list, a chat, rice, our own receipt, two papers", async () => {
  const fx = await fixture();
  for (const page of ["price_list", "chat", "rice_photo", "app_receipt", "two_papers", "not_paper"] as const) {
    reads(paper("DELIVERY", [], { page }));
    const p = ok(await newPaper(fx.storeId, fx.staff, { ...photo(), locationId: fx.s1.id }));
    const r = ok(await readPaper(fx.storeId, fx.staff, p.id));
    assert.ok(r.refused && r.refused.length > 20, page);
    assert.equal((await prisma.paperScan.findUniqueOrThrow({ where: { id: p.id } })).status, "CANCELLED");
  }
});

test("what the paper is: never a guess, chosen by the person, then checked without asking the readers again", async () => {
  const fx = await fixture();
  reads(paper("UNKNOWN", [priced("Mango 25kg", 10, 1000)], { party: "Mill", paper_no: "77" }));
  const t = await take(fx, fx.owner);
  assert.deepEqual([t.d.kind, t.d.check, t.d.form.lines.length, t.d.status], ["UNKNOWN", null, 0, "WAITING"], "not filled in as a delivery");
  assert.match(msg(await save(fx, fx.owner, t.id, t.form)), /Choose what this paper is/);
  const before = asked;
  ok(await setKind(fx.storeId, fx.owner, t.id, { kind: "DELIVERY" }));
  const d = await detail(fx, fx.owner, t.id);
  assert.deepEqual([d.kind, d.check!.lines.map((l) => l.state), d.form.supplierId], ["DELIVERY", ["green"], fx.mill.id]);
  assert.equal(asked, before, "the readers are asked once");
  saved(await save(fx, fx.owner, t.id, settled(d.form)));
  assert.equal(await fx.onHand(fx.mango), 10);
  // A kind this login cannot save is not turned into a delivery either: it waits for someone who can.
  reads(paper("SUPPLIER_PAYMENT", [], { party: "Mill", total: 5000 }));
  const pay = await take(fx, fx.staff);
  assert.deepEqual([pay.d.kind, pay.d.looksLike], ["UNKNOWN", { kind: "SUPPLIER_PAYMENT", label: "Payment to a supplier", who: "the owner" }]);
  assert.match(msg(await setKind(fx.storeId, fx.owner, pay.id, { kind: "SUPPLIER_PAYMENT" })), /Ben is checking this paper/, "not changed under the one who has it open");
  ok(await keepDraft(fx.storeId, fx.staff, pay.id, pay.form, true));
  assert.equal((await detail(fx, fx.owner, pay.id)).looksLike!.who, null, "the owner may save it");
  ok(await setKind(fx.storeId, fx.owner, pay.id, { kind: "SUPPLIER_PAYMENT" }));
  assert.equal((await detail(fx, fx.owner, pay.id)).form.amountMinor, 500_000);
});

test("the wrong kind is seen: the paper looks like another one, was changed on another tablet, or is half saved", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 10); await fx.shelf(fx.alsa, 1);
  // Opened from Stock in, but the picture is a sales slip.
  reads(paper("SLIP", [priced("Mango 25kg", 2, 1100)], { paper_no: "9", note: "kulang 1 sako" }));
  const t = await take(fx, fx.owner, "DELIVERY");
  assert.deepEqual([t.d.kind, t.d.looksLike, t.d.written!.note], ["DELIVERY", { kind: "SLIP", label: "Sales slip", who: null }, "kulang 1 sako"]);
  ok(await setKind(fx.storeId, fx.owner, t.id, { kind: "SLIP" }));
  const d = await detail(fx, fx.owner, t.id);
  assert.equal(d.looksLike, null);
  const send = (kind: string, locationId: string) => savePaper(fx.storeId, fx.owner, t.id, { form: { ...d.form, cash: "drawer" }, signatures: sig, kind, locationId });
  assert.match(msg(await send("DELIVERY", fx.s1.id)), /changed on another tablet/);
  assert.match(msg(await send("SLIP", fx.s2.id)), /changed on another tablet/);
  saved(await send("SLIP", fx.s1.id));
  assert.equal(await fx.onHand(fx.mango), 8, "a sale takes rice out; as a delivery it would have added it");
  // Half saved as damaged rice: the rest cannot become something else.
  await prisma.stockLevel.updateMany({ where: { storeId: fx.storeId, productId: fx.alsa.id }, data: { quantityReserved: 1 } });
  reads(paper("DAMAGE", [L("Mango 25kg", 1), L("Alsa 25kg", 1)], { why: "BASA" }));
  const half = await take(fx, fx.owner);
  assert.equal((await save(fx, fx.owner, half.id, { ...half.form, typedPacks: 2, typedLines: 2 })).ok, false);
  assert.match(msg(await setKind(fx.storeId, fx.owner, half.id, { kind: "MOVE" })), /Part of this paper is already saved/);
  assert.match(msg(await setKind(fx.storeId, fx.owner, half.id, { locationId: fx.s2.id })), /Part of this paper is already saved/);
});

test("the same paper photographed again days later, a resack or a pre-order made by hand, and rice that came in, not out", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 20);
  const old = daysAgo(6);
  const back = (id: string, n: number) => prisma.paperScan.update({ where: { id }, data: { savedAt: new Date(Date.now() - n * 86_400_000) } });
  // Walk-ins have no customer to compare, so only the paper itself can tell.
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 2, 1100, { pay: "cash" })], { date: old }));
  const a = await take(fx, fx.owner), form = { ...a.form, cash: "counted" as const };
  const first = saved(await save(fx, fx.owner, a.id, form));
  await back(a.id, 5);
  const b = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, b.id, form)).map((w) => [w.code, w.doc?.no]), [["SAME_PAPER", first.no]]);
  saved(await save(fx, fx.owner, b.id, { ...form, date: daysAgo(5) })); // another day is another page
  assert.equal(await fx.onHand(fx.mango), 16);

  const porter = await prisma.kargador.create({ data: { storeId: fx.storeId, name: "Totoy", homeLocationId: fx.s1.id } });
  const five = await prisma.product.create({ data: { storeId: fx.storeId, sku: `${run}-r5-${storeIds.length}`, name: "Mango 5kg", priceMinor: 24_000, costMinor: 21_000, stockBaseUnit: "g", stockBaseQuantity: 5000 } });
  const hand = ok(await new ResackService().resack(fx.storeId, fx.owner, { locationId: fx.s1.id, inputProductId: fx.mango.id, inputQty: 2, outputs: [{ productId: five.id, quantity: 10 }], kargadorId: porter.id, signatures: [{ signerKind: "KARGADOR", kargadorId: porter.id, imagePng: PNG }] }));
  reads(paper("RESACK", [L("Mango 25kg", 2, { side: "in" }), L("Mango 5kg", 10, { side: "out", unit: "pack" })]));
  const rs = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, rs.id, { ...rs.form, typedPacks: 12, typedLines: 2, kargadorId: porter.id })).map((w) => [w.code, w.doc?.no]), [["RECENT", hand.docNumber]]);
  // The app asks people to write this number on the paper, so it knows it when it sees it.
  reads({ ...paper("RESACK", [L("Mango 25kg", 2, { side: "in" })]), app_number: hand.docNumber });
  const known = ok(await newPaper(fx.storeId, fx.owner, { ...photo(), locationId: fx.s1.id }));
  assert.equal(ok(await readPaper(fx.storeId, fx.owner, known.id)).doc?.type, "RESACK");

  await fx.cust("Kuya Jun");
  reads(paper("ORDER", [L("Mango 25kg", 2)], { party: "Kuya Jun" }));
  const o1 = await take(fx, fx.owner), typed = { ...o1.form, typedPacks: 2, typedLines: 1 };
  saved(await save(fx, fx.owner, o1.id, typed));
  const o2 = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, o2.id, typed)).map((w) => w.code), ["RECENT"]);

  // The slip of a move, photographed at the store that got the rice (the reader knows the stores by name: Bahay Tindahan is S1, Bogs and Lucy S2).
  reads(paper("MOVE", [L("Mango 25kg", 3)], { to_store: "S2" }));
  const here = await take(fx, fx.owner);
  assert.deepEqual([here.d.written!.toHere, here.form.toLocationId], [true, null]);
  assert.deepEqual(warned(await save(fx, fx.owner, here.id, { ...here.form, typedPacks: 3, typedLines: 1, toLocationId: fx.s2.id })).map((w) => w.code), ["DIRECTION"]);
  ok(await setKind(fx.storeId, fx.owner, here.id, { locationId: fx.s2.id }));
  const sender = await detail(fx, fx.owner, here.id);
  assert.deepEqual([sender.written!.toHere, sender.form.toLocationId], [false, fx.s1.id], "at the store that sent it, where it went is filled in");
});

test("staff: stock at the app's cost, the owner is asked about the cost and what is owed", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Alsa 25kg", 10, 1150)], { party: "Mill", paper_no: "9" }));
  const t = await take(fx, fx.staff);
  assert.equal(t.d.check!.lines[0]!.priceMinor, undefined, "counter staff do not see the cost");
  // Even a changed copy of the form cannot set the cost.
  const form = { ...t.form, lines: t.form.lines.map((l) => ({ ...l, priceMinor: 1 })) };
  assert.match(msg(await save(fx, fx.staff, t.id, { ...form, makeOrder: true })), /Only the owner makes a supplier order/);
  const r = saved(await save(fx, fx.staff, t.id, form));
  assert.equal(r.asked, 2);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: fx.alsa.id } })).costMinor, 112_000, "unchanged");
  assert.deepEqual((await detail(fx, fx.staff, t.id)).asks, [], "not theirs to answer");
  assert.equal((await answerAsk(fx.storeId, fx.manager, t.id, "owe", true)).ok, false);
  assert.equal((await paperWaiting(fx.storeId, fx.owner)).asks, 2);
  const d = await detail(fx, fx.owner, t.id);
  assert.match(d.asks[0]!.text, /the paper says ₱1,150, the app says ₱1,120/);
  ok(await answerAsk(fx.storeId, fx.owner, t.id, d.asks[0]!.id, true));
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: fx.alsa.id } })).costMinor, 115_000);
  const [o1, o2] = await Promise.all([answerAsk(fx.storeId, fx.owner, t.id, "owe", true), answerAsk(fx.storeId, fx.owner, t.id, "owe", true)]);
  assert.ok(o1.ok && o2.ok, msg(o1) + msg(o2));
  assert.equal(await prisma.purchaseOrder.count({ where: { storeId: fx.storeId } }), 1, "tapped twice: one order");
  const paid = await new PurchaseOrderService().pay(fx.storeId, fx.owner.userId, { supplierId: fx.mill.id, amountMinor: 1_150_000 });
  assert.ok(paid.ok, "the delivery is now owed, so it can be paid: " + msg(paid));
  assert.equal(await fx.onHand(fx.alsa), 10, "answering adds no stock");
});

test("an open supplier order: its lines, its cost, and no more than was ordered", async () => {
  const fx = await fixture();
  const po = ok(await new PurchaseOrderService().create(fx.storeId, fx.owner.userId, { supplierId: fx.mill.id, locationId: fx.s1.id, lines: [{ productId: fx.mango.id, quantity: 40, unitCostMinor: 98_000 }] }));
  reads(paper("DELIVERY", [priced("Mango 25kg", 50, 1000)], { party: "Mill" }));
  const t = await take(fx, fx.manager);
  const setup = await paperSetup(fx.storeId, fx.manager, fx.s1.id);
  assert.deepEqual(setup.orders.map((o) => [o.docNumber, o.lines[0]!.left]), [[po.docNumber, 40]]);
  const form = { ...t.form, purchaseOrderId: po.id };
  assert.deepEqual(warned(await save(fx, fx.manager, t.id, form)).map((w) => [w.code, w.text]), [["EXTRA", `${po.docNumber} does not wait for 10 Mango 25kg. Save anyway records it as a Stock in of its own, and the owner is asked if you owe it.`]]);
  form.lines[0]!.got = 40;
  const r = saved(await save(fx, fx.manager, t.id, form));
  assert.equal(r.asked, 1, "cost differs; it is already on an order, so nothing about what is owed");
  assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "RECEIVED");
  const [q] = (await detail(fx, fx.owner, t.id)).asks;
  assert.match(q!.text, /the paper says ₱1,000, the order PO-\d+ says ₱980/);
  const twice = await Promise.all([answerAsk(fx.storeId, fx.owner, t.id, q!.id, true), answerAsk(fx.storeId, fx.owner, t.id, q!.id, true)]);
  assert.ok(twice.every((x) => x.ok));
  assert.equal(JSON.stringify(ok(await new PurchaseOrderService().balances(fx.storeId))).includes("4000000"), true, "what is owed follows the receipt: 40 x P1,000");
});

test("more than was ordered: the order takes what it waits for, the rest is a Stock in of its own that the owner is asked about", async () => {
  const fx = await fixture(), pos = new PurchaseOrderService();
  const po = ok(await pos.create(fx.storeId, fx.owner.userId, { supplierId: fx.mill.id, locationId: fx.s1.id, lines: [{ productId: fx.mango.id, quantity: 40, unitCostMinor: 100_000 }] }));
  reads(paper("DELIVERY", [priced("Mango 25kg", 50, 1000), priced("Alsa 25kg", 5, 1120)], { party: "Mill" }));
  const t = await take(fx, fx.manager);
  const none = warned(await save(fx, fx.manager, t.id, t.form));
  assert.deepEqual(none.map((w) => w.code), ["OPEN_ORDER"]);
  assert.equal(none[0]!.text, `${po.docNumber} from Mill still waits for 40 Mango 25kg. If this is that delivery, go back and choose the order, so what you owe stays right.`);
  const form = { ...t.form, purchaseOrderId: po.id };
  const r = saved(await save(fx, fx.manager, t.id, form, ["EXTRA"]));
  assert.deepEqual([r.docs.length, await fx.onHand(fx.mango), await fx.onHand(fx.alsa)], [2, 50, 5]);
  assert.equal((await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status, "RECEIVED");
  const asks = (await detail(fx, fx.owner, t.id)).asks;
  assert.deepEqual(asks.map((a) => a.text), ["Add the extra 10 Mango 25kg, 5 Alsa 25kg from Mill to what you owe? At the paper's prices it is ₱15,600."]);
  ok(await answerAsk(fx.storeId, fx.owner, t.id, "owe", true));
  const owed = await prisma.purchaseOrder.findFirstOrThrow({ where: { storeId: fx.storeId, id: { not: po.id } }, include: { lines: true } });
  assert.deepEqual(owed.lines.map((l) => l.quantity).sort(), [10, 5]);
  // All of it goes back together, also the order that was made for the extra.
  ok(await undoPaper(fx.storeId, fx.owner, t.id));
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.alsa)], [0, 0]);
  assert.deepEqual((await prisma.purchaseOrder.findMany({ where: { storeId: fx.storeId }, orderBy: { createdAt: "asc" } })).map((o) => o.status), ["OPEN", "CANCELLED"]);
  // A save that was cut off after its first Stock in splits the same way again.
  const again = await take(fx, fx.manager), f2 = { ...again.form, purchaseOrderId: po.id };
  saved(await save(fx, fx.manager, again.id, f2, ["EXTRA"]));
  const docs = (await prisma.paperScan.findUniqueOrThrow({ where: { id: again.id } })).docs as { n: number }[];
  await prisma.stockIn.update({ where: { id: (docs[1] as unknown as { id: string }).id }, data: { undoneAt: new Date(), paperKey: null } });
  await fx.shelf(fx.mango, 40); await fx.shelf(fx.alsa, 0);
  await prisma.paperScan.update({ where: { id: again.id }, data: { status: "WAITING", docs: [] , savingAt: new Date(Date.now() - 600_000) } });
  assert.equal(saved(await save(fx, fx.manager, again.id, f2)).docs.length, 2);
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.alsa)], [50, 5]);
  // An order that waits for nothing on the paper, one of another supplier, and one that is cancelled.
  reads(paper("DELIVERY", [priced("Perfect Blue 25kg", 3, 1200)], { party: "Mill" }));
  const b = await take(fx, fx.manager);
  assert.match(msg(await save(fx, fx.manager, b.id, { ...b.form, purchaseOrderId: po.id })), /does not wait for any rice on this paper/);
  const dealer = await prisma.supplier.create({ data: { storeId: fx.storeId, name: "Dealer" } });
  const wrong = ok(await pos.create(fx.storeId, fx.owner.userId, { supplierId: dealer.id, locationId: fx.s1.id, lines: [{ productId: fx.blue.id, quantity: 3, unitCostMinor: 120_000 }] }));
  assert.deepEqual(warned(await save(fx, fx.manager, b.id, { ...b.form, purchaseOrderId: wrong.id })).map((w) => w.code), ["OTHER_ORDER"]);
  ok(await pos.cancel(fx.storeId, fx.owner.userId, wrong.id));
  assert.match(msg(await save(fx, fx.manager, b.id, { ...b.form, purchaseOrderId: wrong.id })), /was cancelled\. Choose another order/);
});

test("a delivery already in the app by another way: a truck typed by hand, rice moved here, and more sacks than the paper says", async () => {
  const fx = await fixture();
  await fx.shelf(fx.alsa, 10, fx.s2);
  ok(await new TruckService().finish(fx.storeId, fx.owner, {
    locationId: fx.s1.id, unloadLocationId: fx.s1.id, supplierName: "Mill", lines: [{ productId: fx.mango.id, good: 10 }], preorders: [], signatures: sig,
    shelves: [{ locationId: fx.s1.id, productId: fx.mango.id, quantity: 6 }, { locationId: fx.s2.id, productId: fx.mango.id, quantity: 4 }],
  }) as never);
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  const w = warned(await save(fx, fx.owner, t.id, t.form));
  assert.deepEqual(w.map((x) => x.code), ["RECENT"]);
  assert.match(w[0]!.text, /^10 Mango 25kg already came with a truck/);
  // The Truck arrived button asks the same, because that screen does not know the paper.
  const truck = ok(await truckLines(fx.storeId, fx.owner, t.id, t.form)) as { warnings: { code: string }[] };
  assert.deepEqual(truck.warnings.map((x) => x.code), ["RECENT"]);
  assert.equal((ok(await truckLines(fx.storeId, fx.owner, t.id, t.form, ["RECENT"])) as TruckPaper).lines[0]!.good, 10);
  ok(await new TransferFlowService().moveNow(fx.storeId, fx.owner, { productId: fx.alsa.id, fromLocationId: fx.s2.id, toLocationId: fx.s1.id, quantity: 7 }));
  reads(paper("DELIVERY", [priced("Alsa 25kg", 7, 1120)], { party: "Mill" }));
  const a = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, a.id, a.form)).map((x) => [x.code, x.text.split(". If")[0]!.replace(/ on .+ \(/, " (").replace(/\(.+\)/, "()")]), [["MOVED", "7 Alsa 25kg came here from Bahay Tindahan ()"]]);
  const more = settled(a.form);
  more.lines[0]!.got = 70;
  assert.match(warned(await save(fx, fx.owner, a.id, more)).find((x) => x.code === "MORE")!.text, /70 Alsa 25kg, the paper says 7/);
  // And the other way: the other store took it in as a delivery, now the slip that sent it.
  reads(paper("DELIVERY", [priced("Perfect Blue 25kg", 4, 1200)], { party: "Mill" }));
  const blue = await take(fx, fx.owner, "DELIVERY", fx.s2);
  saved(await save(fx, fx.owner, blue.id, blue.form));
  await fx.shelf(fx.blue, 9);
  reads(paper("MOVE", [L("Perfect Blue 25kg", 4)]));
  const m = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, m.id, { ...m.form, typedPacks: 4, typedLines: 1, toLocationId: fx.s2.id })).map((x) => x.code), ["MOVED"]);
});

test("a free sack on the receipt has the price 0; an empty price is asked for", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000), L("Mango 25kg", 1)], { party: "Mill" }));
  const t = await take(fx, fx.owner), form = settled(t.form, { makeOrder: true });
  form.lines[0]!.priceMinor = null; form.lines[1]!.priceMinor = null;
  assert.match(msg(await save(fx, fx.owner, t.id, form)), /Type the price of every rice/);
  form.lines[0]!.priceMinor = 110_000; form.lines[1]!.priceMinor = 0;
  saved(await save(fx, fx.owner, t.id, form, ["BELOW_COST"]));
  assert.equal(await fx.onHand(fx.mango), 11);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: fx.mango.id } })).costMinor, 100_000, "11 sacks for the price of 10");
});

test("a new supplier: on the list when the owner saves, asked when staff save, never twice, and a name like it is shown first", async () => {
  const fx = await fixture(), list = async () => (await prisma.supplier.findMany({ where: { storeId: fx.storeId }, orderBy: { name: "asc" }, select: { name: true } })).map((s) => s.name);
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Golden Grain Trading", paper_no: "1" }));
  const a = await take(fx, fx.owner);
  assert.deepEqual([a.form.supplierId, a.d.written!.like], [null, []]);
  saved(await save(fx, fx.owner, a.id, a.form));
  assert.deepEqual(await list(), ["Golden Grain Trading", "Mill"], "also with no supplier order");
  const kept = await prisma.paperScan.findUniqueOrThrow({ where: { id: a.id } });
  assert.equal(kept.supplierId, (await prisma.supplier.findFirstOrThrow({ where: { storeId: fx.storeId, name: "Golden Grain Trading" } })).id);

  // Almost the same name: shown to choose, and asked about before a second one is made.
  reads(paper("DELIVERY", [priced("Alsa 25kg", 5, 1120)], { party: "Golden Grains Trdg", paper_no: "2" }));
  const b = await take(fx, fx.owner);
  assert.deepEqual(b.d.written!.like, [kept.supplierId]);
  const [w] = warned(await save(fx, fx.owner, b.id, b.form));
  assert.deepEqual([w!.code, /Golden Grain Trading is/.test(w!.text)], ["NEW_SUPPLIER", true], w!.text);
  // Typed by hand with small letters: it is the one on the list.
  saved(await save(fx, fx.owner, b.id, { ...b.form, supplierName: "golden grain trading", makeOrder: true }));
  assert.equal((await list()).length, 2);

  // Staff: the owner is asked, and a Yes to what is owed puts the supplier on the list as well.
  reads(paper("DELIVERY", [priced("Perfect Blue 25kg", 5, 1200)], { party: "San Jose Rice", paper_no: "3" }));
  const c = await take(fx, fx.staff);
  assert.equal(saved(await save(fx, fx.staff, c.id, c.form)).asked, 2);
  assert.equal((await list()).length, 2, "not before the owner says Yes");
  assert.deepEqual((await detail(fx, fx.owner, c.id)).asks.map((x) => x.id), ["supplier", "owe"]);
  ok(await answerAsk(fx.storeId, fx.owner, c.id, "owe", true));
  assert.deepEqual((await detail(fx, fx.owner, c.id)).asks.map((x) => x.state), ["yes", "yes"]);
  assert.deepEqual(await list(), ["Golden Grain Trading", "Mill", "San Jose Rice"]);
  reads(paper("DELIVERY", [priced("Perfect Blue 25kg", 7, 1200)], { party: "Lucky Mill", paper_no: "4" }));
  const d = await take(fx, fx.manager);
  saved(await save(fx, fx.manager, d.id, d.form, ["RECENT", "NEW_SUPPLIER"]));
  ok(await answerAsk(fx.storeId, fx.owner, d.id, "supplier", true));
  ok(await answerAsk(fx.storeId, fx.owner, d.id, "owe", false));
  assert.equal((await list()).includes("Lucky Mill"), true);
});

test("a rice the app does not have: added from the paper, then received with its cost; staff's waits for the owner's check", async () => {
  const fx = await fixture(), benta = new BentaService();
  reads(paper("DELIVERY", [priced("Sweet Pandan 25kg", 10, 1200)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  assert.deepEqual([t.form.lines[0]!.productId, t.d.check!.lines[0]!.why.includes("NAME")], [null, true]);
  const item = { soldAs: "SACK", gramsPerSack: 25_000, openingQty: 0, noOpeningStock: true, locationId: fx.s1.id, via: "PAPER" };
  const made = ok(await benta.manualItem(fx.storeId, fx.owner, { ...item, name: "Sweet Pandan 25kg", priceMinor: 125_000, costMinor: 120_000 }));
  assert.match(msg(await benta.manualItem(fx.storeId, fx.owner, { ...item, name: "sweet pandan 25KG", priceMinor: 125_000, costMinor: 120_000 })), /already exists/);
  assert.equal((await paperSetup(fx.storeId, fx.owner, fx.s1.id)).products.some((p) => p.id === made.productId), true);
  const form = settled(t.form, { makeOrder: true }); form.lines[0]!.productId = made.productId;
  assert.equal(saved(await save(fx, fx.owner, t.id, form)).asked, 0, "its price was typed just now");
  assert.equal(await fx.onHand({ id: made.productId }), 10);
  const p = await prisma.product.findUniqueOrThrow({ where: { id: made.productId } });
  assert.deepEqual([p.costMinor, p.priceMinor, p.addedVia, p.addedAtId, p.reviewStatus], [120_000, 125_000, "PAPER", fx.s1.id, "ACTIVE"]);
  assert.equal(await prisma.voiceWord.count({ where: { storeId: fx.storeId } }), 0, "its own name is not offered as another name");

  reads(paper("DELIVERY", [priced("Buco Pandan 5kg", 10, 200)], { party: "Mill" }));
  const s = await take(fx, fx.staff);
  const two = ok(await benta.manualItem(fx.storeId, fx.staff, { ...item, gramsPerSack: 5_000, name: "Buco Pandan 5kg", priceMinor: 21_000, costMinor: 0 }));
  const f = settled(s.form); f.lines[0]!.productId = two.productId;
  saved(await save(fx, fx.staff, s.id, f));
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: two.productId } })).reviewStatus, "FOR_REVIEW");
  const asks = (await detail(fx, fx.owner, s.id)).asks;
  assert.match(asks[0]!.text, /the paper says ₱200, the app says no cost yet/);
  ok(await answerAsk(fx.storeId, fx.owner, s.id, asks[0]!.id, true));
  assert.deepEqual((await detail(fx, fx.owner, s.id)).asks.map((x) => x.id.split("-")[0]), ["cost", "owe"], "₱210 already gives a profit, so nothing more is asked");
});

test("a new cost on the paper: the owner is asked for the selling price, and an undo puts both back", async () => {
  // The same profit as before; the owner's usual ₱50 and ₱10 when there was none.
  assert.deepEqual([offerPrice(25, 100_000, 105_000, 110_000), offerPrice(25, 0, 100_050, 90_000), offerPrice(5, 26_000, 25_000, 26_000), offerPrice(50, 0, 200_000, 0)], [115_000, 105_100, 26_000, null]);
  const fx = await fixture(), rice = (p: { id: string }) => prisma.product.findUniqueOrThrow({ where: { id: p.id } });
  await prisma.locationPrice.create({ data: { storeId: fx.storeId, productId: fx.mango.id, warehouseId: fx.s2.id, priceMinor: 112_000 } });
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1120), priced("Alsa 25kg", 5, 1120)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  const w = warned(await save(fx, fx.owner, t.id, settled(t.form)));
  assert.match(w[0]!.text, /Mango 25kg costs ₱1,120, sells at ₱1,100\. After you save, the app asks for the new selling price/);
  const r = saved(await save(fx, fx.owner, t.id, settled(t.form), ["BELOW_COST"]));
  assert.equal(r.asked, 1, "Alsa's cost is the same, so nothing is asked about it");
  const [q] = (await detail(fx, fx.owner, t.id)).asks as unknown as { id: string; text: string; offerMinor: number }[];
  assert.equal(q!.text, "Mango 25kg now costs ₱1,120 (before: ₱1,000). It sells at ₱1,100, so there is no profit. Change the selling price? Bahay Tindahan has its own price, which stays the same.");
  assert.equal(q!.offerMinor, 122_000);
  assert.equal((await answerAsk(fx.storeId, fx.manager, t.id, q!.id, true)).ok, false, "the main price is the owner's");
  assert.match(msg(await answerAsk(fx.storeId, fx.owner, t.id, q!.id, true, { priceMinor: -5 })), /Type the new selling price/);
  ok(await answerAsk(fx.storeId, fx.owner, t.id, q!.id, true, { priceMinor: 119_000 }));
  ok(await answerAsk(fx.storeId, fx.owner, t.id, q!.id, true, { priceMinor: 150_000 })); // tapped twice
  assert.deepEqual([(await rice(fx.mango)).costMinor, (await rice(fx.mango)).priceMinor], [112_000, 119_000]);
  assert.equal((await prisma.locationPrice.findFirstOrThrow({ where: { storeId: fx.storeId } })).priceMinor, 112_000);
  const log = await prisma.priceHistory.findFirstOrThrow({ where: { storeId: fx.storeId, field: "PRICE" } });
  assert.deepEqual([log.oldMinor, log.newMinor, log.reason, log.changedById], [110_000, 119_000, `${r.no} (photo)`, fx.owner.userId]);
  ok(await undoPaper(fx.storeId, fx.owner, t.id));
  assert.deepEqual([(await rice(fx.mango)).costMinor, (await rice(fx.mango)).priceMinor], [100_000, 110_000]);

  // Saved by staff: first the cost, then its price. No to the price leaves it, and an undo takes the cost back.
  reads(paper("DELIVERY", [priced("Mango 25kg", 6, 1050)], { party: "Mill" }));
  const s = await take(fx, fx.staff);
  saved(await save(fx, fx.staff, s.id, settled(s.form)));
  assert.deepEqual((await detail(fx, fx.owner, s.id)).asks.map((x) => x.id.split("-")[0]), ["cost", "owe"]);
  ok(await answerAsk(fx.storeId, fx.owner, s.id, `cost-${fx.mango.id}`, true));
  const after = (await detail(fx, fx.owner, s.id)).asks;
  assert.match(after[2]!.text, /now costs ₱1,050 \(before: ₱1,000\)\. It sells at ₱1,100\. Change/);
  ok(await answerAsk(fx.storeId, fx.owner, s.id, after[2]!.id, false));
  assert.deepEqual([(await rice(fx.mango)).costMinor, (await rice(fx.mango)).priceMinor], [105_000, 110_000]);
  ok(await undoPaper(fx.storeId, fx.owner, s.id));
  assert.equal((await rice(fx.mango)).costMinor, 100_000);

  // A second delivery came at the same new cost: undoing the first leaves the cost where it is.
  const twice: string[] = [];
  for (const n of [7, 9]) {
    reads(paper("DELIVERY", [priced("Mango 25kg", n, 1060)], { party: "Mill" }));
    const d = await take(fx, fx.owner);
    saved(await save(fx, fx.owner, d.id, settled(d.form), ["SAME_LINES", "RECENT"]));
    twice.push(d.id);
  }
  ok(await undoPaper(fx.storeId, fx.owner, twice[0]!));
  assert.equal((await rice(fx.mango)).costMinor, 106_000);

  // Received on a supplier order at another cost: the order's cost was used, so No to the paper's cost still asks about the price.
  const po = ok(await new PurchaseOrderService().create(fx.storeId, fx.owner.userId, { supplierId: fx.mill.id, locationId: fx.s1.id, lines: [{ productId: fx.blue.id, quantity: 8, unitCostMinor: 125_000 }] }));
  reads(paper("DELIVERY", [priced("Perfect Blue 25kg", 8, 1260)], { party: "Mill" }));
  const b = await take(fx, fx.owner);
  saved(await save(fx, fx.owner, b.id, settled(b.form, { purchaseOrderId: po.id })));
  assert.deepEqual((await detail(fx, fx.owner, b.id)).asks.map((x) => x.id.split("-")[0]), ["cost"]);
  ok(await answerAsk(fx.storeId, fx.owner, b.id, `cost-${fx.blue.id}`, false));
  assert.match((await detail(fx, fx.owner, b.id)).asks[1]!.text, /now costs ₱1,250 \(before: ₱1,200\)/);
});

test("a question answered late: a newer cost or price is never replaced by an old paper's", async () => {
  const fx = await fixture();
  const cost = async () => (await prisma.product.findUniqueOrThrow({ where: { id: fx.mango.id } })).costMinor;
  const by = async (who: Actor, price: number, n: number) => {
    reads(paper("DELIVERY", [priced("Mango 25kg", n, price)], { party: "Mill" }));
    const t = await take(fx, who);
    saved(await save(fx, who, t.id, t.form, ["SAME_LINES", "BELOW_COST"]));
    return t.id;
  };
  const old = await by(fx.staff, 1010, 3);
  const newer = await by(fx.owner, 1030, 4);
  assert.equal(await cost(), 103_000);
  const q = (await detail(fx, fx.owner, old)).asks.find((a) => a.id.startsWith("cost-"))!;
  assert.match(msg(await answerAsk(fx.storeId, fx.owner, old, q.id, true)), /the cost was changed to ₱1,030 on .+, after this paper\. Tap No to keep it/);
  assert.equal(await cost(), 103_000);
  ok(await answerAsk(fx.storeId, fx.owner, old, q.id, false));
  // The price question of a paper, after the price was changed by hand.
  const price = (await detail(fx, fx.owner, newer)).asks.find((a) => a.id.startsWith("price-"))!;
  await prisma.product.update({ where: { id: fx.mango.id }, data: { priceMinor: 125_000 } });
  assert.match(msg(await answerAsk(fx.storeId, fx.owner, newer, price.id, true)), /Mango 25kg changed after this question\. It now costs ₱1,030 and sells at ₱1,250/);
  // Two staff papers, answered in the wrong order: the later paper's cost stands.
  const one = await by(fx.staff, 1040, 5), two = await by(fx.staff, 1060, 6);
  const ask = async (id: string) => (await detail(fx, fx.owner, id)).asks.find((a) => a.id.startsWith("cost-"))!.id;
  ok(await answerAsk(fx.storeId, fx.owner, two, await ask(two), true));
  assert.equal((await answerAsk(fx.storeId, fx.owner, one, await ask(one), true)).ok, false);
  assert.equal(await cost(), 106_000);
});

test("a new supplier name that is one on the list, written another way: the owner says which, and the papers follow", async () => {
  const fx = await fixture();
  const golden = await prisma.supplier.create({ data: { storeId: fx.storeId, name: "Golden Harvest" } });
  reads(paper("DELIVERY", [priced("Mango 25kg", 3, 1000)], { party: "Golden Harvst" }));
  const t = await take(fx, fx.staff);
  const form = { ...t.form, supplierId: null, supplierName: "Golden Harvst" };
  const r = saved(await save(fx, fx.staff, t.id, form, ["NEW_SUPPLIER"]));
  const asks = async () => (await detail(fx, fx.owner, t.id)).asks as unknown as { id: string; text: string; state: string; like?: { id: string; name: string }[]; chosenName?: string }[];
  assert.deepEqual((await asks())[0]!.like, [{ id: golden.id, name: "Golden Harvest" }]);
  assert.equal((await answerAsk(fx.storeId, fx.owner, t.id, "supplier", true, { supplierId: "nobody" })).ok, false);
  ok(await answerAsk(fx.storeId, fx.owner, t.id, "supplier", true, { supplierId: golden.id }));
  assert.equal(await prisma.supplier.count({ where: { storeId: fx.storeId } }), 2, "no second Golden Harvest");
  assert.equal((await prisma.stockIn.findUniqueOrThrow({ where: { id: r.docs[0]!.id } })).supplierName, "Golden Harvest");
  const after = await asks();
  assert.deepEqual([after[0]!.state, after[0]!.chosenName], ["yes", "Golden Harvest"]);
  assert.match(after.find((a) => a.id === "owe")!.text, /^Add this delivery from Golden Harvest to what you owe\?/);
  ok(await answerAsk(fx.storeId, fx.owner, t.id, "owe", true));
  assert.equal((await prisma.purchaseOrder.findFirstOrThrow({ where: { storeId: fx.storeId } })).supplierId, golden.id);
});

test("Undo this paper: the same day, only while the rice is there; the order and the cost go back", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1050)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  saved(await save(fx, fx.owner, t.id, { ...t.form, makeOrder: true }));
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: fx.mango.id } })).costMinor, 105_000);
  assert.equal((await undoPaper(fx.storeId, fx.staff, t.id)).ok, false, "counter staff cannot undo");
  assert.equal((await undoPaper(fx.storeId, fx.other, t.id)).ok, false, "another store's manager cannot");
  await fx.shelf(fx.mango, 4); // six were sold
  assert.match(msg(await undoPaper(fx.storeId, fx.owner, t.id)), /Only 4 of the 10/);
  await fx.shelf(fx.mango, 10);
  assert.equal((await detail(fx, fx.owner, t.id)).canUndo, true);
  ok(await undoPaper(fx.storeId, fx.owner, t.id));
  ok(await undoPaper(fx.storeId, fx.owner, t.id));
  assert.equal(await fx.onHand(fx.mango), 0);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: fx.mango.id } })).costMinor, 100_000);
  assert.equal((await prisma.purchaseOrder.findFirstOrThrow({ where: { storeId: fx.storeId } })).status, "CANCELLED");
  // The same receipt may be entered again after an undo.
  const again = await take(fx, fx.owner);
  saved(await save(fx, fx.owner, again.id, again.form));
});

test("Stock in by hand has the same undo, not on another day and not after a count", async () => {
  const fx = await fixture("off", null);
  const benta = new BentaService();
  const mk = async () => ok(await benta.stockIn(fx.storeId, fx.manager, { locationId: fx.s1.id, lines: [{ productId: fx.mango.id, quantity: 5 }], signatures: sig }));
  const a = await mk();
  assert.equal((await benta.undoStockIn(fx.storeId, fx.staff, a.id)).ok, false);
  ok(await benta.undoStockIn(fx.storeId, fx.manager, a.id));
  assert.match(msg(await benta.undoStockIn(fx.storeId, fx.manager, a.id)), /already undone/);
  assert.equal(await fx.onHand(fx.mango), 0);
  const b = await mk();
  await prisma.stockIn.update({ where: { id: b.id }, data: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
  assert.match(msg(await benta.undoStockIn(fx.storeId, fx.manager, b.id)), /another day/);
  const c = await mk(), counts = new CountService();
  const cnt = ok(await counts.start(fx.storeId, fx.manager, { locationId: fx.s1.id, productIds: [fx.mango.id] }));
  ok(await counts.record(fx.storeId, fx.manager, cnt.id, [{ productId: fx.mango.id, counted: 10 }]));
  ok(await counts.submit(fx.storeId, fx.manager, cnt.id, sig));
  assert.match(msg(await benta.undoStockIn(fx.storeId, fx.manager, c.id)), /was counted after/);
});

test("a delivery that is split goes to Truck arrived and files the paper once", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill", paper_no: "T1" }));
  const t = await take(fx, fx.owner);
  assert.equal((await truckLines(fx.storeId, fx.staff, t.id, t.form)).ok, false, "not for counter staff");
  const lines = ok(await truckLines(fx.storeId, fx.owner, t.id, t.form)) as TruckPaper;
  assert.deepEqual(lines.lines.map((l) => l.good), [10]);
  const go = () => saveWithTruck(fx.storeId, fx.owner, t.id, () => new TruckService().finish(fx.storeId, fx.owner, {
    locationId: fx.s1.id, unloadLocationId: fx.s1.id, supplierName: "Mill", lines: [{ productId: fx.mango.id, good: 10 }], preorders: [], signatures: sig,
    shelves: [{ locationId: fx.s1.id, productId: fx.mango.id, quantity: 6 }, { locationId: fx.s2.id, productId: fx.mango.id, quantity: 4 }],
  }) as never);
  const both = await Promise.all([go(), go()]);
  assert.equal(both.filter((r) => r.ok).length, 1, both.map(msg).join());
  assert.deepEqual([await fx.onHand(fx.mango, fx.s1), await fx.onHand(fx.mango, fx.s2)], [6, 4]);
  assert.match((await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id } })).documentNo!, /^TRK/);
  assert.match(msg(await undoPaper(fx.storeId, fx.owner, t.id)), /Truck arrived/);
});

test("already typed in by hand: a Stock in, a move, a write-off and a sale made on their own screens are seen too", async () => {
  const fx = await fixture(), benta = new BentaService();
  ok(await benta.stockIn(fx.storeId, fx.owner, { locationId: fx.s1.id, lines: [{ productId: fx.mango.id, quantity: 10 }], signatures: sig }));
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill" }));
  const d = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, d.id, d.form)).map((w) => w.code), ["RECENT"]);
  ok(await new TransferFlowService().moveNow(fx.storeId, fx.owner, { productId: fx.mango.id, fromLocationId: fx.s1.id, toLocationId: fx.s2.id, quantity: 2 }));
  reads(paper("MOVE", [L("Mango 25kg", 2)]));
  const m = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, m.id, { ...m.form, typedPacks: 2, typedLines: 1, toLocationId: fx.s2.id })).map((w) => w.code), ["RECENT"]);
  ok(await new CountService().writeOff(fx.storeId, fx.owner, { locationId: fx.s1.id, productId: fx.mango.id, quantity: 1, reason: "BASA", signatures: sig }));
  reads(paper("DAMAGE", [L("Mango 25kg", 1)], { why: "BASA" }));
  const w = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, w.id, { ...w.form, typedPacks: 1, typedLines: 1 })).map((x) => x.code), ["RECENT"]);
  const nena = await fx.cust("Aling Nena");
  ok(await benta.sell(fx.storeId, fx.owner, { idempotencyKey: `${run}-hand-sale`, locationId: fx.s1.id, customerId: nena.id, lines: [{ productId: fx.mango.id, quantity: 2 }], payment: { method: "cash", tenderedMinor: 220_000 }, signatures: sig } as BentaInput));
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 2, 1100, { customer: "Aling Nena", pay: "cash" })]));
  const n = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, n.id, { ...n.form, cash: "drawer" })).map((x) => x.code), ["SAME_SALE"]);
});

// ───────────── step 2: counts, moves, resack, damage ─────────────

test("a count sheet: compared with the stock at the time counted, a blank box is not zero, then finished as usual", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 20); await fx.shelf(fx.alsa, 7); await fx.shelf(fx.blue, 3);
  const hourAgo = new Date(Date.now() - 3_600_000);
  // Five Mango were sold after the count, before the photo.
  await prisma.stockLevel.updateMany({ where: { storeId: fx.storeId, productId: fx.mango.id }, data: { quantityOnHand: 15 } });
  await prisma.stockMovement.create({ data: { storeId: fx.storeId, productId: fx.mango.id, warehouseId: fx.s1.id, delta: -5, type: "CONSUME", balanceAfter: 15 } });
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hour12: false }).format(hourAgo);
  reads(paper("COUNT", [L("Mango 25kg", 20), L("Alsa 25kg", null), L("Perfect Blue 25kg", 0)], { date: manilaDate(hourAgo), time }));
  const t = await take(fx, fx.stock);
  assert.deepEqual(t.d.check!.lines.map((l) => l.state), ["yellow", "blank", "yellow"]);
  assert.match(msg(await save(fx, fx.stock, t.id, { ...t.form, time: "" })), /What time was this counted/);
  assert.match(msg(await save(fx, fx.stock, t.id, t.form)), /Type all the numbers/);
  assert.match(msg(await save(fx, fx.stock, t.id, { ...t.form, typedPacks: 21, typedLines: 2 })), /do not match/);
  const r = saved(await save(fx, fx.stock, t.id, { ...t.form, typedPacks: 20, typedLines: 2 }));
  assert.equal(r.next, "COUNT");
  const c = await prisma.stockCount.findFirstOrThrow({ where: { storeId: fx.storeId }, include: { lines: true } });
  assert.equal(c.status, "OPEN", "finished on the Count screen, as usual");
  assert.deepEqual(c.lines.map((l) => [l.productId === fx.mango.id ? "mango" : "blue", l.expectedQty, l.countedQty]).sort(), [["blue", 3, 0], ["mango", 20, 20]]);
  const counts = new CountService();
  ok(await counts.setReasons(fx.storeId, fx.stock, c.id, [{ productId: fx.blue.id, reason: "UNKNOWN" }]));
  const done = await counts.submit(fx.storeId, fx.stock, c.id, sig);
  assert.ok(done.ok, msg(done));
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.alsa), await fx.onHand(fx.blue)], [15, 7, 0]);
});

test("a second count sheet adds its rice to the open count", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 5); await fx.shelf(fx.alsa, 5);
  for (const name of ["Mango 25kg", "Alsa 25kg"]) {
    reads(paper("COUNT", [L(name, 5)], { time: "00:01" }));
    const t = await take(fx, fx.manager);
    saved(await save(fx, fx.manager, t.id, { ...t.form, typedPacks: 5, typedLines: 1 }));
  }
  const all = await prisma.stockCount.findMany({ where: { storeId: fx.storeId }, include: { lines: true } });
  assert.deepEqual(all.map((c) => c.lines.length), [2]);
});

test("two sheets in one count: a number that is there already is shown, and an undo takes out only its own sheet", async () => {
  const fx = await fixture(), counts = new CountService();
  await fx.shelf(fx.mango, 9); await fx.shelf(fx.alsa, 5); await fx.shelf(fx.blue, 4);
  const sheet = async (who: Actor, name: string, n: number, accept: string[] = []) => {
    reads(paper("COUNT", [L(name, n)], { time: "00:01" }));
    const t = await take(fx, who);
    return { id: t.id, r: await save(fx, who, t.id, { ...t.form, typedPacks: n, typedLines: 1 }, accept) };
  };
  const a = await sheet(fx.manager, "Mango 25kg", 5);
  const no = saved(a.r).no;
  const b = await sheet(fx.manager, "Alsa 25kg", 5);
  saved(b.r);
  const pile = warned((await sheet(fx.manager, "Mango 25kg", 4)).r);
  assert.deepEqual(pile.map((w) => w.code), ["COUNT_AGAIN"]);
  assert.match(pile[0]!.text, new RegExp(`Your open count ${no} already has a number for Mango 25kg \\(5\\)\\. This sheet takes its place`));
  const two = warned((await sheet(fx.owner, "Mango 25kg", 9)).r);
  assert.deepEqual(two.map((w) => w.code), ["COUNT_OPEN"]);
  assert.match(two[0]!.text, /^Ana has an open count here with the same rice/);
  const of = async () => (await prisma.stockCount.findFirstOrThrow({ where: { storeId: fx.storeId, docNumber: no }, include: { lines: { orderBy: { product: { name: "asc" } } } } }));
  // The first sheet started the count, but the second one is in it too.
  ok(await undoPaper(fx.storeId, fx.manager, a.id));
  assert.deepEqual([(await of()).status, (await of()).lines.map((l) => l.countedQty)], ["OPEN", [5, null]]);
  const c = await sheet(fx.manager, "Mango 25kg", 8);
  saved(c.r);
  ok(await counts.record(fx.storeId, fx.manager, (await of()).id, [{ productId: fx.mango.id, counted: 9 }]));
  ok(await undoPaper(fx.storeId, fx.manager, c.id));
  assert.deepEqual((await of()).lines.map((l) => l.countedQty), [5, 9], "typed again by hand since: it stays");
  // Finished: the stock was corrected with it, so there is nothing to take out.
  ok(await counts.submit(fx.storeId, fx.manager, (await of()).id, sig));
  assert.match(msg(await undoPaper(fx.storeId, fx.manager, b.id)), new RegExp(`${no} is already finished, so the stock was corrected with it`));
  // A sheet alone in the count it started: the count goes with it.
  const alone = await sheet(fx.manager, "Perfect Blue 25kg", 3);
  const own = saved(alone.r).no;
  ok(await undoPaper(fx.storeId, fx.manager, alone.id));
  assert.equal((await prisma.stockCount.findFirstOrThrow({ where: { storeId: fx.storeId, docNumber: own } })).status, "CANCELLED");
});

test("an undo looks at what is really there: taken back by hand already, picked up already, and never a silent No", async () => {
  const fx = await fixture(), flow = new TransferFlowService();
  await fx.shelf(fx.mango, 10); await fx.shelf(fx.alsa, 10);
  reads(paper("MOVE", [L("Mango 25kg", 4), L("Alsa 25kg", 3)]));
  const t = await take(fx, fx.manager);
  const r = saved(await save(fx, fx.manager, t.id, { ...t.form, typedPacks: 7, typedLines: 2, toLocationId: fx.s2.id }));
  ok(await flow.undoMove(fx.storeId, fx.manager, r.docs[1]!.id));
  await fx.shelf(fx.mango, 1, fx.s2); // three of the four were sold there
  assert.equal((await undoPaper(fx.storeId, fx.manager, t.id)).ok, false);
  assert.equal((await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id } })).undoneAt, null, "not marked as undone while the rice is still moved");
  await fx.shelf(fx.mango, 4, fx.s2);
  ok(await undoPaper(fx.storeId, fx.manager, t.id));
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.alsa)], [10, 10]);
  await fx.cust("Kuya Jun");
  reads(paper("ORDER", [L("Mango 25kg", 2)], { party: "Kuya Jun" }));
  const o = await take(fx, fx.manager);
  const no = saved(await save(fx, fx.manager, o.id, { ...o.form, typedPacks: 2, typedLines: 1 })).docs[0]!;
  await prisma.order.update({ where: { id: no.id }, data: { status: "COMPLETED" } });
  assert.match(msg(await undoPaper(fx.storeId, fx.manager, o.id)), new RegExp(`${no.no} was already picked up and paid\\. Refund it in Orders`));
  await prisma.order.update({ where: { id: no.id }, data: { status: "CANCELLED" } });
  ok(await undoPaper(fx.storeId, fx.manager, o.id));
});

test("Correct it and save again: an undone paper waits again with its lines, and so does one that was filed by mistake", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 10, 1000)], { party: "Mill", paper_no: "88" }));
  const t = await take(fx, fx.owner);
  assert.match(msg(await checkOnceMore(fx.storeId, fx.owner, t.id)), /Undo this paper first/);
  const first = saved(await save(fx, fx.owner, t.id, t.form));
  assert.match(msg(await checkOnceMore(fx.storeId, fx.owner, t.id)), /Undo this paper first/);
  ok(await undoPaper(fx.storeId, fx.owner, t.id));
  assert.equal((await checkOnceMore(fx.storeId, fx.other, t.id)).ok, false, "not for another store");
  const readsNow = asked;
  const [x, y] = [ok(await checkOnceMore(fx.storeId, fx.owner, t.id)), ok(await checkOnceMore(fx.storeId, fx.owner, t.id))];
  assert.equal(x.id, y.id, "tapped twice: one paper");
  assert.notEqual(x.id, t.id);
  const d = await detail(fx, fx.owner, x.id);
  assert.deepEqual([d.status, d.kind, d.form.lines[0]!.got, d.form.paperNo, d.photo], ["WAITING", "DELIVERY", 10, "88", true]);
  assert.match(d.notes.join(), new RegExp(`saved before as ${first.no} and undone`));
  assert.equal(asked, readsNow, "nothing is read or paid for again");
  const form = settled(d.form);
  form.lines[0]!.got = 9;
  const second = saved(await save(fx, fx.owner, x.id, form));
  assert.notEqual(second.no, first.no);
  assert.equal(await fx.onHand(fx.mango), 9);
  // A supplier typed wrong: it leaves the list again with the undo, and the corrected paper asks once more.
  reads(paper("DELIVERY", [priced("Perfect Blue 25kg", 2, 1200)], { party: "Sunrise Trding" }));
  const s = await take(fx, fx.owner), names = async () => (await prisma.supplier.findMany({ where: { storeId: fx.storeId }, orderBy: { name: "asc" } })).map((v) => v.name);
  saved(await save(fx, fx.owner, s.id, { ...s.form, supplierName: "Sunrise Trding", makeOrder: true }));
  assert.deepEqual(await names(), ["Mill", "Sunrise Trding"]);
  ok(await undoPaper(fx.storeId, fx.owner, s.id));
  assert.deepEqual(await names(), ["Mill"]);
  const fixed = ok(await checkOnceMore(fx.storeId, fx.owner, s.id)).id, sun = (await detail(fx, fx.owner, fixed)).form;
  assert.deepEqual([sun.supplierId, sun.supplierName], [null, "Sunrise Trding"]);
  saved(await save(fx, fx.owner, fixed, { ...sun, supplierName: "Sunrise Trading", makeOrder: true }));
  // Used by another delivery by now: it stays.
  reads(paper("DELIVERY", [priced("Mango 25kg", 6, 1000)], { party: "Sunrise Trading" }));
  const more = await take(fx, fx.owner);
  saved(await save(fx, fx.owner, more.id, more.form));
  ok(await undoPaper(fx.storeId, fx.owner, fixed));
  assert.deepEqual(await names(), ["Mill", "Sunrise Trading"]);
  reads(paper("DELIVERY", [priced("Alsa 25kg", 2, 1120)], { party: "Mill" }));
  const k = await take(fx, fx.owner);
  ok(await keepOnly(fx.storeId, fx.owner, k.id));
  assert.deepEqual(ok(await checkOnceMore(fx.storeId, fx.owner, k.id)), { id: k.id });
  saved(await save(fx, fx.owner, k.id, k.form));
  assert.equal(await fx.onHand(fx.alsa), 2);
});

test("rice sent to another store: one move per rice, once, and undone together", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 10); await fx.shelf(fx.alsa, 3);
  reads(paper("MOVE", [L("Mango 25kg", 4), L("Alsa 25kg", 3)]));
  const t = await take(fx, fx.stock);
  assert.match(msg(await save(fx, fx.stock, t.id, { ...t.form, typedPacks: 7, typedLines: 2 })), /Choose where the rice went/);
  const form = { ...t.form, typedPacks: 7, typedLines: 2, toLocationId: fx.s2.id };
  const r = saved(await save(fx, fx.stock, t.id, form));
  assert.equal(r.docs.length, 2);
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.mango, fx.s2), await fx.onHand(fx.alsa, fx.s2)], [6, 4, 3]);
  const twin = await take(fx, fx.stock);
  const w = warned(await save(fx, fx.stock, twin.id, form));
  assert.deepEqual(w.map((x) => x.code), ["RECENT", "SHORT"]);
  assert.equal(w[1]!.text, "Bogs and Lucy has less in the app than this paper takes: 3 Alsa 25kg, the app has 0. Is the number right, and the store?");
  ok(await undoPaper(fx.storeId, fx.manager, t.id));
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.mango, fx.s2)], [10, 0]);
});

test("kilo rice on a slip to another store: said before the first rice is moved", async () => {
  const fx = await fixture();
  const kilo = await prisma.product.create({ data: { storeId: fx.storeId, sku: `${run}-kilo-${storeIds.length}`, name: "Mango per kilo", priceMinor: 5_000, costMinor: 4_000, stockBaseUnit: "g", stockBaseQuantity: 1 } });
  await fx.shelf(fx.mango, 10); await fx.shelf(kilo, 50_000);
  reads(paper("MOVE", [L("Mango 25kg", 4), L("Alsa 25kg", 3)]));
  const t = await take(fx, fx.manager), form = settled(t.form, { typedPacks: 7, typedLines: 2, toLocationId: fx.s2.id });
  form.lines[1]!.productId = kilo.id;
  assert.match(msg(await save(fx, fx.manager, t.id, form)), /Mango per kilo is kilo rice and stays at its store/);
  assert.equal(await fx.onHand(fx.mango), 10);
});

test("half saved: the second rice is refused, the first stays, and the next try saves only the rest", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 10); await fx.shelf(fx.alsa, 1);
  await prisma.stockLevel.updateMany({ where: { storeId: fx.storeId, productId: fx.alsa.id }, data: { quantityReserved: 1 } });
  reads(paper("DAMAGE", [L("Mango 25kg", 1), L("Alsa 25kg", 1)], { why: "BASA" }));
  const t = await take(fx, fx.staff);
  const form = { ...t.form, typedPacks: 2, typedLines: 2 };
  const no = await save(fx, fx.staff, t.id, form);
  assert.match(msg(no), /WO-\d+ is saved\. The next one is not/);
  assert.equal((await cancelPaper(fx.storeId, fx.staff, t.id)).ok, false, "half of it is saved: it cannot be thrown away");
  await prisma.stockLevel.updateMany({ where: { storeId: fx.storeId, productId: fx.alsa.id }, data: { quantityReserved: 0 } });
  const r = saved(await save(fx, fx.staff, t.id, form));
  assert.equal(r.docs.length, 2);
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.alsa), await prisma.stockWriteOff.count({ where: { storeId: fx.storeId } })], [9, 0, 2]);
});

test("a resack note: in and out, signed by the porter", async () => {
  const fx = await fixture();
  const five = await prisma.product.create({ data: { storeId: fx.storeId, sku: `${run}-m5-${storeIds.length}`, name: "Mango 5kg", priceMinor: 24_000, costMinor: 21_000, stockBaseUnit: "g", stockBaseQuantity: 5000 } });
  const porter = await prisma.kargador.create({ data: { storeId: fx.storeId, name: "Totoy", homeLocationId: fx.s1.id } });
  await fx.shelf(fx.mango, 4);
  reads(paper("RESACK", [L("Mango 25kg", 2, { side: "in" }), L("Mango 5kg", 10, { side: "out", unit: "pack" })]));
  const t = await take(fx, fx.stock);
  const form = { ...t.form, typedPacks: 12, typedLines: 2 };
  assert.match(msg(await save(fx, fx.stock, t.id, form)), /Choose the porter/);
  const r = saved(await save(fx, fx.stock, t.id, { ...form, kargadorId: porter.id }));
  assert.match(r.no, /^RS|^RES/);
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(five)], [2, 10]);
});

// ───────────── step 3: slips and the notebook ─────────────

test("a notebook page: one sale per customer, the cash where the person said, credit signed by a manager, one look for a closed day", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 20); await fx.shelf(fx.alsa, 20);
  const ben = await fx.cust("Mang Ben Bauan");
  const date = daysAgo(5);
  await prisma.dailyClose.create({ data: { storeId: fx.storeId, locationId: fx.s1.id, businessDate: date, totals: {}, cashExpectedMinor: 0, cashCountedMinor: 0, cashVarianceMinor: 0, closedById: fx.owner.userId } });
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 2, 1100, { customer: "Mang Ben", pay: "credit" }), priced("Alsa 25kg", 1, 1170, { customer: "", pay: "cash" })], { date }));
  const t = await take(fx, fx.staff);
  assert.deepEqual(t.form.sales.map((s) => [s.customerId, s.method]), [[ben.id, "utang"], [null, "cash"]]);
  assert.match(msg(await save(fx, fx.staff, t.id, t.form)), /signed by the owner or a manager/);
  assert.match(msg(await save(fx, fx.manager, t.id, t.form)), /Ben is checking this paper/);
  ok(await keepDraft(fx.storeId, fx.staff, t.id, t.form, true));
  assert.match(msg(await save(fx, fx.manager, t.id, t.form)), /Where is the cash/);
  const r = saved(await save(fx, fx.manager, t.id, { ...t.form, cash: "counted" }));
  assert.equal(r.docs.length, 2);
  const sales = await prisma.order.findMany({ where: { storeId: fx.storeId }, orderBy: { paperSlipNo: "asc" }, include: { payments: true } });
  const mmdd = date.slice(5, 7) + date.slice(8, 10);
  assert.deepEqual(sales.map((s) => [s.paperSlipNo, s.paymentMethod === "cash", s.totalMinor, manilaDate(s.occurredAt!)]), [[`S1-N${mmdd}-1-01`, false, 220_000, date], [`S1-N${mmdd}-1-02`, true, 117_000, date]]);
  const cash = await prisma.payment.findFirstOrThrow({ where: { storeId: fx.storeId, method: "cash", type: "payment" } });
  assert.equal(manilaDate(cash.receivedAt), date, "counted that day: not in today's drawer");
  assert.equal(cash.registerSessionId, null);
  assert.equal((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: ben.id } })).creditBalanceMinor, 220_000);
  assert.equal(await prisma.smsMessage.count({ where: { storeId: fx.storeId } }), 0, "no text for a sale of days ago");
  const looks = await prisma.approvalRequest.findMany({ where: { storeId: fx.storeId, kind: "AFTER_CLOSE" } });
  assert.equal(looks.length, 1, "one approval for the whole page");
  assert.deepEqual([await fx.onHand(fx.mango), await fx.onHand(fx.alsa)], [18, 19]);
  const pages = await take(fx, fx.owner);
  const w = warned(await save(fx, fx.owner, pages.id, { ...pages.form, cash: "drawer" }));
  assert.deepEqual(w.map((x) => x.code), ["SAME_SALE"]);
  saved(await save(fx, fx.owner, pages.id, { ...pages.form, cash: "owner" }, ["SAME_SALE"]));
  assert.ok(await prisma.order.findFirst({ where: { storeId: fx.storeId, paperSlipNo: `S1-N${mmdd}-2-01` } }), "a second page of that day has its own numbers");
  const kept = await prisma.cashHandover.findFirstOrThrow({ where: { storeId: fx.storeId } });
  assert.deepEqual([kept.amountMinor, kept.receivedById], [117_000, fx.owner.userId], "with the owner: out of today's drawer");
});

test("credit is checked for the whole page first: over the limit or a new customer, and nothing is saved", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 20);
  const ben = await fx.cust("Mang Ben Bauan");
  await prisma.storeCustomer.update({ where: { id: ben.id }, data: { creditUnlimited: false, creditApproved: true, creditLimitMinor: 300_000 } });
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 1, 1100, { customer: "Aling Nena", pay: "cash" }), priced("Mango 25kg", 3, 1100, { customer: "Mang Ben", pay: "credit" })]));
  const t = await take(fx, fx.owner);
  const form = { ...t.form, cash: "drawer" as const, sales: t.form.sales.map((s) => (s.customerId ? s : { ...s, newName: "Aling Nena" })) };
  const none = async (r: unknown, words: RegExp) => {
    assert.match(msg(r as Parameters<typeof msg>[0]), words);
    assert.equal(await prisma.order.count({ where: { storeId: fx.storeId } }), 0, "not even the first sale");
    assert.equal(await prisma.storeCustomer.count({ where: { storeId: fx.storeId } }), 1, "no customer was added");
    assert.equal((await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id } })).status, "WAITING");
  };
  await none(await save(fx, fx.owner, t.id, form), /Mang Ben Bauan owes ₱0 and this page adds ₱3,300, which passes the ₱3,000 limit\. Nothing is saved yet/);
  await none(await save(fx, fx.owner, t.id, { ...form, sales: form.sales.map((s) => (s.customerId ? { ...s, method: "cash" as const } : { ...s, method: "utang" as const })) }), /Aling Nena is new and has no credit limit yet\. Nothing is saved yet/);
  assert.equal(saved(await save(fx, fx.owner, t.id, { ...form, sales: form.sales.map((s) => ({ ...s, method: "cash" as const })) })).docs.length, 2);
  // A page cut off after its first sale: another page of that day goes on, and the first one finishes under its own number.
  const first = await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id } });
  const [one, other] = first.docs as { n: number; id: string }[];
  await prisma.order.updateMany({ where: { id: other!.id }, data: { paperSlipNo: null, idempotencyKey: null } });
  await prisma.paperScan.update({ where: { id: t.id }, data: { status: "WAITING", docs: [{ ...one }] } });
  const two = await take(fx, fx.owner);
  saved(await save(fx, fx.owner, two.id, { ...two.form, cash: "drawer", sales: two.form.sales.map((s) => ({ ...s, method: "cash" as const })) }, ["SAME_SALE"]));
  saved(await save(fx, fx.owner, t.id, { ...form, sales: form.sales.map((s) => ({ ...s, method: "cash" as const })) }));
  const numbers = (await prisma.order.findMany({ where: { storeId: fx.storeId, paperSlipNo: { not: null } }, select: { paperSlipNo: true } })).map((o) => o.paperSlipNo!.replace(/^S1-N\d{4}-/, "")).sort();
  assert.deepEqual(numbers, ["1-01", "1-02", "2-01", "2-02"]);
});

test("walk-ins that Close the store already recorded start as Skip", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 10);
  const counts = new CountService();
  const c = ok(await counts.start(fx.storeId, fx.owner, { locationId: fx.s1.id, productIds: [fx.mango.id] }));
  ok(await counts.record(fx.storeId, fx.owner, c.id, [{ productId: fx.mango.id, counted: 7 }]));
  ok(await counts.setReasons(fx.storeId, fx.owner, c.id, [{ productId: fx.mango.id, reason: "UNRINGED" }]));
  ok(await counts.submit(fx.storeId, fx.owner, c.id, sig));
  ok(await new BentaService().sellCountShorts(fx.storeId, fx.owner, c.id));
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 1, 1100, { customer: "Nena", pay: "cash" }), priced("Mango 25kg", 2, 1100, { pay: "cash" })]));
  const t = await take(fx, fx.owner);
  assert.deepEqual(t.form.sales.map((s) => s.skip), [false, true]);
  const on = { ...t.form, cash: "drawer" as const, sales: t.form.sales.map((s) => ({ ...s, skip: false, newName: s.written })) };
  assert.deepEqual(warned(await save(fx, fx.owner, t.id, on)).map((w) => w.code), ["WALKINS"]);
  const r = saved(await save(fx, fx.owner, t.id, { ...on, sales: on.sales.map((s, i) => ({ ...s, skip: i === 1 })) }));
  assert.equal(r.docs.length, 1);
  assert.equal(await fx.onHand(fx.mango), 6);
});

test("a sales slip: the store's code goes in front of its number, the price on the paper is the price", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 5);
  reads(paper("SLIP", [priced("Mango 25kg", 2, 1080)], { paper_no: "0123", pay: "cash" }));
  const t = await take(fx, fx.staff);
  const r = saved(await save(fx, fx.staff, t.id, { ...t.form, cash: "drawer" }));
  const o = await prisma.order.findUniqueOrThrow({ where: { id: r.docs[0]!.id }, include: { items: true } });
  assert.deepEqual([o.paperSlipNo, o.totalMinor, o.items[0]!.priceOverrideReason], ["S1-0123", 216_000, "Price on the paper"]);
  const again = await take(fx, fx.staff);
  const twice = warned(await save(fx, fx.staff, again.id, { ...again.form, cash: "drawer" }, ["SAME_SLIP"])); // "Save anyway" does not pass this one
  assert.match(twice[0]!.text, /^Slip S1-0123 is already in the app: \S+ on .+ go back and correct its number\.$/);
  assert.equal(twice[0]!.doc!.id, o.id, "the person can look at that sale");
  assert.equal(await prisma.order.count({ where: { storeId: fx.storeId } }), 1);
});

test("a page is saved whole or not at all: a price too low for staff, GCash with no reference, a sale of 0", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 20); await fx.shelf(fx.alsa, 20);
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 2, 1100, { customer: "", pay: "gcash" }), priced("Alsa 25kg", 1, 900, { customer: "Aling Nena", pay: "cash" }), priced("Mango 25kg", 3, 1100, { customer: "Kuya Jun", pay: "cash" })]));
  const t = await take(fx, fx.staff);
  const form = settled(t.form, { cash: "drawer", sales: t.form.sales.map((s) => ({ ...s, newName: s.written })) });
  form.lines[2]!.got = 0; // Kuya Jun gave it back
  assert.match(msg(await save(fx, fx.staff, t.id, form)), /Alsa 25kg: the lowest price is ₱1,120\.00.*Nothing is saved yet/);
  assert.deepEqual([await prisma.order.count({ where: { storeId: fx.storeId } }), await prisma.storeCustomer.count({ where: { storeId: fx.storeId } })], [0, 0], "not even the first sale");
  ok(await keepDraft(fx.storeId, fx.staff, t.id, form, true));
  const r = saved(await save(fx, fx.manager, t.id, form));
  assert.equal(r.docs.length, 2, "nothing for the 0");
  const pay = await prisma.payment.findFirstOrThrow({ where: { storeId: fx.storeId, method: "gcash" } });
  assert.match(pay.reference ?? "", /^Paper S1-N\d{4}-1-01$/);
  assert.equal(await prisma.storeCustomer.count({ where: { storeId: fx.storeId } }), 1, "and no customer for it");
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 2, 1100, { customer: "Kuya Jun", pay: "cash" })]));
  const none = await take(fx, fx.owner), zero = settled(none.form, { cash: "drawer" });
  zero.lines[0]!.got = 0;
  assert.match(msg(await save(fx, fx.owner, none.id, zero)), /Every number on this paper is 0/);
});

test("the names, the store and the stock are looked at before a sale: a customer almost on the list, the warehouse, a page typed in already", async () => {
  const fx = await fixture(), benta = new BentaService();
  await fx.shelf(fx.mango, 2); await fx.shelf(fx.alsa, 20);
  await fx.cust("Aling Nena");
  reads(paper("NOTEBOOK", [priced("Mango 25kg", 5, 1100, { customer: "Aling Nenna", pay: "cash" })]));
  const t = await take(fx, fx.owner);
  const w = warned(await save(fx, fx.owner, t.id, { ...t.form, cash: "drawer", sales: t.form.sales.map((s) => ({ ...s, customerId: null, newName: "Aling Nenna" })) }));
  assert.deepEqual(w.map((x) => x.code), ["SHORT", "NEW_CUSTOMER"]);
  assert.match(w[1]!.text, /“Aling Nenna” is not on the customer list, but Aling Nena is\./);
  // Two walk-in sales typed on the POS, then the page that has the same two.
  for (const [p, quantity] of [[fx.mango, 1], [fx.alsa, 2]] as const) ok(await benta.sell(fx.storeId, fx.owner, { idempotencyKey: `${run}-walk-${p.id}`, locationId: fx.s1.id, lines: [{ productId: p.id, quantity }], payment: { method: "cash", tenderedMinor: 1_000_000 }, signatures: sig } as BentaInput));
  reads(paper("NOTEBOOK", [priced("Alsa 25kg", 2, 1170, { pay: "cash", customer: "1" }), priced("Mango 25kg", 1, 1100, { pay: "cash", customer: "2" })]));
  const page = await take(fx, fx.owner), walk = page.form.sales.map((s) => ({ ...s, customerId: null, newName: "" }));
  assert.equal(walk.length, 2);
  const seen = warned(await save(fx, fx.owner, page.id, { ...page.form, cash: "drawer", sales: walk }));
  assert.deepEqual(seen.map((x) => x.code), ["SAME_SALE"]);
  assert.match(seen[0]!.text, /All 2 walk-in sales on this paper have the same rice as/);
  // The warehouse sells nothing, and takes no orders.
  await prisma.warehouse.update({ where: { id: fx.s2.id }, data: { type: "WAREHOUSE", name: "Bodega" } });
  await fx.shelf(fx.alsa, 20, fx.s2);
  reads(paper("NOTEBOOK", [priced("Alsa 25kg", 3, 1170, { pay: "cash" })]));
  const far = await take(fx, fx.owner, "NOTEBOOK", fx.s2);
  assert.deepEqual(warned(await save(fx, fx.owner, far.id, { ...far.form, cash: "drawer" })).map((x) => x.code), ["WAREHOUSE"]);
  reads(paper("ORDER", [L("Alsa 25kg", 2)], { party: "Aling Nena" }));
  const order = await take(fx, fx.owner, "ORDER", fx.s2);
  assert.match(msg(await save(fx, fx.owner, order.id, { ...order.form, typedPacks: 2, typedLines: 1 })), /Bodega is the warehouse: it takes no orders/);
});

// ───────────── step 4: payments, expenses, orders ─────────────

test("one amount: both readers must agree; a supplier payment is the owner's, an expense comes out of the drawer, a credit payment lowers the credit", async () => {
  const fx = await fixture();
  const a = paper("SUPPLIER_PAYMENT", [], { party: "Mill", total: 5000 });
  const po = ok(await new PurchaseOrderService().create(fx.storeId, fx.owner.userId, { supplierId: fx.mill.id, locationId: fx.s1.id, lines: [{ productId: fx.mango.id, quantity: 10, unitCostMinor: 100_000 }] }));
  reads(a, { total: 6000, lines: [] });
  const doubt = await take(fx, fx.owner);
  assert.equal(doubt.form.amountMinor, null);
  assert.match(msg(await save(fx, fx.owner, doubt.id, doubt.form)), /Type the amount/);
  reads(a);
  assert.equal((await newPaper(fx.storeId, fx.manager, { ...photo(), locationId: fx.s1.id, kind: "SUPPLIER_PAYMENT" })).ok, false);
  const pay = await take(fx, fx.owner);
  assert.equal(pay.form.amountMinor, 500_000);
  saved(await save(fx, fx.owner, pay.id, pay.form));
  const twice = await take(fx, fx.owner);
  assert.deepEqual(warned(await save(fx, fx.owner, twice.id, twice.form)).map((w) => w.code), ["SAME_AMOUNT"]);
  ok(await undoPaper(fx.storeId, fx.owner, pay.id));
  assert.equal((await prisma.supplierPayment.aggregate({ where: { storeId: fx.storeId }, _sum: { amountMinor: true } }))._sum.amountMinor, 0);
  assert.ok(po.id);

  reads(paper("EXPENSE", [], { total: 250 }));
  const ex = await take(fx, fx.staff);
  assert.match(msg(await save(fx, fx.staff, ex.id, { ...ex.form, category: "transport" })), /paid from the drawer/, "no answer is not a No");
  saved(await save(fx, fx.staff, ex.id, { ...ex.form, category: "transport", cash: "drawer" }));
  const e = await prisma.expense.findFirstOrThrow({ where: { storeId: fx.storeId } });
  assert.deepEqual([e.amountMinor, e.paidFromDrawer, e.locationId], [25_000, true, fx.s1.id]);
  // An old receipt: the drawer of a closed day was counted, so it never changes afterwards.
  const day = daysAgo(3);
  await prisma.dailyClose.create({ data: { storeId: fx.storeId, locationId: fx.s1.id, businessDate: day, totals: {}, cashExpectedMinor: 0, cashCountedMinor: 0, cashVarianceMinor: 0, closedById: fx.owner.userId } });
  reads(paper("EXPENSE", [], { total: 80, date: day }));
  const late = await take(fx, fx.owner), bill = { ...late.form, category: "food" };
  assert.match(msg(await save(fx, fx.owner, late.id, { ...bill, cash: "drawer" })), /already closed at this store/);
  saved(await save(fx, fx.owner, late.id, { ...bill, cash: "owner" }));
  const kept = await prisma.expense.findFirstOrThrow({ where: { storeId: fx.storeId, amountMinor: 8_000 } });
  assert.deepEqual([kept.paidFromDrawer, manilaDate(kept.spentAt)], [false, day]);

  const nena = await fx.cust("Aling Nena");
  await prisma.storeCustomer.update({ where: { id: nena.id }, data: { creditBalanceMinor: 300_000 } });
  reads(paper("CREDIT_PAYMENT", [], { total: 1000, party: "Aling Nena", pay: "cash" }));
  const cr = await take(fx, fx.staff);
  assert.equal(cr.form.customerId, nena.id);
  saved(await save(fx, fx.staff, cr.id, cr.form));
  assert.equal((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: nena.id } })).creditBalanceMinor, 200_000);
  // A payment of days ago: its cash was in a drawer that is counted and closed.
  reads(paper("CREDIT_PAYMENT", [], { total: 500, party: "Aling Nena", pay: "cash", date: day }));
  const old = await take(fx, fx.owner);
  assert.match(msg(await save(fx, fx.owner, old.id, old.form)), /Where is this cash now\?/);
  saved(await save(fx, fx.owner, old.id, { ...old.form, cash: "counted" }));
  const paid = await prisma.payment.findFirstOrThrow({ where: { storeId: fx.storeId, amountMinor: 50_000 } });
  assert.deepEqual([manilaDate(paid.receivedAt), paid.registerSessionId], [day, null], "not in today's drawer");
  reads(paper("CREDIT_PAYMENT", [], { total: 300, party: "Aling Nena", pay: "cash", date: day }));
  const with_ = await take(fx, fx.staff);
  saved(await save(fx, fx.staff, with_.id, { ...with_.form, cash: "owner" }));
  const hand = await prisma.cashHandover.findFirstOrThrow({ where: { storeId: fx.storeId } });
  assert.deepEqual([hand.amountMinor, hand.receivedById], [30_000, null], "out of today's drawer, and the owner says received");
  assert.equal((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: nena.id } })).creditBalanceMinor, 120_000);
});

test("a filled order sheet becomes a pre-order, and an undo cancels it", async () => {
  const fx = await fixture();
  await fx.shelf(fx.mango, 5);
  const c = await fx.cust("Kuya Jun");
  reads(paper("ORDER", [L("Mango 25kg", 2)], { party: "Kuya Jun" }));
  const t = await take(fx, fx.staff);
  assert.equal(t.form.customerId, c.id);
  const r = saved(await save(fx, fx.staff, t.id, { ...t.form, typedPacks: 2, typedLines: 1 }));
  const o = await prisma.order.findUniqueOrThrow({ where: { id: r.docs[0]!.id } });
  assert.deepEqual([o.source, o.status], ["PRE_ORDER", "ON_HOLD"]);
  ok(await undoPaper(fx.storeId, fx.manager, t.id));
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).status, "CANCELLED");
});

// ───────────── who, when it cannot read, the lock ─────────────

test("every login at every store: only its own store, the Inventory manager only stock papers and no pesos", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 5, 1000)], { party: "Mill" }));
  for (const who of [fx.manager, fx.staff, fx.stock]) {
    assert.equal((await newPaper(fx.storeId, who, { ...photo(), locationId: fx.s2.id })).ok, false, `${who.role} at another store`);
    const setup = await paperSetup(fx.storeId, who, fx.s2.id);
    assert.equal(setup.locationId, fx.s1.id);
    assert.equal(setup.kinds.some((k) => k.id === "SUPPLIER_PAYMENT"), false);
  }
  const t = await take(fx, fx.stock);
  const listed = async (who: Actor, tab: string) => (await paperListOf(fx.storeId, who, { tab })).papers.find((x) => x.id === t.id)!.tiny?.slice(0, 23) ?? null;
  assert.equal(await listed(fx.stock, "waiting"), "data:image/jpeg;base64,", "the small picture in the list, while entering");
  assert.equal(JSON.stringify(t.d).includes("Minor"), false, "no pesos for the Inventory manager");
  assert.equal((await setKind(fx.storeId, fx.stock, t.id, { kind: "NOTEBOOK" })).ok, false);
  for (const f of [paperDetail(fx.storeId, fx.other, t.id), paperPhoto(fx.storeId, fx.other, t.id, 1, false), readPaper(fx.storeId, fx.other, t.id), savePaper(fx.storeId, fx.other, t.id, { form: t.form, signatures: sig }), cancelPaper(fx.storeId, fx.other, t.id), openPaper(fx.storeId, fx.other, t.id)]) assert.equal((await f).ok, false, "another store's manager gets nothing");
  assert.equal((await paperListOf(fx.storeId, fx.other, { locationId: fx.s1.id })).papers.length, 0);
  assert.equal((await paperPhoto(fx.storeId, fx.stock, t.id, 1, true)).ok, true, "seen while entering");
  saved(await save(fx, fx.stock, t.id, t.form));
  assert.equal((await paperPhoto(fx.storeId, fx.stock, t.id, 1, false)).ok, false, "saved photos show prices");
  assert.deepEqual([await listed(fx.stock, "saved"), await listed(fx.staff, "saved"), !!(await listed(fx.manager, "saved"))], [null, null, true], "and so does the small picture in the list");
  assert.equal((await paperPhoto(fx.storeId, fx.staff, t.id, 1, false)).ok, false);
  assert.equal((await paperPhoto(fx.storeId, fx.manager, t.id, 1, false)).ok, true);
  const p = await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id } });
  assert.equal((p.kept as unknown as PaperForm).lines[0]!.priceMinor, 100_000, "the price stays on the record for the owner");
  // A sales paper is not there for the Inventory manager.
  reads(paper("SLIP", [priced("Mango 25kg", 1, 1100)], { paper_no: "5" }));
  const s = await take(fx, fx.staff);
  assert.equal((await paperDetail(fx.storeId, fx.stock, s.id)).ok, false);
});

test("Off, no pair chosen, the daily limit, a reader that is down: the photo is kept and the form is filled by hand", async () => {
  const off = await fixture("off");
  assert.match(msg(await newPaper(off.storeId, off.owner, { ...photo(), locationId: off.s1.id })), /is off at Bogs and Lucy/);
  assert.equal((await paperWaiting(off.storeId, off.owner)).on, false);

  const fx = await fixture("practice", null);
  asked = 0;
  const t = await take(fx, fx.staff, "DELIVERY");
  assert.equal(asked, 0, "no reading before the paper test passed");
  assert.match(t.d.notes[0]!, /paper test/);
  const line = { i: null, productId: fx.mango.id, paper: 3, got: 3, skip: false, ok: true, priceMinor: null, side: null, sale: 0 };
  saved(await save(fx, fx.staff, t.id, { ...t.form, date: today, lines: [line] }));
  assert.equal(await fx.onHand(fx.mango), 3);

  await prisma.storeSettings.update({ where: { storeId: fx.storeId }, data: { photoPair: "sonnet+gemini" } });
  readers({ main: null, second: null });
  const down = await take(fx, fx.staff, "DELIVERY");
  assert.match(down.d.notes[0]!, /could not read/);
  // Only one reader answered: every line needs a person, and no number is shown.
  const a = paper("DELIVERY", [priced("Mango 25kg", 5, 1000)]);
  reads(a, null);
  const one = await take(fx, fx.staff);
  assert.deepEqual([one.d.check!.lines[0]!.state, one.d.check!.lines[0]!.paper], ["yellow", null]);
  process.env.PHOTO_DAILY_LIMIT = "2";
  try {
    const full = await take(fx, fx.staff, "DELIVERY");
    assert.match(full.d.notes[0]!, /limit/);
  } finally { delete process.env.PHOTO_DAILY_LIMIT; }
});

test("switched off while papers wait: they are still finished at their store; the number of waiting papers is the real one", async () => {
  const fx = await fixture();
  reads(paper("DELIVERY", [priced("Mango 25kg", 3, 1000)], { party: "Mill" }));
  const t = await take(fx, fx.owner);
  await prisma.warehouse.updateMany({ where: { storeId: fx.storeId }, data: { photoPaper: "off" } });
  ok(await setKind(fx.storeId, fx.owner, t.id, { kind: "COUNT", locationId: fx.s1.id }));
  assert.equal((await setKind(fx.storeId, fx.owner, t.id, { kind: "COUNT", locationId: fx.s2.id })).ok, false, "not to another store that is off");
  await prisma.paperScan.createMany({ data: Array.from({ length: 44 }, () => ({ storeId: fx.storeId, locationId: fx.s1.id, kind: "DELIVERY", status: "WAITING", takenById: fx.owner.userId })) });
  const list = await paperListOf(fx.storeId, fx.owner, { tab: "waiting" });
  assert.deepEqual([list.papers.length, list.more, list.total], [40, true, 45]);
});

test("Practice: green lines need a tap too, and a changed green line is counted", async () => {
  const fx = await fixture("practice");
  reads(paper("DELIVERY", [priced("Mango 25kg", 5, 1000)], { party: "Mill" }));
  const t = await take(fx, fx.manager);
  assert.match(msg(await save(fx, fx.manager, t.id, t.form)), /in Practice/);
  const form = settled(t.form); form.lines[0]!.paper = 6; form.lines[0]!.got = 6;
  saved(await save(fx, fx.manager, t.id, form));
  assert.equal((await prisma.paperScan.findUniqueOrThrow({ where: { id: t.id } })).wrongGreen, 1);
  assert.equal((await photoSettings(fx.storeId)).stores[0]!.streak, 0);
});

test("two people, one paper: the second sees who is checking; a second page; a closer look", async () => {
  const fx = await fixture();
  const a = paper("DELIVERY", [priced("Mango 25kg", 10, 1000)]);
  const s = same(a); s.lines[0]!.quantity = 16;
  readers({ main: a, second: s, zoomMain: { strips: [{ strip: 1, quantity: 10, quantity_text: "", price: 1000, amount: 10000 }] }, zoomSecond: { strips: [{ strip: 1, quantity: 10, quantity_text: "", price: null, amount: null }] } });
  const p = ok(await newPaper(fx.storeId, fx.staff, { ...photo(), locationId: fx.s1.id }));
  const second = photo();
  assert.equal(ok(await addPage(fx.storeId, fx.staff, p.id, second)).pages, 2);
  assert.equal(ok(await addPage(fx.storeId, fx.staff, p.id, second)).pages, 2, "sent twice: one page");
  ok(await readPaper(fx.storeId, fx.staff, p.id));
  const held = ok(await openPaper(fx.storeId, fx.manager, p.id));
  assert.deepEqual(held, { mine: false, checkingBy: "Ben" });
  const d = await detail(fx, fx.staff, p.id);
  assert.deepEqual(d.zoom, [0]);
  const tiny = photo().image;
  assert.equal(ok(await zoomPaper(fx.storeId, fx.staff, p.id, [{ i: 0, image: tiny }])).looked, 1);
  const after = await detail(fx, fx.staff, p.id);
  assert.deepEqual([after.check!.lines[0]!.state, after.check!.lines[0]!.paper, after.zoom], ["green", 10, []]);
  ok(await keepDraft(fx.storeId, fx.staff, p.id, after.form, true));
  assert.equal(ok(await openPaper(fx.storeId, fx.manager, p.id)).mine, true, "Finish later frees it for the manager");
  assert.equal((await paperWaiting(fx.storeId, fx.manager)).waiting, 1);
  ok(await cancelPaper(fx.storeId, fx.manager, p.id));
  assert.equal(await prisma.paperPhoto.count({ where: { paperId: p.id } }), 0);
});

// ───────────── step 0: the paper test ─────────────

test("the paper test: no pair is used before one passes; the 17 written names", async () => {
  const fx = await fixture("on", null);
  const good = paper("DELIVERY", [priced("Mango 25kg", 10, 1000), priced("Alsa 25kg", 5, 1120)]);
  reads(good);
  const no = await savePhotoSettings(fx.storeId, fx.owner.userId, { pair: "sonnet+gemini" });
  assert.match(msg(no), /has not passed the paper test yet/);
  const truth = { kind: "DELIVERY", lines: [{ productId: fx.mango.id, quantity: 10 }, { productId: fx.alsa.id, quantity: 5 }] };
  const traps = ["WRONG_SUM", "CROSSED", "SAME_PRICE", "NO_SIZE", "WRONG_DATE", "NO_PRICES"];
  let last = "";
  for (let i = 0; i < 30; i++) {
    const t = ok(await addTestPaper(fx.storeId, fx.owner.userId, { ...photo(), trap: traps[i] }));
    assert.equal(ok(await readTestPaper(fx.storeId, t.id)).read, 4);
    ok(await saveTestPaper(fx.storeId, t.id, { truth, ...(i < 10 ? { photoSeconds: 30, typingSeconds: 55 } : {}) }));
    last = t.id;
  }
  const list = await testList(fx.storeId);
  assert.deepEqual(list.score.pairs.map((p) => [p.passes, p.wrongGreen, p.rightPercent]), [[true, 0, 100], [true, 0, 100], [true, 0, 100]]);
  assert.equal(list.score.best, "sonnet+gemini", "the cheapest that passes");
  // One wrong green line in thirty papers fails the pair.
  ok(await saveTestPaper(fx.storeId, last, { truth: { kind: "DELIVERY", lines: [{ productId: fx.mango.id, quantity: 11 }, { productId: fx.alsa.id, quantity: 5 }] } }));
  assert.equal((await savePhotoSettings(fx.storeId, fx.owner.userId, { pair: "sonnet+gemini" })).ok, false);
  ok(await saveTestPaper(fx.storeId, last, { truth }));
  assert.equal(ok(await savePhotoSettings(fx.storeId, fx.owner.userId, { pair: "sonnet+gemini", stores: { [fx.s1.id]: "practice" } })).pair, "sonnet+gemini");

  const names = await writtenNames(fx.storeId);
  assert.ok(names.some((n) => n.word === "Mango Rice") && !names.some((n) => n.word === "Super Alsa"), "only the ones not saved yet");
  ok(await answerWrittenName(fx.storeId, fx.owner.userId, { word: "Mango Rice", productId: fx.mango.id, yes: true }));
  ok(await answerWrittenName(fx.storeId, fx.owner.userId, { word: "Blue", productId: fx.blue.id, yes: false }));
  assert.deepEqual((await prisma.product.findUniqueOrThrow({ where: { id: fx.mango.id } })).alsoCalled, ["Mango Rice"]);
  assert.equal((await writtenNames(fx.storeId)).some((n) => ["Mango Rice", "Blue"].includes(n.word)), false);
});
