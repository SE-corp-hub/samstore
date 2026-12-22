// SE Corp Hub's suki card at the counter, against the real DB (hub-suki.ts, benta.service.ts, loyalty.service.ts):
//   * a full card takes its money off a sale: the order, the receipt, the payment and Reports all say so, by name;
//   * the hub refusing, not answering, or saying another amount stops that sale and nothing is written;
//   * a sale refused after the reward was taken gives it back; the same sale sent twice takes it once;
//   * the hub hears what became of each reward, also of a sale taken back or rung up again without it;
//   * another store's customer or location is never asked about; points stop when the owner turns them off;
//   * a promo code at the counter (hub-code.ts) goes the same way, alone or together with the suki reward.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { prisma } from "../persistence/prisma-repositories.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import { StoreSettingsService } from "../admin/store-settings.service.js";
import { BentaService } from "../selling/benta.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { bookPromos, salesBook } from "../reports/sales-book.js";
import type { Actor } from "../people/people.service.js";
import type { HubCode, HubCodeAnswer, HubCodeAsk } from "./hub-code.js";
import { type HubCardAnswer, type HubCardAsk, hubRewards, type SukiCard } from "./hub-suki.js";

const run = `suki${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const userIds: string[] = [];
const newKey = () => `tap-${randomBytes(8).toString("hex")}`;
const why = (r: unknown) => JSON.stringify((r as { error?: unknown }).error ?? "");

after(async () => {
  const where = { storeId: { in: storeIds } };
  const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
  await prisma.auditLog.deleteMany({ where });
  await prisma.outboxEvent.deleteMany({ where });
  await prisma.loyaltyEntry.deleteMany({ where });
  await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
  await prisma.payment.deleteMany({ where });
  await prisma.stockMovement.deleteMany({ where });
  await prisma.orderItem.deleteMany({ where });
  await prisma.order.deleteMany({ where });
  await prisma.storeCounter.deleteMany({ where });
  const mine = (await prisma.storeCustomer.findMany({ where, select: { customerId: true } })).map((m) => m.customerId);
  await prisma.storeCustomer.deleteMany({ where });
  await prisma.customer.deleteMany({ where: { id: { in: mine } } });
  await prisma.stockLevel.deleteMany({ where });
  await prisma.product.deleteMany({ where });
  await prisma.userStore.deleteMany({ where });
  await prisma.storeSettings.deleteMany({ where });
  await prisma.warehouse.deleteMany({ where });
  await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

/** The hub's side: Ana's card is full once, and a key keeps the reward it took. */
function hub(card: Partial<SukiCard> = {}) {
  const asks: HubCardAsk[] = [];
  let taken: string | null = null;
  let answer: ((ask: HubCardAsk) => HubCardAnswer | null) | null = null;
  const full = (): SukiCard => ({ have: 10, every: 10, offMinor: 5_000, ready: true, minMinor: 50_000, today: false, ...card });
  return {
    asks,
    get taken() { return taken; },
    /** What the hub says instead, for the next asks (null = as usual). */
    say: (f: typeof answer) => { answer = f; },
    ask: async (ask: HubCardAsk): Promise<HubCardAnswer | null> => {
      asks.push(ask);
      if (answer) return answer(ask);
      if (ask.back) { if (taken === ask.back) taken = null; return { card: full() }; }
      if (!ask.use) return { card: taken ? { ...full(), have: 0, ready: false } : full() };
      if (taken && taken !== ask.use) return { error: "The suki reward was already used, or the card is not full." };
      taken = ask.use;
      return { card: full() };
    },
  };
}

/** The hub's side of a promo code: ₱50 off every sack, once per customer; a key keeps the code it took. */
function codes() {
  const asks: HubCodeAsk[] = [];
  let taken: string | null = null;
  let answer: ((ask: HubCodeAsk) => HubCodeAnswer | null) | null = null;
  return {
    asks,
    get taken() { return taken; },
    say: (f: typeof answer) => { answer = f; },
    ask: async (ask: HubCodeAsk): Promise<HubCodeAnswer | null> => {
      asks.push(ask);
      if (answer) return answer(ask);
      if (ask.back) { if (taken === ask.back) taken = null; return null; }
      if (ask.code !== "RICEWEEK") return { error: `The promo code ${ask.code} isn't valid.` };
      if (!ask.phone) return { error: "The promo code RICEWEEK works once per customer. Type their mobile number.", need: "phone" };
      if (taken && taken !== ask.use) return { error: "The promo code RICEWEEK works once per customer, and this mobile number has used it." };
      if (ask.use) taken = ask.use;
      const code: HubCode = { code: "RICEWEEK", name: "Rice Week (RICEWEEK)", gives: "₱50 off every sack", offMinor: 5_000, percent: 0, perSack: true, minMinor: 0, amountMinor: Math.round(5_000 * ask.sacks!) };
      return { code };
    },
  };
}

let seq = 0;
async function fixture(h = hub(), c = codes()) {
  const slug = `${run}-${++seq}`;
  const { id: storeId } = await prisma.store.create({ data: { slug, name: `Suki ${seq}` } });
  storeIds.push(storeId);
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false, dayOpenClose: false } });
  const lipa = await prisma.warehouse.create({ data: { storeId, name: "Samrice Lipa", code: "S3", type: "STORE", isDefault: true } });
  const dino = await prisma.product.create({ data: { storeId, sku: `${slug}-D25`, name: "Dinorado 25kg", priceMinor: 145_000, costMinor: 130_000, stockBaseUnit: "g", stockBaseQuantity: 25_000 } });
  const cheap = await prisma.product.create({ data: { storeId, sku: `${slug}-E`, name: "Eggs", priceMinor: 5_000, costMinor: 4_000 } });
  await prisma.stockLevel.createMany({ data: [dino.id, cheap.id].map((productId) => ({ storeId, productId, warehouseId: lipa.id, quantityOnHand: 5 })) });
  const u = await prisma.user.create({ data: { email: `${slug}@suki.test`, passwordHash: "x", name: "Staff", role: "STAFF" } });
  userIds.push(u.id);
  await prisma.userStore.create({ data: { userId: u.id, storeId, role: "STAFF", homeLocationId: lipa.id } });
  const staff: Actor = { userId: u.id, role: "STAFF", homeLocationId: lipa.id };
  const person = await prisma.customer.create({ data: { name: "Ana", phone: null } });
  const ana = await prisma.storeCustomer.create({ data: { storeId, customerId: person.id } });
  const benta = new BentaService(h.ask, c.ask);
  const sell = (more: Record<string, unknown> = {}, quantity = 1, productId = dino.id) =>
    benta.sell(storeId, staff, { idempotencyKey: newKey(), locationId: lipa.id, lines: [{ productId, quantity }], payment: { method: "cash" }, customerId: ana.id, sukiOffMinor: 5_000, ...more } as never);
  const orders = () => prisma.order.findMany({ where: { storeId }, include: { payments: true } });
  return { h, c, storeId, slug, lipa, dino, cheap, staff, ana, benta, sell, orders };
}

test("the counter sees a customer's card, and never asks about another store's customer or location", async () => {
  const a = await fixture();
  const b = await fixture();
  assert.deepEqual(await a.benta.sukiCard(a.storeId, a.staff, a.lipa.id, a.ana.id), { ok: true, value: { card: { have: 10, every: 10, offMinor: 5_000, ready: true, minMinor: 50_000, today: false } } });
  assert.deepEqual(a.h.asks, [{ store: a.slug, location: "S3", id: a.ana.id }]);
  assert.deepEqual(await a.benta.sukiCard(a.storeId, a.staff, a.lipa.id, b.ana.id), { ok: true, value: { card: null } });
  assert.equal((await a.benta.sukiCard(a.storeId, a.staff, b.lipa.id, a.ana.id)).ok, false);
  assert.equal((await a.sell({ customerId: b.ana.id })).ok, false, "no reward from another store's customer");
  assert.equal(a.h.asks.length, 1, "the hub was not asked again");
  a.h.say(() => null);
  assert.deepEqual(await a.benta.sukiCard(a.storeId, a.staff, a.lipa.id, a.ana.id), { ok: true, value: { card: null } }, "the hub is down: no card, no error");
});

test("a full card takes its money off the sale, by name everywhere", async () => {
  const f = await fixture();
  const idempotencyKey = newKey();
  const made = await f.sell({ idempotencyKey, payment: { method: "cash", tenderedMinor: 150_000 } });
  assert.ok(made.ok, why(made));
  const part = { kind: "suki", name: "Suki card reward", amountMinor: 5_000 };
  assert.deepEqual([made.value.totalMinor, made.value.changeMinor, made.value.discounts], [140_000, 10_000, [part]]);
  const [o] = await f.orders();
  assert.deepEqual([o!.subtotalMinor, o!.discountMinor, o!.totalMinor, o!.discountParts], [145_000, 5_000, 140_000, [part]]);
  assert.deepEqual(o!.payments.map((p) => p.amountMinor), [140_000]);

  // The same sale sent again: the same order, and the hub is not asked for a second reward.
  const asked = f.h.asks.length;
  const again = await f.sell({ idempotencyKey });
  assert.ok(again.ok && again.value.replayed && again.value.orderNumber === made.value.orderNumber);
  assert.deepEqual([again.value.discounts, f.h.asks.length], [[part], asked]);

  // The next sale can't take it again.
  const second = await f.sell();
  assert.match(why(second), /already used/);
  assert.equal((await f.orders()).length, 1);

  // The hub asks what became of it: sold, and after a refund: taken back.
  const news = hubRewards(prisma);
  const key = o!.idempotencyKey!;
  assert.deepEqual(await news([key, "no-such-sale"], [f.slug]), [{ key, state: "sold", orderNumber: o!.orderNumber }, { key: "no-such-sale", state: "none" }]);
  assert.deepEqual(await news([key], ["another-store"]), [{ key, state: "none" }], "only the linked stores are looked at");
  const owner = await prisma.user.create({ data: { email: `${f.slug}-o@suki.test`, passwordHash: "x", name: "Owner", role: "OWNER" } });
  userIds.push(owner.id);
  await prisma.userStore.create({ data: { userId: owner.id, storeId: f.storeId, role: "OWNER" } });
  const refunded = await new PaymentsService().refundOrder(o!.id, f.storeId, owner.id, undefined, "customer returned it");
  assert.ok(refunded.ok, why(refunded));
  assert.deepEqual(await news([key], [f.slug]), [{ key, state: "cancelled", orderNumber: o!.orderNumber }]);
});

test("Reports > Sales counts the reward under its own name", async () => {
  const f = await fixture();
  assert.ok((await f.sell()).ok);
  const { entries } = await salesBook(prisma, f.storeId, { gte: new Date(Date.now() - 86_400_000), lt: new Date(Date.now() + 86_400_000) });
  assert.deepEqual(bookPromos(entries), [{ name: "Suki card reward", sales: 1, amountMinor: 5_000 }]);
});

test("no reward: the hub refuses, is silent, or says another amount; the sale is not made", async () => {
  const f = await fixture();
  f.h.say(() => null);
  assert.match(why(await f.sell()), /did not answer/);
  f.h.say(() => { throw new Error("timeout"); });
  assert.match(why(await f.sell()), /did not answer/);
  f.h.say(null);
  assert.match(why(await f.sell({ sukiOffMinor: 7_500 })), /reward changed/);
  assert.equal(f.h.taken, null, "what was taken at another amount was given back");
  assert.match(why(await f.sell({ customerId: undefined })), /Choose the customer first/);
  assert.match(why(await f.sell({}, 1, f.cheap.id)), /must be more than that/);
  for (const bad of [-1, 1.5, "5000"]) assert.equal((await f.sell({ sukiOffMinor: bad })).ok, false);
  assert.equal((await f.orders()).length, 0);
  assert.equal(f.h.taken, null);
});

test("a sale refused after the reward was taken gives it back; rung up again without it, the hub hears 'none'", async () => {
  const f = await fixture();
  const idempotencyKey = newKey();
  await prisma.storeCustomer.update({ where: { id: f.ana.id }, data: { creditApproved: true, creditUnlimited: true } });
  const unsigned = await f.sell({ idempotencyKey, payment: { method: "utang" } });
  assert.equal(unsigned.ok, false, "a credit sale needs the customer's signature");
  const key = f.h.asks.find((a) => a.use)!.use!;
  assert.deepEqual([f.h.asks.at(-1)!.back, f.h.taken], [key, null]);
  const plain = await f.sell({ idempotencyKey, sukiOffMinor: undefined });
  assert.ok(plain.ok && plain.value.totalMinor === 145_000 && plain.value.discounts.length === 0);
  assert.deepEqual(await hubRewards(prisma)([key], [f.slug]), [{ key, state: "none" }], "that sale did not give the reward");
});

test("points off: nobody earns new ones, and the owner sees who has and who used points", async () => {
  const f = await fixture();
  const [loyalty, settings] = [new LoyaltyService(), new StoreSettingsService()];
  await prisma.storeSettings.update({ where: { storeId: f.storeId }, data: { loyaltyWelcomeBonusPoints: 50 } });
  const made = await f.sell({ sukiOffMinor: undefined });
  assert.ok(made.ok);
  await loyalty.earnForHandedOverOrder(made.value.orderId);
  assert.ok((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: f.ana.id } })).loyaltyBalancePoints > 0, "on, as before");
  assert.deepEqual([(await settings.get(f.storeId))!.settings.loyaltyOn, (await settings.get(f.storeId))!.pointsInUse], [true, { have: 1, used: 0 }]);

  assert.equal((await settings.update(f.storeId, { loyaltyOn: "no" as never })).ok, false);
  assert.ok((await settings.update(f.storeId, { loyaltyOn: false })).ok);
  const before = (await prisma.storeCustomer.findUniqueOrThrow({ where: { id: f.ana.id } })).loyaltyBalancePoints;
  const next = await f.sell({ sukiOffMinor: undefined });
  assert.ok(next.ok);
  await loyalty.earnForHandedOverOrder(next.value.orderId);
  assert.equal((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: f.ana.id } })).loyaltyBalancePoints, before);
  const ben = await prisma.customer.create({ data: { name: "Ben", phone: null } });
  const { storeCustomerId } = await loyalty.ensureProfile(f.storeId, ben.id);
  assert.equal((await prisma.storeCustomer.findUniqueOrThrow({ where: { id: storeCustomerId } })).loyaltyBalancePoints, 0, "no welcome points");

  // The points they have can still be used.
  await loyalty.recordRedemption(next.value.orderId, f.storeId, f.ana.customerId, f.ana.id, 100);
  assert.deepEqual((await settings.get(f.storeId))!.pointsInUse, { have: 1, used: 1 });
});

const RICEWEEK = { sukiOffMinor: undefined, customerId: undefined, promoCode: { code: " riceweek ", offMinor: 10_000, phone: "0917 123 4567" } };

test("a promo code: good or not for the sale on the screen, and nothing is counted yet", async () => {
  const a = await fixture();
  const b = await fixture();
  const ask = (more: object = {}) => a.benta.promoCode(a.storeId, a.staff, { code: "riceweek", locationId: a.lipa.id, sumMinor: 290_000, sacks: 2, ...more });
  assert.deepEqual(await ask(), { ok: true, value: { why: "The promo code RICEWEEK works once per customer. Type their mobile number.", needPhone: true } });
  assert.deepEqual(await ask({ phone: "12345" }), { ok: true, value: { why: "Type an 11-digit mobile number, like 0917 123 4567.", needPhone: true } });
  const good = await ask({ phone: "0917 123 4567" });
  assert.ok(good.ok && "code" in good.value && good.value.code.amountMinor === 10_000);
  assert.deepEqual(a.c.asks.at(-1), { store: a.slug, location: "S3", phone: "+639171234567", code: "RICEWEEK", sumMinor: 290_000, sacks: 2 });
  // A customer on the list: their own number is used, not one that was typed.
  await prisma.customer.update({ where: { id: a.ana.customerId }, data: { phone: `+639${String(Date.now()).slice(-9)}` } });
  const { phone } = await prisma.customer.findUniqueOrThrow({ where: { id: a.ana.customerId } });
  await ask({ customerId: a.ana.id, phone: "0917 123 4567" });
  assert.deepEqual([a.c.asks.at(-1)!.id, a.c.asks.at(-1)!.phone], [a.ana.id, phone]);
  assert.equal(a.c.taken, null);

  const asked = a.c.asks.length;
  assert.match(JSON.stringify(await ask({ customerId: b.ana.id })), /did not answer/, "another store's customer is never sent");
  assert.equal((await ask({ locationId: b.lipa.id })).ok, false);
  for (const bad of [{ code: "  " }, { sumMinor: 0 }, { sacks: Number.NaN }]) assert.equal((await ask(bad)).ok, false);
  assert.equal(a.c.asks.length, asked, "the hub was not asked");
});

test("a promo code comes off the sale by name, alone and with the suki reward", async () => {
  const f = await fixture();
  const idempotencyKey = newKey();
  const made = await f.sell({ ...RICEWEEK, idempotencyKey }, 2);
  assert.ok(made.ok, why(made));
  const part = { kind: "code", name: "Rice Week (RICEWEEK)", amountMinor: 10_000 };
  assert.deepEqual([made.value.totalMinor, made.value.discounts], [280_000, [part]]);
  const [o] = await f.orders();
  assert.deepEqual([o!.discountMinor, o!.discountParts, o!.payments.map((p) => p.amountMinor)], [10_000, [part], [280_000]]);
  const { entries } = await salesBook(prisma, f.storeId, { gte: new Date(Date.now() - 86_400_000), lt: new Date(Date.now() + 86_400_000) });
  assert.deepEqual(bookPromos(entries), [{ name: "Rice Week (RICEWEEK)", sales: 1, amountMinor: 10_000 }]);
  // The hub asks what became of it: the code was used here, the suki reward was not.
  const key = o!.idempotencyKey!;
  assert.deepEqual(await hubRewards(prisma, "code")([key], [f.slug]), [{ key, state: "sold", orderNumber: o!.orderNumber }]);
  assert.deepEqual(await hubRewards(prisma)([key], [f.slug]), [{ key, state: "none" }]);
  assert.match(why(await f.sell(RICEWEEK, 2)), /this mobile number has used it/);

  const g = await fixture();
  const both = await g.sell({ promoCode: { ...RICEWEEK.promoCode, offMinor: 5_000 } });
  assert.ok(both.ok, why(both));
  assert.deepEqual([both.value.totalMinor, both.value.discounts.map((d) => d.kind)], [135_000, ["code", "suki"]]);
});

test("a promo code that is refused, changed or too big stops the sale, and what was taken goes back", async () => {
  const f = await fixture();
  assert.match(why(await f.sell({ ...RICEWEEK, promoCode: { ...RICEWEEK.promoCode, offMinor: 9_000 } }, 2)), /RICEWEEK changed/);
  assert.equal(f.c.taken, null, "taken at another amount: given back");
  assert.match(why(await f.sell({ ...RICEWEEK, promoCode: { code: "NOPE", offMinor: 5_000 } })), /isn't valid/);
  assert.match(why(await f.sell({ ...RICEWEEK, promoCode: { ...RICEWEEK.promoCode, offMinor: 145_000 } })), /must be more than that/);
  for (const bad of [{ code: "", offMinor: 1 }, { code: "RICEWEEK" }, { code: "RICEWEEK", offMinor: -5 }]) assert.equal((await f.sell({ ...RICEWEEK, promoCode: bad })).ok, false);
  // The suki reward is refused after the code was taken: the code goes back too.
  f.h.say(() => ({ error: "The suki reward was already used, or the card is not full." }));
  assert.match(why(await f.sell({ promoCode: { ...RICEWEEK.promoCode, offMinor: 5_000 } })), /suki reward was already used/);
  assert.equal(f.c.taken, null);
  f.c.say(() => null);
  assert.match(why(await f.sell(RICEWEEK, 2)), /did not answer/);
  assert.equal((await f.orders()).length, 0);
});
