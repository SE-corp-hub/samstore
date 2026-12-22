// What a senior citizen or a PWD already got off this week in this business, all its stores together. The purchase
// booklet says what other stores gave.

import type { Prisma } from "@prisma/client";
import { discountPartsOf } from "./order-discounts.js";
import { normalizeStatutoryId, statutoryWeekStart } from "./statutory-discount.js";

export async function statutoryUsed(db: Pick<Prisma.TransactionClient, "order">, storeId: string, id: string, at = new Date()): Promise<number> {
  const from = statutoryWeekStart(at);
  const week = { gte: from, lt: new Date(from.getTime() + 7 * 86_400_000) };
  const orders = await db.order.findMany({
    where: { storeId, statutoryId: normalizeStatutoryId(id), status: { not: "CANCELLED" }, OR: [{ occurredAt: week }, { occurredAt: null, createdAt: week }] },
    select: { discountMinor: true, discountParts: true },
  });
  return orders.flatMap(discountPartsOf).filter((p) => p.kind === "senior" || p.kind === "pwd").reduce((sum, p) => sum + p.amountMinor, 0);
}
