// Photo of paper: taking a saved paper back the same day, and checking a paper again after that. Like the save, every
// record is taken back by the service of its own screen, with that screen's refusals.

import type { PaperScan, Prisma } from "@prisma/client";
import { CountService } from "../counts/count.service.js";
import { manilaDate } from "../domain/reports.js";
import { ExpensesService } from "../expenses/expenses.service.js";
import { LoyaltyService } from "../loyalty/loyalty.service.js";
import type { Actor } from "../people/people.service.js";
import { prisma } from "../persistence/prisma-repositories.js";
import { PosService } from "../pos/pos.service.js";
import { PurchaseOrderService } from "../purchase-orders/purchase-order.service.js";
import { BentaService } from "../selling/benta.service.js";
import { TransferFlowService } from "../transfers/transfer-flow.service.js";
import { undoPrices, undoSupplier } from "./paper-asks.js";
import { formFrom } from "./paper-form.js";
import { isOwnerOrManager, isPaperKind, kindRefusal, type PaperKind } from "./paper-kinds.js";
import { conflict, forbidden, paperFor, UNDO_KINDS, type DocRef, type PaperAsk, type PaperResult } from "./paper.service.js";
import { paperRef, tag } from "./paper-work.js";

const benta = new BentaService(), counts = new CountService(), flow = new TransferFlowService(), orders = new PurchaseOrderService(), expenses = new ExpensesService(), pos = new PosService(new LoyaltyService());

const FIX_IT: Partial<Record<PaperKind, string>> = {
  RESACK: "A resack cannot be undone. Record the opposite resack, or count the rice.", DAMAGE: "A write-off cannot be undone here. Count the rice to correct it.",
  SLIP: "Refund or cancel the sale in Orders.", NOTEBOOK: "Refund or cancel the wrong sale in Orders.", CREDIT_PAYMENT: "Ask the owner to correct the customer's credit.",
};

/** Was this record taken back already, by hand on its own screen or by a first Undo that was cut off? */
async function isGone(storeId: string, d: DocRef): Promise<boolean> {
  const where = { id: d.id, storeId };
  switch (d.type) {
    case "STOCK_IN": return !!(await prisma.stockIn.findFirst({ where, select: { undoneAt: true } }))?.undoneAt;
    case "PURCHASE_ORDER": return (await prisma.purchaseOrder.findFirst({ where, select: { status: true } }))?.status === "CANCELLED";
    case "TRANSFER": return (await prisma.stockTransfer.findFirst({ where, select: { status: true } }))?.status === "CANCELLED";
    case "COUNT": return (await prisma.stockCount.findFirst({ where, select: { status: true } }))?.status === "CANCELLED";
    case "SUPPLIER_PAYMENT": return !!(await prisma.supplierPayment.findFirst({ where: { storeId, reversesId: d.id }, select: { id: true } }));
    case "PRE_ORDER": return (await prisma.order.findFirst({ where, select: { status: true } }))?.status === "CANCELLED";
    default: return false; // an expense cancelled twice stays cancelled
  }
}

async function takeBack(storeId: string, actor: Actor, p: PaperScan, d: DocRef): Promise<{ ok: true } | { ok: false; error: import("@sam-store/contracts").ApiError }> {
  switch (d.type) {
    case "STOCK_IN": return benta.undoStockIn(storeId, actor, d.id);
    case "PURCHASE_ORDER": return orders.cancel(storeId, actor.userId, d.id);
    case "TRANSFER": return flow.undoMove(storeId, actor, d.id);
    case "COUNT": {
      // Only what this sheet put in: the count may hold another sheet, or numbers typed by hand.
      const by = new Map<string, number>();
      for (const l of formFrom(p.kept).lines) if (!l.skip && l.productId && l.got !== null) by.set(l.productId, Math.round(((by.get(l.productId) ?? 0) + l.got) * 1000) / 1000);
      return counts.takeOut(storeId, actor, d.id, [...by].map(([productId, counted]) => ({ productId, counted })), { until: p.savedAt ?? new Date(), madeBy: tag(p.id, 1) });
    }
    case "SUPPLIER_PAYMENT": return orders.undoPayment(storeId, actor.userId, d.id);
    case "EXPENSE": return expenses.cancel(storeId, actor, d.id, "Wrong paper");
    default: {
      const o = await prisma.order.findFirst({ where: { id: d.id, storeId }, select: { status: true } });
      return o?.status === "COMPLETED" ? conflict(`${d.no} was already picked up and paid. Refund it in Orders.`) : pos.voidHold(storeId, actor, d.id, "Wrong paper");
    }
  }
}

/** The same day, the owner or the store's manager, and only while the rice is still there. After that a count corrects it. */
export async function undoPaper(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ id: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value, kind = p.kind as PaperKind;
  if (!isOwnerOrManager(actor.role)) return forbidden("Only the owner or the store's manager can undo a paper.");
  if (p.undoneAt) return { ok: true, value: { id } };
  if (p.status !== "SAVED") return conflict("This paper is not saved yet.");
  if (!UNDO_KINDS.includes(kind)) return conflict(FIX_IT[kind] ?? "This paper cannot be undone here.");
  if (!p.savedAt || manilaDate(p.savedAt) !== manilaDate(new Date())) return conflict("This paper was saved on another day. Correct it with a count.");
  const docs = p.docs as unknown as DocRef[];
  if (docs.some((d) => d.type === "TRUCK")) return conflict("This paper became a Truck arrived, which cannot be undone. Correct it with a count.");
  for (const d of [...docs].reverse()) {
    if (await isGone(storeId, d)) continue;
    const r = await takeBack(storeId, actor, p, d);
    if (!r.ok) return r;
  }
  // The owner had added it to what is owed: that order was made for this delivery only.
  if ((p.asks as unknown as PaperAsk[]).some((x) => x.type === "OWE" && x.state === "yes")) {
    const made = await prisma.purchaseOrder.findFirst({ where: { storeId, status: "OPEN", note: { contains: `(${paperRef(id)}), received as` } }, select: { id: true } });
    if (made) await orders.cancel(storeId, actor.userId, made.id);
  }
  await undoPrices(storeId, actor, p);
  const now = await prisma.paperScan.findUniqueOrThrow({ where: { id } }), kept = await undoSupplier(now);
  // The photo may be used again: the paper is right, only what was typed was wrong.
  await prisma.paperScan.update({ where: { id }, data: { kept, supplierId: typeof kept.supplierId === "string" ? kept.supplierId : null, undoneAt: new Date(), undoneById: actor.userId, photoHash: null, asks: [] } });
  await prisma.auditLog.create({ data: { storeId, actorType: "USER", actorId: actor.userId, action: "paper.undo", entityType: "PaperScan", entityId: id, after: { docs: docs.map((d) => d.no) } } });
  return { ok: true, value: { id } };
}

/**
 * "Correct it and save again": a paper that was undone, or that was kept without saving by mistake, waits again with
 * everything that was on its form. An undone paper stays in the list as it was, and a new one takes its photo and its
 * lines: the records of the old one carry its mark, and a second save under the same mark would find them.
 */
export async function checkOnceMore(storeId: string, actor: Actor, id: string): Promise<PaperResult<{ id: string }>> {
  const got = await paperFor(storeId, actor, id);
  if (!got.ok) return got;
  const p = got.value, mine = { checkingById: actor.userId, checkingAt: new Date() };
  const no = isPaperKind(p.kind) ? kindRefusal(actor.role, p.kind) : null;
  if (no) return forbidden(no);
  if (p.status === "KEPT_ONLY") {
    const back = await prisma.paperScan.updateMany({ where: { id, status: "KEPT_ONLY" }, data: { status: "WAITING", savedById: null, savedAt: null, ...mine } });
    return back.count ? { ok: true, value: { id } } : conflict("This paper just changed. Open it again.");
  }
  if (p.status !== "SAVED" || !p.undoneAt) return conflict("Undo this paper first. Then you can correct it and save it again.");
  const photos = await prisma.paperPhoto.findMany({ where: { paperId: id }, orderBy: { page: "asc" }, select: { page: true, hash: true, small: true, tiny: true, readAt: true } });
  // Two taps, or two tablets: the photo's own hash is free after an undo, and only one paper can have it.
  const hash = photos[0]?.hash ?? null;
  const there = hash ? await prisma.paperScan.findFirst({ where: { storeId, photoHash: hash }, select: { id: true } }) : null;
  if (there) return { ok: true, value: { id: there.id } };
  const next = await prisma.paperScan.create({
    data: {
      storeId, locationId: p.locationId, kind: p.kind, status: "WAITING", photoHash: hash, paperNo: p.paperNo, paperDate: p.paperDate, supplierId: p.supplierId, partyName: p.partyName, takenById: p.takenById, ...mine,
      read: p.read as Prisma.InputJsonValue ?? undefined, check: p.check as Prisma.InputJsonValue ?? undefined, kept: p.kept as Prisma.InputJsonValue ?? undefined, notes: [`This paper was saved before as ${p.documentNo ?? "another record"} and undone. Correct what was wrong, then save it again.`],
      photos: { create: photos.map((x) => ({ storeId, ...x })) },
    }, select: { id: true },
  });
  return { ok: true, value: { id: next.id } };
}
