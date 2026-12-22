// Per-store build, step 4 — cash at each store, against the real DB.
//   * one day with a counter sale, a delivery paid in cash, a credit payment, a refund, a void,
//     a drawer expense and a hand-over: expected cash matches the drawer to the peso;
//   * the daily report and the hand-over screen read the same cash;
//   * another store's cash never moves this store's drawer;
//   * a hand-over is cancelled by the owner only, with a reason, and then no longer counts;
//   * a credit payment taken at one store for another store's sale is noted on both sides.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../persistence/prisma-repositories.js";
import { RiceReportsService } from "../reports/rice-reports.service.js";
import { ExpensesService } from "../expenses/expenses.service.js";
import { manilaDate } from "../domain/reports.js";
import type { Actor } from "../people/people.service.js";
import { cashOfDay, storeOwedFirst } from "./cash-book.js";
import { CashService } from "./cash.service.js";
import { COD_NOTE } from "../selling/settle-sale.js";

const run = `CSH${Date.now()}${Math.floor(Math.random() * 1000)}`;
const storeIds: string[] = [];
const userIds: string[] = [];
const customerIds: string[] = [];
let seq = 0;
let n = 0;
const cashSvc = new CashService();
const must = <T,>(r: { ok: true; value: T } | { ok: false; error: unknown }): T => { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value; };

after(async () => {
  if (storeIds.length) {
    const where = { storeId: { in: storeIds } };
    await prisma.auditLog.deleteMany({ where });
    await prisma.cashHandover.deleteMany({ where });
    await prisma.cashIn.deleteMany({ where });
    await prisma.creditEntry.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.expense.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.storeCustomer.deleteMany({ where });
    await prisma.userStore.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
  }
  if (customerIds.length) await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

async function fixture() {
  seq += 1;
  const store = await prisma.store.create({ data: { slug: `${run}-${seq}`.toLowerCase(), name: `Cash ${seq}` } });
  storeIds.push(store.id);
  await prisma.storeSettings.create({ data: { storeId: store.id, requireOpenShift: false } });
  const main = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bogs and Lucy", code: "S1", type: "STORE", isDefault: true } });
  const bt = await prisma.warehouse.create({ data: { storeId: store.id, name: "Bahay Tindahan", code: "S2", type: "STORE", consignment: true } });
  const person = async (name: string, role: "OWNER" | "STAFF", homeLocationId: string | null): Promise<Actor> => {
    const u = await prisma.user.create({ data: { email: `${run}-${seq}-${name}@csh.test`, passwordHash: "x", name, role: role === "OWNER" ? "STORE_OWNER" : "STAFF" } });
    userIds.push(u.id);
    await prisma.userStore.create({ data: { userId: u.id, storeId: store.id, role, homeLocationId } });
    return { userId: u.id, role, homeLocationId };
  };
  return { storeId: store.id, main: main.id, bt: bt.id, owner: await person("owner", "OWNER", null), btStaff: await person("bt", "STAFF", bt.id) };
}
type Fx = Awaited<ReturnType<typeof fixture>>;

/** A finished sale with its payment rows, the way the counter and a delivery leave them. */
async function sale(fx: Fx, o: { locationId: string | null; totalMinor: number; method?: string; payAt?: string | null }) {
  n += 1;
  const order = await prisma.order.create({
    data: {
      orderNumber: `${run}-${n}`, storeId: fx.storeId, status: "COMPLETED", source: "pos", currencyCode: "PHP", subtotalMinor: o.totalMinor, deliveryFeeMinor: 0, discountMinor: 0, totalMinor: o.totalMinor,
      snapshot: {}, paymentMethod: o.method ?? "cash", paymentStatus: "COLLECTED", cartToken: `cart-${run}-${n}`, customerName: "Walk-in", customerPhone: "", deliveryAddressLine1: "",
      sellingLocationId: o.locationId, occurredAt: new Date(),
    },
  });
  if ((o.method ?? "cash") !== "credit") {
    await prisma.payment.create({ data: { orderId: order.id, storeId: fx.storeId, method: o.method ?? "cash", amountMinor: o.totalMinor, type: "payment", status: "paid", locationId: o.payAt === undefined ? o.locationId : o.payAt } });
  }
  return order.id;
}

test("one day at a store: expected cash matches the drawer to the peso, and the reports agree", async () => {
  const fx = await fixture();
  const today = manilaDate(new Date());
  // Bahay Tindahan's drawer today:
  await sale(fx, { locationId: fx.bt, totalMinor: 270_000 }); //            + 2,700.00 counter sale, cash
  await sale(fx, { locationId: fx.bt, totalMinor: 135_000, method: "gcash" }); //   GCash: not in the drawer
  await sale(fx, { locationId: fx.bt, totalMinor: 140_000, payAt: null }); // + 1,400.00 delivery paid in cash (old row with no place: the order's store)
  await prisma.payment.create({ data: { storeId: fx.storeId, method: "cash", amountMinor: 50_000, type: "payment", status: "paid", locationId: fx.bt, note: "Credit payment" } }); // + 500.00 credit paid in cash
  const refunded = await sale(fx, { locationId: fx.bt, totalMinor: 130_000 }); // + 1,300.00, then refunded
  await prisma.payment.create({ data: { orderId: refunded, storeId: fx.storeId, method: "cash", amountMinor: -130_000, type: "refund", locationId: fx.bt } }); // − 1,300.00
  const voided = await sale(fx, { locationId: fx.bt, totalMinor: 65_000 }); //   + 650.00, then voided
  await prisma.payment.create({ data: { orderId: voided, storeId: fx.storeId, method: "cash", amountMinor: 0, type: "void" } }); // − 650.00 (the void row carries no place and no amount)
  const exp = new ExpensesService();
  must(await exp.create(fx.storeId, fx.btStaff, { category: "transport", amountMinor: 35_000, note: "tricycle", paidFromDrawer: true })); // − 350.00 from the drawer
  must(await exp.create(fx.storeId, fx.btStaff, { category: "supplies", amountMinor: 99_000 })); //                          not from the drawer
  const wrong = must(await exp.create(fx.storeId, fx.owner, { category: "other", amountMinor: 77_700, locationId: fx.bt, paidFromDrawer: true }));
  must(await exp.cancel(fx.storeId, fx.owner, wrong.id, "Typed wrong")); //                                                   cancelled: counts nowhere
  const handed = must(await cashSvc.handOver(fx.storeId, fx.btStaff, { amountMinor: 200_000, note: "to the owner at noon" })); // − 2,000.00 handed over
  // The main store's cash is its own.
  await sale(fx, { locationId: fx.main, totalMinor: 500_000 });
  await sale(fx, { locationId: null, totalMinor: 10_000 });
  must(await exp.create(fx.storeId, fx.owner, { category: "wages", amountMinor: 20_000, locationId: fx.main, paidFromDrawer: true }));

  // 2,700 + 1,400 + 500 + 1,300 + 650 = 6,550 in; 1,300 + 650 given back; 350 paid out; 2,000 handed over.
  // Finding 7: until the owner taps Received, the 2,000 is still the drawer's cash.
  const pick = (b: Awaited<ReturnType<typeof cashOfDay>>) => ({ inMinor: b.inMinor, creditPaidMinor: b.creditPaidMinor, addedMinor: b.addedMinor, givenBackMinor: b.givenBackMinor, paidOutMinor: b.paidOutMinor, handedOverMinor: b.handedOverMinor, handoverWaitingMinor: b.handoverWaitingMinor, expectedMinor: b.expectedMinor });
  const waiting = { inMinor: 655_000, creditPaidMinor: 50_000, addedMinor: 0, givenBackMinor: 195_000, paidOutMinor: 35_000, handedOverMinor: 0, handoverWaitingMinor: 200_000, expectedMinor: 425_000 };
  assert.equal(handed.expectedMinor, 425_000, "not received yet: the hand-over does not lower the drawer");
  assert.deepEqual(pick(await cashOfDay(prisma, fx.storeId, fx.bt, today)), waiting);
  const early = must(await cashSvc.day(fx.storeId, fx.btStaff, {}));
  assert.deepEqual([early.cash.expectedMinor, early.cash.handoverWaitingMinor, early.handovers[0]!.received], [425_000, 200_000, false]);

  must(await cashSvc.receive(fx.storeId, fx.owner, handed.id));
  const want = { ...waiting, handedOverMinor: 200_000, handoverWaitingMinor: 0, expectedMinor: 225_000 };
  const book = await cashOfDay(prisma, fx.storeId, fx.bt, today);
  assert.deepEqual(pick(book), want, "received: now it has left the drawer");

  const daily = await new RiceReportsService().daily(fx.storeId, fx.owner, { date: today });
  assert.ok(daily.ok, JSON.stringify(daily));
  if (!daily.ok) return;
  const cashAt = (id: string) => daily.value.sections.find((s) => s.location.id === id)!.cash as unknown as typeof want;
  assert.equal(cashAt(fx.bt).expectedMinor, 225_000, "the daily report reads the same cash book");
  assert.equal(cashAt(fx.bt).handedOverMinor, 200_000);
  assert.equal(cashAt(fx.main).expectedMinor, 510_000 - 20_000, "the main store: its sales and the sale with no store, less its own drawer expense");

  const screen = must(await cashSvc.day(fx.storeId, fx.btStaff, { locationId: fx.main }));
  assert.equal(screen.location.id, fx.bt, "a store login reads its own store's cash, whatever it asks for");
  assert.deepEqual(screen.cash, { ...want, doorCashMinor: 0, doorCashCount: 0 }, "no delivery today: the delivery cash line says nothing");
  assert.equal(screen.handovers.length, 1);
  assert.deepEqual([screen.handovers[0]!.amountMinor, screen.handovers[0]!.handedBy, screen.handovers[0]!.received, screen.canCancel], [200_000, "bt", true, false]);
});

test("hand-overs: staff at their own store today; the owner receives and cancels with a reason", async () => {
  const fx = await fixture();
  const today = manilaDate(new Date());
  await sale(fx, { locationId: fx.bt, totalMinor: 300_000 });
  const other = await cashSvc.handOver(fx.storeId, fx.btStaff, { locationId: fx.main, amountMinor: 1_000 });
  assert.equal(other.ok, false);
  if (!other.ok) assert.equal(other.error.type, "forbidden");
  assert.equal((await cashSvc.handOver(fx.storeId, fx.btStaff, { amountMinor: 0 })).ok, false);
  assert.equal((await cashSvc.handOver(fx.storeId, fx.btStaff, { amountMinor: 1_000, date: "2026-01-01" })).ok, false, "staff cannot write another day");
  assert.equal((await cashSvc.handOver(fx.storeId, fx.owner, { amountMinor: 1_000 })).ok, false, "the owner must say which store");
  assert.equal((await cashSvc.handOver(fx.storeId, fx.owner, { locationId: fx.bt, amountMinor: 1_000, date: "2999-01-01" })).ok, false);

  const a = must(await cashSvc.handOver(fx.storeId, fx.btStaff, { amountMinor: 100_000 }));
  const b = must(await cashSvc.handOver(fx.storeId, fx.owner, { locationId: fx.bt, amountMinor: 50_000 }));
  assert.equal(b.expectedMinor, 250_000, "the staff's 1,000 is not received yet, so it still counts in the drawer");
  assert.ok((await prisma.cashHandover.findUniqueOrThrow({ where: { id: b.id } })).receivedById, "written by the owner: received");

  assert.equal((await cashSvc.receive(fx.storeId, fx.btStaff, a.id)).ok, false);
  must(await cashSvc.receive(fx.storeId, fx.owner, a.id));
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.bt, today)).expectedMinor, 150_000, "received: both hand-overs have left the drawer");
  assert.equal(await prisma.auditLog.count({ where: { storeId: fx.storeId, action: "cash.handover_received", entityId: a.id } }), 1, "who said Received is on record");
  assert.equal((await cashSvc.cancel(fx.storeId, fx.btStaff, a.id, "no")).ok, false, "staff cannot cancel");
  assert.equal((await cashSvc.cancel(fx.storeId, fx.owner, a.id, "")).ok, false, "a reason is needed");
  must(await cashSvc.cancel(fx.storeId, fx.owner, a.id, "Counted twice"));
  must(await cashSvc.cancel(fx.storeId, fx.owner, a.id, "Pressed twice"));

  const day = must(await cashSvc.day(fx.storeId, fx.owner, { locationId: fx.bt, date: today }));
  assert.equal(day.cash.handedOverMinor, 50_000, "the cancelled hand-over no longer counts");
  assert.equal(day.cash.expectedMinor, 250_000);
  assert.equal(day.handovers.length, 2, "and it is still on the list");
  const c = day.handovers.find((h) => h.id === a.id)!;
  assert.deepEqual([c.cancelled, c.cancelReason, c.received], [true, "Counted twice", true]);
  assert.equal(day.canCancel, true);
  assert.equal((await cashSvc.day(fx.storeId, fx.owner, {})).ok, false, "the owner must choose a store");
});

test("credit paid at one store for another store's sale is noted on both sides, and the cash stays where it was paid", async () => {
  const fx = await fixture();
  const today = manilaDate(new Date());
  const customer = await prisma.customer.create({ data: { name: "Juan", phone: `09${String(Date.now()).slice(-9)}` } });
  customerIds.push(customer.id);
  const sc = await prisma.storeCustomer.create({ data: { storeId: fx.storeId, customerId: customer.id, creditBalanceMinor: 300_000 } });
  const t0 = Date.now() - 3 * 86_400_000;
  const entry = (orderId: string | null, type: string, amountMinor: number, daysLater: number) =>
    prisma.creditEntry.create({ data: { storeId: fx.storeId, storeCustomerId: sc.id, orderId, type, amountMinor, createdAt: new Date(t0 + daysLater * 3_600_000) } });
  const first = await sale(fx, { locationId: fx.main, totalMinor: 100_000, method: "credit" });
  const second = await sale(fx, { locationId: fx.bt, totalMinor: 200_000, method: "credit" });
  await entry(first, "purchase", 100_000, 0);
  await entry(second, "purchase", 200_000, 1);
  assert.equal(await storeOwedFirst(prisma, fx.storeId, sc.id, fx.main), fx.main, "the oldest unpaid credit sale is the main store's");
  await entry(null, "payment", -100_000, 2);
  assert.equal(await storeOwedFirst(prisma, fx.storeId, sc.id, fx.main), fx.bt, "once that is paid off, the next one is Bahay Tindahan's");
  await entry(null, "payment", -200_000, 3);
  assert.equal(await storeOwedFirst(prisma, fx.storeId, sc.id, fx.main), null, "nothing owed");

  // ₱1,000 for the main store's sale, paid in cash at Bahay Tindahan.
  await prisma.payment.create({ data: { storeId: fx.storeId, method: "cash", amountMinor: 100_000, type: "payment", status: "paid", locationId: fx.bt, forLocationId: fx.main } });
  const atBt = await cashOfDay(prisma, fx.storeId, fx.bt, today);
  const atMain = await cashOfDay(prisma, fx.storeId, fx.main, today);
  assert.equal(atBt.expectedMinor, 100_000, "the cash is in Bahay Tindahan's drawer");
  assert.deepEqual(atBt.heldForOthers, [{ locationId: fx.main, amountMinor: 100_000 }]);
  assert.equal(atMain.expectedMinor, 0);
  assert.deepEqual(atMain.heldByOthers, [{ locationId: fx.bt, amountMinor: 100_000 }]);
});

test("Cash in on POS: raises the drawer's expected cash; a POS expense that waited offline keeps its day", async () => {
  const fx = await fixture();
  const today = manilaDate(new Date());
  await sale(fx, { locationId: fx.bt, totalMinor: 100_000 }); //                    + 1,000.00
  // Refused: no amount, no reason, another store's drawer.
  assert.equal((await cashSvc.cashIn(fx.storeId, fx.btStaff, { amountMinor: 0, note: "more change" })).ok, false);
  assert.equal((await cashSvc.cashIn(fx.storeId, fx.btStaff, { amountMinor: 5_000, note: "" })).ok, false, "say what the money is");
  const other = await cashSvc.cashIn(fx.storeId, fx.btStaff, { locationId: fx.main, amountMinor: 5_000, note: "more change" });
  assert.equal(other.ok, false);
  if (!other.ok) assert.equal(other.error.type, "forbidden");

  const a = must(await cashSvc.cashIn(fx.storeId, fx.btStaff, { amountMinor: 50_000, note: "More change (panukli)" })); // + 500.00
  assert.equal(a.expectedMinor, 150_000, "the answer says what the drawer should have now");
  const wrong = must(await cashSvc.cashIn(fx.storeId, fx.btStaff, { amountMinor: 99_900, note: "typed wrong" }));
  assert.equal((await cashSvc.cancelCashIn(fx.storeId, fx.btStaff, wrong.id, "mistake")).ok, false, "only the owner cancels");
  must(await cashSvc.cancelCashIn(fx.storeId, fx.owner, wrong.id, "Typed wrong"));
  // An expense from POS (drawer money).
  must(await new ExpensesService().create(fx.storeId, fx.btStaff, { category: "supplies", amountMinor: 20_000, note: "plastic bags", paidFromDrawer: true, fromPos: true })); // − 200.00

  const book = await cashOfDay(prisma, fx.storeId, fx.bt, today);
  assert.deepEqual([book.inMinor, book.addedMinor, book.paidOutMinor, book.expectedMinor], [100_000, 50_000, 20_000, 130_000]);
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.main, today)).addedMinor, 0, "another store's drawer never moves");
  const screen = must(await cashSvc.day(fx.storeId, fx.btStaff, {}));
  assert.equal(screen.cash.addedMinor, 50_000);
  assert.deepEqual(screen.cashIns.map((c) => [c.amountMinor, c.cancelled]), [[99_900, true], [50_000, false]]);

  // A cash in and a POS expense tapped yesterday with no signal arrive today: they count on yesterday.
  const yesterdayAt = new Date(Date.now() - 86_400_000);
  const yesterday = manilaDate(yesterdayAt);
  must(await cashSvc.cashIn(fx.storeId, fx.btStaff, { amountMinor: 7_000, note: "More change (panukli)", at: yesterdayAt.toISOString() }));
  must(await new ExpensesService().create(fx.storeId, fx.btStaff, { category: "transport", amountMinor: 3_000, note: "fare", paidFromDrawer: true, spentAt: yesterdayAt.toISOString(), fromPos: true }));
  const y = await cashOfDay(prisma, fx.storeId, fx.bt, yesterday);
  assert.deepEqual([y.addedMinor, y.paidOutMinor], [7_000, 3_000]);
  // A back-dated expense typed on the Expenses screen by staff is still refused.
  assert.equal((await new ExpensesService().create(fx.storeId, fx.btStaff, { category: "transport", amountMinor: 3_000, note: "fare", paidFromDrawer: true, spentAt: yesterdayAt.toISOString() })).ok, false);
  // A time in the future is read as now.
  must(await cashSvc.cashIn(fx.storeId, fx.btStaff, { amountMinor: 1_000, note: "More change (panukli)", at: new Date(Date.now() + 3_600_000).toISOString() }));
  assert.equal((await cashOfDay(prisma, fx.storeId, fx.bt, today)).addedMinor, 51_000);
});

test("delivery cash: collected at the door, it stays in the expected cash and is also given on its own line", async () => {
  const fx = await fixture();
  const today = manilaDate(new Date());
  await sale(fx, { locationId: fx.bt, totalMinor: 100_000 }); //                              + 1,000.00 at the counter
  /** A hub order that was handed over, with the cash-on-delivery payment a Delivered tap writes. */
  const handedOver = async (fulfillmentType: "DELIVERY" | "PICKUP", totalMinor: number, locationId: string) => {
    n += 1;
    const order = await prisma.order.create({
      data: {
        orderNumber: `${run}-${n}`, storeId: fx.storeId, status: fulfillmentType === "DELIVERY" ? "DELIVERED" : "COMPLETED", source: "hub", currencyCode: "PHP", subtotalMinor: totalMinor, deliveryFeeMinor: 0, discountMinor: 0, totalMinor,
        snapshot: {}, paymentMethod: "cod", paymentStatus: "COLLECTED", cartToken: `cart-${run}-${n}`, customerName: "Aling Rosa", customerPhone: "", deliveryAddressLine1: fulfillmentType === "DELIVERY" ? "Purok 2" : "",
        deliveryType: fulfillmentType === "DELIVERY" ? "delivery" : "pickup", fulfillmentType, sellingLocationId: locationId, occurredAt: new Date(),
      },
    });
    await prisma.payment.create({ data: { orderId: order.id, storeId: fx.storeId, method: "cash", amountMinor: totalMinor, type: "payment", status: "paid", note: `${COD_NOTE} ${order.orderNumber}`, locationId } });
  };
  await handedOver("DELIVERY", 300_000, fx.bt); //                                            + 3,000.00 at the door
  await handedOver("DELIVERY", 128_000, fx.bt); //                                            + 1,280.00 at the door
  await handedOver("PICKUP", 50_000, fx.bt); //                                               +   500.00 paid at the counter on pick up
  await handedOver("DELIVERY", 70_000, fx.main); //                                           another store's delivery

  const book = await cashOfDay(prisma, fx.storeId, fx.bt, today);
  assert.deepEqual([book.inMinor, book.expectedMinor], [578_000, 578_000], "delivery cash is still this store's cash: the sum does not change");
  assert.deepEqual([book.doorCashMinor, book.doorCashCount], [428_000, 2], "the two deliveries, not the pick up and not the counter sale");
  const other = await cashOfDay(prisma, fx.storeId, fx.main, today);
  assert.deepEqual([other.doorCashMinor, other.doorCashCount], [70_000, 1], "each store reads its own deliveries");
  // The Cash drawer screen gets the same line.
  const screen = must(await cashSvc.day(fx.storeId, fx.btStaff, {}));
  assert.deepEqual([screen.cash.doorCashMinor, screen.cash.doorCashCount, screen.cash.expectedMinor], [428_000, 2, 578_000]);
  // A day with no delivery says nothing.
  const quiet = await cashOfDay(prisma, fx.storeId, fx.bt, manilaDate(new Date(Date.now() - 3 * 86_400_000)));
  assert.deepEqual([quiet.doorCashMinor, quiet.doorCashCount], [0, 0]);
});
