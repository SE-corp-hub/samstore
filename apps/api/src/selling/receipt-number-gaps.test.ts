// Receipt numbers have no gaps: a sale sent many times at once, or refused while it is being saved,
// gives its number back (the number is taken inside the sale's own transaction).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { prisma } from "../persistence/prisma-repositories.js";
import { BentaService } from "./benta.service.js";
import type { Actor } from "../people/people.service.js";

const run = `gap${Date.now()}${Math.floor(Math.random() * 1000)}`;
let storeId = "";
const userIds: string[] = [];

after(async () => {
  if (storeId) {
    const where = { storeId };
    const orderIds = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where });
    await prisma.outboxEvent.deleteMany({ where });
    if (orderIds.length) {
      await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.paymentStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    }
    await prisma.payment.deleteMany({ where });
    await prisma.storePayableEntry.deleteMany({ where });
    await prisma.stockMovement.deleteMany({ where });
    await prisma.order.deleteMany({ where });
    await prisma.cashMovement.deleteMany({ where });
    await prisma.registerSession.deleteMany({ where });
    await prisma.register.deleteMany({ where });
    await prisma.storeCounter.deleteMany({ where });
    await prisma.stockLevel.deleteMany({ where });
  await prisma.cashHandover.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.userStore.deleteMany({ where });
    await prisma.storeSettings.deleteMany({ where });
    await prisma.warehouse.deleteMany({ where });
    await prisma.store.deleteMany({ where: { id: storeId } });
  }
  if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.$disconnect();
});

const key = () => `tap-${randomBytes(8).toString("hex")}`;
const why = (r: { ok: boolean; error?: unknown }) => JSON.stringify((r as { error?: unknown }).error ?? "");

test("receipt numbers: no gap after a repeated sale or a refused one", async () => {
  const store = await prisma.store.create({ data: { slug: run, name: "Number gaps" } });
  storeId = store.id;
  await prisma.storeSettings.create({ data: { storeId, requireOpenShift: false, dayOpenClose: false } });
  const lipa = await prisma.warehouse.create({ data: { storeId, name: "Lipa", code: "S3", type: "STORE", isDefault: true } });
  const rice = await prisma.product.create({ data: { storeId, sku: `${run}-S25`, name: "Sinandomeng 25 kg", priceMinor: 130_000, costMinor: 115_000, stockBaseUnit: "g", stockBaseQuantity: 25_000, stockConversionFamily: "Bigas" } });
  await prisma.stockLevel.create({ data: { storeId, productId: rice.id, warehouseId: lipa.id, quantityOnHand: 10 } });
  const u = await prisma.user.create({ data: { email: `${run}@gap.test`, passwordHash: "x", name: "Owner", role: "STORE_OWNER" } });
  userIds.push(u.id);
  await prisma.userStore.create({ data: { userId: u.id, storeId, role: "OWNER" } });
  const owner: Actor = { userId: u.id, role: "OWNER", homeLocationId: null };
  const counter = new BentaService();
  const sell = (idempotencyKey: string, quantity = 1) => counter.sell(storeId, owner, { idempotencyKey, locationId: lipa.id, lines: [{ productId: rice.id, quantity }], payment: { method: "gcash", reference: `G-${idempotencyKey}` } } as never);
  const num = (r: Awaited<ReturnType<typeof sell>>) => (r.ok ? Number(r.value.orderNumber.split("-").pop()) : NaN);

  const first = await sell(key());
  assert.ok(first.ok, why(first));
  // The same sale sent 6 times at once: one sale, one number.
  const same = key();
  const six = await Promise.all(Array.from({ length: 6 }, () => sell(same)));
  assert.ok(six.every((r) => r.ok), six.map(why).join(" "));
  assert.equal(new Set(six.map(num)).size, 1);
  assert.equal(num(six[0]!), num(first) + 1);
  assert.equal(await prisma.order.count({ where: { storeId } }), 2);
  // A paper slip with no signature is refused while it is being saved. Its number is not used up.
  const k = key();
  const refused = await counter.sell(storeId, owner, { idempotencyKey: k, locationId: lipa.id, lines: [{ productId: rice.id, quantity: 1 }], payment: { method: "gcash", reference: `G-${k}` }, paperSlip: { slipNo: "77", occurredAt: new Date(Date.now() - 3_600_000).toISOString() } } as never);
  assert.equal(refused.ok, false);
  assert.match(why(refused), /signature/);
  // Sales sent at the same moment still get their own numbers, in a row.
  const three = await Promise.all([sell(key()), sell(key()), sell(key())]);
  assert.ok(three.every((r) => r.ok), three.map(why).join(" "));
  assert.deepEqual(three.map(num).sort((a, b) => a - b), [num(first) + 2, num(first) + 3, num(first) + 4]);
  const counterRow = await prisma.storeCounter.findFirstOrThrow({ where: { storeId, kind: "order" } }).catch(() => prisma.storeCounter.findFirstOrThrow({ where: { storeId } }));
  assert.equal(counterRow.value, num(first) + 4, "the counter stands at the last receipt");
});
